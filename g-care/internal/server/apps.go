package server

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"gcare/internal/apps"
	"gcare/internal/clean"
)

// The Apps screen: list the installed apps, find one app's files, and
// move the app and its files to the Trash through the Clean engine.
//
//	GET  /api/apps                 {apps:[App...], scannedAt}; cached appListTTL, ?refresh=1 lists again
//	POST /api/apps/scan {path}     {app, scan:ScanSnapshot, adminOnly:[path...]} for a listed app
//	GET  /api/apps/scan            the current app scan, or {status:"idle"}
//	POST /api/apps/scan/cancel     {ok:true}: the scan is synchronous, so there is nothing to cancel
//	POST /api/apps/scan/dismiss {id}
//	POST /api/apps/remove {scanId, items}  starts the removal: an ordinary apply,
//	     polled with GET /api/clean and dismissed with POST /api/clean/dismiss,
//	     so the web reuses its cleanup progress code. One apply at a time,
//	     whether a cleanup or a removal (409).
//
// The removal's safety lives in clean.StartApply: the snapshot is the
// one apps.Prepare built for this app, and only its own item ids are
// accepted.

// appListTTL is how long GET /api/apps reuses its last listing.
const appListTTL = 60 * time.Second

// appScan is the current app scan: the app as listed, the snapshot
// apps.Prepare built for it, and the system-wide files that would need
// an administrator (never touched: shown as a count).
type appScan struct {
	App       apps.App           `json:"app"`
	Scan      clean.ScanSnapshot `json:"scan"`
	AdminOnly []string           `json:"adminOnly"`
}

// appDirsFromEnv reads GCARE_APP_DIRS (colon-separated folders to list
// instead of /Applications and ~/Applications), for the Linux
// development engine and CI; "" means the defaults.
func appDirsFromEnv() []string {
	v := os.Getenv("GCARE_APP_DIRS")
	if v == "" {
		return nil
	}
	var dirs []string
	for _, d := range strings.Split(v, string(os.PathListSeparator)) {
		if d = strings.TrimSpace(d); d != "" {
			dirs = append(dirs, filepath.Clean(d))
		}
	}
	return dirs
}

// appOptions are the apps.Options this engine lists with.
func (s *Server) appOptions() apps.Options {
	return apps.Options{Home: s.home, Dirs: s.appDirs, SelfBundleID: s.appSelf, Running: s.appRunning, Now: s.now}
}

// runningProcesses is the process list for the running check.
func (s *Server) runningProcesses() []string {
	if s.appRunning != nil {
		return s.appRunning()
	}
	return apps.RunningProcesses()
}

// listApps returns the apps, listing them again when the last listing
// is older than appListTTL or refresh asks for it. Listing measures
// every bundle, so it is serialised and done outside s.mu.
func (s *Server) listApps(refresh bool) ([]apps.App, time.Time, error) {
	s.appsMu.Lock()
	defer s.appsMu.Unlock()
	now := s.now()
	if !refresh && s.appList != nil && now.Sub(s.appListAt) < appListTTL && !now.Before(s.appListAt) {
		return s.appList, s.appListAt, nil
	}
	list, err := apps.List(s.appOptions())
	if err != nil {
		return nil, time.Time{}, err
	}
	s.appList, s.appListAt = list, now
	return list, now, nil
}

func (s *Server) handleAppsList(w http.ResponseWriter, r *http.Request) {
	refresh := r.URL.Query().Get("refresh") == "1"
	list, at, err := s.listApps(refresh)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "Cannot list the apps: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"apps": list, "scannedAt": at})
}

// refreshRunning checks the process list again for one app: the listing
// may be up to appListTTL old, and "running" is the one reason that
// changes by itself.
func (s *Server) refreshRunning(a apps.App) apps.App {
	running := apps.IsRunning(s.runningProcesses(), a.Path)
	switch {
	case a.Reason == apps.ReasonRunning && !running:
		a.Reason, a.Removable = "", true
	case a.Reason == "" && running:
		a.Reason, a.Removable = apps.ReasonRunning, false
	}
	return a
}

// handleAppsScanStart finds the files of one listed app and keeps the
// snapshot apps.Prepare builds as the current app scan. The app must be
// in the listing (by path), so the engine never looks at a path the user
// did not see. An app that may not be removed answers 403 with its
// reason id, except one without a bundle id: its name-only matches are
// still shown (200, every item unselected, App.Removable false), and
// handleAppsRemove refuses the removal. The files are found
// synchronously (the Library folders are small), so the response
// carries the finished scan.
func (s *Server) handleAppsScanStart(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	list, _, err := s.listApps(false)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "Cannot list the apps: "+err.Error())
		return
	}
	var app apps.App
	found := false
	for _, a := range list {
		if a.Path == req.Path {
			app, found = a, true
			break
		}
	}
	if !found {
		writeErr(w, http.StatusBadRequest, "The app is not in the list. Refresh the list.")
		return
	}
	s.mu.Lock()
	if s.closing {
		s.mu.Unlock()
		writeErr(w, http.StatusConflict, "G-Care is quitting")
		return
	}
	if s.appScanning {
		s.mu.Unlock()
		writeErr(w, http.StatusConflict, "An app scan is already running")
		return
	}
	if s.applyRunning() {
		s.mu.Unlock()
		writeErr(w, http.StatusConflict, "A cleanup is still running")
		return
	}
	s.appScanning = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.appScanning = false
		s.mu.Unlock()
	}()

	app = s.refreshRunning(app)
	files, adminOnly, err := apps.Related(s.home, app)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "Cannot look for the app's files: "+err.Error())
		return
	}
	snap, err := apps.Prepare(s.home, app, files)
	if err != nil {
		var nr *apps.NotRemovableError
		if !errors.As(err, &nr) {
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		if nr.Reason != apps.ReasonNoID {
			writeJSON(w, http.StatusForbidden, map[string]any{"error": "The app cannot be removed", "reason": nr.Reason, "app": app})
			return
		}
		// No bundle id: the files found by name are shown, none selected;
		// the app stays not removable and /api/apps/remove refuses it.
		if snap, err = apps.Listing(s.home, app, files); err != nil {
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	if adminOnly == nil {
		adminOnly = []string{}
	}
	sc := &appScan{App: app, Scan: snap, AdminOnly: adminOnly}
	s.mu.Lock()
	defer s.mu.Unlock()
	// Checked again under the lock: a removal of the previous app scan may
	// have started while the files were being found, and the running
	// apply must stay the current scan's (dismiss and the web rely on it).
	if s.applyRunning() {
		writeErr(w, http.StatusConflict, "A cleanup or a removal is already running")
		return
	}
	s.appScan = sc
	writeJSON(w, http.StatusOK, sc)
}

func (s *Server) handleAppsScanGet(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	sc := s.appScan
	s.mu.Unlock()
	if sc == nil {
		writeJSON(w, http.StatusOK, map[string]string{"status": "idle"})
		return
	}
	writeJSON(w, http.StatusOK, sc)
}

// handleAppsScanCancel completes the scan job pattern (start, poll,
// cancel, dismiss) for the app scan. The files are found before the
// start request answers, so there is never a scan to cancel: the
// response is {ok:true}.
func (s *Server) handleAppsScanCancel(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID string `json:"id"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	writeOK(w)
}

// handleAppsScanDismiss forgets the current app scan. A removal made
// from it must be finished, since it refers to the scan's items.
func (s *Server) handleAppsScanDismiss(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID string `json:"id"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if req.ID != "" && (s.appScan == nil || s.appScan.Scan.ID != req.ID) {
		writeOK(w) // already gone
		return
	}
	if s.applyRunning() && s.appScan != nil && s.apply.Snapshot().ScanID == s.appScan.Scan.ID {
		writeErr(w, http.StatusConflict, "The removal is still running")
		return
	}
	s.appScan = nil
	writeOK(w)
}

// handleAppsRemove moves the chosen items of the current app scan to
// the Trash: a clean.Apply like a cleanup's, in the same slot, polled
// through GET /api/clean. Never permanent. The running check is made
// again here: an app opened since the scan is refused (409, reason
// "running"); an app that may not be removed is refused (403, reason).
func (s *Server) handleAppsRemove(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ScanID string   `json:"scanId"`
		Items  []string `json:"items"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closing {
		writeErr(w, http.StatusConflict, "G-Care is quitting")
		return
	}
	if s.applyRunning() {
		writeErr(w, http.StatusConflict, "A cleanup or a removal is already running")
		return
	}
	if s.trashBusy {
		writeErr(w, http.StatusConflict, "The Trash is being emptied")
		return
	}
	if s.appScan == nil || s.appScan.Scan.ID != req.ScanID {
		writeErr(w, http.StatusBadRequest, "The app scan is no longer current. Choose the app again.")
		return
	}
	app := s.appScan.App
	if !app.Removable || app.Reason != "" {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "The app cannot be removed", "reason": app.Reason})
		return
	}
	if apps.IsRunning(s.runningProcesses(), app.Path) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "The app is open. Quit it first.", "reason": apps.ReasonRunning})
		return
	}
	ap, err := clean.StartApply(context.Background(), s.appScan.Scan, req.Items, clean.ApplyOptions{
		Log:         s.log,
		Now:         s.now,
		FinderTrash: s.finderTrash,
	})
	if err != nil {
		code := http.StatusInternalServerError
		if errors.Is(err, clean.ErrUnknownItem) || errors.Is(err, clean.ErrProtected) || errors.Is(err, clean.ErrNoItems) {
			code = http.StatusBadRequest
		}
		writeErr(w, code, err.Error())
		return
	}
	s.apply = ap
	writeJSON(w, http.StatusOK, ap.Snapshot())
}
