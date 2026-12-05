// Package server exposes the G-Care engine (system readings, the cleanup
// modules and the operation log) to the browser UI over a loopback-only
// HTTP API.
package server

import (
	"bytes"
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"gcare/internal/apps"
	"gcare/internal/clean"
	"gcare/internal/memapps"
	"gcare/internal/sys"
)

//go:embed web
var webFS embed.FS

const cookieName = "gcare_session"

// Server holds the monitor, the current scan and cleanup, and the settings.
type Server struct {
	token     string
	configDir string
	home      string // the home folder the cleanup modules look in
	now       func() time.Time

	monitor *sys.Monitor
	log     *clean.OpLog
	volumes *sys.VolumeStore // network volumes seen, <config>/volumes.json

	// The apps screen (see apps.go): the listed apps, cached for a while,
	// and the current app scan, a slot of its own beside the junk scan.
	appsMu      sync.Mutex // guards appList/appListAt and serialises listing
	appList     []apps.App
	appListAt   time.Time
	appScan     *appScan // under s.mu
	appScanning bool     // under s.mu: an app scan is being prepared

	// The live monitor (see live.go): one source for the engine's whole
	// life and the history ring its samples go into.
	live     sys.LiveSource
	hist     *sys.History
	liveMu   sync.Mutex    // guards liveStop/liveDone and start/stop of live
	liveStop chan struct{} // closed to end the history loop
	liveDone chan struct{} // closed when the history loop has ended
	lastMu   sync.Mutex    // guards lastLive
	lastLive *sys.Live     // the last sample seen, served while a restarted source has none yet

	// The apps using the most memory and the quit job (see memory.go).
	mem atomic.Pointer[memapps.Engine]

	mu        sync.Mutex
	settings  Settings
	scan      *clean.Scan
	apply     *clean.Apply
	fda       string // fullDiskAccess as the last finished scan showed it
	closing   bool   // shutting down: start nothing new
	trashBusy bool   // /api/trash/empty is in progress: no cleanup meanwhile

	// Test hooks.
	readDir     func(string) ([]fs.DirEntry, error) // clean.Options.ReadDir for scans
	reveal      func(path string) error             // how /api/reveal shows a path
	appDirs     []string                            // apps.Options.Dirs; nil means the defaults (or GCARE_APP_DIRS)
	appRunning  func() []string                     // apps.Options.Running; nil means the real process list
	appSelf     string                              // apps.Options.SelfBundleID; "" means G-Care's
	finderTrash func(string) error                  // clean.ApplyOptions.FinderTrash for uninstalls; nil means the Finder
}

// New creates a server. configDir is where the settings and the
// operation log are kept. The home folder comes from GCARE_HOME when
// set (development and tests), otherwise from the user's home.
func New(configDir string) *Server {
	home := os.Getenv("GCARE_HOME")
	if home == "" {
		h, err := os.UserHomeDir()
		if err != nil {
			h = os.TempDir()
		}
		home = h
	}
	return newServer(configDir, sys.NewSampler(), sys.NewLiveSource(), home)
}

// newServer is New with the sampler, the live source and the home folder
// injected. The live source is started here and runs until CancelRunning
// (or StopLive): the menu bar values must move even with no window open.
func newServer(configDir string, sampler sys.Sampler, live sys.LiveSource, home string) *Server {
	s := &Server{
		token:     randomHex(24),
		configDir: configDir,
		home:      filepath.Clean(home),
		now:       time.Now,
		fda:       fdaUnknown,
		live:      live,
		hist:      &sys.History{},
	}
	s.settings = s.loadSettings()
	vols, err := sys.OpenVolumeStore(filepath.Join(configDir, "volumes.json"))
	if err != nil {
		log.Printf("volumes: %v (starting with none remembered)", err)
	}
	s.volumes = vols
	now := func() time.Time { return s.now() }
	mem := s.newMemApps()
	s.mem.Store(mem)
	if mem.Fixture() {
		sampler = fixtureMemorySampler{Sampler: sampler, mem: func() (memapps.Memory, bool) { return s.memApps().Memory() }}
	}
	s.monitor = sys.NewMonitor(sys.WithVolumes(sampler, vols, now), s.settings.thresholds(), now)
	s.monitor.SetAppsProvider(s.topMemoryApps)
	s.appDirs = appDirsFromEnv()
	s.liveMu.Lock()
	s.startLive(s.settings.LiveSec)
	s.liveMu.Unlock()
	l, err := clean.OpenOpLog(filepath.Join(configDir, "operations.json"))
	if err != nil {
		log.Printf("operation log: %v (starting with an empty one)", err)
	}
	s.log = l
	s.reveal = revealPath
	return s
}

// Token is the secret the browser must present; it is part of the URL the
// app opens at launch.
func (s *Server) Token() string { return s.token }

// RunMonitor samples the machine until stop is closed. The interval is
// read from the settings before every wait, so a change applies at once.
func (s *Server) RunMonitor(stop <-chan struct{}) {
	s.monitor.Run(stop, func() time.Duration {
		s.mu.Lock()
		sec := s.settings.SampleSec
		s.mu.Unlock()
		return time.Duration(sec) * time.Second
	})
}

// CancelRunning stops the scan and the cleanup in flight, if any, and
// waits for them, then stops the live sampler and the children it runs
// (top, iostat on macOS) and the watch of an app being quit (its
// osascript ends; the app is left alone). Nothing new starts
// afterwards: it is called when G-Care quits.
func (s *Server) CancelRunning() {
	s.mu.Lock()
	s.closing = true
	sc, ap := s.scan, s.apply
	s.mu.Unlock()
	s.StopLive()
	s.memApps().Close()
	if sc != nil {
		sc.Cancel()
		sc.Wait()
	}
	if ap != nil {
		ap.Cancel()
		ap.Wait()
	}
}

// pages are the two HTML pages, served by Handler itself: they go out
// with the saved Language setting on <html data-language>, so a page
// paints in the right language before it has read /api/settings.
var pages = map[string][]byte{}

func init() {
	for _, name := range []string{"index.html", "tray.html"} {
		b, err := webFS.ReadFile("web/" + name)
		if err != nil {
			panic(err) // embedded at build time: cannot be missing
		}
		pages["/"+name] = b
	}
}

const htmlTag = `<html lang="en">`

func (s *Server) servePage(w http.ResponseWriter, page []byte) {
	lang := s.currentSettings().Language // "system" | "en" | "ko" (validated), safe in an attribute
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write(bytes.Replace(page, []byte(htmlTag), []byte(`<html lang="en" data-language="`+lang+`">`), 1))
}

// Handler returns the HTTP handler for the app.
func (s *Server) Handler() http.Handler {
	static, _ := fs.Sub(webFS, "web")
	files := http.FileServer(http.FS(static))

	api := http.NewServeMux()
	api.HandleFunc("GET /api/status", s.handleStatus)
	api.HandleFunc("GET /api/live", s.handleLive)
	api.HandleFunc("GET /api/modules", s.handleModules)
	api.HandleFunc("POST /api/scan", s.handleScanStart)
	api.HandleFunc("GET /api/scan", s.handleScanGet)
	api.HandleFunc("POST /api/scan/cancel", s.handleScanCancel)
	api.HandleFunc("POST /api/scan/dismiss", s.handleScanDismiss)
	api.HandleFunc("POST /api/clean", s.handleCleanStart)
	api.HandleFunc("GET /api/clean", s.handleCleanGet)
	api.HandleFunc("POST /api/clean/dismiss", s.handleCleanDismiss)
	api.HandleFunc("POST /api/trash/empty", s.handleTrashEmpty)
	api.HandleFunc("GET /api/history", s.handleHistory)
	api.HandleFunc("GET /api/settings", s.handleSettingsGet)
	api.HandleFunc("POST /api/settings", s.handleSettingsSet)
	api.HandleFunc("POST /api/reveal", s.handleReveal)
	api.HandleFunc("POST /api/volumes/forget", s.handleVolumesForget)
	api.HandleFunc("GET /api/apps", s.handleAppsList)
	api.HandleFunc("POST /api/apps/scan", s.handleAppsScanStart)
	api.HandleFunc("GET /api/apps/scan", s.handleAppsScanGet)
	api.HandleFunc("POST /api/apps/scan/cancel", s.handleAppsScanCancel)
	api.HandleFunc("POST /api/apps/scan/dismiss", s.handleAppsScanDismiss)
	api.HandleFunc("POST /api/apps/remove", s.handleAppsRemove)
	api.HandleFunc("GET /api/memory/apps", s.handleMemoryApps)
	api.HandleFunc("POST /api/memory/quit", s.handleMemoryQuitStart)
	api.HandleFunc("GET /api/memory/quit", s.handleMemoryQuitGet)
	api.HandleFunc("POST /api/memory/quit/dismiss", s.handleMemoryQuitDismiss)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Only answer requests addressed to this machine by its loopback
		// name. This stops other websites from reaching the app through a
		// DNS name that they point at 127.0.0.1.
		if !loopbackHost(r.Host) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")

		if r.URL.Path == "/" {
			if t := r.URL.Query().Get("token"); t != "" {
				if !s.validToken(t) {
					http.Error(w, "This address is no longer valid. Open the address shown where G-Care was started.", http.StatusForbidden)
					return
				}
				http.SetCookie(w, &http.Cookie{Name: cookieName, Value: t, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
				http.Redirect(w, r, "/", http.StatusSeeOther)
				return
			}
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			c, err := r.Cookie(cookieName)
			if err != nil || !s.validToken(c.Value) {
				writeErr(w, http.StatusUnauthorized, "Session expired. Open the address shown where G-Care was started.")
				return
			}
			if r.Method != http.MethodGet {
				// State-changing calls must come from the app's own page.
				if o := r.Header.Get("Origin"); o != "" && o != "http://"+r.Host {
					writeErr(w, http.StatusForbidden, "forbidden")
					return
				}
				if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
					writeErr(w, http.StatusUnsupportedMediaType, "application/json required")
					return
				}
			}
			w.Header().Set("Cache-Control", "no-store")
			api.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'")
		p := r.URL.Path
		if p == "/" {
			p = "/index.html"
		}
		if page, ok := pages[p]; ok && r.Method == http.MethodGet {
			s.servePage(w, page)
			return
		}
		files.ServeHTTP(w, r)
	})
}

// randomHex returns n random bytes as hex.
func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func (s *Server) validToken(t string) bool {
	return subtle.ConstantTimeCompare([]byte(t), []byte(s.token)) == 1
}

func loopbackHost(hostport string) bool {
	host := hostport
	if i := strings.LastIndex(hostport, ":"); i >= 0 && !strings.HasSuffix(hostport, "]") {
		host = hostport[:i]
	}
	return host == "127.0.0.1" || host == "localhost" || host == "[::1]"
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		writeErr(w, http.StatusBadRequest, "Cannot read the request")
		return false
	}
	return true
}

func writeOK(w http.ResponseWriter) {
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// scanRunning and applyRunning say whether work is in flight. Caller
// holds s.mu.
func (s *Server) scanRunning() bool {
	return s.scan != nil && s.scan.Status() == clean.StatusScanning
}

func (s *Server) applyRunning() bool {
	return s.apply != nil && s.apply.Status() == clean.StatusApplying
}
