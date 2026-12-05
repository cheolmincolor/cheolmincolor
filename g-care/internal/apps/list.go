// Package apps lists the apps installed on a Mac, finds the files each
// one keeps in the user's Library folder, and prepares their removal as
// a clean.ScanSnapshot, so the Clean engine's apply (ids from the
// snapshot only, symbolic links refused, Trash first, Finder fallback)
// does the moving.
package apps

import (
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// App is one installed app.
type App struct {
	Path       string `json:"path"`
	Name       string `json:"name"`
	ID         string `json:"id"` // bundle identifier; "" if the app has none
	Version    string `json:"version"`
	Executable string `json:"executable,omitempty"`
	Bytes      int64  `json:"bytes"`
	Store      bool   `json:"store"`     // installed from the App Store
	Removable  bool   `json:"removable"` // false with Reason set
	Reason     string `json:"reason"`    // why not removable: one of the Reason* ids, or ""
}

// Reasons an app is not removable: stable ids the UI translates.
const (
	ReasonApple   = "apple"   // bundle id starts with com.apple.
	ReasonSelf    = "self"    // G-Care itself
	ReasonRunning = "running" // the app is open: quit it first
	ReasonVolume  = "volume"  // on another volume (/Volumes/*)
	ReasonNoID    = "noid"    // no Info.plist or no bundle id: its files cannot be told apart safely
)

// DefaultSelfBundleID is G-Care's own bundle id.
const DefaultSelfBundleID = "app.gcare.desktop"

// DefaultSizeTTL is how long a measured bundle size is reused.
const DefaultSizeTTL = 60 * time.Second

// utilitiesDir is the one subfolder of /Applications that is not entered.
const utilitiesDir = "Utilities"

// Options configure List.
type Options struct {
	Home         string          // the user's home; "" means os.UserHomeDir
	Dirs         []string        // folders to list; nil means DefaultDirs(home)
	SelfBundleID string          // "" means DefaultSelfBundleID
	Running      func() []string // process list for IsRunning; nil means RunningProcesses
	Sizes        *SizeCache      // nil means the package's shared 60-second cache
	Now          func() time.Time
}

func (o Options) now() time.Time {
	if o.Now != nil {
		return o.Now()
	}
	return time.Now()
}

// DefaultDirs is where apps are looked for: /Applications and
// ~/Applications. Each is also entered one level deep (except
// Utilities), the way /Applications/Adobe/... is laid out.
// /System/Applications is never listed.
func DefaultDirs(home string) []string {
	return []string{"/Applications", filepath.Join(home, "Applications")}
}

// SizeCache remembers bundle sizes for a while, since measuring every
// app takes seconds on a full disk.
type SizeCache struct {
	ttl time.Duration
	mu  sync.Mutex
	m   map[string]sizeEntry
}

type sizeEntry struct {
	bytes int64
	files int
	at    time.Time
}

// NewSizeCache makes a cache whose entries live for ttl.
func NewSizeCache(ttl time.Duration) *SizeCache {
	return &SizeCache{ttl: ttl, m: map[string]sizeEntry{}}
}

var sharedSizes = NewSizeCache(DefaultSizeTTL)

// size measures path through the cache.
func (c *SizeCache) size(path string, now time.Time) (int64, int) {
	c.mu.Lock()
	e, ok := c.m[path]
	c.mu.Unlock()
	if ok && now.Sub(e.at) < c.ttl && !now.Before(e.at) {
		return e.bytes, e.files
	}
	bytes, files, _, _ := measure(path)
	c.mu.Lock()
	c.m[path] = sizeEntry{bytes: bytes, files: files, at: now}
	c.mu.Unlock()
	return bytes, files
}

// Forget drops every remembered size.
func (c *SizeCache) Forget() {
	c.mu.Lock()
	c.m = map[string]sizeEntry{}
	c.mu.Unlock()
}

// List finds the .app bundles in opts.Dirs (and one level of subfolders
// of each, except Utilities), reads their Info.plist, measures them and
// says whether each may be removed. Folders that do not exist are
// skipped, and so is a folder that is itself a symbolic link (the
// engine never removes a bundle under a link, so listing it would
// promise a removal it refuses); a bundle that is a symbolic link is
// not listed. The result is sorted by name, case-insensitively.
func List(opts Options) ([]App, error) {
	home := opts.Home
	if home == "" {
		var err error
		if home, err = os.UserHomeDir(); err != nil {
			return nil, err
		}
	}
	home = filepath.Clean(home)
	dirs := opts.Dirs
	if dirs == nil {
		dirs = DefaultDirs(home)
	}
	self := opts.SelfBundleID
	if self == "" {
		self = DefaultSelfBundleID
	}
	sizes := opts.Sizes
	if sizes == nil {
		sizes = sharedSizes
	}
	var ps []string
	if opts.Running != nil {
		ps = opts.Running()
	} else {
		ps = RunningProcesses()
	}
	now := opts.now()
	apps := []App{}
	seen := map[string]bool{}
	for _, dir := range dirs {
		for _, bundle := range findBundles(filepath.Clean(dir)) {
			if seen[bundle] || isWithin("/System", bundle) {
				continue
			}
			seen[bundle] = true
			a := describe(bundle)
			a.Bytes, _ = sizes.size(bundle, now)
			a.Reason = reason(a, self, ps)
			a.Removable = a.Reason == ""
			apps = append(apps, a)
		}
	}
	sort.SliceStable(apps, func(i, j int) bool {
		a, b := strings.ToLower(apps[i].Name), strings.ToLower(apps[j].Name)
		if a != b {
			return a < b
		}
		return apps[i].Path < apps[j].Path
	})
	return apps, nil
}

// findBundles lists the .app folders directly in dir and in its
// subfolders one level down (Utilities excepted). Links are skipped,
// dir itself included.
func findBundles(dir string) []string {
	var out []string
	if info, err := os.Lstat(dir); err != nil || info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return nil
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	for _, e := range entries {
		path := filepath.Join(dir, e.Name())
		if !e.IsDir() { // a symbolic link is not IsDir
			continue
		}
		if isBundleName(e.Name()) {
			out = append(out, path)
			continue
		}
		if e.Name() == utilitiesDir {
			continue
		}
		sub, err := os.ReadDir(path)
		if err != nil {
			continue
		}
		for _, s := range sub {
			if s.IsDir() && isBundleName(s.Name()) {
				out = append(out, filepath.Join(path, s.Name()))
			}
		}
	}
	return out
}

// isBundleName reports whether name is an app bundle's folder name.
func isBundleName(name string) bool {
	return strings.HasSuffix(name, ".app") && len(name) > len(".app")
}

// describe reads the bundle's Info.plist into an App. Without a plist,
// or without a bundle id, the app is named after its folder.
func describe(bundle string) App {
	a := App{Path: bundle, Name: folderName(bundle)}
	info, err := readInfo(bundle)
	if err != nil {
		return a
	}
	a.ID = strings.TrimSpace(info.Identifier)
	a.Version = info.Version
	a.Executable = info.Executable
	switch {
	case strings.TrimSpace(info.DisplayName) != "":
		a.Name = strings.TrimSpace(info.DisplayName)
	case strings.TrimSpace(info.Name) != "":
		a.Name = strings.TrimSpace(info.Name)
	}
	if _, err := os.Lstat(filepath.Join(bundle, "Contents", "_MASReceipt")); err == nil {
		a.Store = true
	}
	return a
}

// Identify reads the name and the bundle id of the bundle at path the
// way List does: CFBundleDisplayName, then CFBundleName, then the
// folder's name; id is "" when the bundle has no Info.plist or no
// CFBundleIdentifier. The memory apps (internal/memapps) name running
// apps with it.
func Identify(bundle string) (name, id string) {
	a := describe(bundle)
	return a.Name, a.ID
}

// folderName is the bundle's folder name without ".app".
func folderName(bundle string) string {
	return strings.TrimSuffix(filepath.Base(bundle), ".app")
}

// reason says why a is not removable, or "". The order matters only
// when several apply: G-Care itself, Apple's apps and apps on other
// volumes are never removable; one without a bundle id is not either;
// a running app may be once it is quit.
func reason(a App, self string, ps []string) string {
	switch {
	case a.ID != "" && a.ID == self:
		return ReasonSelf
	case strings.HasPrefix(a.ID, "com.apple."):
		return ReasonApple
	case isWithin("/Volumes", a.Path):
		return ReasonVolume
	case a.ID == "":
		return ReasonNoID
	case IsRunning(ps, a.Path):
		return ReasonRunning
	}
	return ""
}

// isWithin reports whether path equals dir or is below it.
func isWithin(dir, path string) bool {
	return path == dir || strings.HasPrefix(path, dir+string(filepath.Separator))
}

// measure walks path without following symbolic links and returns its
// size, file count, modification time and kind ("dir" or "file"). A
// folder that cannot be read counts for nothing. A link is one file of
// no size: the link itself, not what it points at.
func measure(path string) (bytes int64, files int, modified time.Time, kind string) {
	info, err := os.Lstat(path)
	if err != nil {
		return 0, 0, time.Time{}, ""
	}
	bytes, files = sizeOf(path, info)
	kind = "file"
	if info.IsDir() {
		kind = "dir"
	}
	return bytes, files, info.ModTime(), kind
}

func sizeOf(path string, info os.FileInfo) (int64, int) {
	if info.Mode()&os.ModeSymlink != 0 {
		return 0, 1
	}
	if !info.IsDir() {
		return info.Size(), 1
	}
	entries, err := os.ReadDir(path)
	if err != nil {
		return 0, 0
	}
	var bytes int64
	files := 0
	for _, e := range entries {
		child := filepath.Join(path, e.Name())
		ci, err := os.Lstat(child)
		if err != nil {
			continue
		}
		b, f := sizeOf(child, ci)
		bytes += b
		files += f
	}
	return bytes, files
}

// ErrNotRemovable is returned (wrapped in a *NotRemovableError) by
// Prepare for an app that may not be removed.
var ErrNotRemovable = errors.New("the app cannot be removed")

// NotRemovableError says which rule stops the removal.
type NotRemovableError struct {
	App    string
	Reason string // one of the Reason* ids
}

func (e *NotRemovableError) Error() string {
	return ErrNotRemovable.Error() + ": " + e.App + " (" + e.Reason + ")"
}

// Unwrap lets errors.Is(err, ErrNotRemovable) work.
func (e *NotRemovableError) Unwrap() error { return ErrNotRemovable }
