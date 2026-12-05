// Package memapps ranks the running apps by the memory they use and
// quits one the user chose, gracefully.
//
// On a Mac the process list comes from `ps -ww -axo pid=,rss=,comm=`. Every
// process whose executable lies inside an .app bundle is added to the
// outermost bundle on its path, so an app's helper processes (renderers,
// GPU helpers, extensions, themselves small .app bundles nested in the
// app) count for the app. Processes outside any bundle (daemons,
// command-line tools) are left out. Names and bundle ids come from the
// bundle's Info.plist through internal/apps.
//
// Quitting is the ordinary quit an app gets from ⌘Q, sent through
// AppleScript (`tell application id "…" to quit`), so an app with
// unsaved documents asks the user first. Nothing is ever killed or sent
// a signal. G-Care itself, the apps macOS needs (Finder, Dock and the
// like) and apps without a bundle id are listed but cannot be quit.
//
// On Linux, where there are no bundles, the processes are summed by
// name and none can be quit; GCARE_MEMAPPS_FIXTURE replaces the list
// with one read from a file, for working on the screens without a Mac.
package memapps

import (
	"context"
	"errors"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"gcare/internal/apps"
)

// App is one running app: the outermost bundle and every process inside it.
type App struct {
	Name      string `json:"name"`
	ID        string `json:"id"`   // bundle identifier; "" when the bundle has none
	Path      string `json:"path"` // the outermost .app bundle; "proc:<name>" on Linux
	PIDs      []int  `json:"-"`    // never sent to the browser
	Bytes     uint64 `json:"bytes"`
	Procs     int    `json:"procs"`
	Quittable bool   `json:"quittable"`
	Reason    string `json:"reason"` // why not quittable: one of the Reason* ids, or ""

	main bool // a process runs from <Path>/Contents/MacOS/ (the app itself, not only helpers)
}

// Reasons an app cannot be quit: stable ids the UI translates.
const (
	ReasonSelf        = "self"        // G-Care itself
	ReasonSystem      = "system"      // an app macOS needs (Finder, Dock, …)
	ReasonNoID        = "noid"        // no bundle id: AppleScript cannot address it
	ReasonUnsupported = "unsupported" // Linux: no bundles, nothing is quit
)

// Tunables, from the design.
const (
	TopN         = 8                // apps returned by Apps
	CacheTTL     = 2 * time.Second  // a listing is reused this long
	QuitWindow   = 15 * time.Second // how long a quit is watched
	PollEvery    = time.Second      // how often the app is looked for meanwhile
	MeasureAfter = 5 * time.Second  // when the system's memory is read again after the app is gone
	FixtureQuit  = time.Second      // how long a quit takes in fixture mode
)

// SystemBundleIDs are the apps macOS needs: listed, never quit.
// Compared without regard to case.
var SystemBundleIDs = []string{
	"com.apple.finder",
	"com.apple.dock",
	"com.apple.systemuiserver",
	"com.apple.controlcenter",
	"com.apple.notificationcenterui",
	"com.apple.loginwindow",
	"com.apple.WindowManager",
	"com.apple.Spotlight",
}

// systemDir holds the bundles of macOS itself (CoreServices, private
// frameworks): every app under it counts as a system app whatever its
// id, so an agent there is never quit. /System/Applications (Mail,
// Notes, …) is not under it: those are ordinary apps.
const systemDir = "/System/Library/"

// EnvFixture names the fixture file to read instead of the process list.
const EnvFixture = "GCARE_MEMAPPS_FIXTURE"

// Proc is one process from the list: its id, resident memory in bytes,
// and the full path of its executable (just a name on Linux).
type Proc struct {
	PID  int
	RSS  uint64
	Comm string
}

// Remaining is what is left of an app being quit.
type Remaining struct {
	Procs int
	Bytes uint64
	Main  bool // the app's own executable still runs, not only helpers
}

// Clock is the time source of the cache and the quit job. Tests use a
// fake whose After fires when the test advances it.
type Clock interface {
	Now() time.Time
	After(d time.Duration) <-chan time.Time
}

type realClock struct{}

func (realClock) Now() time.Time                         { return time.Now() }
func (realClock) After(d time.Duration) <-chan time.Time { return time.After(d) }

// Options are the engine's hooks; every nil field takes the platform's
// default.
type Options struct {
	// PS returns the output of `ps -ww -axo pid=,rss=,comm=`. When set, the
	// Mac grouping is used whatever the platform (tests); nil means the
	// real ps on a Mac and the /proc twin elsewhere.
	PS func() (string, error)
	// Info reads a bundle's name and id; nil means apps.Identify.
	Info func(bundle string) (name, id string)
	// Run runs an AppleScript with osascript and returns its error, with
	// the message osascript printed; nil means the real osascript.
	Run func(ctx context.Context, script string) error
	// Alive says what is left of the app at path; nil means the process
	// list read again (through PS), uncached.
	Alive func(path string) (Remaining, error)
	// Used reads the system's used memory and when it was measured;
	// ok false when there is no reading. nil means freedSystem is 0.
	Used func() (used uint64, at time.Time, ok bool)
	// Clock is the time source; nil means the real clock.
	Clock Clock
	// SelfID is G-Care's bundle id; "" means apps.DefaultSelfBundleID.
	SelfID string
	// Fixture is the path of a fixture file to list instead of the
	// processes (see fixture.go); "" means none.
	Fixture string
	// ProcRoot is the /proc of the Linux twin; "" means "/proc".
	ProcRoot string
}

// Engine lists the apps (cached CacheTTL) and runs one quit at a time.
type Engine struct {
	opts    Options
	clock   Clock
	selfID  string
	fixture *fixture // nil unless Options.Fixture

	collectMu sync.Mutex // one listing at a time; guards names
	names     map[string]bundleName

	mu       sync.Mutex
	cache    []App // every app, ranked; nil until listed
	cacheAt  time.Time
	job      *QuitState
	starting bool // StartQuit is checking an app: a second one is busy too
	ctx      context.Context
	cancel   context.CancelFunc
	done     chan struct{} // closed when the running job's goroutine ends
}

type bundleName struct{ name, id string }

// New makes an engine. It fails only when Options.Fixture is set and
// the file cannot be read.
func New(opts Options) (*Engine, error) {
	e := &Engine{opts: opts, clock: opts.Clock, selfID: opts.SelfID, names: map[string]bundleName{}}
	if e.clock == nil {
		e.clock = realClock{}
	}
	if e.selfID == "" {
		e.selfID = apps.DefaultSelfBundleID
	}
	if e.opts.Info == nil {
		e.opts.Info = apps.Identify
	}
	if e.opts.Run == nil {
		e.opts.Run = runOsascript
	}
	if e.opts.PS == nil {
		e.opts.PS = platformPS()
	}
	if e.opts.ProcRoot == "" {
		e.opts.ProcRoot = "/proc"
	}
	if opts.Fixture != "" {
		f, err := loadFixture(opts.Fixture, e.selfID)
		if err != nil {
			return nil, err
		}
		e.fixture = f
	}
	e.ctx, e.cancel = context.WithCancel(context.Background())
	return e, nil
}

// FromEnv is New with Options.Fixture taken from GCARE_MEMAPPS_FIXTURE.
func FromEnv(opts Options) (*Engine, error) {
	opts.Fixture = os.Getenv(EnvFixture)
	return New(opts)
}

// Fixture says whether the engine lists a fixture instead of processes.
func (e *Engine) Fixture() bool { return e.fixture != nil }

// Close stops a quit job in flight (its osascript is ended; the app is
// not touched) and waits for it.
func (e *Engine) Close() {
	e.cancel()
	e.mu.Lock()
	done := e.done
	e.mu.Unlock()
	if done != nil {
		<-done
	}
}

// Apps returns the TopN apps using the most memory, largest first, and
// when they were listed. The listing is reused for CacheTTL, so the
// requests of one tick read the process list once.
func (e *Engine) Apps() ([]App, time.Time, error) {
	all, at, err := e.all()
	if err != nil {
		return nil, at, err
	}
	n := min(len(all), TopN)
	out := make([]App, n)
	for i := range n {
		out[i] = copyApp(all[i])
	}
	return out, at, nil
}

// Top returns the n apps using the most memory (cached as Apps), or nil
// when the list cannot be read.
func (e *Engine) Top(n int) []App {
	list, _, err := e.Apps()
	if err != nil {
		return nil
	}
	return list[:min(n, len(list))]
}

func copyApp(a App) App {
	a.PIDs = append([]int(nil), a.PIDs...)
	return a
}

// all returns every app, ranked, through the cache.
func (e *Engine) all() ([]App, time.Time, error) {
	if list, at, ok := e.cached(); ok {
		return list, at, nil
	}
	e.collectMu.Lock()
	defer e.collectMu.Unlock()
	if list, at, ok := e.cached(); ok { // listed while this one waited
		return list, at, nil
	}
	list, err := e.collect()
	if err != nil {
		return nil, time.Time{}, err
	}
	at := e.clock.Now()
	e.mu.Lock()
	e.cache, e.cacheAt = list, at
	e.mu.Unlock()
	return list, at, nil
}

func (e *Engine) cached() ([]App, time.Time, bool) {
	e.mu.Lock()
	defer e.mu.Unlock()
	now := e.clock.Now()
	if e.cache != nil && now.Sub(e.cacheAt) < CacheTTL && !now.Before(e.cacheAt) {
		return e.cache, e.cacheAt, true
	}
	return nil, time.Time{}, false
}

// forget drops the cached listing: after a quit the list must change.
func (e *Engine) forget() {
	e.mu.Lock()
	e.cache = nil
	e.mu.Unlock()
}

// collect lists the apps afresh. Caller holds collectMu.
func (e *Engine) collect() ([]App, error) {
	switch {
	case e.fixture != nil:
		return e.fixture.list(), nil
	case e.opts.PS != nil:
		out, err := e.opts.PS()
		if err != nil {
			return nil, err
		}
		return e.group(ParsePS(out)), nil
	}
	procs, err := readProc(e.opts.ProcRoot)
	if err != nil {
		return nil, err
	}
	return GroupByName(procs), nil
}

// group is Group with the engine's cached Info.plist reader. Caller
// holds collectMu.
func (e *Engine) group(procs []Proc) []App {
	if len(e.names) > 1024 { // apps come and go; keep the cache small
		e.names = map[string]bundleName{}
	}
	info := func(bundle string) (string, string) {
		if n, ok := e.names[bundle]; ok {
			return n.name, n.id
		}
		name, id := e.opts.Info(bundle)
		e.names[bundle] = bundleName{name, id}
		return name, id
	}
	return Group(procs, info, e.selfID)
}

// ParsePS reads `ps -ww -axo pid=,rss=,comm=` output: a pid, the resident
// size in kilobytes, then the executable's path, which may contain
// spaces. Lines that do not parse are skipped.
func ParsePS(out string) []Proc {
	var procs []Proc
	for _, line := range strings.Split(out, "\n") {
		f1, rest, ok := cutField(line)
		if !ok {
			continue
		}
		f2, rest, ok := cutField(rest)
		if !ok {
			continue
		}
		pid, err1 := strconv.Atoi(f1)
		kb, err2 := strconv.ParseUint(f2, 10, 64)
		comm := strings.TrimRight(strings.TrimLeft(rest, " \t"), " \t\r")
		if err1 != nil || err2 != nil || pid <= 0 || comm == "" {
			continue
		}
		procs = append(procs, Proc{PID: pid, RSS: kb * 1024, Comm: comm})
	}
	return procs
}

// cutField splits off the first blank-separated field of s.
func cutField(s string) (field, rest string, ok bool) {
	s = strings.TrimLeft(s, " \t")
	i := strings.IndexAny(s, " \t")
	if i <= 0 {
		return "", "", false
	}
	return s[:i], s[i:], true
}

// BundleOf returns the outermost .app bundle on the executable path
// comm, or false when the executable is not inside one. The bundle must
// be a folder above the executable, named "<something>.app"; a path
// that is not absolute or has "." or ".." in it is not trusted.
func BundleOf(comm string) (string, bool) {
	if !strings.HasPrefix(comm, "/") {
		return "", false
	}
	parts := strings.Split(comm[1:], "/")
	for _, p := range parts {
		if p == "" || p == "." || p == ".." {
			return "", false
		}
	}
	for i, p := range parts[:len(parts)-1] {
		if len(p) > len(".app") && strings.HasSuffix(p, ".app") {
			return "/" + strings.Join(parts[:i+1], "/"), true
		}
	}
	return "", false
}

// Group adds each process to the outermost .app bundle on its path,
// names the bundles with info, decides which may be quit and ranks
// them: most memory first, then by name and path. Processes outside a
// bundle are left out.
func Group(procs []Proc, info func(bundle string) (name, id string), selfID string) []App {
	byPath := map[string]*App{}
	for _, p := range procs {
		bundle, ok := BundleOf(p.Comm)
		if !ok {
			continue
		}
		a := byPath[bundle]
		if a == nil {
			a = &App{Path: bundle}
			byPath[bundle] = a
		}
		a.PIDs = append(a.PIDs, p.PID)
		a.Bytes += p.RSS
		a.Procs++
		if strings.HasPrefix(p.Comm, bundle+"/Contents/MacOS/") {
			a.main = true
		}
	}
	list := make([]App, 0, len(byPath))
	for _, a := range byPath {
		a.Name, a.ID = info(a.Path)
		a.ID = strings.TrimSpace(a.ID)
		if strings.TrimSpace(a.Name) == "" {
			a.Name = strings.TrimSuffix(a.Path[strings.LastIndex(a.Path, "/")+1:], ".app")
		}
		sort.Ints(a.PIDs)
		a.Reason = Reason(*a, selfID)
		a.Quittable = a.Reason == ""
		list = append(list, *a)
	}
	rank(list)
	return list
}

// rank sorts most memory first, then by name and path.
func rank(list []App) {
	sort.SliceStable(list, func(i, j int) bool {
		a, b := list[i], list[j]
		if a.Bytes != b.Bytes {
			return a.Bytes > b.Bytes
		}
		if x, y := strings.ToLower(a.Name), strings.ToLower(b.Name); x != y {
			return x < y
		}
		return a.Path < b.Path
	})
}

// Reason says why a cannot be quit, or "": G-Care itself first (selfID,
// "" meaning apps.DefaultSelfBundleID), then the apps macOS needs (by
// bundle id, or anything under /System/Library/), then an app without a
// bundle id.
func Reason(a App, selfID string) string {
	if selfID == "" {
		selfID = apps.DefaultSelfBundleID
	}
	switch {
	case a.ID != "" && strings.EqualFold(a.ID, selfID):
		return ReasonSelf
	case isSystem(a):
		return ReasonSystem
	case a.ID == "":
		return ReasonNoID
	}
	return ""
}

func isSystem(a App) bool {
	if strings.HasPrefix(a.Path, systemDir) {
		return true
	}
	for _, id := range SystemBundleIDs {
		if strings.EqualFold(a.ID, id) {
			return true
		}
	}
	return false
}

// GroupByName is the Linux twin of Group: there are no bundles, so the
// processes are summed by name, and none can be quit.
func GroupByName(procs []Proc) []App {
	byName := map[string]*App{}
	for _, p := range procs {
		if p.Comm == "" || p.RSS == 0 { // kernel threads have no memory of their own
			continue
		}
		a := byName[p.Comm]
		if a == nil {
			a = &App{Name: p.Comm, Path: "proc:" + p.Comm, Reason: ReasonUnsupported}
			byName[p.Comm] = a
		}
		a.PIDs = append(a.PIDs, p.PID)
		a.Bytes += p.RSS
		a.Procs++
	}
	list := make([]App, 0, len(byName))
	for _, a := range byName {
		sort.Ints(a.PIDs)
		list = append(list, *a)
	}
	rank(list)
	return list
}

// ErrNotListed means the path asked for is not in the current list.
var ErrNotListed = errors.New("the app is not in the list")

// ErrBusy means another app is being quit.
var ErrBusy = errors.New("an app is already being quit")

// ErrSameID means another running copy of the app (another bundle path
// with the same bundle id) is listed too: the quit, addressed by id,
// could reach either, so it is not sent.
var ErrSameID = errors.New("another copy of this app is running")

// NotQuittableError says why an app in the list may not be quit.
type NotQuittableError struct {
	Name   string
	Reason string // one of the Reason* ids
}

func (e *NotQuittableError) Error() string {
	return "the app cannot be quit: " + e.Name + " (" + e.Reason + ")"
}
