package memapps

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// fakeClock is a Clock whose timers fire only when the test advances it.
type fakeClock struct {
	mu      sync.Mutex
	t       time.Time
	waiters []waiter
}

type waiter struct {
	at time.Time
	ch chan time.Time
}

func newClock() *fakeClock {
	return &fakeClock{t: time.Date(2026, 12, 5, 10, 0, 0, 0, time.UTC)}
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *fakeClock) After(d time.Duration) <-chan time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	ch := make(chan time.Time, 1)
	c.waiters = append(c.waiters, waiter{c.t.Add(d), ch})
	return ch
}

// Advance moves the clock and fires the timers that are due.
func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
	kept := c.waiters[:0]
	for _, w := range c.waiters {
		if !w.at.After(c.t) {
			w.ch <- c.t
		} else {
			kept = append(kept, w)
		}
	}
	c.waiters = kept
}

func (c *fakeClock) pending() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.waiters)
}

// runUntilDone advances the clock a second at a time whenever the job
// waits on it, until the job is no longer waiting; it returns the final
// state and how far the clock moved.
func runUntilDone(t *testing.T, e *Engine, c *fakeClock) (QuitState, time.Duration) {
	t.Helper()
	start := c.Now()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if st := e.Quit(); st.Status != StatusWaiting {
			e.mu.Lock()
			done := e.done
			e.mu.Unlock()
			<-done
			return e.Quit(), c.Now().Sub(start)
		}
		if c.pending() > 0 {
			c.Advance(time.Second)
		} else {
			time.Sleep(time.Millisecond)
		}
	}
	t.Fatalf("the quit never finished: %+v", e.Quit())
	return QuitState{}, 0
}

const (
	chrome      = "/Applications/Google Chrome.app"
	chromeExe   = chrome + "/Contents/MacOS/Google Chrome"
	chromeFW    = chrome + "/Contents/Frameworks/Google Chrome Framework.framework/Versions/131.0.6778.86/Helpers"
	renderer    = chromeFW + "/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)"
	gpu         = chromeFW + "/Google Chrome Helper (GPU).app/Contents/MacOS/Google Chrome Helper (GPU)"
	slack       = "/Applications/Slack.app"
	finder      = "/System/Library/CoreServices/Finder.app"
	gcare       = "/Applications/G-Care.app"
	noIDApp     = "/Users/me/Applications/Tool (Beta).app"
	spotlightUI = "/System/Library/CoreServices/Spotlight.app"
)

// psText is a ps listing: Chrome with nested helper bundles, Slack and
// its helper, system apps, G-Care, an app without a bundle id, and
// processes outside any bundle.
var psText = strings.Join([]string{
	"    1  12000 /sbin/launchd",
	"  100 409600 " + chromeExe,
	"  101 819200 " + renderer,
	"  102 512000 " + renderer,
	"  103 204800 " + gpu,
	"  200 307200 " + slack + "/Contents/MacOS/Slack",
	"  201 102400 " + slack + "/Contents/Frameworks/Slack Helper (Renderer).app/Contents/MacOS/Slack Helper (Renderer)",
	"  300 153600 " + finder + "/Contents/MacOS/Finder",
	"  310  81920 /System/Library/CoreServices/Dock.app/Contents/MacOS/Dock",
	"  311  40960 /System/Library/CoreServices/SystemUIServer.app/Contents/MacOS/SystemUIServer",
	"  312  20480 " + spotlightUI + "/Contents/MacOS/Spotlight",
	"  400 122880 " + gcare + "/Contents/MacOS/G-Care",
	"  401  30720 " + gcare + "/Contents/Resources/gcare-engine",
	"  500  51200 " + noIDApp + "/Contents/MacOS/Tool",
	"  600 999999 /usr/libexec/syspolicyd",
	"  601 888888 /opt/homebrew/bin/node",
	"  602 777777 WindowServer",
	"  603 666666 /Users/me/dev/thing.app.backup/run", // ".app.backup" is no bundle
	"  604 555555 /Applications/../etc/Trick.app/Contents/MacOS/x",
	"garbage line",
	"",
}, "\n")

var infos = map[string][2]string{
	chrome:                                  {"Google Chrome", "com.google.Chrome"},
	slack:                                   {"Slack", "com.tinyspeck.slackmacgap"},
	finder:                                  {"Finder", "com.apple.finder"},
	gcare:                                   {"G-Care", "app.gcare.desktop"},
	noIDApp:                                 {"", ""},
	spotlightUI:                             {"Spotlight", "com.apple.Spotlight"},
	"/System/Library/CoreServices/Dock.app": {"Dock", "com.apple.dock"},
	"/System/Library/CoreServices/SystemUIServer.app": {"SystemUIServer", "com.apple.systemuiserver"},
}

func fakeInfo(bundle string) (string, string) {
	i, ok := infos[bundle]
	if !ok {
		return "", ""
	}
	return i[0], i[1]
}

func TestParsePS(t *testing.T) {
	procs := ParsePS("  101 819200 " + renderer + "  \n\t7\t1\t/a b/c\nx y z\n 8 notanumber /x\n")
	want := []Proc{{101, 819200 * 1024, renderer}, {7, 1024, "/a b/c"}}
	if !reflect.DeepEqual(procs, want) {
		t.Fatalf("ParsePS = %+v", procs)
	}
}

func TestBundleOf(t *testing.T) {
	for comm, want := range map[string]string{
		chromeExe: chrome,
		renderer:  chrome, // the outermost bundle, not the helper's
		gpu:       chrome,
		"/Applications/Adobe Photoshop 2026/Adobe Photoshop 2026.app/Contents/MacOS/Adobe Photoshop 2026": "/Applications/Adobe Photoshop 2026/Adobe Photoshop 2026.app",
		"/Applications/Utilities/(Old) Tool (x86).app/Contents/MacOS/Tool":                                "/Applications/Utilities/(Old) Tool (x86).app",
		"/private/var/folders/ab/T/AppTranslocation/1234/d/Foo.app/Contents/MacOS/Foo":                    "/private/var/folders/ab/T/AppTranslocation/1234/d/Foo.app",
		"/usr/libexec/syspolicyd":                       "",
		"WindowServer":                                  "",
		"/Applications/Foo.app":                         "", // the bundle itself is no executable in it
		"/Users/me/thing.app.backup/run":                "",
		"/Applications/.app/Contents/MacOS/x":           "", // ".app" alone is no name
		"/Applications/../etc/Trick.app/Contents/MacOS": "",
		"/Applications//Foo.app/Contents/MacOS/Foo":     "",
		"": "",
	} {
		got, ok := BundleOf(comm)
		if got != want || ok != (want != "") {
			t.Errorf("BundleOf(%q) = %q %v, want %q", comm, got, ok, want)
		}
	}
}

func TestGroupRanksAndRules(t *testing.T) {
	list := Group(ParsePS(psText), fakeInfo, "")
	if list != nil && len(list) == 0 {
		t.Fatal("nothing grouped")
	}
	// Ranked by bytes; processes outside bundles are gone.
	var got []string
	for _, a := range list {
		got = append(got, a.Name)
	}
	want := []string{"Google Chrome", "Slack", "Finder", "G-Care", "Dock", "Tool (Beta)", "SystemUIServer", "Spotlight"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("order %v, want %v", got, want)
	}
	byName := map[string]App{}
	for _, a := range list {
		byName[a.Name] = a
	}
	c := byName["Google Chrome"]
	if c.Path != chrome || c.ID != "com.google.Chrome" || c.Procs != 4 || c.Bytes != (409600+819200+512000+204800)*1024 ||
		!reflect.DeepEqual(c.PIDs, []int{100, 101, 102, 103}) || !c.Quittable || c.Reason != "" || !c.main {
		t.Errorf("Chrome %+v", c)
	}
	if s := byName["Slack"]; s.Procs != 2 || !s.Quittable {
		t.Errorf("Slack %+v", s)
	}
	for _, name := range []string{"Finder", "Dock", "SystemUIServer", "Spotlight"} {
		if a := byName[name]; a.Quittable || a.Reason != ReasonSystem {
			t.Errorf("%s: %+v, want system", name, a)
		}
	}
	if g := byName["G-Care"]; g.Quittable || g.Reason != ReasonSelf || g.Procs != 2 {
		t.Errorf("G-Care %+v, want self with its engine counted", g)
	}
	if n := byName["Tool (Beta)"]; n.Quittable || n.Reason != ReasonNoID || n.Path != noIDApp {
		t.Errorf("no id %+v (named after its folder)", n)
	}
	// JSON leaves out the pids.
	raw, _ := json.Marshal(c)
	if strings.Contains(string(raw), "PID") || strings.Contains(string(raw), "100") && strings.Contains(string(raw), "pids") {
		t.Errorf("json %s", raw)
	}
	if !strings.Contains(string(raw), `"procs":4`) || !strings.Contains(string(raw), `"quittable":true`) || !strings.Contains(string(raw), `"reason":""`) {
		t.Errorf("json %s", raw)
	}
}

func TestReasonRules(t *testing.T) {
	for _, tc := range []struct {
		a    App
		want string
	}{
		{App{ID: "app.gcare.desktop", Path: gcare}, ReasonSelf},
		{App{ID: "APP.GCARE.DESKTOP", Path: "/x/G-Care.app"}, ReasonSelf},
		{App{ID: "com.apple.finder", Path: finder}, ReasonSystem},
		{App{ID: "", Path: finder}, ReasonSystem}, // under /System/Library whatever its plist says
		{App{ID: "com.example.agent", Path: "/System/Library/PrivateFrameworks/X.framework/Resources/Agent.app"}, ReasonSystem},
		{App{ID: "com.apple.dock"}, ReasonSystem},
		{App{ID: "com.apple.systemuiserver"}, ReasonSystem},
		{App{ID: "com.apple.controlcenter"}, ReasonSystem},
		{App{ID: "com.apple.notificationcenterui"}, ReasonSystem},
		{App{ID: "com.apple.loginwindow"}, ReasonSystem},
		{App{ID: "com.apple.WindowManager"}, ReasonSystem},
		{App{ID: "com.apple.Spotlight"}, ReasonSystem},
		{App{ID: "com.apple.Notes", Path: "/System/Applications/Notes.app"}, ""},
		{App{ID: "com.apple.Safari", Path: "/Applications/Safari.app"}, ""},
		{App{ID: "", Path: "/Applications/Tool.app"}, ReasonNoID},
		{App{ID: "com.tinyspeck.slackmacgap", Path: slack}, ""},
	} {
		if got := Reason(tc.a, "app.gcare.desktop"); got != tc.want {
			t.Errorf("Reason(%+v) = %q, want %q", tc.a, got, tc.want)
		}
	}
}

// psFake serves the ps listing and counts the calls; set replaces it.
type psFake struct {
	mu    sync.Mutex
	out   string
	err   error
	calls int
}

func (p *psFake) ps() (string, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.calls++
	return p.out, p.err
}

func (p *psFake) set(out string) {
	p.mu.Lock()
	p.out = out
	p.mu.Unlock()
}

func (p *psFake) n() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.calls
}

func manyApps(n int) string {
	var b strings.Builder
	for i := range n {
		fmt.Fprintf(&b, "%d %d /Applications/App %02d.app/Contents/MacOS/App\n", 1000+i, 1000*(i+1), i)
	}
	return b.String()
}

func TestAppsTopEightAndCache(t *testing.T) {
	clock := newClock()
	ps := &psFake{out: manyApps(12)}
	infoCalls := 0
	e, err := New(Options{PS: ps.ps, Clock: clock, Info: func(b string) (string, string) {
		infoCalls++
		return "", "com.example." + strings.TrimSuffix(filepath.Base(b), ".app")
	}})
	if err != nil {
		t.Fatal(err)
	}
	list, at, err := e.Apps()
	if err != nil || len(list) != TopN || !at.Equal(clock.Now()) {
		t.Fatalf("Apps: %d %v %v", len(list), at, err)
	}
	for i, a := range list {
		if want := fmt.Sprintf("App %02d", 11-i); a.Name != want {
			t.Errorf("place %d: %s, want %s", i+1, a.Name, want)
		}
	}
	// Many requests within CacheTTL: one ps.
	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if l, _, err := e.Apps(); err != nil || len(l) != TopN {
				t.Error("cached Apps", err)
			}
		}()
	}
	wg.Wait()
	clock.Advance(CacheTTL - time.Millisecond)
	e.Apps()
	if ps.n() != 1 {
		t.Fatalf("ps called %d times within the window, want 1", ps.n())
	}
	clock.Advance(time.Millisecond)
	e.Apps()
	if ps.n() != 2 {
		t.Fatalf("ps called %d times after the window, want 2", ps.n())
	}
	if infoCalls != 12 {
		t.Errorf("Info.plist read %d times, want once per bundle (12)", infoCalls)
	}
	if top := e.Top(3); len(top) != 3 || top[0].Name != "App 11" {
		t.Errorf("Top(3) %+v", top)
	}
	// A copy: changing what Apps returned does not change the cache.
	list, _, _ = e.Apps()
	list[0].PIDs[0] = -1
	if again, _, _ := e.Apps(); again[0].PIDs[0] == -1 {
		t.Error("Apps returned the cache itself")
	}
	ps.err = errors.New("ps failed")
	clock.Advance(CacheTTL)
	if _, _, err := e.Apps(); err == nil {
		t.Error("ps error not returned")
	}
	if e.Top(3) != nil {
		t.Error("Top on error")
	}
}

func TestQuitScriptEscapesTheID(t *testing.T) {
	got := QuitScript(`com.evil" to quit` + "\n" + `do shell script "rm -rf ~" --\`)
	want := `if application id "com.evil\" to quit` + "\n" + `do shell script \"rm -rf ~\" --\\" is running then` + "\n" +
		`tell application id "com.evil\" to quit` + "\n" + `do shell script \"rm -rf ~\" --\\" to quit` + "\n" + `end if`
	if got != want {
		t.Errorf("QuitScript:\n%s\nwant\n%s", got, want)
	}
	if s := QuitScript("com.tinyspeck.slackmacgap"); s != "if application id \"com.tinyspeck.slackmacgap\" is running then\ntell application id \"com.tinyspeck.slackmacgap\" to quit\nend if" {
		t.Errorf("plain id: %s", s)
	}
	for _, w := range []string{"kill", "SIGTERM", "do shell script"} {
		if strings.Contains(QuitScript("com.x"), w) {
			t.Errorf("the script contains %q", w)
		}
	}
}

// quitEngine is an engine over psText whose osascript is run, with a
// used-memory reading that follows the clock.
type quitRig struct {
	e       *Engine
	clock   *fakeClock
	ps      *psFake
	scripts chan string
	used    atomic.Uint64
}

func newQuitRig(t *testing.T, run func(ctx context.Context, script string) error) *quitRig {
	t.Helper()
	r := &quitRig{clock: newClock(), ps: &psFake{out: psText}, scripts: make(chan string, 10)}
	r.used.Store(12 << 30)
	e, err := New(Options{
		PS: r.ps.ps, Info: fakeInfo, Clock: r.clock,
		Run: func(ctx context.Context, script string) error {
			r.scripts <- script
			return run(ctx, script)
		},
		Used: func() (uint64, time.Time, bool) { return r.used.Load(), r.clock.Now(), true },
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(e.Close)
	r.e = e
	return r
}

// without is psText with the lines naming path dropped.
func without(path string) string {
	var keep []string
	for _, l := range strings.Split(psText, "\n") {
		if !strings.Contains(l, path) {
			keep = append(keep, l)
		}
	}
	return strings.Join(keep, "\n")
}

func TestQuitRefusals(t *testing.T) {
	r := newQuitRig(t, func(context.Context, string) error { return nil })
	if _, err := r.e.StartQuit("/Applications/Zoom.app"); !errors.Is(err, ErrNotListed) {
		t.Errorf("not listed: %v", err)
	}
	if _, err := r.e.StartQuit(""); !errors.Is(err, ErrNotListed) {
		t.Errorf("empty path: %v", err)
	}
	if _, err := r.e.StartQuit("/usr/libexec/syspolicyd"); !errors.Is(err, ErrNotListed) {
		t.Errorf("a daemon: %v", err)
	}
	for path, reason := range map[string]string{finder: ReasonSystem, gcare: ReasonSelf, noIDApp: ReasonNoID, spotlightUI: ReasonSystem} {
		_, err := r.e.StartQuit(path)
		var nq *NotQuittableError
		if !errors.As(err, &nq) || nq.Reason != reason {
			t.Errorf("%s: %v, want %s", path, err, reason)
		}
	}
	select {
	case s := <-r.scripts:
		t.Errorf("osascript ran for a refused app: %s", s)
	default:
	}
	if st := r.e.Quit(); st.Status != StatusIdle {
		t.Errorf("state after refusals %+v", st)
	}
}

func TestQuitGoneMeasuresTheMemory(t *testing.T) {
	r := newQuitRig(t, func(context.Context, string) error { return nil })
	start := r.clock.Now()
	st, err := r.e.StartQuit(slack)
	if err != nil || st.Status != StatusWaiting || st.Name != "Slack" || st.Path != slack {
		t.Fatalf("start: %+v %v", st, err)
	}
	if script := <-r.scripts; !strings.Contains(script, `tell application id "com.tinyspeck.slackmacgap" to quit`) {
		t.Errorf("script %s", script)
	}
	// A second quit while this one waits.
	if _, err := r.e.StartQuit(chrome); !errors.Is(err, ErrBusy) {
		t.Errorf("concurrent: %v", err)
	}
	if err := r.e.Dismiss(); !errors.Is(err, ErrBusy) {
		t.Errorf("dismiss while waiting: %v", err)
	}
	// A second or two later Slack is gone and the system uses 1 GB less.
	waitPending(t, r.clock)
	r.clock.Advance(time.Second)
	waitPending(t, r.clock)
	r.ps.set(without(slack))
	r.used.Store(11 << 30)
	final, _ := runUntilDone(t, r.e, r.clock)
	took := r.clock.Now().Sub(start)
	want := QuitState{Status: StatusQuit, Name: "Slack", Path: slack, FreedApp: (307200 + 102400) * 1024, FreedSystem: 1 << 30}
	if final != want {
		t.Fatalf("final %+v, want %+v", final, want)
	}
	if took < time.Second+MeasureAfter || took > 3*time.Second+MeasureAfter {
		t.Errorf("took %v: gone at 1–2 s, then the %v measurement", took, MeasureAfter)
	}
	// The list no longer has Slack (the cache was dropped).
	list, _, _ := r.e.Apps()
	for _, a := range list {
		if a.Path == slack {
			t.Error("Slack still listed")
		}
	}
	if err := r.e.Dismiss(); err != nil || r.e.Quit().Status != StatusIdle {
		t.Errorf("dismiss: %v %+v", err, r.e.Quit())
	}
}

// waitPending waits until the job waits on the clock.
func waitPending(t *testing.T, c *fakeClock) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for c.pending() == 0 {
		if time.Now().After(deadline) {
			t.Fatal("the job never waited on the clock")
		}
		time.Sleep(time.Millisecond)
	}
}

func TestQuitStillRunningAfterTheWindow(t *testing.T) {
	block := make(chan struct{})
	defer close(block)
	r := newQuitRig(t, func(ctx context.Context, _ string) error {
		// An app showing its save dialog holds the reply.
		select {
		case <-block:
		case <-ctx.Done():
		}
		return nil
	})
	if _, err := r.e.StartQuit(chrome); err != nil {
		t.Fatal(err)
	}
	final, took := runUntilDone(t, r.e, r.clock)
	if final.Status != StatusStillRunning || final.FreedApp != 0 || final.FreedSystem != 0 || final.Name != "Google Chrome" {
		t.Errorf("final %+v", final)
	}
	if took != QuitWindow {
		t.Errorf("gave up after %v, want %v", took, QuitWindow)
	}
	// Now another quit may start.
	if _, err := r.e.StartQuit(slack); err != nil {
		t.Errorf("after still-running: %v", err)
	}
}

func TestQuitOnlyHelpersLeftCountsAsQuit(t *testing.T) {
	r := newQuitRig(t, func(context.Context, string) error { return nil })
	if _, err := r.e.StartQuit(chrome); err != nil {
		t.Fatal(err)
	}
	<-r.scripts
	r.ps.set(without(chromeExe)) // the app quit; its helpers linger
	final, took := runUntilDone(t, r.e, r.clock)
	if final.Status != StatusQuit || final.FreedApp != 409600*1024 || took < QuitWindow {
		t.Errorf("final %+v after %v", final, took)
	}
}

// Only helpers of the bundle run (a nested app without its outer app,
// a login item without its main app): the quit, addressed to the app,
// is a no-op, so the helpers left at the end do not mean it quit.
func TestQuitHelpersOnlyFromTheStartIsNotQuit(t *testing.T) {
	r := newQuitRig(t, func(context.Context, string) error { return nil })
	r.ps.set(without(chromeExe))
	list, _, _ := r.e.Apps()
	if list[0].Path != chrome || list[0].main || !list[0].Quittable {
		t.Fatalf("listed %+v", list[0])
	}
	if _, err := r.e.StartQuit(chrome); err != nil {
		t.Fatal(err)
	}
	final, took := runUntilDone(t, r.e, r.clock)
	if final.Status != StatusStillRunning || final.FreedApp != 0 || final.FreedSystem != 0 || took != QuitWindow {
		t.Errorf("final %+v after %v", final, took)
	}
	// The helpers go away by themselves within the window: then it is gone.
	r.e.Dismiss()
	if _, err := r.e.StartQuit(chrome); err != nil {
		t.Fatal(err)
	}
	<-r.scripts
	<-r.scripts
	waitPending(t, r.clock)
	r.ps.set(without(chrome))
	if final, _ := runUntilDone(t, r.e, r.clock); final.Status != StatusQuit {
		t.Errorf("helpers gone: %+v", final)
	}
}

// The quit goes by bundle id; with another copy of the app running (the
// same id under another path, in any case) it could reach the copy the
// user did not choose, so it is refused before osascript runs.
func TestQuitRefusesWhenAnotherCopySharesTheID(t *testing.T) {
	const a = "/Users/me/dev/a/node_modules/electron/dist/Electron.app"
	const b = "/Users/me/dev/b/node_modules/electron/dist/Electron.app"
	r := newQuitRig(t, func(context.Context, string) error { return nil })
	r.ps.set(psText + "\n 700 204800 " + a + "/Contents/MacOS/Electron\n 701 102400 " + b + "/Contents/MacOS/Electron\n")
	infos[a] = [2]string{"Electron", "com.github.Electron"}
	infos[b] = [2]string{"Electron", "COM.GITHUB.ELECTRON "}
	t.Cleanup(func() { delete(infos, a); delete(infos, b) })
	for _, p := range []string{a, b} {
		if _, err := r.e.StartQuit(p); !errors.Is(err, ErrSameID) {
			t.Errorf("%s: %v, want ErrSameID", p, err)
		}
	}
	select {
	case s := <-r.scripts:
		t.Errorf("osascript ran: %s", s)
	default:
	}
	if st := r.e.Quit(); st.Status != StatusIdle {
		t.Errorf("state %+v", st)
	}
	if _, err := r.e.StartQuit(slack); err != nil {
		t.Errorf("an app alone of its id: %v", err)
	}
}

// Only the TopN apps GET /api/memory/apps lists may be quit.
func TestQuitOnlyTheListedTopN(t *testing.T) {
	clock := newClock()
	e, err := New(Options{PS: (&psFake{out: manyApps(10)}).ps, Clock: clock,
		Info: func(b string) (string, string) {
			return "", "com.example." + strings.TrimSuffix(filepath.Base(b), ".app")
		},
		Run: func(context.Context, string) error { return nil }})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(e.Close)
	// App 00 and App 01 are ninth and tenth: not listed.
	for _, p := range []string{"/Applications/App 00.app", "/Applications/App 01.app"} {
		if _, err := e.StartQuit(p); !errors.Is(err, ErrNotListed) {
			t.Errorf("%s: %v, want ErrNotListed", p, err)
		}
	}
	if _, err := e.StartQuit("/Applications/App 02.app"); err != nil {
		t.Errorf("eighth: %v", err)
	}
}

func TestQuitDenied(t *testing.T) {
	r := newQuitRig(t, func(context.Context, string) error {
		return errors.New("36:73: execution error: Not authorized to send Apple events to Slack. (-1743)")
	})
	if _, err := r.e.StartQuit(slack); err != nil {
		t.Fatal(err)
	}
	final, _ := runUntilDone(t, r.e, r.clock)
	if final.Status != StatusDenied || !strings.Contains(final.Error, "-1743") {
		t.Errorf("final %+v", final)
	}
}

func TestQuitUserCancelled(t *testing.T) {
	r := newQuitRig(t, func(context.Context, string) error {
		return errors.New("execution error: Slack got an error: User canceled. (-128)")
	})
	r.e.StartQuit(slack)
	if final, _ := runUntilDone(t, r.e, r.clock); final.Status != StatusStillRunning {
		t.Errorf("final %+v", final)
	}
}

func TestQuitOtherErrors(t *testing.T) {
	// An error, and the app stays: failed, with the message.
	r := newQuitRig(t, func(context.Context, string) error {
		return errors.New("execution error: Slack got an error: Some odd thing. (-10000)")
	})
	r.e.StartQuit(slack)
	final, took := runUntilDone(t, r.e, r.clock)
	if final.Status != StatusFailed || !strings.Contains(final.Error, "(-10000)") || took != QuitWindow {
		t.Errorf("final %+v after %v", final, took)
	}
	// An error while the app goes away anyway (connection invalid): quit.
	r2 := newQuitRig(t, func(context.Context, string) error {
		return errors.New("execution error: Connection is invalid. (-609)")
	})
	r2.e.StartQuit(slack)
	<-r2.scripts
	r2.ps.set(without(slack))
	if final, _ := runUntilDone(t, r2.e, r2.clock); final.Status != StatusQuit {
		t.Errorf("benign error: %+v", final)
	}
}

func TestErrorCode(t *testing.T) {
	for msg, want := range map[string]string{
		"0:43: execution error: Not authorized to send Apple events to Finder. (-1743)": "-1743",
		"execution error: User canceled. (-128)\n":                                      "-128",
		"something -1743 happened":                                                      "-1743",
		"no code":                                                                       "",
	} {
		if got := errorCode(errors.New(msg)); got != want {
			t.Errorf("errorCode(%q) = %q, want %q", msg, got, want)
		}
	}
	if errorCode(nil) != "" {
		t.Error("nil")
	}
}

func TestCloseEndsAWaitingQuit(t *testing.T) {
	r := newQuitRig(t, func(ctx context.Context, _ string) error { <-ctx.Done(); return ctx.Err() })
	r.e.StartQuit(chrome)
	waitPending(t, r.clock)
	r.e.Close()
	if st := r.e.Quit(); st.Status != StatusFailed {
		t.Errorf("after Close %+v", st)
	}
	if _, err := r.e.StartQuit(slack); err == nil {
		t.Error("a quit started after Close")
	}
}

func TestLinuxTwin(t *testing.T) {
	root := t.TempDir()
	proc := func(pid int, comm, statm string) {
		dir := filepath.Join(root, fmt.Sprint(pid))
		os.MkdirAll(dir, 0o755)
		os.WriteFile(filepath.Join(dir, "comm"), []byte(comm+"\n"), 0o644)
		os.WriteFile(filepath.Join(dir, "statm"), []byte(statm), 0o644)
	}
	proc(1, "systemd", "100 10 5 0 0 0 0")
	proc(20, "node", "100 1000 5 0 0 0 0")
	proc(21, "node", "100 500 5 0 0 0 0")
	proc(30, "kworker/0:1", "0 0 0 0 0 0 0")
	proc(40, "bad", "x")
	os.MkdirAll(filepath.Join(root, "self"), 0o755)
	e, err := New(Options{ProcRoot: root})
	if err != nil {
		t.Fatal(err)
	}
	if e.opts.PS != nil {
		t.Skip("this platform has a ps of its own")
	}
	list, _, err := e.Apps()
	if err != nil {
		t.Fatal(err)
	}
	page := uint64(os.Getpagesize())
	if len(list) != 2 || list[0].Name != "node" || list[0].Procs != 2 || list[0].Bytes != 1500*page || list[0].Path != "proc:node" ||
		list[0].Quittable || list[0].Reason != ReasonUnsupported || list[1].Name != "systemd" {
		t.Fatalf("twin %+v", list)
	}
	var nq *NotQuittableError
	if _, err := e.StartQuit("proc:node"); !errors.As(err, &nq) || nq.Reason != ReasonUnsupported {
		t.Errorf("quit on Linux: %v", err)
	}
}

func TestFixture(t *testing.T) {
	path := filepath.Join(t.TempDir(), "fx.json")
	doc := `{"memory":{"total":17179869184,"used":15032385536,"pressure":"warn"},"apps":[
	 {"name":"Google Chrome","id":"com.google.Chrome","path":"/Applications/Google Chrome.app","bytes":3435973837,"procs":34},
	 {"name":"Slack","id":"com.tinyspeck.slackmacgap","path":"/Applications/Slack.app","bytes":1181116006,"procs":6},
	 {"name":"Finder","id":"com.apple.finder","path":"/System/Library/CoreServices/Finder.app","bytes":314572800,"procs":1},
	 {"name":"G-Care","id":"app.gcare.desktop","path":"/Applications/G-Care.app","bytes":209715200,"procs":5},
	 {"name":"Tool","id":"","path":"/Applications/Tool.app","bytes":104857600},
	 {"name":"Notes","id":"com.apple.Notes","path":"/System/Applications/Notes.app","bytes":157286400,"procs":2,"quitAs":"still-running"}
	]}`
	os.WriteFile(path, []byte(doc), 0o644)
	t.Setenv(EnvFixture, path)
	clock := newClock()
	ran := false
	e, err := FromEnv(Options{Clock: clock, Run: func(context.Context, string) error { ran = true; return nil }})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(e.Close)
	if !e.Fixture() {
		t.Fatal("not in fixture mode")
	}
	list, _, _ := e.Apps()
	reasons := map[string]string{}
	for _, a := range list {
		reasons[a.Name] = a.Reason
	}
	if list[0].Name != "Google Chrome" || list[0].Procs != 34 || !reflect.DeepEqual(reasons, map[string]string{
		"Google Chrome": "", "Slack": "", "Finder": ReasonSystem, "G-Care": ReasonSelf, "Tool": ReasonNoID, "Notes": "",
	}) {
		t.Fatalf("fixture list %+v", list)
	}
	if m, ok := e.Memory(); !ok || m.Used != 15032385536 || m.Pressure != "warn" {
		t.Errorf("memory %+v %v", m, ok)
	}
	if _, err := e.StartQuit("/Applications/Slack.app"); err != nil {
		t.Fatal(err)
	}
	final, took := runUntilDone(t, e, clock)
	if final.Status != StatusQuit || final.FreedApp != 1181116006 || final.FreedSystem != 1181116006 || took != FixtureQuit || ran {
		t.Errorf("fixture quit %+v after %v (osascript ran: %v)", final, took, ran)
	}
	if m, _ := e.Memory(); m.Used != 15032385536-1181116006 {
		t.Errorf("used after %d", m.Used)
	}
	list, _, _ = e.Apps()
	if len(list) != 5 {
		t.Errorf("Slack still listed: %+v", list)
	}
	e.Dismiss()
	e.StartQuit("/System/Applications/Notes.app")
	if final, _ := runUntilDone(t, e, clock); final.Status != StatusStillRunning {
		t.Errorf("quitAs: %+v", final)
	}
	var nq *NotQuittableError
	if _, err := e.StartQuit("/System/Library/CoreServices/Finder.app"); !errors.As(err, &nq) || nq.Reason != ReasonSystem {
		t.Errorf("Finder in the fixture: %v", err)
	}

	// Bad files.
	for _, bad := range []string{`{`, `{"apps":[{"name":"","path":"/a.app"}]}`, `{"apps":[{"name":"A","path":"/a.app"},{"name":"B","path":"/a.app"}]}`, `{"apps":[{"name":"A","path":"/a.app","quitAs":"kill"}]}`} {
		os.WriteFile(path, []byte(bad), 0o644)
		if _, err := New(Options{Fixture: path}); err == nil {
			t.Errorf("accepted %s", bad)
		}
	}
	if _, err := New(Options{Fixture: filepath.Join(t.TempDir(), "missing.json")}); err == nil {
		t.Error("accepted a missing file")
	}
}
