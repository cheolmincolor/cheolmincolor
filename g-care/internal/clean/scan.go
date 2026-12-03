package clean

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// Scan statuses.
const (
	StatusScanning  = "scanning"
	StatusDone      = "done"
	StatusFailed    = "failed"
	StatusCancelled = "cancelled"
)

// maxErrors is how many non-permission errors a module keeps.
const maxErrors = 20

// Item is one thing a module found and can remove.
type Item struct {
	ID       string    `json:"id"` // hash of (scan id, path): valid for this scan only
	Module   string    `json:"module"`
	Path     string    `json:"path"`
	Name     string    `json:"name"`
	Bytes    int64     `json:"bytes"`
	Files    int       `json:"files"`
	Modified time.Time `json:"modified"`
	Kind     string    `json:"kind"` // "dir" or "file"
	Safe     bool      `json:"safe"` // selected by default
	Note     string    `json:"note,omitempty"`
}

// ModuleResult is what one module found.
type ModuleResult struct {
	ID     string   `json:"id"`
	Name   string   `json:"name"`
	Bytes  int64    `json:"bytes"`
	Items  []Item   `json:"items"`
	Denied int      `json:"denied"` // folders that could not be read for lack of permission
	Errors []string `json:"errors,omitempty"`
}

// Progress is how far a scan is.
type Progress struct {
	ModulesDone  int    `json:"modulesDone"`
	ModulesTotal int    `json:"modulesTotal"`
	Current      string `json:"current"` // path being measured
	Items        int    `json:"items"`
	Bytes        int64  `json:"bytes"`
}

// ScanSnapshot is the state of a scan at one moment.
type ScanSnapshot struct {
	Status    string         `json:"status"` // scanning, done, failed, cancelled
	ID        string         `json:"id"`
	Home      string         `json:"home"`
	StartedAt time.Time      `json:"startedAt"`
	EndedAt   time.Time      `json:"endedAt,omitzero"`
	Progress  Progress       `json:"progress"`
	Modules   []ModuleResult `json:"modules"`
	Denied    bool           `json:"denied"` // some folders could not be read: suggest Full Disk Access
	Error     string         `json:"error,omitempty"`
	App       AppInfo        `json:"app,omitzero"` // set only by NewSnapshotForApp
}

// AppInfo names the app an uninstall snapshot is about. Path is the one
// item an apply may touch outside the home folder.
type AppInfo struct {
	Name string `json:"name"`
	ID   string `json:"id"` // bundle id; "" if the app has none
	Path string `json:"path"`
}

// Scan is a running or finished scan.
type Scan struct {
	opts    Options
	ids     []string
	home    string // resolved from opts before the scan starts
	homeErr error
	cancel  context.CancelFunc
	done    chan struct{}

	mu   sync.Mutex
	snap ScanSnapshot
}

// newID returns a random hex id.
func newID() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		panic("g-care: cannot read random bytes: " + err.Error())
	}
	return hex.EncodeToString(b)
}

// ItemID is the id of path within scan scanID: a short hex hash.
func ItemID(scanID, path string) string {
	sum := sha256.Sum256([]byte(scanID + "\x00" + path))
	return hex.EncodeToString(sum[:8])
}

// NewSnapshotForApp builds a finished snapshot for an app uninstall, so
// StartApply can be reused as it is: one ModuleResult with id ModApp
// named after the app, whose items are the given paths (the .app bundle
// at app.Path and the files found for it under home). The caller has
// measured the items; Bytes, Files and Safe are kept, Kind and Modified
// are read from disk when missing, ID and Module are set here. Every
// path must be clean and absolute; the bundle must be a directory
// named *.app, and everything else must lie inside home. A related
// item that is protected for another reason (a protected system cache
// named like the app, a link, a path under a link) is left out of the
// snapshot and named in the module's Errors, so one such file does not
// stop the whole scan. Nothing is moved: that is StartApply's job,
// which checks each item again.
func NewSnapshotForApp(home string, app AppInfo, items []Item, now func() time.Time) (ScanSnapshot, error) {
	if now == nil {
		now = time.Now
	}
	home = filepath.Clean(home)
	if !filepath.IsAbs(home) {
		return ScanSnapshot{}, errors.New("the home folder is not an absolute path")
	}
	if app.Name == "" || app.Path == "" {
		return ScanSnapshot{}, errors.New("the app has no name or path")
	}
	if why := appBundleReason(app.Path); why != "" {
		return ScanSnapshot{}, errors.New(app.Path + ": " + why)
	}
	id := newID()
	res := ModuleResult{ID: ModApp, Name: app.Name, Items: []Item{}}
	seen := map[string]bool{}
	hasBundle := false
	for _, it := range items {
		if seen[it.Path] {
			continue
		}
		seen[it.Path] = true
		if it.Path == app.Path {
			hasBundle = true
		} else if why := ProtectReason(home, it.Path); why != "" {
			if why == "outside the home folder" || why == "not a clean absolute path" {
				return ScanSnapshot{}, errors.New(it.Path + ": " + why) // never a path the engine found: refuse the whole snapshot
			}
			res.Errors = append(res.Errors, it.Path+": "+why)
			continue
		}
		if it.Kind == "" || it.Modified.IsZero() {
			info, err := os.Lstat(it.Path)
			if err != nil {
				return ScanSnapshot{}, err
			}
			if info.Mode()&os.ModeSymlink != 0 {
				return ScanSnapshot{}, errors.New(it.Path + ": symbolic link")
			}
			it.Kind = "file"
			if info.IsDir() {
				it.Kind = "dir"
			}
			it.Modified = info.ModTime()
			if it.Kind == "file" && it.Bytes == 0 {
				it.Bytes = info.Size()
			}
			if it.Files == 0 {
				it.Files = 1
			}
		}
		it.ID = ItemID(id, it.Path)
		it.Module = ModApp
		if it.Name == "" {
			it.Name = filepath.Base(it.Path)
		}
		res.Items = append(res.Items, it)
		res.Bytes += it.Bytes
	}
	if !hasBundle {
		return ScanSnapshot{}, errors.New("the app bundle is not among the items")
	}
	t := now()
	return ScanSnapshot{
		Status:    StatusDone,
		ID:        id,
		Home:      home,
		StartedAt: t,
		EndedAt:   t,
		Progress:  Progress{ModulesDone: 1, ModulesTotal: 1, Items: len(res.Items), Bytes: res.Bytes},
		Modules:   []ModuleResult{res},
		App:       app,
	}, nil
}

// StartScan measures the given modules (all DefaultOn ones if moduleIDs
// is empty) in the background. Unknown module ids are ignored.
func StartScan(ctx context.Context, opts Options, moduleIDs []string) *Scan {
	var mods []Module
	if len(moduleIDs) == 0 {
		for _, m := range modules {
			if m.DefaultOn {
				mods = append(mods, m)
			}
		}
	} else {
		for _, m := range modules { // keep the fixed order whatever the request order
			for _, id := range moduleIDs {
				if m.ID == id {
					mods = append(mods, m)
					break
				}
			}
		}
	}
	ctx, cancel := context.WithCancel(ctx)
	s := &Scan{opts: opts, cancel: cancel, done: make(chan struct{})}
	s.home, s.homeErr = opts.home()
	s.snap = ScanSnapshot{
		Status:    StatusScanning,
		ID:        newID(),
		Home:      s.home,
		StartedAt: opts.now(),
		Progress:  Progress{ModulesTotal: len(mods)},
		Modules:   []ModuleResult{},
	}
	for _, m := range mods {
		s.ids = append(s.ids, m.ID)
	}
	go s.run(ctx, mods)
	return s
}

// Cancel stops the scan. Snapshot then reports "cancelled".
func (s *Scan) Cancel() { s.cancel() }

// Wait blocks until the scan has finished.
func (s *Scan) Wait() { <-s.done }

// ID is the scan's id.
func (s *Scan) ID() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.snap.ID
}

// Status is the scan's status, without copying the snapshot.
func (s *Scan) Status() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.snap.Status
}

// Snapshot returns a copy of the scan's state that shares nothing with
// the running scan.
func (s *Scan) Snapshot() ScanSnapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.snap.clone()
}

func (ss ScanSnapshot) clone() ScanSnapshot {
	c := ss
	c.Modules = make([]ModuleResult, len(ss.Modules))
	for i, m := range ss.Modules {
		c.Modules[i] = m
		c.Modules[i].Items = append([]Item{}, m.Items...)
		c.Modules[i].Errors = append([]string(nil), m.Errors...)
	}
	return c
}

// Item finds an item by id in the snapshot.
func (ss ScanSnapshot) Item(id string) (Item, bool) {
	for _, m := range ss.Modules {
		for _, it := range m.Items {
			if it.ID == id {
				return it, true
			}
		}
	}
	return Item{}, false
}

func (s *Scan) run(ctx context.Context, mods []Module) {
	defer close(s.done)
	defer s.cancel()
	home := s.home
	if s.homeErr != nil {
		s.finish(StatusFailed, "cannot find the home folder: "+s.homeErr.Error())
		return
	}
	for _, m := range mods {
		res := s.scanModule(ctx, home, m)
		s.mu.Lock()
		s.snap.Modules = append(s.snap.Modules, res)
		s.snap.Progress.ModulesDone++
		s.snap.Progress.Current = ""
		if res.Denied > 0 {
			s.snap.Denied = true
		}
		s.mu.Unlock()
		if ctx.Err() != nil {
			s.finish(StatusCancelled, "")
			return
		}
	}
	s.finish(StatusDone, "")
}

func (s *Scan) finish(status, msg string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.snap.Status = status
	s.snap.Error = msg
	s.snap.EndedAt = s.opts.now()
	s.snap.Progress.Current = ""
}

// walker measures one module; its counters land in the ModuleResult.
type walker struct {
	s      *Scan
	ctx    context.Context
	denied int
	errs   []string
}

func (w *walker) fail(err error) {
	if errors.Is(err, fs.ErrPermission) {
		w.denied++
		return
	}
	if errors.Is(err, fs.ErrNotExist) || errors.Is(err, context.Canceled) {
		return
	}
	if len(w.errs) < maxErrors {
		w.errs = append(w.errs, err.Error())
	}
}

// size walks path without following symbolic links. A folder it cannot
// read is counted as denied and skipped. It returns ctx.Err() when
// cancelled.
func (w *walker) size(path string, info fs.FileInfo) (bytes int64, files int, err error) {
	if info.Mode()&os.ModeSymlink != 0 {
		return 0, 1, nil // the link itself, not what it points at
	}
	if !info.IsDir() {
		return info.Size(), 1, nil
	}
	if err := w.ctx.Err(); err != nil {
		return 0, 0, err
	}
	w.s.mu.Lock()
	w.s.snap.Progress.Current = path
	w.s.mu.Unlock()
	entries, err := w.s.opts.readDir(path)
	if err != nil {
		w.fail(err)
		return 0, 0, nil
	}
	for _, e := range entries {
		child := filepath.Join(path, e.Name())
		ci, err := os.Lstat(child)
		if err != nil {
			w.fail(err)
			continue
		}
		b, f, err := w.size(child, ci)
		if err != nil {
			return bytes, files, err
		}
		bytes += b
		files += f
	}
	return bytes, files, nil
}

// item measures path and makes an item of it. ok is false if the path
// vanished or the scan was cancelled.
func (w *walker) item(home string, m Module, path string, note string) (it Item, ok bool) {
	info, err := os.Lstat(path)
	if err != nil {
		w.fail(err)
		return Item{}, false
	}
	bytes, files, err := w.size(path, info)
	if err != nil {
		return Item{}, false
	}
	kind := "file"
	if info.IsDir() {
		kind = "dir"
	}
	modified := info.ModTime()
	// Something written in the last day is likely in use by a running app;
	// the user can still pick it, it just is not selected by default.
	safe := w.s.opts.now().Sub(modified) > 24*time.Hour
	return Item{
		ID:       ItemID(w.s.snap.ID, path),
		Module:   m.ID,
		Path:     path,
		Name:     filepath.Base(path),
		Bytes:    bytes,
		Files:    files,
		Modified: modified,
		Kind:     kind,
		Safe:     safe,
		Note:     note,
	}, true
}

func (s *Scan) addItem(res *ModuleResult, it Item) {
	res.Items = append(res.Items, it)
	res.Bytes += it.Bytes
	s.mu.Lock()
	s.snap.Progress.Items++
	s.snap.Progress.Bytes += it.Bytes
	s.mu.Unlock()
}

// claimedByDevCaches lists the paths the devcaches module owns, so the
// caches module does not list them a second time.
func claimedByDevCaches(home string) map[string]bool {
	claimed := map[string]bool{}
	for _, r := range moduleRoots(ModDevCaches, home) {
		claimed[r.Path] = true
	}
	return claimed
}

func (s *Scan) scanModule(ctx context.Context, home string, m Module) ModuleResult {
	res := ModuleResult{ID: m.ID, Name: m.Name, Items: []Item{}}
	w := &walker{s: s, ctx: ctx}
	claimed := map[string]bool{}
	if m.ID == ModCaches {
		claimed = claimedByDevCaches(home)
	}
	cutoff := s.opts.now().Add(-time.Duration(s.opts.installerDays()) * 24 * time.Hour)
	for _, root := range m.Roots(home) {
		if ctx.Err() != nil {
			break
		}
		if _, err := os.Lstat(root.Path); err != nil {
			w.fail(err) // a missing root is simply absent
			continue
		}
		// A root that is a symbolic link, or lies under one, is never
		// entered: what it points at may be anywhere on the disk.
		if why := ProtectReason(home, root.Path); why != "" {
			if strings.Contains(why, "symbolic link") && len(w.errs) < maxErrors {
				w.errs = append(w.errs, root.Path+": "+why+"; not scanned")
			}
			continue
		}
		switch root.Kind {
		case RootSelf:
			note := ""
			if root.Contents {
				note = "Contents only; the folder is kept"
			}
			if it, ok := w.item(home, m, root.Path, note); ok {
				s.addItem(&res, it)
			}
		case RootTrash:
			if it, ok := w.item(home, m, root.Path, trashNote); ok {
				it.Name = "Trash"
				it.Safe = false
				s.addItem(&res, it)
			}
		case RootChildren, RootFiles:
			entries, err := s.opts.readDir(root.Path)
			if err != nil {
				w.fail(err)
				continue
			}
			for _, e := range entries {
				if ctx.Err() != nil {
					break
				}
				path := filepath.Join(root.Path, e.Name())
				if claimed[path] || ProtectReason(home, path) != "" {
					continue
				}
				note := ""
				if root.Kind == RootFiles {
					if e.IsDir() || !hasExt(e.Name(), root.Exts) {
						continue
					}
					if root.AgeLimit {
						info, err := e.Info()
						if err != nil {
							w.fail(err)
							continue
						}
						if !info.ModTime().Before(cutoff) {
							continue
						}
					}
				} else if root.Contents && e.IsDir() {
					note = "Contents only; the folder is kept"
				}
				if it, ok := w.item(home, m, path, note); ok {
					if root.Kind == RootFiles {
						it.Safe = true // already filtered by age
					}
					s.addItem(&res, it)
				}
			}
		}
	}
	sort.SliceStable(res.Items, func(i, j int) bool { return res.Items[i].Bytes > res.Items[j].Bytes })
	res.Denied = w.denied
	res.Errors = w.errs
	return res
}

func hasExt(name string, exts []string) bool {
	ext := strings.ToLower(filepath.Ext(name))
	for _, e := range exts {
		if ext == e {
			return true
		}
	}
	return false
}
