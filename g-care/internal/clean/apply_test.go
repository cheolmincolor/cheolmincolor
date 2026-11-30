package clean

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

// recordingMover wraps the real mover and can fail chosen paths.
type recordingMover struct {
	mu      sync.Mutex
	real    Mover
	failOn  map[string]error
	trashed []string
	deleted []string
}

func (m *recordingMover) Trash(p string) (string, error) {
	m.mu.Lock()
	err := m.failOn[p]
	m.mu.Unlock()
	if err != nil {
		return "", err
	}
	dest, err := m.real.Trash(p)
	if err == nil {
		m.mu.Lock()
		m.trashed = append(m.trashed, p)
		m.mu.Unlock()
	}
	return dest, err
}

func (m *recordingMover) Delete(p string) error {
	m.mu.Lock()
	err := m.failOn[p]
	m.mu.Unlock()
	if err != nil {
		return err
	}
	if err := m.real.Delete(p); err != nil {
		return err
	}
	m.mu.Lock()
	m.deleted = append(m.deleted, p)
	m.mu.Unlock()
	return nil
}

func openLog(t *testing.T) *OpLog {
	t.Helper()
	l, err := OpenOpLog(filepath.Join(t.TempDir(), "G-Care", "operations.json"))
	if err != nil {
		t.Fatal(err)
	}
	return l
}

func ids(items ...Item) []string {
	var out []string
	for _, it := range items {
		out = append(out, it.ID)
	}
	return out
}

func TestApplyRefusesUnknownIDs(t *testing.T) {
	home := fakeHome(t)
	snap := scanAll(t, home)
	app := itemByName(t, moduleOf(t, snap, ModCaches), "com.example.app")
	_, err := StartApply(t.Context(), snap, []string{app.ID, "deadbeefdeadbeef"}, ApplyOptions{Now: now})
	if !errors.Is(err, ErrUnknownItem) {
		t.Fatalf("want ErrUnknownItem, got %v", err)
	}
	if !exists(filepath.Join(app.Path, "a.bin")) {
		t.Error("nothing may be touched when any id is unknown")
	}
	// an id from another scan is unknown too
	other := scanAll(t, home)
	if _, err := StartApply(t.Context(), snap, ids(itemByName(t, moduleOf(t, other, ModCaches), "com.example.app")), ApplyOptions{Now: now}); !errors.Is(err, ErrUnknownItem) {
		t.Errorf("other scan's id: %v", err)
	}
	if _, err := StartApply(t.Context(), snap, nil, ApplyOptions{Now: now}); !errors.Is(err, ErrNoItems) {
		t.Errorf("empty: %v", err)
	}
	// a tampered snapshot: path outside the module roots
	bad := snap.clone()
	bad.Modules[0].Items[0].Path = filepath.Join(home, "Documents", "keep.txt")
	if _, err := StartApply(t.Context(), bad, []string{bad.Modules[0].Items[0].ID}, ApplyOptions{Now: now}); !errors.Is(err, ErrProtected) {
		t.Errorf("outside root: %v", err)
	}
	bad = snap.clone()
	bad.Modules[0].Items[0].Path = filepath.Join(cachesDir(home), "com.apple.bird")
	if _, err := StartApply(t.Context(), bad, []string{bad.Modules[0].Items[0].ID}, ApplyOptions{Now: now}); !errors.Is(err, ErrProtected) {
		t.Errorf("protected name: %v", err)
	}
	// a path that became a symlink after the scan
	snap2 := scanAll(t, home)
	loose := itemByName(t, moduleOf(t, snap2, ModCaches), "loose.cache")
	os.Remove(loose.Path)
	if err := os.Symlink(filepath.Join(home, "Documents"), loose.Path); err != nil {
		t.Fatal(err)
	}
	if _, err := StartApply(t.Context(), snap2, ids(loose), ApplyOptions{Now: now}); !errors.Is(err, ErrProtected) {
		t.Errorf("symlink: %v", err)
	}
	if !exists(filepath.Join(home, "Documents", "keep.txt")) {
		t.Error("the link target was touched")
	}
}

func TestApplyTrashesAndLogs(t *testing.T) {
	home := fakeHome(t)
	snap := scanAll(t, home)
	caches := moduleOf(t, snap, ModCaches)
	app := itemByName(t, caches, "com.example.app")
	loose := itemByName(t, caches, "loose.cache")
	old := itemByName(t, moduleOf(t, snap, ModInstallers), "old.dmg")
	gob := itemByName(t, moduleOf(t, snap, ModDevCaches), "go-build")
	log := openLog(t)
	mv := &recordingMover{real: NewMover(home, now)}
	a, err := StartApply(t.Context(), snap, ids(app, loose, old, gob, app), ApplyOptions{Mover: mv, Log: log, Now: now})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	as := a.Snapshot()
	if as.Status != StatusDone || as.ScanID != snap.ID || as.ID == "" || as.OpID == "" || as.Current != "" {
		t.Errorf("header %+v", as)
	}
	if as.Progress.Done != 4 || as.Progress.Total != 4 {
		t.Errorf("progress %+v (the duplicate id is handled once)", as.Progress)
	}
	if as.Summary != (Summary{Trashed: 4, Bytes: 1500 + 7 + 5000 + 1200}) {
		t.Errorf("summary %+v", as.Summary)
	}
	// the caches folder is kept, its contents are in the Trash
	if !exists(app.Path) {
		t.Error("the app cache folder must be kept")
	}
	if entries, _ := os.ReadDir(app.Path); len(entries) != 0 {
		t.Errorf("the app cache folder must be empty, has %d entries", len(entries))
	}
	trash := DefaultTrashDir(home)
	for _, name := range []string{"a.bin", "sub", "loose.cache", "old.dmg", "go-build"} {
		if !exists(filepath.Join(trash, name)) {
			t.Errorf("%s not in the Trash", name)
		}
	}
	if exists(loose.Path) || exists(old.Path) || exists(gob.Path) {
		t.Error("sources still there")
	}
	sort.Strings(mv.trashed)
	if len(mv.trashed) != 5 || len(mv.deleted) != 0 {
		t.Errorf("mover calls: trashed %v deleted %v", mv.trashed, mv.deleted)
	}
	for _, r := range as.Results {
		if r.Action != ActionTrashed || r.Error != "" {
			t.Errorf("result %+v", r)
		}
	}
	// the log has one operation with every result
	op, ok := log.Last()
	if !ok || op.ID != as.OpID || op.Kind != OpClean || op.Items != 4 || op.Trashed != 4 || op.Bytes != as.Summary.Bytes || len(op.Details) != 4 || op.At != fixedNow {
		t.Errorf("logged %+v", op)
	}
	if want := []string{"caches", "installers", "devcaches"}; strings.Join(op.Modules, ",") != strings.Join(want, ",") {
		t.Errorf("modules %v", op.Modules)
	}
	// and it survives a reopen
	l2, err := OpenOpLog(log.Path())
	if err != nil || len(l2.List()) != 1 {
		t.Errorf("reopen: %v, %d", err, len(l2.List()))
	}
	data, _ := json.Marshal(as)
	for _, key := range []string{`"status":"done"`, `"scanId"`, `"startedAt"`, `"endedAt"`, `"progress":{"done":4,"total":4,"bytes":`, `"current":""`, `"results"`, `"action":"trashed"`, `"summary":{"trashed":4,"deleted":0,"failed":0,"bytes":`, `"opId"`} {
		if !strings.Contains(string(data), key) {
			t.Errorf("JSON lacks %s: %s", key, data)
		}
	}
}

func TestApplyPartialFailureContinues(t *testing.T) {
	home := fakeHome(t)
	snap := scanAll(t, home)
	caches := moduleOf(t, snap, ModCaches)
	app := itemByName(t, caches, "com.example.app")
	other := itemByName(t, caches, "com.other.app")
	loose := itemByName(t, caches, "loose.cache")
	log := openLog(t)
	mv := &recordingMover{real: NewMover(home, now), failOn: map[string]error{
		filepath.Join(app.Path, "sub"): errors.New("device busy"),
		loose.Path:                     errors.New("locked"),
	}}
	a, err := StartApply(t.Context(), snap, ids(app, loose, other), ApplyOptions{Mover: mv, Log: log, Now: now})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	as := a.Snapshot()
	if as.Status != StatusDone || as.Summary.Failed != 2 || as.Summary.Trashed != 1 || as.Summary.Bytes != 300 {
		t.Errorf("summary %+v status %s", as.Summary, as.Status)
	}
	byPath := map[string]Result{}
	for _, r := range as.Results {
		byPath[r.Path] = r
	}
	if r := byPath[app.Path]; r.Action != ActionFailed || !strings.Contains(r.Error, "sub: device busy") {
		t.Errorf("app: %+v", r)
	}
	if r := byPath[loose.Path]; r.Action != ActionFailed || r.Error != "locked" {
		t.Errorf("loose: %+v", r)
	}
	if r := byPath[other.Path]; r.Action != ActionTrashed {
		t.Errorf("other: %+v", r)
	}
	// the readable child of the failed folder was still moved
	if exists(filepath.Join(app.Path, "a.bin")) || !exists(filepath.Join(app.Path, "sub")) {
		t.Error("contents: a.bin should be gone, sub kept")
	}
	op, _ := log.Last()
	if op.Failed != 2 || op.Trashed != 1 || len(op.Details) != 3 {
		t.Errorf("logged %+v", op)
	}
}

func TestApplyPermanentOnlyWhereAllowed(t *testing.T) {
	home := fakeHome(t)
	snap := scanAll(t, home)
	app := itemByName(t, moduleOf(t, snap, ModCaches), "com.example.app")
	old := itemByName(t, moduleOf(t, snap, ModInstallers), "old.dmg")
	mv := &recordingMover{real: NewMover(home, now)}
	a, err := StartApply(t.Context(), snap, ids(app, old), ApplyOptions{Mover: mv, Now: now, Permanent: map[string]bool{ModCaches: true}})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	as := a.Snapshot()
	if as.Summary != (Summary{Deleted: 1, Trashed: 1, Bytes: 6500}) {
		t.Errorf("summary %+v", as.Summary)
	}
	if !exists(app.Path) || exists(filepath.Join(app.Path, "a.bin")) {
		t.Error("caches folder kept but emptied")
	}
	if exists(filepath.Join(DefaultTrashDir(home), "a.bin")) || !exists(filepath.Join(DefaultTrashDir(home), "old.dmg")) {
		t.Error("deleted for good vs trashed")
	}
	if len(mv.deleted) != 2 || len(mv.trashed) != 1 {
		t.Errorf("deleted %v trashed %v", mv.deleted, mv.trashed)
	}
}

func TestApplyEmptyTrash(t *testing.T) {
	if runtime.GOOS == "darwin" {
		t.Skip("asks the Finder on a Mac")
	}
	home := fakeHome(t)
	snap := scanAll(t, home)
	tr := moduleOf(t, snap, ModTrash).Items[0]
	log := openLog(t)
	a, err := StartApply(t.Context(), snap, ids(tr), ApplyOptions{Log: log, Now: now})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	as := a.Snapshot()
	if as.Summary != (Summary{Deleted: 1, Bytes: 250}) {
		t.Errorf("summary %+v, results %+v", as.Summary, as.Results)
	}
	if entries, _ := os.ReadDir(DefaultTrashDir(home)); len(entries) != 0 {
		t.Error("Trash not emptied")
	}
	if op, _ := log.Last(); op.Kind != OpEmptyTrash || op.Modules[0] != ModTrash {
		t.Errorf("logged %+v", op)
	}
	// with an injected hook that fails
	snap = scanAll(t, home)
	tr = moduleOf(t, snap, ModTrash).Items[0]
	a, err = StartApply(t.Context(), snap, ids(tr), ApplyOptions{Now: now, EmptyTrash: func() error { return errors.New("Finder said no") }})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	if as := a.Snapshot(); as.Summary.Failed != 1 || as.Results[0].Error != "Finder said no" {
		t.Errorf("%+v", as.Results)
	}
}

func TestApplyCrossDeviceFallsBackToFinder(t *testing.T) {
	home := fakeHome(t)
	snap := scanAll(t, home)
	old := itemByName(t, moduleOf(t, snap, ModInstallers), "old.dmg")
	mv := &recordingMover{real: NewMover(home, now), failOn: map[string]error{old.Path: ErrCrossDevice}}
	var finder []string
	a, err := StartApply(t.Context(), snap, ids(old), ApplyOptions{Mover: mv, Now: now, FinderTrash: func(p string) error { finder = append(finder, p); return nil }})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	if as := a.Snapshot(); as.Summary.Trashed != 1 || len(finder) != 1 || finder[0] != old.Path {
		t.Errorf("summary %+v finder %v", as.Summary, finder)
	}
	// without a Finder (Linux, or a Mac where the Finder cannot be asked) the item fails
	mv = &recordingMover{real: NewMover(home, now), failOn: map[string]error{old.Path: ErrCrossDevice}}
	noFinder := func(string) error { return ErrUnsupported }
	a, err = StartApply(t.Context(), snap, ids(old), ApplyOptions{Mover: mv, Now: now, FinderTrash: noFinder})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	if as := a.Snapshot(); as.Summary.Failed != 1 || !strings.Contains(as.Results[0].Error, ErrUnsupported.Error()) {
		t.Errorf("%+v", as.Results)
	}
}

func TestApplyCancel(t *testing.T) {
	home := fakeHome(t)
	snap := scanAll(t, home)
	caches := moduleOf(t, snap, ModCaches)
	logs := moduleOf(t, snap, ModLogs)
	var all []Item
	all = append(all, caches.Items...)
	all = append(all, logs.Items...)
	entered := make(chan struct{}, 1)
	release := make(chan struct{})
	first := all[0].Path
	real := NewMover(home, now)
	mv := &hookMover{Mover: real, before: func(p string) {
		if p == first || filepath.Dir(p) == first {
			select {
			case entered <- struct{}{}:
			default:
			}
			<-release
		}
	}}
	ctx, cancel := context.WithCancel(context.Background())
	a, err := StartApply(ctx, snap, ids(all...), ApplyOptions{Mover: mv, Now: now})
	if err != nil {
		t.Fatal(err)
	}
	<-entered
	if st := a.Snapshot(); st.Status != StatusApplying || st.Current != first {
		t.Errorf("while applying: %+v", st)
	}
	cancel()
	close(release)
	a.Wait()
	as := a.Snapshot()
	if as.Status != StatusCancelled || as.Progress.Done != 1 || len(as.Results) != 1 {
		t.Errorf("after cancel: %+v", as)
	}
	a.Cancel()
}

type hookMover struct {
	Mover
	before func(string)
}

func (h *hookMover) Trash(p string) (string, error) { h.before(p); return h.Mover.Trash(p) }

func TestApplySnapshotIsACopy(t *testing.T) {
	home := fakeHome(t)
	snap := scanAll(t, home)
	old := itemByName(t, moduleOf(t, snap, ModInstallers), "old.dmg")
	a, err := StartApply(t.Context(), snap, ids(old), ApplyOptions{Now: now})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	x := a.Snapshot()
	x.Results[0].Action = "changed"
	if a.Snapshot().Results[0].Action == "changed" {
		t.Error("shared results slice")
	}
	_ = time.Now
}

// A path that something else has taken since the scan is not what the
// user picked: it is refused up front, and failed if it changes while
// the apply runs.
func TestApplyRefusesPathsChangedSinceScan(t *testing.T) {
	home := fakeHome(t)
	snap := scanAll(t, home)
	old := itemByName(t, moduleOf(t, snap, ModInstallers), "old.dmg")
	loose := itemByName(t, moduleOf(t, snap, ModCaches), "loose.cache")
	app := itemByName(t, moduleOf(t, snap, ModCaches), "com.example.app")
	// a fresh download with the old name, before the apply starts
	writeFile(t, old.Path, 42, fixedNow.Add(-time.Hour))
	if _, err := StartApply(t.Context(), snap, ids(old), ApplyOptions{Now: now, Permanent: map[string]bool{ModInstallers: true}}); !errors.Is(err, ErrProtected) || !strings.Contains(err.Error(), "changed since the scan") {
		t.Errorf("fresh file: %v", err)
	}
	if !exists(old.Path) {
		t.Error("the fresh download was removed")
	}
	// a folder where a file was
	os.Remove(loose.Path)
	writeFile(t, filepath.Join(loose.Path, "inner"), 1, fixedNow.Add(-48*time.Hour))
	if _, err := StartApply(t.Context(), snap, ids(loose), ApplyOptions{Now: now}); !errors.Is(err, ErrProtected) || !strings.Contains(err.Error(), "now a dir") {
		t.Errorf("file became a folder: %v", err)
	}
	// changed while the apply runs: the mover's first call rewrites the
	// second item, which is then failed, not moved
	fresh := filepath.Join(home, "Downloads", "fresh.pkg")
	snap = scanAll(t, home)
	app = itemByName(t, moduleOf(t, snap, ModCaches), "com.example.app")
	other := itemByName(t, moduleOf(t, snap, ModCaches), "com.other.app")
	mv := &hookMover{Mover: NewMover(home, now), before: func(p string) {
		if filepath.Dir(p) == app.Path {
			writeFile(t, filepath.Join(other.Path, "new.bin"), 5, time.Time{}) // the folder's mtime changes
		}
	}}
	a, err := StartApply(t.Context(), snap, ids(app, other), ApplyOptions{Mover: mv, Now: now})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	as := a.Snapshot()
	if as.Summary.Trashed != 1 || as.Summary.Failed != 1 || as.Summary.Bytes != app.Bytes {
		t.Errorf("summary %+v", as.Summary)
	}
	if r := as.Results[1]; r.Path != other.Path || r.Action != ActionFailed || !strings.Contains(r.Error, "changed since the scan") {
		t.Errorf("other: %+v", r)
	}
	if !exists(filepath.Join(other.Path, "c.bin")) || !exists(fresh) {
		t.Error("the changed folder was emptied")
	}
	// applying the same contents item twice is refused (the folder changed
	// when its contents moved), so its bytes are never reported twice
	if _, err = StartApply(t.Context(), snap, ids(app), ApplyOptions{Mover: mv, Now: now}); !errors.Is(err, ErrProtected) {
		t.Errorf("second apply: %v", err)
	}
}

// The Homebrew cache is emptied, not moved, and its locks stay: a brew
// run in progress keeps working.
func TestApplyHomebrewKeepsLocks(t *testing.T) {
	home := fakeHome(t)
	snap := scanAll(t, home)
	hb := itemByName(t, moduleOf(t, snap, ModDevCaches), "Homebrew")
	if hb.Note == "" || hb.Kind != "dir" {
		t.Errorf("Homebrew item %+v", hb)
	}
	a, err := StartApply(t.Context(), snap, ids(hb), ApplyOptions{Now: now, Permanent: map[string]bool{ModDevCaches: true}})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	if as := a.Snapshot(); as.Summary.Deleted != 1 || as.Summary.Failed != 0 {
		t.Errorf("summary %+v results %+v", as.Summary, as.Results)
	}
	if !exists(hb.Path) || !exists(filepath.Join(hb.Path, "locks", "a.lock")) {
		t.Error("the Homebrew folder or its locks are gone")
	}
	if exists(filepath.Join(hb.Path, "downloads")) {
		t.Error("the downloads were kept")
	}
}
