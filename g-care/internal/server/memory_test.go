package server

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"gcare/internal/memapps"
	"gcare/internal/sys"
)

// memClock is a memapps.Clock whose timers fire when the test advances it.
type memClock struct {
	mu      sync.Mutex
	t       time.Time
	waiters []memWaiter
}

type memWaiter struct {
	at time.Time
	ch chan time.Time
}

func (c *memClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *memClock) After(d time.Duration) <-chan time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	ch := make(chan time.Time, 1)
	c.waiters = append(c.waiters, memWaiter{c.t.Add(d), ch})
	return ch
}

// tick advances a second if the job waits on the clock; it says whether it did.
func (c *memClock) tick() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.waiters) == 0 {
		return false
	}
	c.t = c.t.Add(time.Second)
	kept := c.waiters[:0]
	for _, w := range c.waiters {
		if !w.at.After(c.t) {
			w.ch <- c.t
		} else {
			kept = append(kept, w)
		}
	}
	c.waiters = kept
	return true
}

// memPS is a settable ps listing.
type memPS struct {
	mu  sync.Mutex
	out string
}

func (p *memPS) ps() (string, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.out, nil
}

func (p *memPS) set(s string) {
	p.mu.Lock()
	p.out = s
	p.mu.Unlock()
}

const (
	memChrome = "/Applications/Google Chrome.app"
	memSlack  = "/Applications/Slack.app"
	memFigma  = "/Applications/Figma.app"
	memFinder = "/System/Library/CoreServices/Finder.app"
	memSelf   = "/Applications/G-Care.app"
	memNoID   = "/Applications/Old Tool (x86).app"
	memSlack2 = "/Users/me/Downloads/Slack.app" // a second copy: the same bundle id
)

var memPSLines = []string{
	"  1  9000 /sbin/launchd",
	"100 2097152 " + memChrome + "/Contents/MacOS/Google Chrome",
	"101 1258291 " + memChrome + "/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)",
	"200 1153434 " + memSlack + "/Contents/MacOS/Slack",
	"300  943718 " + memFigma + "/Contents/MacOS/Figma",
	"400  307200 " + memFinder + "/Contents/MacOS/Finder",
	"500  204800 " + memSelf + "/Contents/MacOS/G-Care",
	"600  102400 " + memNoID + "/Contents/MacOS/Tool",
	"700 9999999 /usr/libexec/kernelmanagerd",
}

func memInfo(bundle string) (string, string) {
	switch bundle {
	case memChrome:
		return "Google Chrome", "com.google.Chrome"
	case memSlack:
		return "Slack", "com.tinyspeck.slackmacgap"
	case memSlack2:
		return "Slack", "COM.tinyspeck.slackmacgap"
	case memFigma:
		return "Figma", "com.figma.Desktop"
	case memFinder:
		return "Finder", "com.apple.finder"
	case memSelf:
		return "G-Care", "app.gcare.desktop"
	}
	return "", ""
}

func psWithout(path string) string {
	var keep []string
	for _, l := range memPSLines {
		if !strings.Contains(l, path) {
			keep = append(keep, l)
		}
	}
	return strings.Join(keep, "\n")
}

// memRig installs a memory apps engine over the fake listing.
func memRig(t *testing.T, s *Server, run func(ctx context.Context, script string) error) (*memClock, *memPS, chan string) {
	t.Helper()
	clock := &memClock{t: fixedNow}
	ps := &memPS{out: strings.Join(memPSLines, "\n")}
	scripts := make(chan string, 10)
	e, err := memapps.New(memapps.Options{
		PS: ps.ps, Info: memInfo, Clock: clock,
		Run: func(ctx context.Context, script string) error {
			scripts <- script
			return run(ctx, script)
		},
		Used: s.liveUsed,
	})
	if err != nil {
		t.Fatal(err)
	}
	s.setMemApps(e)
	return clock, ps, scripts
}

func TestMemoryRoutesGuard(t *testing.T) {
	s, ts, c := setup(t)
	memRig(t, s, func(context.Context, string) error { return nil })
	stranger := newClient(t, ts.URL)
	for _, r := range []struct{ method, path string }{
		{"GET", "/api/memory/apps"}, {"POST", "/api/memory/quit"}, {"GET", "/api/memory/quit"}, {"POST", "/api/memory/quit/dismiss"},
	} {
		var body any
		if r.method == "POST" {
			body = map[string]any{"path": memSlack}
		}
		if code, _ := stranger.do(r.method, r.path, body, nil); code != http.StatusUnauthorized {
			t.Errorf("%s %s without a session: %d", r.method, r.path, code)
		}
		if code, _ := c.do(r.method, r.path, body, map[string]string{"Host": "evil.example"}); code != http.StatusForbidden {
			t.Errorf("%s %s from a foreign host name: %d", r.method, r.path, code)
		}
		if r.method != "POST" {
			continue
		}
		if code, _ := c.do(r.method, r.path, body, map[string]string{"Origin": "http://evil.example"}); code != http.StatusForbidden {
			t.Errorf("%s %s from a foreign origin: %d", r.method, r.path, code)
		}
		req, _ := http.NewRequest("POST", ts.URL+r.path, strings.NewReader(`{"path":"`+memSlack+`"}`))
		req.Header.Set("Content-Type", "text/plain")
		req.AddCookie(&http.Cookie{Name: cookieName, Value: s.Token()})
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusUnsupportedMediaType {
			t.Errorf("%s as text/plain: %d", r.path, res.StatusCode)
		}
	}
	if st := s.memApps().Quit(); st.Status != memapps.StatusIdle {
		t.Errorf("a refused request started a quit: %+v", st)
	}
}

func keysOf(m map[string]any) []string {
	var k []string
	for key := range m {
		k = append(k, key)
	}
	sort.Strings(k)
	return k
}

func TestMemoryAppsAndQuit(t *testing.T) {
	s, _, c := setup(t)
	live := s.live.(*fakeLive)
	l := liveFixture(fixedNow.Add(time.Hour)) // stamped after any fake clock time
	live.set(l)
	clock, ps, scripts := memRig(t, s, func(context.Context, string) error { return nil })

	code, out := c.do("GET", "/api/memory/apps", nil, nil)
	if code != 200 {
		t.Fatalf("apps: %d %v", code, out)
	}
	if got := keysOf(out); !reflect.DeepEqual(got, []string{"apps", "at", "pressure", "total", "used"}) {
		t.Errorf("document keys %v", got)
	}
	if out["total"] != float64(l.Memory.Total) || out["used"] != float64(l.Memory.Used) || out["pressure"] != "normal" || out["at"] != fixedNow.Format(time.RFC3339Nano) {
		t.Errorf("header %v %v %v %v", out["total"], out["used"], out["pressure"], out["at"])
	}
	list := out["apps"].([]any)
	var names []string
	byPath := map[string]map[string]any{}
	for _, a := range list {
		m := a.(map[string]any)
		names = append(names, m["name"].(string))
		byPath[m["path"].(string)] = m
	}
	if !reflect.DeepEqual(names, []string{"Google Chrome", "Slack", "Figma", "Finder", "G-Care", "Old Tool (x86)"}) {
		t.Fatalf("names %v", names)
	}
	chrome := byPath[memChrome]
	if got := keysOf(chrome); !reflect.DeepEqual(got, []string{"bytes", "id", "name", "path", "procs", "quittable", "reason"}) {
		t.Errorf("app keys %v (no pids)", got)
	}
	if chrome["bytes"] != float64((2097152+1258291)*1024) || chrome["procs"] != 2.0 || chrome["quittable"] != true || chrome["reason"] != "" || chrome["id"] != "com.google.Chrome" {
		t.Errorf("chrome %v", chrome)
	}
	for path, reason := range map[string]string{memFinder: "system", memSelf: "self", memNoID: "noid"} {
		if a := byPath[path]; a["quittable"] != false || a["reason"] != reason {
			t.Errorf("%s: %v", path, a)
		}
	}

	// Idle before any quit; the shape is complete.
	_, out = c.do("GET", "/api/memory/quit", nil, nil)
	if got := keysOf(out); !reflect.DeepEqual(got, []string{"error", "freedApp", "freedSystem", "name", "path", "status"}) || out["status"] != "idle" {
		t.Errorf("idle %v", out)
	}
	// Refusals.
	if code, out := c.do("POST", "/api/memory/quit", map[string]any{"path": "/Applications/Zoom.app"}, nil); code != http.StatusBadRequest {
		t.Errorf("not listed: %d %v", code, out)
	}
	if code, _ := c.do("POST", "/api/memory/quit", map[string]any{"path": "/usr/libexec/kernelmanagerd"}, nil); code != http.StatusBadRequest {
		t.Errorf("a daemon: %d", code)
	}
	for path, reason := range map[string]string{memFinder: "system", memSelf: "self", memNoID: "noid"} {
		if code, out := c.do("POST", "/api/memory/quit", map[string]any{"path": path}, nil); code != http.StatusForbidden || out["reason"] != reason {
			t.Errorf("%s: %d %v", path, code, out)
		}
	}
	if code, _ := c.do("POST", "/api/memory/quit", map[string]any{"path": 7}, nil); code != http.StatusBadRequest {
		t.Errorf("bad body: %d", code)
	}

	// Quit Slack.
	code, out = c.do("POST", "/api/memory/quit", map[string]any{"path": memSlack}, nil)
	if code != 200 || out["status"] != "waiting" || out["name"] != "Slack" || out["path"] != memSlack {
		t.Fatalf("start: %d %v", code, out)
	}
	if script := <-scripts; !strings.Contains(script, `tell application id "com.tinyspeck.slackmacgap" to quit`) {
		t.Errorf("script %q", script)
	}
	if code, _ := c.do("POST", "/api/memory/quit", map[string]any{"path": memChrome}, nil); code != http.StatusConflict {
		t.Errorf("a second quit: %d", code)
	}
	if code, _ := c.do("POST", "/api/memory/quit/dismiss", map[string]any{}, nil); code != http.StatusConflict {
		t.Errorf("dismiss while waiting: %d", code)
	}
	if _, out := c.do("GET", "/api/memory/quit", nil, nil); out["status"] != "waiting" {
		t.Errorf("poll %v", out)
	}
	// Slack goes; the system's used memory falls by 1 GB.
	ps.set(psWithout(memSlack))
	l.Memory.Used -= 1 << 30
	live.set(l)
	deadline := time.Now().Add(10 * time.Second)
	for s.memApps().Quit().Status == memapps.StatusWaiting && time.Now().Before(deadline) {
		if !clock.tick() {
			time.Sleep(time.Millisecond)
		}
	}
	_, out = c.do("GET", "/api/memory/quit", nil, nil)
	if out["status"] != "quit" || out["freedApp"] != float64(1153434*1024) || out["freedSystem"] != float64(1<<30) || out["error"] != "" {
		t.Fatalf("finished %v", out)
	}
	if _, out := c.do("GET", "/api/memory/apps", nil, nil); len(out["apps"].([]any)) != 5 {
		t.Errorf("Slack still listed: %v", out["apps"])
	}
	if code, out := c.do("POST", "/api/memory/quit/dismiss", map[string]any{}, nil); code != 200 || out["ok"] != true {
		t.Errorf("dismiss: %d %v", code, out)
	}
	if _, out := c.do("GET", "/api/memory/quit", nil, nil); out["status"] != "idle" {
		t.Errorf("after dismiss %v", out)
	}
	// Quitting is refused once G-Care is quitting.
	s.mu.Lock()
	s.closing = true
	s.mu.Unlock()
	if code, _ := c.do("POST", "/api/memory/quit", map[string]any{"path": memChrome}, nil); code != http.StatusConflict {
		t.Errorf("while closing: %d", code)
	}
}

func TestMemoryQuitDenied(t *testing.T) {
	s, _, c := setup(t)
	memRig(t, s, func(context.Context, string) error {
		return errors.New("0:62: execution error: Not authorized to send Apple events to Google Chrome. (-1743)")
	})
	if code, out := c.do("POST", "/api/memory/quit", map[string]any{"path": memChrome}, nil); code != 200 {
		t.Fatalf("start: %d %v", code, out)
	}
	out := waitFor(t, c, "/api/memory/quit", func(m map[string]any) bool { return m["status"] != "waiting" })
	if out["status"] != "denied" || !strings.Contains(out["error"].(string), "-1743") || out["freedApp"] != 0.0 {
		t.Errorf("denied %v", out)
	}
}

// Two copies of an app (two paths, one bundle id): the quit, addressed
// by id, could reach the copy not chosen, so neither is asked.
func TestMemoryQuitRefusesWithAnotherCopy(t *testing.T) {
	s, _, c := setup(t)
	_, ps, scripts := memRig(t, s, func(context.Context, string) error { return nil })
	ps.set(strings.Join(append(append([]string(nil), memPSLines...), "210 51200 "+memSlack2+"/Contents/MacOS/Slack"), "\n"))
	for _, path := range []string{memSlack, memSlack2} {
		code, out := c.do("POST", "/api/memory/quit", map[string]any{"path": path}, nil)
		if code != http.StatusConflict || !strings.Contains(out["error"].(string), "Another copy") {
			t.Errorf("%s: %d %v", path, code, out)
		}
	}
	select {
	case sc := <-scripts:
		t.Errorf("osascript ran: %s", sc)
	default:
	}
	if st := s.memApps().Quit(); st.Status != memapps.StatusIdle {
		t.Errorf("a refused request started a quit: %+v", st)
	}
	// Chrome, alone of its id, may still be quit.
	if code, out := c.do("POST", "/api/memory/quit", map[string]any{"path": memChrome}, nil); code != 200 {
		t.Errorf("chrome: %d %v", code, out)
	}
}

func TestMemoryAlertCarriesApps(t *testing.T) {
	s, _, c := setup(t)
	memRig(t, s, func(context.Context, string) error { return nil })
	s.monitor = sys.NewMonitor(&fakeSampler{s: sys.Sample{Memory: sys.Memory{Total: 16 << 30, Used: 15 << 30, Pressure: sys.PressureWarn}}}, sys.DefaultThresholds, s.now)
	s.monitor.SetAppsProvider(s.topMemoryApps)
	if _, err := s.monitor.Tick(); err != nil {
		t.Fatal(err)
	}
	_, out := c.do("GET", "/api/status", nil, nil)
	alerts := out["alerts"].([]any)
	if len(alerts) != 1 {
		t.Fatalf("alerts %v", alerts)
	}
	a := alerts[0].(map[string]any)
	apps, _ := a["apps"].([]any)
	if a["kind"] != "memory" || a["text"] != "Memory pressure is high" || len(apps) != 3 {
		t.Fatalf("alert %v", a)
	}
	want := []map[string]any{
		{"name": "Google Chrome", "bytes": float64((2097152 + 1258291) * 1024)},
		{"name": "Slack", "bytes": float64(1153434 * 1024)},
		{"name": "Figma", "bytes": float64(943718 * 1024)},
	}
	for i, w := range want {
		if !reflect.DeepEqual(apps[i], any(w)) {
			t.Errorf("app %d: %v, want %v", i, apps[i], w)
		}
	}
}

func TestMemoryFixtureMode(t *testing.T) {
	path := filepath.Join(t.TempDir(), "fx.json")
	if err := os.WriteFile(path, []byte(`{"memory":{"total":17179869184,"used":15032385536,"pressure":"warn"},"apps":[
	 {"name":"Google Chrome","id":"com.google.Chrome","path":"/Applications/Google Chrome.app","bytes":3435973837,"procs":34},
	 {"name":"Slack","id":"com.tinyspeck.slackmacgap","path":"/Applications/Slack.app","bytes":1181116006,"procs":6},
	 {"name":"Figma","id":"com.figma.Desktop","path":"/Applications/Figma.app","bytes":966367641,"procs":5}]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv(memapps.EnvFixture, path)
	s, _, c := setup(t)
	if !s.memApps().Fixture() {
		t.Fatal("fixture not used")
	}
	_, out := c.do("GET", "/api/memory/apps", nil, nil)
	if out["pressure"] != "warn" || out["used"] != 15032385536.0 || len(out["apps"].([]any)) != 3 {
		t.Fatalf("fixture apps %v", out)
	}
	// The status and the memory alert follow the fixture.
	s.monitor.Tick()
	_, out = c.do("GET", "/api/status", nil, nil)
	if m := out["memory"].(map[string]any); m["pressure"] != "warn" || m["total"] != 17179869184.0 {
		t.Errorf("status memory %v", m)
	}
	// So do the live document's memory figures (fixture mode only).
	_, out = c.do("GET", "/api/live?history=0", nil, nil)
	if m := out["memory"].(map[string]any); m["pressure"] != "warn" || m["total"] != 17179869184.0 || m["used"] != 15032385536.0 || m["pct"] != 87.0 || m["free"] != 2147483648.0 {
		t.Errorf("live memory %v", m)
	}
	_, out = c.do("GET", "/api/status", nil, nil)
	var memAlert map[string]any
	for _, a := range out["alerts"].([]any) {
		if a.(map[string]any)["kind"] == "memory" {
			memAlert = a.(map[string]any)
		}
	}
	if memAlert == nil || len(memAlert["apps"].([]any)) != 3 || memAlert["apps"].([]any)[0].(map[string]any)["name"] != "Google Chrome" {
		t.Errorf("fixture alert %v", memAlert)
	}
	// A pretended quit: a second later Slack is gone.
	if code, out := c.do("POST", "/api/memory/quit", map[string]any{"path": "/Applications/Slack.app"}, nil); code != 200 || out["status"] != "waiting" {
		t.Fatalf("quit %d %v", code, out)
	}
	out = waitFor(t, c, "/api/memory/quit", func(m map[string]any) bool { return m["status"] != "waiting" })
	if out["status"] != "quit" || out["freedApp"] != 1181116006.0 || out["freedSystem"] != 1181116006.0 {
		t.Errorf("fixture quit %v", out)
	}
	_, out = c.do("GET", "/api/memory/apps", nil, nil)
	if len(out["apps"].([]any)) != 2 || out["used"] != float64(15032385536-1181116006) {
		t.Errorf("after the quit %v", out)
	}
}

func TestMemoryFixtureUnreadableFallsBack(t *testing.T) {
	t.Setenv(memapps.EnvFixture, filepath.Join(t.TempDir(), "missing.json"))
	s, _, c := setup(t)
	if s.memApps().Fixture() {
		t.Fatal("a missing fixture was used")
	}
	if code, out := c.do("GET", "/api/memory/apps", nil, nil); code != 200 {
		t.Errorf("apps without the fixture: %d %v", code, out)
	}
}
