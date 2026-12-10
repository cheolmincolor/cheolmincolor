package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gcare/internal/clean"
	"gcare/internal/sys"
)

// newTestServer serves s and closes it with the test.
func newTestServer(t *testing.T, s *Server) *httptest.Server {
	t.Helper()
	ts := httptest.NewServer(s.Handler())
	t.Cleanup(func() { s.CancelRunning(); ts.Close() })
	return ts
}

// --- settings: revision and the menu bar defaults --------------------------

func TestSettingsMigrationToRev1(t *testing.T) {
	// A v0.2 file: no "rev", only the storage item on.
	cfg := t.TempDir()
	v02 := `{"diskWarn":75,"diskBad":92,"memoryAlerts":true,"sampleSec":60,"menuBar":"disk","installerDays":30,
	"permanent":{},"modulesOn":{},"updateShown":"","language":"ko","liveSec":2,
	"menuBarItems":{"storage":true,"cpu":false,"memory":false,"network":false,"diskio":false,"battery":false}}`
	if err := os.WriteFile(filepath.Join(cfg, "settings.json"), []byte(v02), 0o644); err != nil {
		t.Fatal(err)
	}
	s := newServer(cfg, &fakeSampler{}, &fakeLive{}, t.TempDir())
	t.Cleanup(s.CancelRunning)
	st := s.currentSettings()
	if st.Rev != 1 || st.DiskWarn != 75 || st.Language != "ko" || !st.WatchNetwork {
		t.Errorf("migrated: %+v", st)
	}
	for _, k := range menuBarItemKeys {
		if !st.MenuBarItems[k] {
			t.Errorf("menu bar item %s not switched on by the migration: %v", k, st.MenuBarItems)
		}
	}
	// Saved back with rev 1.
	raw, err := os.ReadFile(filepath.Join(cfg, "settings.json"))
	if err != nil {
		t.Fatal(err)
	}
	var saved map[string]any
	if err := json.Unmarshal(raw, &saved); err != nil {
		t.Fatal(err)
	}
	if saved["rev"] != 1.0 || saved["watchNetwork"] != true || saved["menuBarItems"].(map[string]any)["battery"] != true || saved["diskWarn"] != 75.0 {
		t.Errorf("saved after migration: %s", raw)
	}

	// A rev-1 file keeps what the user switched off, and is not rewritten.
	rev1 := `{"rev":1,"diskWarn":80,"diskBad":90,"memoryAlerts":true,"sampleSec":60,"menuBar":"disk","installerDays":30,
	"language":"en","liveSec":2,"watchNetwork":false,
	"menuBarItems":{"storage":true,"cpu":false,"memory":true,"network":false,"diskio":false,"battery":false}}`
	cfg2 := t.TempDir()
	if err := os.WriteFile(filepath.Join(cfg2, "settings.json"), []byte(rev1), 0o644); err != nil {
		t.Fatal(err)
	}
	s2 := newServer(cfg2, &fakeSampler{}, &fakeLive{}, t.TempDir())
	t.Cleanup(s2.CancelRunning)
	st = s2.currentSettings()
	if st.Rev != 1 || st.MenuBarItems["cpu"] || !st.MenuBarItems["memory"] || st.MenuBarItems["battery"] || !st.MenuBarItems["storage"] || st.WatchNetwork {
		t.Errorf("rev-1 file: %+v", st)
	}
	// A v0.3 file has no menuBarGraphs/menuBarText: both default to on, and
	// that needs no revision bump or rewrite.
	if !st.MenuBarGraphs || !st.MenuBarText {
		t.Errorf("v0.3 file: menuBarGraphs %v menuBarText %v, want both true", st.MenuBarGraphs, st.MenuBarText)
	}
	if raw2, _ := os.ReadFile(filepath.Join(cfg2, "settings.json")); string(raw2) != rev1 {
		t.Error("a current file was rewritten on load")
	}
	if th := s2.monitor.Thresholds(); th.WatchNetwork {
		t.Error("watchNetwork false not passed to the monitor")
	}

	// No file at all: the defaults are at rev 1 with every item on.
	def := DefaultSettings()
	if def.Rev != 1 || !def.WatchNetwork || len(def.MenuBarItems) != len(menuBarItemKeys) || !def.MenuBarGraphs || !def.MenuBarText {
		t.Errorf("defaults: %+v", def)
	}
	for _, k := range menuBarItemKeys {
		if !def.MenuBarItems[k] {
			t.Errorf("default menu bar item %s off", k)
		}
	}
}

func TestSettingsWatchNetwork(t *testing.T) {
	s, _, c := setup(t)
	_, out := c.do("GET", "/api/settings", nil, nil)
	if out["watchNetwork"] != true || out["rev"] != 1.0 {
		t.Errorf("defaults: watchNetwork %v rev %v", out["watchNetwork"], out["rev"])
	}
	code, out := c.do("POST", "/api/settings", map[string]any{"watchNetwork": false}, nil)
	if code != 200 || out["watchNetwork"] != false || out["rev"] != 1.0 {
		t.Fatalf("set: %d %v", code, out)
	}
	if th := s.monitor.Thresholds(); th.WatchNetwork {
		t.Error("monitor not told")
	}
	if code, _ := c.do("POST", "/api/settings", map[string]any{"watchNetwork": "yes"}, nil); code != http.StatusBadRequest {
		t.Errorf("non-bool watchNetwork: %d", code)
	}
	// A client cannot push the revision back.
	if code, out := c.do("POST", "/api/settings", map[string]any{"rev": 0}, nil); code != 200 || out["rev"] != 1.0 {
		t.Errorf("rev 0: %d %v", code, out)
	}
	if st := s.currentSettings(); st.WatchNetwork {
		t.Error("refused request changed the settings")
	}
}

// --- settings: v0.4 menu bar graphs -----------------------------------------

func TestSettingsMenuBarGraphs(t *testing.T) {
	s, _, c := setup(t)
	_, out := c.do("GET", "/api/settings", nil, nil)
	if out["menuBarGraphs"] != true || out["menuBarText"] != true || out["rev"] != 1.0 {
		t.Errorf("defaults: menuBarGraphs %v menuBarText %v rev %v", out["menuBarGraphs"], out["menuBarText"], out["rev"])
	}
	// Each switches off on its own; what the request leaves out keeps its value.
	code, out := c.do("POST", "/api/settings", map[string]any{"menuBarGraphs": false}, nil)
	if code != 200 || out["menuBarGraphs"] != false || out["menuBarText"] != true {
		t.Fatalf("graphs off: %d %v", code, out)
	}
	code, out = c.do("POST", "/api/settings", map[string]any{"menuBarText": false}, nil)
	if code != 200 || out["menuBarGraphs"] != false || out["menuBarText"] != false || out["rev"] != 1.0 {
		t.Fatalf("text off: %d %v", code, out)
	}
	if st := s.currentSettings(); st.MenuBarGraphs || st.MenuBarText {
		t.Errorf("in force: %+v", st)
	}
	for _, bad := range []map[string]any{{"menuBarGraphs": "yes"}, {"menuBarText": 1}} {
		if code, _ := c.do("POST", "/api/settings", bad, nil); code != http.StatusBadRequest {
			t.Errorf("non-bool %v: %d", bad, code)
		}
	}
	// Saved and read back by a new engine, both off.
	again := newServer(s.configDir, &fakeSampler{}, &fakeLive{}, s.home)
	t.Cleanup(again.CancelRunning)
	if st := again.currentSettings(); st.MenuBarGraphs || st.MenuBarText || st.Rev != 1 {
		t.Errorf("read back: %+v", st)
	}
	raw, _ := os.ReadFile(filepath.Join(s.configDir, "settings.json"))
	if !strings.Contains(string(raw), `"menuBarGraphs": false`) || !strings.Contains(string(raw), `"menuBarText": false`) {
		t.Errorf("saved file: %s", raw)
	}
	// Back on.
	if code, out := c.do("POST", "/api/settings", map[string]any{"menuBarGraphs": true, "menuBarText": true}, nil); code != 200 || out["menuBarGraphs"] != true || out["menuBarText"] != true {
		t.Errorf("both on: %d %v", code, out)
	}
}

// --- network volumes -------------------------------------------------------

// switchSampler returns the sample set by set().
type switchSampler struct {
	mu sync.Mutex
	s  sys.Sample
}

func (f *switchSampler) Sample() (sys.Sample, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.s, nil
}

func (f *switchSampler) set(s sys.Sample) {
	f.mu.Lock()
	f.s = s
	f.mu.Unlock()
}

func TestStatusNetworkVolumesAndForget(t *testing.T) {
	local := sys.Disk{Name: "Macintosh HD", Path: "/", Kind: sys.KindSystem, Total: 1000, Used: 500, Free: 500}
	nas := sys.Disk{Name: "Media", Path: "/Volumes/Media", Kind: sys.KindNetwork, Total: 8000, Used: 7600, Free: 400, Source: "nas/Media"}
	sampler := &switchSampler{s: sys.Sample{Disks: []sys.Disk{local, nas}, Memory: sys.Memory{Total: 100, Used: 50, Free: 50, Pressure: sys.PressureNormal}}}
	cfg := t.TempDir()
	s := newServer(cfg, sampler, &fakeLive{}, t.TempDir())
	s.now = func() time.Time { return fixedNow }
	ts := newTestServer(t, s)
	c := newClient(t, ts.URL)
	if code, _ := c.do("GET", "/?token="+s.Token(), nil, nil); code != 200 {
		t.Fatal("launch")
	}

	// Mounted: connected, source, lastSeen, level from the thresholds, an alert.
	s.monitor.Tick()
	_, out := c.do("GET", "/api/status", nil, nil)
	disks := out["disks"].([]any)
	if len(disks) != 2 {
		t.Fatalf("disks: %v", disks)
	}
	d0 := disks[0].(map[string]any)
	if d0["kind"] != "system" || d0["connected"] != true || d0["level"] != "ok" {
		t.Errorf("local disk: %v", d0)
	}
	if _, ok := d0["source"]; ok {
		t.Error("a local disk must not carry source")
	}
	if _, ok := d0["lastSeen"]; ok {
		t.Error("a local disk must not carry lastSeen")
	}
	d1 := disks[1].(map[string]any)
	if d1["name"] != "Media" || d1["path"] != "/Volumes/Media" || d1["kind"] != "network" || d1["source"] != "nas/Media" || d1["connected"] != true ||
		d1["total"] != 8000.0 || d1["free"] != 400.0 || d1["used"] != 7600.0 || d1["pct"] != 95.0 || d1["level"] != "bad" || d1["lastSeen"] != fixedNow.Format(time.RFC3339Nano) {
		t.Errorf("mounted share: %v", d1)
	}
	if h := out["health"].(map[string]any); h["level"] != "bad" || h["name"] != "Media" || h["pct"] != 95.0 {
		t.Errorf("health includes the share: %v", h)
	}
	if a := out["alerts"].([]any); len(a) != 1 {
		t.Errorf("alerts: %v", a)
	}
	// Remembered on disk.
	raw, err := os.ReadFile(filepath.Join(cfg, "volumes.json"))
	if err != nil {
		t.Fatal(err)
	}
	var vols []map[string]any
	if err := json.Unmarshal(raw, &vols); err != nil {
		t.Fatal(err)
	}
	if len(vols) != 1 || vols[0]["path"] != "/Volumes/Media" || vols[0]["source"] != "nas/Media" || vols[0]["total"] != 8000.0 || vols[0]["free"] != 400.0 || vols[0]["name"] != "Media" {
		t.Errorf("volumes.json: %s", raw)
	}

	// Unmounted: still listed, disconnected, level off, no alert, last sizes.
	sampler.set(sys.Sample{Disks: []sys.Disk{local}, Memory: sys.Memory{Total: 100, Used: 50, Free: 50, Pressure: sys.PressureNormal}})
	later := fixedNow.Add(3 * 24 * time.Hour)
	s.now = func() time.Time { return later }
	s.monitor.Tick()
	_, out = c.do("GET", "/api/status", nil, nil)
	disks = out["disks"].([]any)
	if len(disks) != 2 {
		t.Fatalf("disks after unmount: %v", disks)
	}
	d1 = disks[1].(map[string]any)
	if d1["connected"] != false || d1["level"] != "off" || d1["kind"] != "network" || d1["pct"] != 95.0 || d1["total"] != 8000.0 || d1["free"] != 400.0 ||
		d1["source"] != "nas/Media" || d1["lastSeen"] != fixedNow.Format(time.RFC3339Nano) {
		t.Errorf("unmounted share: %v", d1)
	}
	if a := out["alerts"].([]any); len(a) != 0 {
		t.Errorf("a disconnected volume must not alert: %v", a)
	}
	if h := out["health"].(map[string]any); h["level"] != "ok" {
		t.Errorf("health: %v", h)
	}

	// A new engine (restart) reads volumes.json and shows it disconnected.
	again := newServer(cfg, &fakeSampler{s: sys.Sample{Disks: []sys.Disk{local}}}, &fakeLive{}, s.home)
	t.Cleanup(again.CancelRunning)
	again.now = func() time.Time { return later }
	again.monitor.Tick()
	if st := again.status(); len(st.Disks) != 2 || st.Disks[1].Connected || st.Disks[1].Level != "off" || st.Disks[1].Name != "Media" || !st.Disks[1].LastSeen.Equal(fixedNow) {
		t.Errorf("after restart: %+v", st.Disks)
	}

	// Forget: unknown is 404; known goes from the status and the file at once.
	if code, _ := c.do("POST", "/api/volumes/forget", map[string]any{"path": "/Volumes/Nope"}, nil); code != http.StatusNotFound {
		t.Errorf("forget unknown: %d", code)
	}
	if code, _ := c.do("POST", "/api/volumes/forget", map[string]any{"path": ""}, nil); code != http.StatusBadRequest {
		t.Errorf("forget empty: %d", code)
	}
	if code, out := c.do("POST", "/api/volumes/forget", map[string]any{"path": "/Volumes/Media"}, nil); code != 200 || out["ok"] != true {
		t.Errorf("forget: %d %v", code, out)
	}
	_, out = c.do("GET", "/api/status", nil, nil)
	if disks = out["disks"].([]any); len(disks) != 1 {
		t.Errorf("after forget: %v", disks)
	}
	if raw, _ := os.ReadFile(filepath.Join(cfg, "volumes.json")); strings.TrimSpace(string(raw)) != "[]" {
		t.Errorf("volumes.json after forget: %s", raw)
	}
	s.monitor.Tick()
	if _, out := c.do("GET", "/api/status", nil, nil); len(out["disks"].([]any)) != 1 {
		t.Error("the forgotten volume came back")
	}

	// Guarded like the rest.
	stranger := newClient(t, ts.URL)
	if code, _ := stranger.do("POST", "/api/volumes/forget", map[string]any{"path": "/Volumes/Media"}, nil); code != http.StatusUnauthorized {
		t.Errorf("forget without session: %d", code)
	}
	if code, _ := c.do("POST", "/api/volumes/forget", map[string]any{"path": "/Volumes/Media"}, map[string]string{"Origin": "http://evil.example"}); code != http.StatusForbidden {
		t.Errorf("forget from a foreign origin: %d", code)
	}
}

// --- apps --------------------------------------------------------------------

func xmlInfo(id, name, version string) string {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>`)
	if id != "" {
		b.WriteString("<key>CFBundleIdentifier</key><string>" + id + "</string>")
	}
	b.WriteString("<key>CFBundleName</key><string>" + name + "</string>")
	b.WriteString("<key>CFBundleShortVersionString</key><string>" + version + "</string>")
	b.WriteString("<key>CFBundleExecutable</key><string>" + name + "</string>")
	b.WriteString("</dict></plist>")
	return b.String()
}

// realDir is t.TempDir with links resolved (the engine refuses a bundle
// under a symbolic link; /tmp is one on a Mac).
func realDir(t *testing.T) string {
	t.Helper()
	d, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return d
}

// fakeApps lays out an Applications folder and a home with Library
// files for "Foo" (com.foo.app), plus an Apple app and a look-alike.
func fakeApps(t *testing.T) (appsDir, home string, paths map[string]string) {
	t.Helper()
	old := fixedNow.Add(-5 * 24 * time.Hour)
	write := func(p string, size int) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, make([]byte, size), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, old, old); err != nil {
			t.Fatal(err)
		}
	}
	appsDir = filepath.Join(realDir(t), "Applications")
	home = realDir(t)
	paths = map[string]string{}
	app := func(folder, id, name, version string, size int) {
		bundle := filepath.Join(appsDir, folder+".app")
		if id != "none" {
			if err := os.MkdirAll(filepath.Join(bundle, "Contents"), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(bundle, "Contents", "Info.plist"), []byte(xmlInfo(id, name, version)), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		write(filepath.Join(bundle, "Contents", "MacOS", name), size)
		for _, d := range []string{filepath.Join(bundle, "Contents", "MacOS"), filepath.Join(bundle, "Contents"), bundle} {
			if err := os.Chtimes(d, old, old); err != nil {
				t.Fatal(err)
			}
		}
		paths[folder] = bundle
	}
	app("Foo", "com.foo.app", "Foo", "1.2", 4000)
	app("FooBar", "com.foo.app2", "FooBar", "2.0", 100)
	app("Mail", "com.apple.mail", "Mail", "16", 100)
	app("NoPlist", "none", "NoPlist", "", 10)
	lib := filepath.Join(home, "Library")
	write(filepath.Join(lib, "Application Support", "com.foo.app", "state.db"), 300)
	write(filepath.Join(lib, "Application Support", "com.foo.app2", "state.db"), 50)
	write(filepath.Join(lib, "Caches", "Foo", "c"), 200)
	write(filepath.Join(lib, "Preferences", "com.foo.app.plist"), 10)
	write(filepath.Join(lib, "Preferences", "com.foo.app2.plist"), 10)
	for _, d := range []string{filepath.Join(lib, "Application Support", "com.foo.app"), filepath.Join(lib, "Application Support", "com.foo.app2"), filepath.Join(lib, "Caches", "Foo")} {
		if err := os.Chtimes(d, old, old); err != nil {
			t.Fatal(err)
		}
	}
	return appsDir, home, paths
}

// blockingMover holds every Trash call until released.
type blockingMover struct {
	entered chan struct{}
	release chan struct{}
	once    sync.Once
}

func (m *blockingMover) Trash(p string) (string, error) {
	m.once.Do(func() { close(m.entered) })
	<-m.release
	return "", errors.New("blocked")
}

func (m *blockingMover) Delete(string) error { return errors.New("never") }

func TestAppsListScanRemove(t *testing.T) {
	appsDir, home, paths := fakeApps(t)
	s, ts, c := setupHome(t, home)
	s.appDirs = []string{appsDir}
	var running []string
	var runMu sync.Mutex
	s.appRunning = func() []string {
		runMu.Lock()
		defer runMu.Unlock()
		return append([]string(nil), running...)
	}
	setRunning := func(lines ...string) {
		runMu.Lock()
		running = lines
		runMu.Unlock()
	}

	// Guard on the new routes.
	stranger := newClient(t, ts.URL)
	for _, r := range []struct{ method, path string }{{"GET", "/api/apps"}, {"GET", "/api/apps/scan"}, {"POST", "/api/apps/scan"}, {"POST", "/api/apps/scan/cancel"}, {"POST", "/api/apps/scan/dismiss"}, {"POST", "/api/apps/remove"}} {
		var body any
		if r.method == "POST" {
			body = map[string]any{}
		}
		if code, _ := stranger.do(r.method, r.path, body, nil); code != http.StatusUnauthorized {
			t.Errorf("%s %s without session: %d", r.method, r.path, code)
		}
		if r.method == "POST" {
			if code, _ := c.do(r.method, r.path, body, map[string]string{"Origin": "http://evil.example"}); code != http.StatusForbidden {
				t.Errorf("%s %s from a foreign origin: %d", r.method, r.path, code)
			}
		}
	}

	// The list.
	code, out := c.do("GET", "/api/apps", nil, nil)
	if code != 200 || out["scannedAt"] != fixedNow.Format(time.RFC3339Nano) {
		t.Fatalf("apps: %d %v", code, out)
	}
	list := out["apps"].([]any)
	if len(list) != 4 {
		t.Fatalf("apps: %v", list)
	}
	byName := map[string]map[string]any{}
	for _, a := range list {
		m := a.(map[string]any)
		byName[m["name"].(string)] = m
	}
	foo := byName["Foo"]
	fooBytes := float64(4000 + len(xmlInfo("com.foo.app", "Foo", "1.2"))) // the executable and the Info.plist
	if foo["path"] != paths["Foo"] || foo["id"] != "com.foo.app" || foo["version"] != "1.2" || foo["bytes"] != fooBytes || foo["store"] != false || foo["removable"] != true || foo["reason"] != "" {
		t.Errorf("Foo: %v", foo)
	}
	for _, k := range []string{"path", "name", "id", "version", "bytes", "store", "removable", "reason"} {
		if _, ok := foo[k]; !ok {
			t.Errorf("app lacks %q", k)
		}
	}
	if m := byName["Mail"]; m["removable"] != false || m["reason"] != "apple" {
		t.Errorf("Mail: %v", m)
	}
	if m := byName["NoPlist"]; m["removable"] != false || m["reason"] != "noid" || m["id"] != "" {
		t.Errorf("NoPlist: %v", m)
	}
	// Cached: a new app does not show until the cache expires or ?refresh=1.
	extra := filepath.Join(appsDir, "Late.app")
	if err := os.MkdirAll(filepath.Join(extra, "Contents", "MacOS"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(extra, "Contents", "Info.plist"), []byte(xmlInfo("com.late", "Late", "1")), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, out := c.do("GET", "/api/apps", nil, nil); len(out["apps"].([]any)) != 4 {
		t.Error("the list was not cached")
	}
	if _, out := c.do("GET", "/api/apps?refresh=1", nil, nil); len(out["apps"].([]any)) != 5 {
		t.Error("?refresh=1 did not list again")
	}
	s.now = func() time.Time { return fixedNow.Add(appListTTL + time.Second) }
	if err := os.RemoveAll(extra); err != nil {
		t.Fatal(err)
	}
	if _, out := c.do("GET", "/api/apps", nil, nil); len(out["apps"].([]any)) != 4 || out["scannedAt"] == fixedNow.Format(time.RFC3339Nano) {
		t.Errorf("after the TTL: %v", out)
	}
	s.now = func() time.Time { return fixedNow }

	// Scan: only a listed path; Apple's app and a running one are refused with a reason.
	if code, out := c.do("GET", "/api/apps/scan", nil, nil); code != 200 || out["status"] != "idle" {
		t.Errorf("idle app scan: %d %v", code, out)
	}
	if code, out := c.do("POST", "/api/apps/scan", map[string]any{"path": filepath.Join(home, "Library")}, nil); code != http.StatusBadRequest {
		t.Errorf("scan of an unlisted path: %d %v", code, out)
	}
	if code, out := c.do("POST", "/api/apps/scan", map[string]any{"path": paths["Mail"]}, nil); code != http.StatusForbidden || out["reason"] != "apple" {
		t.Errorf("scan of an Apple app: %d %v", code, out)
	}
	// An app without a bundle id: its name-only matches are listed, none
	// selected, the app not removable, and the removal is refused.
	if err := os.MkdirAll(filepath.Join(home, "Library", "Caches", "NoPlist"), 0o755); err != nil {
		t.Fatal(err)
	}
	code, out = c.do("POST", "/api/apps/scan", map[string]any{"path": paths["NoPlist"]}, nil)
	if code != 200 {
		t.Fatalf("scan of an app without an id: %d %v", code, out)
	}
	if app := out["app"].(map[string]any); app["removable"] != false || app["reason"] != "noid" {
		t.Errorf("noid app: %v", app)
	}
	noidScan := out["scan"].(map[string]any)
	noidItems := noidScan["modules"].([]any)[0].(map[string]any)["items"].([]any)
	if len(noidItems) != 2 || noidItems[0].(map[string]any)["path"] != paths["NoPlist"] || noidItems[1].(map[string]any)["path"] != filepath.Join(home, "Library", "Caches", "NoPlist") {
		t.Errorf("noid items: %v", noidItems)
	}
	var noidIDs []string
	for _, it := range noidItems {
		m := it.(map[string]any)
		noidIDs = append(noidIDs, m["id"].(string))
		if m["safe"] != false {
			t.Errorf("noid item selected by default: %v", m)
		}
	}
	if code, out := c.do("POST", "/api/apps/remove", map[string]any{"scanId": noidScan["id"], "items": noidIDs}, nil); code != http.StatusForbidden || out["reason"] != "noid" {
		t.Errorf("remove of an app without an id: %d %v", code, out)
	}
	if _, err := os.Lstat(paths["NoPlist"]); err != nil {
		t.Errorf("the noid app was touched: %v", err)
	}
	// cancel: part of the job pattern, nothing to cancel
	if code, out := c.do("POST", "/api/apps/scan/cancel", map[string]any{"id": noidScan["id"]}, nil); code != 200 || out["ok"] != true {
		t.Errorf("cancel: %d %v", code, out)
	}
	if _, out := c.do("GET", "/api/apps/scan", nil, nil); out["scan"] == nil || out["scan"].(map[string]any)["id"] != noidScan["id"] {
		t.Errorf("cancel dropped the scan: %v", out)
	}
	setRunning("  512 " + paths["Foo"] + "/Contents/MacOS/Foo")
	if code, out := c.do("POST", "/api/apps/scan", map[string]any{"path": paths["Foo"]}, nil); code != http.StatusForbidden || out["reason"] != "running" {
		t.Errorf("scan of a running app (checked again at scan time): %d %v", code, out)
	}
	setRunning()
	code, out = c.do("POST", "/api/apps/scan", map[string]any{"path": paths["Foo"]}, nil)
	if code != 200 {
		t.Fatalf("scan: %d %v", code, out)
	}
	if app := out["app"].(map[string]any); app["path"] != paths["Foo"] || app["removable"] != true {
		t.Errorf("scan app: %v", app)
	}
	if ao, ok := out["adminOnly"].([]any); !ok || len(ao) != 0 {
		t.Errorf("adminOnly: %v", out["adminOnly"])
	}
	scan := out["scan"].(map[string]any)
	scanID := scan["id"].(string)
	if scan["status"] != "done" || scan["home"] != home || scan["app"].(map[string]any)["id"] != "com.foo.app" || scan["app"].(map[string]any)["name"] != "Foo" {
		t.Errorf("scan: %v", scan)
	}
	mods := scan["modules"].([]any)
	if len(mods) != 1 || mods[0].(map[string]any)["id"] != "app" || mods[0].(map[string]any)["name"] != "Foo" {
		t.Fatalf("scan modules: %v", mods)
	}
	its := mods[0].(map[string]any)["items"].([]any)
	var itemIDs []string
	byPath := map[string]map[string]any{}
	for _, it := range its {
		m := it.(map[string]any)
		itemIDs = append(itemIDs, m["id"].(string))
		byPath[m["path"].(string)] = m
	}
	wantPaths := []string{paths["Foo"], filepath.Join(home, "Library", "Application Support", "com.foo.app"), filepath.Join(home, "Library", "Caches", "Foo"), filepath.Join(home, "Library", "Preferences", "com.foo.app.plist")}
	if len(its) != len(wantPaths) {
		t.Fatalf("items: %v", its)
	}
	for i, p := range wantPaths {
		if its[i].(map[string]any)["path"] != p {
			t.Errorf("item %d: %v, want %s", i, its[i], p)
		}
	}
	if b := byPath[paths["Foo"]]; b["note"] != "app" || b["kind"] != "dir" || b["safe"] != true || b["module"] != "app" || b["bytes"] != fooBytes {
		t.Errorf("bundle item: %v", b)
	}
	if byPath[wantPaths[1]]["note"] != "support" || byPath[wantPaths[2]]["note"] != "cache" || byPath[wantPaths[3]]["note"] != "prefs" {
		t.Errorf("categories: %v", byPath)
	}
	if code, out := c.do("GET", "/api/apps/scan", nil, nil); code != 200 || out["scan"].(map[string]any)["id"] != scanID {
		t.Errorf("get app scan: %d %v", code, out)
	}
	// The junk scan slot is separate.
	if _, out := c.do("GET", "/api/scan", nil, nil); out["status"] != "idle" {
		t.Errorf("the app scan leaked into /api/scan: %v", out)
	}
	// A cleanup cannot be started from the app scan's id.
	if code, _ := c.do("POST", "/api/clean", map[string]any{"scanId": scanID, "items": itemIDs[:1]}, nil); code != http.StatusConflict {
		t.Errorf("/api/clean with the app scan: %d", code)
	}

	// Remove: wrong scan id 400, unknown item 400 and nothing touched, running 409.
	if code, out := c.do("POST", "/api/apps/remove", map[string]any{"scanId": "nope", "items": itemIDs}, nil); code != http.StatusBadRequest {
		t.Errorf("remove with a stale scan id: %d %v", code, out)
	}
	if code, out := c.do("POST", "/api/apps/remove", map[string]any{"scanId": scanID, "items": append([]string{"deadbeefdeadbeef"}, itemIDs...)}, nil); code != http.StatusBadRequest || !strings.Contains(out["error"].(string), clean.ErrUnknownItem.Error()) {
		t.Errorf("remove with an unknown item: %d %v", code, out)
	}
	if code, _ := c.do("POST", "/api/apps/remove", map[string]any{"scanId": scanID, "items": []string{}}, nil); code != http.StatusBadRequest {
		t.Errorf("remove nothing: %d", code)
	}
	setRunning("  77 " + paths["Foo"] + "/Contents/MacOS/Foo")
	if code, out := c.do("POST", "/api/apps/remove", map[string]any{"scanId": scanID, "items": itemIDs}, nil); code != http.StatusConflict || out["reason"] != "running" {
		t.Errorf("remove while running: %d %v", code, out)
	}
	setRunning()
	for _, p := range wantPaths {
		if _, err := os.Lstat(p); err != nil {
			t.Fatalf("a refused request touched %s: %v", p, err)
		}
	}
	// While another apply runs (a cleanup or a removal): 409 for both routes.
	blk := &blockingMover{entered: make(chan struct{}), release: make(chan struct{})}
	s.mu.Lock()
	ap, err := clean.StartApply(context.Background(), s.appScan.Scan, itemIDs[:1], clean.ApplyOptions{Mover: blk, Now: s.now})
	if err != nil {
		s.mu.Unlock()
		t.Fatal(err)
	}
	s.apply = ap
	s.mu.Unlock()
	<-blk.entered
	if code, _ := c.do("POST", "/api/apps/remove", map[string]any{"scanId": scanID, "items": itemIDs}, nil); code != http.StatusConflict {
		t.Errorf("remove during an apply: %d", code)
	}
	if code, _ := c.do("POST", "/api/apps/scan/dismiss", map[string]any{"id": scanID}, nil); code != http.StatusConflict {
		t.Errorf("dismiss during its removal: %d", code)
	}
	if code, _ := c.do("POST", "/api/apps/scan", map[string]any{"path": paths["FooBar"]}, nil); code != http.StatusConflict {
		t.Errorf("app scan during an apply: %d", code)
	}
	close(blk.release)
	ap.Wait()
	if _, out := c.do("GET", "/api/clean", nil, nil); out["status"] != "done" || out["summary"].(map[string]any)["failed"] != 1.0 {
		t.Errorf("blocked apply: %v", out)
	}
	if code, _ := c.do("POST", "/api/clean/dismiss", map[string]any{"id": ap.ID()}, nil); code != 200 {
		t.Error("dismiss")
	}
	// The forged-removable path: a scan whose app says removable but the rules refuse.
	s.mu.Lock()
	s.appScan.App.Removable, s.appScan.App.Reason = false, "apple"
	s.mu.Unlock()
	if code, out := c.do("POST", "/api/apps/remove", map[string]any{"scanId": scanID, "items": itemIDs}, nil); code != http.StatusForbidden || out["reason"] != "apple" {
		t.Errorf("remove of a non-removable app: %d %v", code, out)
	}
	s.mu.Lock()
	s.appScan.App.Removable, s.appScan.App.Reason = true, ""
	s.mu.Unlock()

	// The real removal, polled through /api/clean.
	code, out = c.do("POST", "/api/apps/remove", map[string]any{"scanId": scanID, "items": itemIDs}, nil)
	if code != 200 || out["status"] != clean.StatusApplying && out["status"] != clean.StatusDone {
		t.Fatalf("remove: %d %v", code, out)
	}
	applyID := out["id"].(string)
	out = waitFor(t, c, "/api/clean", finished)
	if out["status"] != "done" || out["id"] != applyID || out["scanId"] != scanID || out["opId"] == "" {
		t.Fatalf("apply: %v", out)
	}
	sum := out["summary"].(map[string]any)
	total := fooBytes + 300 + 200 + 10
	if sum["trashed"] != 4.0 || sum["failed"] != 0.0 || sum["deleted"] != 0.0 || sum["bytes"] != total {
		t.Errorf("summary: %v", sum)
	}
	res := out["results"].([]any)
	if len(res) != 4 || res[0].(map[string]any)["path"] != paths["Foo"] || res[0].(map[string]any)["action"] != "trashed" {
		t.Errorf("results: %v", res)
	}
	trash := clean.DefaultTrashDir(home)
	for _, p := range []string{filepath.Join(trash, "Foo.app", "Contents", "MacOS", "Foo"), filepath.Join(trash, "com.foo.app", "state.db"), filepath.Join(trash, "Foo", "c"), filepath.Join(trash, "com.foo.app.plist")} {
		if _, err := os.Lstat(p); err != nil {
			t.Errorf("not in the Trash: %v", err)
		}
	}
	for _, p := range wantPaths {
		if _, err := os.Lstat(p); err == nil {
			t.Errorf("%s still there", p)
		}
	}
	// The look-alikes were not touched.
	for _, p := range []string{paths["FooBar"], paths["Mail"], filepath.Join(home, "Library", "Application Support", "com.foo.app2", "state.db"), filepath.Join(home, "Library", "Preferences", "com.foo.app2.plist")} {
		if _, err := os.Lstat(p); err != nil {
			t.Errorf("neighbour touched: %v", err)
		}
	}

	// History: kind uninstall, the app's name, the bundle id as the module.
	_, hist := c.do("GET", "/api/history", nil, nil)
	ops := hist["operations"].([]any)
	if len(ops) != 1 { // the blocked apply above was started without the log
		t.Fatalf("history: %v", hist)
	}
	op := ops[0].(map[string]any)
	if op["kind"] != "uninstall" || op["app"] != "Foo" || op["items"] != 4.0 || op["trashed"] != 4.0 || op["bytes"] != total || op["id"] != out["opId"] {
		t.Errorf("operation: %v", op)
	}
	if m := op["modules"].([]any); len(m) != 1 || m[0] != "com.foo.app" {
		t.Errorf("operation modules: %v", m)
	}
	_, st := c.do("GET", "/api/status", nil, nil)
	if lc, _ := st["lastClean"].(map[string]any); lc == nil || lc["bytes"] != total || lc["items"] != 4.0 {
		t.Errorf("lastClean: %v", st["lastClean"])
	}

	// Dismiss the apply through /api/clean/dismiss and the app scan through its own.
	if code, _ := c.do("POST", "/api/clean/dismiss", map[string]any{"id": applyID}, nil); code != 200 {
		t.Error("dismiss apply")
	}
	if code, _ := c.do("POST", "/api/apps/scan/dismiss", map[string]any{"id": "other"}, nil); code != 200 {
		t.Error("dismiss other")
	}
	if _, out := c.do("GET", "/api/apps/scan", nil, nil); out["status"] == "idle" {
		t.Error("dismissed by a wrong id")
	}
	if code, _ := c.do("POST", "/api/apps/scan/dismiss", map[string]any{"id": scanID}, nil); code != 200 {
		t.Error("dismiss")
	}
	if _, out := c.do("GET", "/api/apps/scan", nil, nil); out["status"] != "idle" {
		t.Errorf("after dismiss: %v", out)
	}
	if code, _ := c.do("POST", "/api/apps/remove", map[string]any{"scanId": scanID, "items": itemIDs}, nil); code != http.StatusBadRequest {
		t.Errorf("remove after dismiss: %d", code)
	}
	// The removed app is gone from a fresh listing.
	if _, out := c.do("GET", "/api/apps?refresh=1", nil, nil); len(out["apps"].([]any)) != 3 {
		t.Errorf("list after removal: %v", out["apps"])
	}
}

func TestAppDirsFromEnv(t *testing.T) {
	t.Setenv("GCARE_APP_DIRS", "")
	if d := appDirsFromEnv(); d != nil {
		t.Errorf("empty: %v", d)
	}
	t.Setenv("GCARE_APP_DIRS", " /tmp/a/ : :/tmp/b")
	if d := appDirsFromEnv(); len(d) != 2 || d[0] != "/tmp/a" || d[1] != "/tmp/b" {
		t.Errorf("two: %v", d)
	}
	t.Setenv("GCARE_APP_DIRS", "/nowhere/Applications")
	s := newServer(t.TempDir(), &fakeSampler{}, &fakeLive{}, t.TempDir())
	t.Cleanup(s.CancelRunning)
	list, _, err := s.listApps(false)
	if err != nil || len(list) != 0 {
		t.Errorf("missing folder: %v %v", list, err)
	}
}

// An app scan that passed its checks before a removal started must not
// replace the scan the removal belongs to: the running apply is checked
// again under the lock before the new scan is stored (409).
func TestAppScanDoesNotReplaceTheScanBeingRemoved(t *testing.T) {
	appsDir, home, paths := fakeApps(t)
	s, _, c := setupHome(t, home)
	s.appDirs = []string{appsDir}
	entered, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	var stall atomic.Bool
	s.appRunning = func() []string {
		if stall.Load() {
			once.Do(func() { close(entered) })
			<-release
		}
		return nil
	}
	code, out := c.do("POST", "/api/apps/scan", map[string]any{"path": paths["Foo"]}, nil)
	if code != 200 {
		t.Fatalf("scan: %d %v", code, out)
	}
	fooScan := out["scan"].(map[string]any)["id"].(string)
	var fooIDs []string
	for _, it := range out["scan"].(map[string]any)["modules"].([]any)[0].(map[string]any)["items"].([]any) {
		fooIDs = append(fooIDs, it.(map[string]any)["id"].(string))
	}
	// the FooBar scan stalls inside the running check, past the first lock
	stall.Store(true)
	type result struct {
		code int
		out  map[string]any
	}
	done := make(chan result, 1)
	go func() {
		code, out := c.do("POST", "/api/apps/scan", map[string]any{"path": paths["FooBar"]}, nil)
		done <- result{code, out}
	}()
	<-entered
	stall.Store(false)
	// meanwhile Foo's removal starts, held in the mover
	blk := &blockingMover{entered: make(chan struct{}), release: make(chan struct{})}
	s.mu.Lock()
	ap, err := clean.StartApply(context.Background(), s.appScan.Scan, fooIDs[:1], clean.ApplyOptions{Mover: blk, Now: s.now})
	if err != nil {
		s.mu.Unlock()
		t.Fatal(err)
	}
	s.apply = ap
	s.mu.Unlock()
	<-blk.entered
	close(release)
	r := <-done
	if r.code != http.StatusConflict {
		t.Errorf("scan finishing during the removal: %d %v", r.code, r.out)
	}
	if _, out := c.do("GET", "/api/apps/scan", nil, nil); out["scan"] == nil || out["scan"].(map[string]any)["id"] != fooScan {
		t.Errorf("the current scan changed under the removal: %v", out)
	}
	if code, _ := c.do("POST", "/api/apps/scan/dismiss", map[string]any{"id": fooScan}, nil); code != http.StatusConflict {
		t.Errorf("dismiss during the removal: %d", code)
	}
	close(blk.release)
	ap.Wait()
	// afterwards the other app can be scanned
	if code, out := c.do("POST", "/api/apps/scan", map[string]any{"path": paths["FooBar"]}, nil); code != 200 || out["app"].(map[string]any)["name"] != "FooBar" {
		t.Errorf("scan after the removal: %d %v", code, out)
	}
}
