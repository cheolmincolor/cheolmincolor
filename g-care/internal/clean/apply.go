package clean

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"sync"
	"time"
)

// Apply statuses, besides StatusDone and StatusCancelled.
const StatusApplying = "applying"

// Result actions.
const (
	ActionTrashed = "trashed"
	ActionDeleted = "deleted"
	ActionFailed  = "failed"
)

// ErrUnknownItem means an id is not in the scan: the engine refuses the
// whole request, since it never touches a path it did not list.
var ErrUnknownItem = errors.New("item is not in the scan")

// ErrProtected means an item may no longer be touched (it became a
// symbolic link, or is not inside a module root).
var ErrProtected = errors.New("item is protected")

// ErrNoItems means nothing was selected.
var ErrNoItems = errors.New("no items selected")

// Result is what happened to one item.
type Result struct {
	ID     string `json:"id"`
	Path   string `json:"path"`
	Bytes  int64  `json:"bytes"`
	Action string `json:"action"` // trashed, deleted or failed
	Error  string `json:"error,omitempty"`
}

// ApplyProgress is how far an apply is.
type ApplyProgress struct {
	Done  int   `json:"done"`
	Total int   `json:"total"`
	Bytes int64 `json:"bytes"` // bytes removed so far
}

// Summary totals an apply.
type Summary struct {
	Trashed int   `json:"trashed"`
	Deleted int   `json:"deleted"`
	Failed  int   `json:"failed"`
	Bytes   int64 `json:"bytes"`
}

// ApplySnapshot is the state of an apply at one moment.
type ApplySnapshot struct {
	Status    string        `json:"status"` // applying, done, cancelled
	ID        string        `json:"id"`
	ScanID    string        `json:"scanId"`
	StartedAt time.Time     `json:"startedAt"`
	EndedAt   time.Time     `json:"endedAt,omitzero"`
	Progress  ApplyProgress `json:"progress"`
	Current   string        `json:"current"` // path being moved
	Results   []Result      `json:"results"`
	Summary   Summary       `json:"summary"`
	OpID      string        `json:"opId"` // the Operation written to the log when finished
}

// ApplyOptions configure an apply.
type ApplyOptions struct {
	Permanent   map[string]bool    // module id → delete for good instead of trashing (only PermanentAllowed modules)
	Mover       Mover              // nil means NewMover(scan.Home, Now)
	Log         *OpLog             // nil means nothing is recorded
	Now         func() time.Time   // nil means time.Now
	EmptyTrash  func() error       // for the trash pseudo-item; nil means EmptyTrash(scan.Home)
	FinderTrash func(string) error // fallback on ErrCrossDevice, and on a permission error for an uninstall; nil means FinderTrash
}

func (o ApplyOptions) now() time.Time {
	if o.Now != nil {
		return o.Now()
	}
	return time.Now()
}

// Apply is a running or finished cleanup.
type Apply struct {
	opts   ApplyOptions
	scan   ScanSnapshot
	items  []Item
	cancel context.CancelFunc
	done   chan struct{}

	mu   sync.Mutex
	snap ApplySnapshot
}

// StartApply moves the selected items of scan to the Trash (or deletes
// them, where the module allows it and opts.Permanent asks for it) in
// the background. Every id must be in the scan, or nothing is started
// and ErrUnknownItem is returned; an item that is protected or outside
// its module root at this time gives ErrProtected. The same path picked
// twice is handled once. It goes on past failures and, when finished,
// appends one Operation to opts.Log.
func StartApply(ctx context.Context, scan ScanSnapshot, itemIDs []string, opts ApplyOptions) (*Apply, error) {
	if scan.Home == "" {
		return nil, errors.New("the scan has no home folder")
	}
	roots := map[string][]Root{}
	for _, m := range modules {
		roots[m.ID] = m.Roots(scan.Home)
	}
	roots[ModApp] = appRoots(scan)
	var items []Item
	seen := map[string]bool{}
	for _, id := range itemIDs {
		it, ok := scan.Item(id)
		if !ok {
			return nil, fmt.Errorf("%w: %s", ErrUnknownItem, id)
		}
		if seen[it.Path] {
			continue
		}
		seen[it.Path] = true
		if _, ok := ModuleByID(it.Module); !ok {
			return nil, fmt.Errorf("%w: %s has no module", ErrProtected, it.Path)
		}
		root, ok := rootOf(it.Path, roots[it.Module])
		if !ok {
			return nil, fmt.Errorf("%w: %s is not inside a root of %s", ErrProtected, it.Path, it.Module)
		}
		if why := protectReason(scan, it); why != "" {
			return nil, fmt.Errorf("%w: %s: %s", ErrProtected, it.Path, why)
		}
		if root.Kind != RootTrash {
			if why := changedSinceScan(it); why != "" {
				return nil, fmt.Errorf("%w: %s: %s", ErrProtected, it.Path, why)
			}
		}
		items = append(items, it)
	}
	if len(items) == 0 {
		return nil, ErrNoItems
	}
	if opts.Mover == nil {
		opts.Mover = NewMover(scan.Home, opts.Now)
	}
	if opts.EmptyTrash == nil {
		home := scan.Home
		opts.EmptyTrash = func() error { return EmptyTrash(home) }
	}
	if opts.FinderTrash == nil {
		opts.FinderTrash = FinderTrash
	}
	ctx, cancel := context.WithCancel(ctx)
	a := &Apply{opts: opts, scan: scan, items: items, cancel: cancel, done: make(chan struct{})}
	a.snap = ApplySnapshot{
		Status:    StatusApplying,
		ID:        newID(),
		ScanID:    scan.ID,
		StartedAt: opts.now(),
		Progress:  ApplyProgress{Total: len(items)},
		Results:   []Result{},
	}
	go a.run(ctx, roots)
	return a, nil
}

// Cancel stops the apply after the item in progress.
func (a *Apply) Cancel() { a.cancel() }

// Wait blocks until the apply has finished.
func (a *Apply) Wait() { <-a.done }

// ID is the apply's id.
func (a *Apply) ID() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.snap.ID
}

// Status is the apply's status, without copying the snapshot.
func (a *Apply) Status() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.snap.Status
}

// Snapshot returns a copy of the apply's state.
func (a *Apply) Snapshot() ApplySnapshot {
	a.mu.Lock()
	defer a.mu.Unlock()
	c := a.snap
	c.Results = append([]Result{}, a.snap.Results...)
	return c
}

func (a *Apply) run(ctx context.Context, roots map[string][]Root) {
	defer close(a.done)
	defer a.cancel()
	status := StatusDone
	for _, it := range a.items {
		if ctx.Err() != nil {
			status = StatusCancelled
			break
		}
		a.mu.Lock()
		a.snap.Current = it.Path
		a.mu.Unlock()
		r := a.applyItem(it, roots[it.Module])
		a.mu.Lock()
		a.snap.Results = append(a.snap.Results, r)
		a.snap.Progress.Done++
		switch r.Action {
		case ActionTrashed:
			a.snap.Summary.Trashed++
		case ActionDeleted:
			a.snap.Summary.Deleted++
		default:
			a.snap.Summary.Failed++
		}
		if r.Action != ActionFailed {
			a.snap.Summary.Bytes += r.Bytes
			a.snap.Progress.Bytes += r.Bytes
		}
		a.mu.Unlock()
	}
	a.mu.Lock()
	a.snap.Status = status
	a.snap.Current = ""
	a.snap.EndedAt = a.opts.now()
	op := a.operation()
	a.snap.OpID = op.ID
	a.mu.Unlock()
	if a.opts.Log != nil {
		_ = a.opts.Log.Append(op)
	}
}

// appRoots lists the items of an uninstall snapshot as its roots: the
// snapshot was built from the paths found for the app, and each may be
// touched only as itself (RootSelf), never as a parent of something
// else. For any other snapshot there are none.
func appRoots(scan ScanSnapshot) []Root {
	var roots []Root
	for _, m := range scan.Modules {
		if m.ID != ModApp {
			continue
		}
		for _, it := range m.Items {
			roots = append(roots, Root{Path: it.Path, Kind: RootSelf})
		}
	}
	return roots
}

// protectReason is the protection check for one item of scan: the
// uninstall rules for an app item, the home-folder rules otherwise.
func protectReason(scan ScanSnapshot, it Item) string {
	if it.Module == ModApp {
		return appProtectReason(scan, it.Path)
	}
	return ProtectReason(scan.Home, it.Path)
}

// operation builds the log entry for the finished apply. Called with
// a.mu held.
func (a *Apply) operation() Operation {
	kind := OpClean
	onlyTrash, onlyApp := true, true
	var mods []string
	seen := map[string]bool{}
	for _, it := range a.items {
		if it.Module != ModTrash {
			onlyTrash = false
		}
		if it.Module != ModApp {
			onlyApp = false
		}
		if !seen[it.Module] {
			seen[it.Module] = true
			mods = append(mods, it.Module)
		}
	}
	app := ""
	switch {
	case onlyTrash:
		kind = OpEmptyTrash
	case onlyApp:
		kind = OpUninstall
		app = a.scan.App.Name
		mods = []string{}
		if a.scan.App.ID != "" {
			mods = []string{a.scan.App.ID}
		}
	}
	if mods == nil {
		mods = []string{}
	}
	return Operation{
		ID:      newID(),
		At:      a.snap.EndedAt,
		Kind:    kind,
		Modules: mods,
		App:     app,
		Items:   len(a.snap.Results),
		Bytes:   a.snap.Summary.Bytes,
		Trashed: a.snap.Summary.Trashed,
		Deleted: a.snap.Summary.Deleted,
		Failed:  a.snap.Summary.Failed,
		Details: append([]Result(nil), a.snap.Results...),
	}
}

// changedSinceScan compares what is on disk now with the item the scan
// listed, and says what differs, or "" if nothing does. A path that
// something else has taken since the scan (a fresh download with the
// same name as the old one, a file where a folder was, a folder whose
// entries changed) is not the thing the user saw and picked.
func changedSinceScan(it Item) string {
	info, err := os.Lstat(it.Path)
	if err != nil {
		return err.Error()
	}
	kind := "file"
	if info.IsDir() {
		kind = "dir"
	}
	switch {
	case kind != it.Kind:
		return "changed since the scan (now a " + kind + "); scan again"
	case !info.ModTime().Equal(it.Modified):
		return "changed since the scan; scan again"
	case kind == "file" && info.Size() != it.Bytes:
		return "changed since the scan (size); scan again"
	}
	return ""
}

// applyItem handles one item: the Trash pseudo-item is emptied, a
// contents item has its children moved and the folder kept, anything
// else is moved as a whole. The protected check runs once more, and the
// path must still be what the scan listed, since the disk may have
// changed since then.
func (a *Apply) applyItem(it Item, roots []Root) Result {
	r := Result{ID: it.ID, Path: it.Path, Bytes: it.Bytes, Action: ActionFailed}
	root, ok := rootOf(it.Path, roots)
	if !ok {
		r.Error = "not inside a module root"
		return r
	}
	if why := protectReason(a.scan, it); why != "" {
		r.Error = why
		return r
	}
	if root.Kind == RootTrash {
		if err := a.opts.EmptyTrash(); err != nil {
			r.Error = err.Error()
			return r
		}
		r.Action = ActionDeleted
		return r
	}
	if why := changedSinceScan(it); why != "" {
		r.Error = why
		return r
	}
	m, _ := ModuleByID(it.Module)
	permanent := m.PermanentAllowed && a.opts.Permanent[it.Module]
	var err error
	if root.Contents && it.Kind == "dir" {
		err = moveContents(a.scan.Home, it.Path, a.opts.Mover, permanent, a.opts.FinderTrash)
	} else {
		err = moveOne(it.Path, a.opts.Mover, permanent, a.opts.FinderTrash)
	}
	// An app the engine may not rename itself (one installed as root in
	// /Applications, say) is handed to the Finder like a path on another
	// volume: the Finder asks for an administrator's password and moves
	// it to the Trash. The rename failed, so the path is untouched so far.
	if err != nil && it.Module == ModApp && !permanent && errors.Is(err, fs.ErrPermission) && a.opts.FinderTrash != nil {
		err = a.opts.FinderTrash(it.Path)
	}
	if err != nil {
		r.Error = err.Error()
		return r
	}
	if permanent {
		r.Action = ActionDeleted
	} else {
		r.Action = ActionTrashed
	}
	return r
}
