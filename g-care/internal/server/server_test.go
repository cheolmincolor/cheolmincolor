package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"gcare/internal/clean"
	"gcare/internal/sys"
)

type client struct {
	t    *testing.T
	base string
	http *http.Client
}

func newClient(t *testing.T, base string) *client {
	jar, _ := cookiejar.New(nil)
	return &client{t: t, base: base, http: &http.Client{Jar: jar}}
}

func (c *client) do(method, path string, body any, hdr map[string]string) (int, map[string]any) {
	c.t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, c.base+path, rd)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range hdr {
		if k == "Host" {
			req.Host = v
		} else {
			req.Header.Set(k, v)
		}
	}
	res, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}

// fakeSampler returns a fixed sample.
type fakeSampler struct{ s sys.Sample }

func (f *fakeSampler) Sample() (sys.Sample, error) { return f.s, nil }

var fixedNow = time.Date(2026, 11, 30, 12, 34, 56, 0, time.UTC)

func setupHome(t *testing.T, home string) (*Server, *httptest.Server, *client) {
	t.Helper()
	sampler := &fakeSampler{s: sys.Sample{
		Disks: []sys.Disk{
			{Name: "Macintosh HD", Path: "/", Kind: sys.KindSystem, Total: 1000, Used: 910, Free: 90},
			{Name: "Backup", Path: "/Volumes/Backup", Kind: sys.KindExternal, Total: 4000, Used: 1000, Free: 3000},
		},
		Memory: sys.Memory{Total: 16000, Used: 10000, Free: 6000, Pressure: sys.PressureNormal},
		CPU:    sys.CPU{Load1: 2.5, Load5: 2, Load15: 1, Cores: 10},
		Uptime: 90 * time.Minute,
	}}
	s := newServer(t.TempDir(), sampler, home)
	s.now = func() time.Time { return fixedNow }
	ts := httptest.NewServer(s.Handler())
	t.Cleanup(func() { s.CancelRunning(); ts.Close() })
	c := newClient(t, ts.URL)
	if code, _ := c.do("GET", "/?token="+s.Token(), nil, nil); code != http.StatusOK {
		t.Fatalf("launch URL: status %d", code)
	}
	return s, ts, c
}

func setup(t *testing.T) (*Server, *httptest.Server, *client) {
	t.Helper()
	return setupHome(t, t.TempDir())
}

func TestOnlyTheLaunchedBrowserMayUseTheAPI(t *testing.T) {
	s, ts, c := setup(t)

	if code, _ := c.do("GET", "/api/status", nil, nil); code != http.StatusOK {
		t.Errorf("with session: status %d, want 200", code)
	}
	stranger := newClient(t, ts.URL)
	if code, _ := stranger.do("GET", "/api/status", nil, nil); code != http.StatusUnauthorized {
		t.Errorf("without session: status %d, want 401", code)
	}
	if code, _ := stranger.do("GET", "/?token=guess", nil, nil); code != http.StatusForbidden {
		t.Errorf("wrong token: status %d, want 403", code)
	}
	// Another website reaching us through its own host name (DNS rebinding).
	if code, _ := c.do("GET", "/api/status", nil, map[string]string{"Host": "evil.example"}); code != http.StatusForbidden {
		t.Errorf("foreign host name: status %d, want 403", code)
	}
	// Another website's page posting with the user's cookie.
	body := map[string]any{"path": s.home}
	if code, _ := c.do("POST", "/api/reveal", body, map[string]string{"Origin": "http://evil.example"}); code != http.StatusForbidden {
		t.Errorf("foreign origin: status %d, want 403", code)
	}
	// A plain HTML form cannot send JSON; refuse anything else.
	req, _ := http.NewRequest("POST", ts.URL+"/api/scan/cancel", strings.NewReader("{}"))
	req.Header.Set("Content-Type", "text/plain")
	req.AddCookie(&http.Cookie{Name: cookieName, Value: s.Token()})
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusUnsupportedMediaType {
		t.Errorf("non-JSON post: status %d, want 415", res.StatusCode)
	}
	// The page itself is served.
	res, err = c.http.Get(ts.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	page, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || !strings.Contains(string(page), "G-Care") {
		t.Errorf("page: %d %q", res.StatusCode, page)
	}
}

func TestLoopbackHost(t *testing.T) {
	for host, want := range map[string]bool{
		"127.0.0.1:47810": true, "localhost:47810": true, "[::1]:47810": true, "127.0.0.1": true,
		"evil.example:47810": false, "127.0.0.1.evil.example:47810": false, "": false, "192.168.0.10:47810": false,
	} {
		if got := loopbackHost(host); got != want {
			t.Errorf("loopbackHost(%q) = %v, want %v", host, got, want)
		}
	}
}

func TestStatusShape(t *testing.T) {
	s, _, c := setup(t)

	// Before the first reading.
	code, out := c.do("GET", "/api/status", nil, nil)
	if code != 200 {
		t.Fatalf("status: %d", code)
	}
	if h := out["health"].(map[string]any); h["level"] != "ok" || h["text"] != "Waiting for the first reading" || h["kind"] != "" || h["name"] != "" || h["pct"] != 0.0 || h["more"] != 0.0 {
		t.Errorf("health before the first tick: %v", h)
	}
	if out["lastClean"] != nil || out["fullDiskAccess"] != "unknown" || len(out["disks"].([]any)) != 0 || len(out["alerts"].([]any)) != 0 {
		t.Errorf("empty status: %v", out)
	}

	if _, err := s.monitor.Tick(); err != nil {
		t.Fatal(err)
	}
	_, out = c.do("GET", "/api/status", nil, nil)
	if out["version"] != Version || out["at"] != fixedNow.Format(time.RFC3339Nano) {
		t.Errorf("version/at: %v %v", out["version"], out["at"])
	}
	disks := out["disks"].([]any)
	if len(disks) != 2 {
		t.Fatalf("disks: %v", disks)
	}
	d0 := disks[0].(map[string]any)
	if d0["name"] != "Macintosh HD" || d0["path"] != "/" || d0["kind"] != "system" || d0["total"] != 1000.0 || d0["free"] != 90.0 || d0["used"] != 910.0 || d0["pct"] != 91.0 || d0["level"] != "bad" {
		t.Errorf("disk 0: %v", d0)
	}
	if d1 := disks[1].(map[string]any); d1["pct"] != 25.0 || d1["level"] != "ok" {
		t.Errorf("disk 1: %v", d1)
	}
	mem := out["memory"].(map[string]any)
	if mem["total"] != 16000.0 || mem["used"] != 10000.0 || mem["free"] != 6000.0 || mem["pct"] != 63.0 || mem["pressure"] != "normal" {
		t.Errorf("memory: %v", mem)
	}
	cpu := out["cpu"].(map[string]any)
	if cpu["load1"] != 2.5 || cpu["load5"] != 2.0 || cpu["load15"] != 1.0 || cpu["cores"] != 10.0 || cpu["pct"] != 25.0 {
		t.Errorf("cpu: %v", cpu)
	}
	if out["uptimeSec"] != 5400.0 {
		t.Errorf("uptimeSec: %v", out["uptimeSec"])
	}
	if h := out["health"].(map[string]any); h["level"] != "bad" || h["text"] != "Macintosh HD is 91% full" || h["kind"] != "disk" || h["name"] != "Macintosh HD" || h["pct"] != 91.0 || h["more"] != 0.0 {
		t.Errorf("health: %v", h)
	}
	alerts := out["alerts"].([]any)
	if len(alerts) != 1 {
		t.Fatalf("alerts: %v", alerts)
	}
	a := alerts[0].(map[string]any)
	if a["level"] != "bad" || a["text"] != "Macintosh HD is 91% full" || a["id"] == "" || a["since"] != fixedNow.Format(time.RFC3339Nano) ||
		a["kind"] != "disk" || a["name"] != "Macintosh HD" || a["pct"] != 91.0 {
		t.Errorf("alert: %v", a)
	}
	if out["lastClean"] != nil || out["fullDiskAccess"] != "unknown" {
		t.Errorf("lastClean/fullDiskAccess: %v %v", out["lastClean"], out["fullDiskAccess"])
	}
}

func TestCPUPct(t *testing.T) {
	for _, tc := range []struct {
		load  float64
		cores int
		want  int
	}{{2.5, 10, 25}, {0, 4, 0}, {50, 4, 100}, {1, 0, 0}, {-1, 4, 0}, {0.126, 1, 13}} {
		if got := cpuPct(tc.load, tc.cores); got != tc.want {
			t.Errorf("cpuPct(%v, %d) = %d, want %d", tc.load, tc.cores, got, tc.want)
		}
	}
}

// The pages go out with the saved Language setting on <html data-language>,
// so they paint in the right language before /api/settings has answered.
func TestPagesCarryTheLanguageSetting(t *testing.T) {
	_, ts, c := setup(t)
	page := func(path string) string {
		t.Helper()
		res, err := c.http.Get(ts.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		if res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/html") {
			t.Fatalf("%s: %d %s", path, res.StatusCode, res.Header.Get("Content-Type"))
		}
		return string(b)
	}
	for _, path := range []string{"/", "/index.html", "/tray.html"} {
		if html := page(path); !strings.Contains(html, `<html lang="en" data-language="system">`) {
			t.Errorf("%s by default: no data-language=system in %q", path, html[:120])
		}
	}
	if code, _ := c.do("POST", "/api/settings", map[string]any{"language": "ko"}, nil); code != 200 {
		t.Fatalf("set language: %d", code)
	}
	for _, path := range []string{"/", "/tray.html"} {
		if html := page(path); !strings.Contains(html, `<html lang="en" data-language="ko">`) {
			t.Errorf("%s with ko: no data-language=ko in %q", path, html[:120])
		}
	}
	// The rest of the page is served as it is embedded.
	if html := page("/"); !strings.Contains(html, "app.js") || !strings.Contains(html, "GRAY ZONE") {
		t.Error("index.html is not whole")
	}
}

func TestSettingsRoundTripAndValidation(t *testing.T) {
	s, _, c := setup(t)
	code, out := c.do("GET", "/api/settings", nil, nil)
	if code != 200 {
		t.Fatalf("first read: %d", code)
	}
	if out["diskWarn"] != 80.0 || out["diskBad"] != 90.0 || out["memoryAlerts"] != true || out["sampleSec"] != 60.0 ||
		out["menuBar"] != "disk" || out["installerDays"] != 30.0 || out["updateShown"] != "" || out["language"] != "system" {
		t.Errorf("defaults: %v", out)
	}
	perm := out["permanent"].(map[string]any)
	if len(perm) != 4 || perm["caches"] != false || perm["logs"] != false || perm["installers"] != false || perm["devcaches"] != false {
		t.Errorf("permanent defaults: %v", perm)
	}
	on := out["modulesOn"].(map[string]any)
	if len(on) != 5 || on["caches"] != true || on["logs"] != true || on["installers"] != true || on["devcaches"] != false || on["trash"] != false {
		t.Errorf("modulesOn defaults: %v", on)
	}

	// A partial update keeps the rest, and the monitor follows.
	code, out = c.do("POST", "/api/settings", map[string]any{"diskWarn": 70, "diskBad": 85, "memoryAlerts": false, "sampleSec": 15,
		"permanent": map[string]bool{"caches": true, "trash": true, "bogus": true}, "modulesOn": map[string]bool{"devcaches": true}, "menuBar": "cpu", "installerDays": 7, "updateShown": "0.2.0", "language": "ko"}, nil)
	if code != 200 {
		t.Fatalf("save: %d %v", code, out)
	}
	if th := s.monitor.Thresholds(); th != (sys.Thresholds{DiskWarn: 70, DiskBad: 85, MemoryAlerts: false}) {
		t.Errorf("thresholds not applied: %+v", th)
	}
	if out["diskWarn"] != 70.0 || out["sampleSec"] != 15.0 || out["menuBar"] != "cpu" || out["installerDays"] != 7.0 || out["updateShown"] != "0.2.0" || out["language"] != "ko" {
		t.Errorf("saved: %v", out)
	}
	perm = out["permanent"].(map[string]any)
	if perm["caches"] != true || perm["logs"] != false {
		t.Errorf("permanent after save: %v", perm)
	}
	if _, ok := perm["trash"]; ok {
		t.Error("the trash module must not have a permanent switch")
	}
	if _, ok := perm["bogus"]; ok {
		t.Error("an unknown module must not be kept")
	}
	on = out["modulesOn"].(map[string]any)
	if on["devcaches"] != true || on["caches"] != true || on["trash"] != false {
		t.Errorf("modulesOn after save: %v", on)
	}

	// A new engine (as after restarting the app) reads them back.
	again := newServer(s.configDir, &fakeSampler{}, s.home)
	if st := again.currentSettings(); st.DiskWarn != 70 || st.DiskBad != 85 || st.MemoryAlerts || st.SampleSec != 15 || st.MenuBar != "cpu" || st.InstallerDays != 7 || !st.Permanent["caches"] || !st.ModulesOn["devcaches"] || st.UpdateShown != "0.2.0" || st.Language != "ko" {
		t.Errorf("read back: %+v", st)
	}
	// Every language choice is accepted, and an empty one means "system".
	for _, lang := range []string{"en", "system", "ko", ""} {
		want := lang
		if want == "" {
			want = "system"
		}
		if code, out := c.do("POST", "/api/settings", map[string]any{"language": lang}, nil); code != 200 || out["language"] != want {
			t.Errorf("language %q: %d %v", lang, code, out)
		}
	}
	if th := again.monitor.Thresholds(); th.DiskWarn != 70 {
		t.Errorf("monitor of the new engine: %+v", th)
	}

	for name, bad := range map[string]map[string]any{
		"warn too low":       {"diskWarn": 40},
		"warn too high":      {"diskWarn": 96, "diskBad": 99},
		"bad not above":      {"diskWarn": 80, "diskBad": 80},
		"bad too high":       {"diskBad": 100},
		"sample too short":   {"sampleSec": 14},
		"sample too long":    {"sampleSec": 3601},
		"days zero":          {"installerDays": 0},
		"days too many":      {"installerDays": 366},
		"menu bar unknown":   {"menuBar": "battery"},
		"language unknown":   {"language": "fr"},
		"wrong type":         {"diskWarn": "eighty"},
		"not an object":      nil,
		"array settings":     nil,
		"warn above bad":     {"diskWarn": 90},
		"bad below the warn": {"diskBad": 60},
	} {
		var code int
		var out map[string]any
		if bad == nil {
			req, _ := http.NewRequest("POST", c.base+"/api/settings", strings.NewReader(`["not an object"]`))
			req.Header.Set("Content-Type", "application/json")
			res, err := c.http.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			res.Body.Close()
			code = res.StatusCode
		} else {
			code, out = c.do("POST", "/api/settings", bad, nil)
		}
		if code != http.StatusBadRequest {
			t.Errorf("%s: status %d %v, want 400", name, code, out)
		}
	}
	// Nothing bad was kept.
	if st := s.currentSettings(); st.DiskWarn != 70 || st.DiskBad != 85 || st.SampleSec != 15 {
		t.Errorf("settings changed by a refused request: %+v", st)
	}
}

func TestModules(t *testing.T) {
	s, _, c := setup(t)
	code, out := c.do("GET", "/api/modules", nil, nil)
	if code != 200 {
		t.Fatalf("modules: %d", code)
	}
	mods := out["modules"].([]any)
	if len(mods) != 5 {
		t.Fatalf("modules: %v", mods)
	}
	m0 := mods[0].(map[string]any)
	if m0["id"] != "caches" || m0["name"] != "App caches" || m0["defaultOn"] != true || m0["permanentAllowed"] != true || m0["permanent"] != false || m0["description"] == "" {
		t.Errorf("caches: %v", m0)
	}
	roots := m0["roots"].([]any)
	if len(roots) != 1 {
		t.Fatalf("caches roots: %v", roots)
	}
	if r := roots[0].(map[string]any); r["kind"] != "children" || r["contents"] != true || !strings.HasPrefix(r["path"].(string), s.home) {
		t.Errorf("caches root: %v", r)
	}
	if m4 := mods[4].(map[string]any); m4["id"] != "trash" || m4["permanentAllowed"] != false || m4["permanent"] != false {
		t.Errorf("trash: %v", m4)
	}
}

// fixtureHome fills a home folder with something for the caches, logs
// and installers modules, on this platform's paths.
func fixtureHome(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	old := fixedNow.Add(-10 * 24 * time.Hour)
	write := func(rel string, size int, mod time.Time) {
		p := filepath.Join(home, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, make([]byte, size), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, mod, mod); err != nil {
			t.Fatal(err)
		}
	}
	root := func(id string, i int) string {
		m, _ := clean.ModuleByID(id)
		p, err := filepath.Rel(home, m.Roots(home)[i].Path)
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	caches, logs := root(clean.ModCaches, 0), root(clean.ModLogs, 0)
	write(filepath.Join(caches, "com.example.app", "a.bin"), 1000, old)
	write(filepath.Join(caches, "com.example.app", "sub", "b.bin"), 500, old)
	write(filepath.Join(caches, "loose.cache"), 7, old)
	write(filepath.Join(logs, "app.log"), 400, old)
	write(filepath.Join("Downloads", "old.dmg"), 5000, fixedNow.Add(-40*24*time.Hour))
	write(filepath.Join("Downloads", "fresh.pkg"), 70, fixedNow.Add(-2*24*time.Hour))
	for _, d := range []string{filepath.Join(caches, "com.example.app"), filepath.Join(caches, "com.example.app", "sub")} {
		if err := os.Chtimes(filepath.Join(home, d), old, old); err != nil {
			t.Fatal(err)
		}
	}
	return home
}

func waitFor(t *testing.T, c *client, path string, done func(map[string]any) bool) map[string]any {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		code, out := c.do("GET", path, nil, nil)
		if code != 200 {
			t.Fatalf("GET %s: %d %v", path, code, out)
		}
		if done(out) {
			return out
		}
		if time.Now().After(deadline) {
			t.Fatalf("GET %s never finished: %v", path, out)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func finished(out map[string]any) bool {
	st, _ := out["status"].(string)
	return st == clean.StatusDone || st == clean.StatusFailed || st == clean.StatusCancelled
}

func items(out map[string]any) map[string]map[string]any {
	found := map[string]map[string]any{}
	for _, m := range out["modules"].([]any) {
		for _, it := range m.(map[string]any)["items"].([]any) {
			i := it.(map[string]any)
			found[i["name"].(string)] = i
		}
	}
	return found
}

func TestScanThenClean(t *testing.T) {
	home := fixtureHome(t)
	s, _, c := setupHome(t, home)

	if code, out := c.do("GET", "/api/scan", nil, nil); code != 200 || out["status"] != "idle" {
		t.Fatalf("idle scan: %d %v", code, out)
	}
	if code, out := c.do("GET", "/api/clean", nil, nil); code != 200 || out["status"] != "idle" {
		t.Fatalf("idle clean: %d %v", code, out)
	}
	// Nothing to clean before a scan.
	if code, out := c.do("POST", "/api/clean", map[string]any{"scanId": "x", "items": []string{"a"}}, nil); code != http.StatusConflict {
		t.Fatalf("clean without a scan: %d %v", code, out)
	}

	code, out := c.do("POST", "/api/scan", map[string]any{"modules": []string{}}, nil)
	if code != 200 || out["status"] != clean.StatusScanning && out["status"] != clean.StatusDone {
		t.Fatalf("start scan: %d %v", code, out)
	}
	scanID := out["id"].(string)
	out = waitFor(t, c, "/api/scan", finished)
	if out["status"] != clean.StatusDone || out["id"] != scanID || out["denied"] != false {
		t.Fatalf("scan: %v", out)
	}
	mods := out["modules"].([]any)
	if len(mods) != 3 { // the default modules: caches, logs, installers
		t.Fatalf("modules scanned: %v", mods)
	}
	if p := out["progress"].(map[string]any); p["modulesDone"] != 3.0 || p["modulesTotal"] != 3.0 || p["items"] != 4.0 {
		t.Errorf("progress: %v", p)
	}
	found := items(out)
	for _, name := range []string{"com.example.app", "loose.cache", "app.log", "old.dmg"} {
		if _, ok := found[name]; !ok {
			t.Errorf("%s not listed: %v", name, found)
		}
	}
	if _, ok := found["fresh.pkg"]; ok {
		t.Error("a fresh installer was listed")
	}
	app := found["com.example.app"]
	appID := app["id"].(string)
	if app["bytes"] != 1500.0 || app["files"] != 2.0 || app["kind"] != "dir" || app["safe"] != true || app["module"] != "caches" || app["note"] != "Contents only; the folder is kept" {
		t.Errorf("item: %v", app)
	}
	// The scan read everything: Full Disk Access is fine.
	_, st := c.do("GET", "/api/status", nil, nil)
	if st["fullDiskAccess"] != "ok" {
		t.Errorf("fullDiskAccess: %v", st["fullDiskAccess"])
	}

	// An id the scan did not list is refused as a whole.
	code, out = c.do("POST", "/api/clean", map[string]any{"scanId": scanID, "items": []string{appID, "deadbeefdeadbeef"}}, nil)
	if code != http.StatusBadRequest || !strings.Contains(out["error"].(string), clean.ErrUnknownItem.Error()) {
		t.Fatalf("unknown item: %d %v", code, out)
	}
	if code, out := c.do("POST", "/api/clean", map[string]any{"scanId": scanID, "items": []string{}}, nil); code != http.StatusBadRequest {
		t.Fatalf("no items: %d %v", code, out)
	}
	if code, out := c.do("POST", "/api/clean", map[string]any{"scanId": "other", "items": []string{appID}}, nil); code != http.StatusConflict {
		t.Fatalf("stale scan id: %d %v", code, out)
	}
	if _, err := os.Stat(filepath.Join(home, "Downloads", "old.dmg")); err != nil {
		t.Fatal("a refused request touched the disk")
	}

	code, out = c.do("POST", "/api/clean", map[string]any{"scanId": scanID, "items": []string{appID, found["old.dmg"]["id"].(string)}}, nil)
	if code != 200 {
		t.Fatalf("clean: %d %v", code, out)
	}
	applyID := out["id"].(string)
	out = waitFor(t, c, "/api/clean", finished)
	if out["status"] != clean.StatusDone || out["id"] != applyID || out["scanId"] != scanID || out["opId"] == "" {
		t.Fatalf("apply: %v", out)
	}
	sum := out["summary"].(map[string]any)
	if sum["trashed"] != 2.0 || sum["deleted"] != 0.0 || sum["failed"] != 0.0 || sum["bytes"] != 6500.0 {
		t.Errorf("summary: %v", sum)
	}
	res := out["results"].([]any)
	if len(res) != 2 || res[0].(map[string]any)["action"] != "trashed" || res[1].(map[string]any)["path"] != filepath.Join(home, "Downloads", "old.dmg") {
		t.Errorf("results: %v", res)
	}
	if p := out["progress"].(map[string]any); p["done"] != 2.0 || p["total"] != 2.0 {
		t.Errorf("progress: %v", p)
	}
	// Moved into the Trash of the fixture home, the cache folder kept.
	trash := clean.DefaultTrashDir(home)
	for _, p := range []string{filepath.Join(trash, "a.bin"), filepath.Join(trash, "sub", "b.bin"), filepath.Join(trash, "old.dmg"), app["path"].(string)} {
		if _, err := os.Lstat(p); err != nil {
			t.Errorf("after the cleanup: %v", err)
		}
	}
	if _, err := os.Lstat(filepath.Join(home, "Downloads", "old.dmg")); err == nil {
		t.Error("old.dmg is still in Downloads")
	}
	if _, err := os.Lstat(filepath.Join(home, "Downloads", "fresh.pkg")); err != nil {
		t.Error("fresh.pkg was touched")
	}

	// The history shows it and the dashboard's last cleanup follows.
	_, hist := c.do("GET", "/api/history", nil, nil)
	ops := hist["operations"].([]any)
	if len(ops) != 1 {
		t.Fatalf("history: %v", hist)
	}
	op := ops[0].(map[string]any)
	if op["id"] != out["opId"] || op["kind"] != "clean" || op["items"] != 2.0 || op["bytes"] != 6500.0 || op["trashed"] != 2.0 || len(op["details"].([]any)) != 2 {
		t.Errorf("operation: %v", op)
	}
	if m := op["modules"].([]any); len(m) != 2 || m[0] != "caches" || m[1] != "installers" {
		t.Errorf("operation modules: %v", m)
	}
	_, st = c.do("GET", "/api/status", nil, nil)
	lc, _ := st["lastClean"].(map[string]any)
	if lc == nil || lc["bytes"] != 6500.0 || lc["items"] != 2.0 || lc["at"] != fixedNow.Format(time.RFC3339Nano) {
		t.Errorf("lastClean: %v", st["lastClean"])
	}
	if _, err := os.Stat(filepath.Join(s.configDir, "operations.json")); err != nil {
		t.Error("operations.json was not written")
	}

	// Dismissing: a wrong id is a no-op, the right one clears.
	if code, _ := c.do("POST", "/api/clean/dismiss", map[string]any{"id": "nope"}, nil); code != 200 {
		t.Errorf("dismiss other: %d", code)
	}
	if _, out := c.do("GET", "/api/clean", nil, nil); out["status"] != clean.StatusDone {
		t.Errorf("dismissed by a wrong id: %v", out)
	}
	if code, _ := c.do("POST", "/api/clean/dismiss", map[string]any{"id": applyID}, nil); code != 200 {
		t.Errorf("dismiss: %d", code)
	}
	if _, out := c.do("GET", "/api/clean", nil, nil); out["status"] != "idle" {
		t.Errorf("after dismiss: %v", out)
	}
	if code, _ := c.do("POST", "/api/scan/dismiss", map[string]any{"id": scanID}, nil); code != 200 {
		t.Errorf("dismiss scan: %d", code)
	}
	if _, out := c.do("GET", "/api/scan", nil, nil); out["status"] != "idle" {
		t.Errorf("after scan dismiss: %v", out)
	}
	// With the scan gone, its ids are gone too.
	if code, _ := c.do("POST", "/api/clean", map[string]any{"scanId": scanID, "items": []string{appID}}, nil); code != http.StatusConflict {
		t.Errorf("clean after dismiss: %d", code)
	}
}

func TestPermanentDeletesWhereAllowed(t *testing.T) {
	home := fixtureHome(t)
	_, _, c := setupHome(t, home)
	if code, out := c.do("POST", "/api/settings", map[string]any{"permanent": map[string]bool{"installers": true}}, nil); code != 200 {
		t.Fatalf("settings: %d %v", code, out)
	}
	_, out := c.do("POST", "/api/scan", map[string]any{"modules": []string{"installers", "logs"}}, nil)
	scanID := out["id"].(string)
	out = waitFor(t, c, "/api/scan", finished)
	found := items(out)
	code, out := c.do("POST", "/api/clean", map[string]any{"scanId": scanID, "items": []string{found["old.dmg"]["id"].(string), found["app.log"]["id"].(string)}}, nil)
	if code != 200 {
		t.Fatalf("clean: %d %v", code, out)
	}
	out = waitFor(t, c, "/api/clean", finished)
	if sum := out["summary"].(map[string]any); sum["deleted"] != 1.0 || sum["trashed"] != 1.0 {
		t.Errorf("summary: %v", sum)
	}
	trash := clean.DefaultTrashDir(home)
	if _, err := os.Lstat(filepath.Join(trash, "old.dmg")); err == nil {
		t.Error("a permanently deleted installer landed in the Trash")
	}
	if _, err := os.Lstat(filepath.Join(trash, "app.log")); err != nil {
		t.Error("the log was not trashed")
	}
}

// slowReadDir blocks the scan until released, so the "already running"
// answers can be checked.
type slowReadDir struct {
	entered chan struct{}
	release chan struct{}
	once    bool
}

func (d *slowReadDir) read(path string) ([]fs.DirEntry, error) {
	if !d.once {
		d.once = true
		close(d.entered)
		<-d.release
	}
	return os.ReadDir(path)
}

func TestOneScanAndOneCleanupAtATime(t *testing.T) {
	home := fixtureHome(t)
	s, _, c := setupHome(t, home)
	slow := &slowReadDir{entered: make(chan struct{}), release: make(chan struct{})}
	s.readDir = slow.read

	code, out := c.do("POST", "/api/scan", map[string]any{"modules": []string{"caches"}}, nil)
	if code != 200 {
		t.Fatalf("start: %d %v", code, out)
	}
	scanID := out["id"].(string)
	<-slow.entered
	if code, out := c.do("POST", "/api/scan", map[string]any{}, nil); code != http.StatusConflict || out["error"] != "A scan is already running" {
		t.Errorf("second scan: %d %v", code, out)
	}
	if code, out := c.do("POST", "/api/clean", map[string]any{"scanId": scanID, "items": []string{"x"}}, nil); code != http.StatusConflict {
		t.Errorf("clean during the scan: %d %v", code, out)
	}
	if code, out := c.do("POST", "/api/scan/dismiss", map[string]any{"id": scanID}, nil); code != http.StatusConflict {
		t.Errorf("dismiss during the scan: %d %v", code, out)
	}
	if _, out := c.do("GET", "/api/scan", nil, nil); out["status"] != clean.StatusScanning {
		t.Errorf("running scan: %v", out)
	}
	// Cancel, then let it go: it ends as cancelled and says nothing about
	// Full Disk Access.
	if code, _ := c.do("POST", "/api/scan/cancel", map[string]any{}, nil); code != 200 {
		t.Errorf("cancel: %d", code)
	}
	close(slow.release)
	out = waitFor(t, c, "/api/scan", finished)
	if out["status"] != clean.StatusCancelled {
		t.Errorf("after cancel: %v", out)
	}
	s.scan.Wait()
	if _, st := c.do("GET", "/api/status", nil, nil); st["fullDiskAccess"] != "unknown" {
		t.Errorf("fullDiskAccess after a cancelled scan: %v", st["fullDiskAccess"])
	}
	if code, out := c.do("POST", "/api/clean", map[string]any{"scanId": scanID, "items": []string{"x"}}, nil); code != http.StatusConflict || out["error"] != "The scan has not finished" {
		t.Errorf("clean of a cancelled scan: %d %v", code, out)
	}
	// A new scan may start now.
	s.readDir = nil
	if code, out := c.do("POST", "/api/scan", map[string]any{}, nil); code != 200 {
		t.Errorf("scan after cancel: %d %v", code, out)
	}
	waitFor(t, c, "/api/scan", finished)
}

func TestDeniedFoldersSuggestFullDiskAccess(t *testing.T) {
	home := fixtureHome(t)
	s, _, c := setupHome(t, home)
	s.readDir = func(path string) ([]fs.DirEntry, error) {
		if filepath.Base(path) == "sub" {
			return nil, &fs.PathError{Op: "open", Path: path, Err: fs.ErrPermission}
		}
		return os.ReadDir(path)
	}
	c.do("POST", "/api/scan", map[string]any{"modules": []string{"caches"}}, nil)
	out := waitFor(t, c, "/api/scan", finished)
	if out["denied"] != true {
		t.Fatalf("denied: %v", out)
	}
	s.scan.Wait()
	deadline := time.Now().Add(5 * time.Second)
	for {
		_, st := c.do("GET", "/api/status", nil, nil)
		if st["fullDiskAccess"] == "missing" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("fullDiskAccess: %v", st["fullDiskAccess"])
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestEmptyTrash(t *testing.T) {
	if runtime.GOOS == "darwin" {
		t.Skip("asks the Finder on a Mac")
	}
	home := fixtureHome(t)
	_, _, c := setupHome(t, home)
	trash := clean.DefaultTrashDir(home)
	if err := os.MkdirAll(filepath.Join(trash, "dir"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(trash, "dir", "x"), make([]byte, 300), 0o644); err != nil {
		t.Fatal(err)
	}
	code, out := c.do("POST", "/api/trash/empty", map[string]any{}, nil)
	if code != 200 || out["ok"] != true || out["bytes"] != 300.0 || out["opId"] == "" {
		t.Fatalf("empty: %d %v", code, out)
	}
	if entries, _ := os.ReadDir(trash); len(entries) != 0 {
		t.Errorf("the Trash is not empty: %v", entries)
	}
	_, hist := c.do("GET", "/api/history", nil, nil)
	ops := hist["operations"].([]any)
	if len(ops) != 1 {
		t.Fatalf("history: %v", hist)
	}
	op := ops[0].(map[string]any)
	if op["kind"] != "empty-trash" || op["bytes"] != 300.0 || op["deleted"] != 1.0 || op["items"] != 1.0 || op["id"] != out["opId"] {
		t.Errorf("operation: %v", op)
	}
	_, st := c.do("GET", "/api/status", nil, nil)
	if lc, _ := st["lastClean"].(map[string]any); lc == nil || lc["bytes"] != 300.0 {
		t.Errorf("lastClean: %v", st["lastClean"])
	}
}

func TestReveal(t *testing.T) {
	home := fixtureHome(t)
	s, _, c := setupHome(t, home)
	var shown []string
	s.reveal = func(p string) error {
		shown = append(shown, p)
		return nil
	}
	inside := filepath.Join(home, "Downloads", "old.dmg")
	if code, _ := c.do("POST", "/api/reveal", map[string]any{"path": inside}, nil); code != 200 {
		t.Errorf("inside home: %d", code)
	}
	for name, p := range map[string]string{
		"outside":  filepath.Join(t.TempDir(), "x"),
		"relative": "Downloads/old.dmg",
		"escaping": filepath.Join(home, "..", "x"),
		"unclean":  home + "//Downloads",
	} {
		if code, _ := c.do("POST", "/api/reveal", map[string]any{"path": p}, nil); code != http.StatusBadRequest {
			t.Errorf("%s: %d, want 400", name, code)
		}
	}
	if code, _ := c.do("POST", "/api/reveal", map[string]any{"path": filepath.Join(home, "missing")}, nil); code != http.StatusNotFound {
		t.Errorf("missing: %d, want 404", code)
	}
	if len(shown) != 1 || shown[0] != inside {
		t.Errorf("shown: %v", shown)
	}
	s.reveal = func(string) error { return errors.New("no") }
	if code, _ := c.do("POST", "/api/reveal", map[string]any{"path": inside}, nil); code != http.StatusInternalServerError {
		t.Errorf("failing reveal: %d", code)
	}
}

func TestRunMonitorFollowsTheSettings(t *testing.T) {
	s, _, c := setup(t)
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() { s.RunMonitor(stop); close(done) }()
	deadline := time.Now().Add(5 * time.Second)
	for {
		_, st := c.do("GET", "/api/status", nil, nil)
		if len(st["disks"].([]any)) == 2 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the monitor never ticked")
		}
		time.Sleep(10 * time.Millisecond)
	}
	close(stop)
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("RunMonitor did not stop")
	}
}
