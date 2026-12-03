package clean

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// realTemp is t.TempDir with links resolved: on a Mac the temp folder
// lies under /var, a link to /private/var, and the engine refuses paths
// under a link.
func realTemp(t *testing.T) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

// fakeApp lays out an app bundle and two related files and returns the
// items the way apps.Prepare hands them over.
func fakeApp(t *testing.T) (home, bundle string, items []Item) {
	t.Helper()
	home = realTemp(t)
	apps := filepath.Join(realTemp(t), "Applications")
	bundle = filepath.Join(apps, "Demo.app")
	old := fixedNow.Add(-5 * 24 * time.Hour)
	writeFile(t, filepath.Join(bundle, "Contents", "Info.plist"), 100, old)
	writeFile(t, filepath.Join(bundle, "Contents", "MacOS", "Demo"), 900, old)
	mkdir(t, bundle, old)
	support := filepath.Join(home, "Library", "Application Support", "com.example.demo")
	writeFile(t, filepath.Join(support, "db"), 50, old)
	mkdir(t, support, old)
	prefs := filepath.Join(home, "Library", "Preferences", "com.example.demo.plist")
	writeFile(t, prefs, 7, old)
	items = []Item{
		{Path: bundle, Bytes: 1000, Files: 2, Safe: true},
		{Path: support, Bytes: 50, Files: 1, Safe: true},
		{Path: prefs, Bytes: 7, Files: 1, Safe: true},
	}
	return home, bundle, items
}

func TestNewSnapshotForApp(t *testing.T) {
	home, bundle, items := fakeApp(t)
	info := AppInfo{Name: "Demo", ID: "com.example.demo", Path: bundle}
	snap, err := NewSnapshotForApp(home, info, items, now)
	if err != nil {
		t.Fatal(err)
	}
	if snap.Status != StatusDone || snap.Home != home || snap.ID == "" || snap.StartedAt != fixedNow || snap.App != info {
		t.Errorf("header %+v", snap)
	}
	if len(snap.Modules) != 1 || snap.Modules[0].ID != ModApp || snap.Modules[0].Name != "Demo" || snap.Modules[0].Bytes != 1057 {
		t.Errorf("module %+v", snap.Modules)
	}
	for i, it := range snap.Modules[0].Items {
		if it.ID != ItemID(snap.ID, it.Path) || it.Module != ModApp || it.Name != filepath.Base(it.Path) || it.Modified.IsZero() || !it.Safe {
			t.Errorf("item %d: %+v", i, it)
		}
		if want := map[int]string{0: "dir", 1: "dir", 2: "file"}[i]; it.Kind != want {
			t.Errorf("item %d kind %q, want %q", i, it.Kind, want)
		}
	}
	if snap.Progress.Items != 3 || snap.Progress.Bytes != 1057 {
		t.Errorf("progress %+v", snap.Progress)
	}
	data, _ := json.Marshal(snap)
	if !strings.Contains(string(data), `"app":{"name":"Demo","id":"com.example.demo","path":"`) {
		t.Errorf("JSON lacks app: %s", data)
	}
	// an ordinary scan has no app key at all
	data, _ = json.Marshal(ScanSnapshot{})
	if strings.Contains(string(data), `"app"`) {
		t.Errorf("plain snapshot carries app: %s", data)
	}
	// refused: a file outside home that is not the bundle, a bundle under
	// /System, a bundle that is a link, items without the bundle
	outside := filepath.Join(filepath.Dir(bundle), "stray.txt")
	writeFile(t, outside, 1, time.Time{})
	if _, err := NewSnapshotForApp(home, info, append(items, Item{Path: outside}), now); err == nil || !strings.Contains(err.Error(), "outside the home folder") {
		t.Errorf("stray file: %v", err)
	}
	if _, err := NewSnapshotForApp(home, AppInfo{Name: "Safari", Path: "/System/Applications/Safari.app"}, items, now); err == nil || !strings.Contains(err.Error(), "/System") {
		t.Errorf("system app: %v", err)
	}
	if _, err := NewSnapshotForApp(home, info, items[1:], now); err == nil || !strings.Contains(err.Error(), "bundle is not among") {
		t.Errorf("no bundle: %v", err)
	}
	link := filepath.Join(filepath.Dir(bundle), "Link.app")
	if err := os.Symlink(bundle, link); err != nil {
		t.Fatal(err)
	}
	if _, err := NewSnapshotForApp(home, AppInfo{Name: "Link", Path: link}, []Item{{Path: link}}, now); err == nil || !strings.Contains(err.Error(), "symbolic link") {
		t.Errorf("linked bundle: %v", err)
	}
	if _, err := NewSnapshotForApp(home, AppInfo{Name: "X", Path: filepath.Join(filepath.Dir(bundle), "Nope.app")}, items, now); err == nil {
		t.Error("missing bundle accepted")
	}
	if _, err := NewSnapshotForApp(home, AppInfo{Name: "X", Path: outside}, items, now); err == nil || !strings.Contains(err.Error(), "not an app bundle") {
		t.Errorf("plain file as bundle: %v", err)
	}
}

func TestApplyUninstallMovesBundleOnce(t *testing.T) {
	home, bundle, items := fakeApp(t)
	snap, err := NewSnapshotForApp(home, AppInfo{Name: "Demo", ID: "com.example.demo", Path: bundle}, items, now)
	if err != nil {
		t.Fatal(err)
	}
	log := openLog(t)
	mv := &recordingMover{real: NewMover(home, now)}
	a, err := StartApply(t.Context(), snap, ids(snap.Modules[0].Items...), ApplyOptions{Mover: mv, Log: log, Now: now, Permanent: map[string]bool{ModApp: true}})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	as := a.Snapshot()
	if as.Status != StatusDone || as.Summary != (Summary{Trashed: 3, Bytes: 1057}) {
		t.Errorf("summary %+v results %+v", as.Summary, as.Results)
	}
	// the bundle went in one rename, its contents intact
	if len(mv.trashed) != 3 || mv.trashed[0] != bundle || len(mv.deleted) != 0 {
		t.Errorf("mover calls: trashed %v deleted %v (never permanent)", mv.trashed, mv.deleted)
	}
	moved := filepath.Join(DefaultTrashDir(home), "Demo.app")
	if exists(bundle) || !exists(filepath.Join(moved, "Contents", "MacOS", "Demo")) {
		t.Error("the bundle was not moved whole")
	}
	if exists(items[1].Path) || exists(items[2].Path) {
		t.Error("related files still there")
	}
	op, ok := log.Last()
	if !ok || op.Kind != OpUninstall || op.App != "Demo" || len(op.Modules) != 1 || op.Modules[0] != "com.example.demo" || op.Items != 3 || op.Trashed != 3 || op.Bytes != 1057 {
		t.Errorf("logged %+v", op)
	}
	data, _ := json.Marshal(op)
	if !strings.Contains(string(data), `"kind":"uninstall"`) || !strings.Contains(string(data), `"app":"Demo"`) {
		t.Errorf("JSON %s", data)
	}
	// a second apply of the same snapshot finds nothing there
	if _, err := StartApply(t.Context(), snap, ids(snap.Modules[0].Items[0]), ApplyOptions{Mover: mv, Now: now}); !errors.Is(err, ErrProtected) {
		t.Errorf("gone bundle: %v", err)
	}
}

func TestApplyUninstallRefusals(t *testing.T) {
	home, bundle, items := fakeApp(t)
	info := AppInfo{Name: "Demo", ID: "com.example.demo", Path: bundle}
	snap, err := NewSnapshotForApp(home, info, items, now)
	if err != nil {
		t.Fatal(err)
	}
	// an id from another uninstall snapshot
	other, _ := NewSnapshotForApp(home, info, items, now)
	if _, err := StartApply(t.Context(), snap, ids(other.Modules[0].Items[0]), ApplyOptions{Now: now}); !errors.Is(err, ErrUnknownItem) {
		t.Errorf("other snapshot's id: %v", err)
	}
	// a tampered snapshot: the bundle item now points elsewhere outside home
	bad := snap.clone()
	stray := filepath.Join(filepath.Dir(bundle), "Other.app")
	mkdir(t, stray, time.Time{})
	bad.Modules[0].Items[0].Path = stray
	if _, err := StartApply(t.Context(), bad, []string{bad.Modules[0].Items[0].ID}, ApplyOptions{Now: now}); !errors.Is(err, ErrProtected) {
		t.Errorf("other bundle path: %v", err)
	}
	if !exists(stray) {
		t.Error("the other bundle was touched")
	}
	// the app path itself tampered along: still refused, since the path
	// is not the one the snapshot's items listed... unless both are
	// changed, which is a snapshot the engine never built; the bundle
	// must then at least be a plain .app folder outside the system
	bad = snap.clone()
	bad.App.Path = "/System/Applications/Mail.app"
	bad.Modules[0].Items[0].Path = bad.App.Path
	if _, err := StartApply(t.Context(), bad, []string{bad.Modules[0].Items[0].ID}, ApplyOptions{Now: now}); !errors.Is(err, ErrProtected) {
		t.Errorf("system bundle: %v", err)
	}
	// a related item that is a plain file outside home
	bad = snap.clone()
	bad.Modules[0].Items[2].Path = filepath.Join(filepath.Dir(bundle), "x.plist")
	writeFile(t, bad.Modules[0].Items[2].Path, 1, time.Time{})
	if _, err := StartApply(t.Context(), bad, []string{bad.Modules[0].Items[2].ID}, ApplyOptions{Now: now}); !errors.Is(err, ErrProtected) {
		t.Errorf("related file outside home: %v", err)
	}
	// the bundle replaced by a link after the snapshot was built
	target := filepath.Join(realTemp(t), "Target.app")
	mkdir(t, filepath.Join(target, "Contents"), time.Time{})
	if err := os.RemoveAll(bundle); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, bundle); err != nil {
		t.Fatal(err)
	}
	if _, err := StartApply(t.Context(), snap, ids(snap.Modules[0].Items[0]), ApplyOptions{Now: now}); !errors.Is(err, ErrProtected) || !strings.Contains(err.Error(), "symbolic link") {
		t.Errorf("linked bundle: %v", err)
	}
	if !exists(filepath.Join(target, "Contents")) {
		t.Error("the link target was touched")
	}
	// a bundle folder that changed since the snapshot
	os.Remove(bundle)
	mkdir(t, filepath.Join(bundle, "Contents"), time.Time{})
	if _, err := StartApply(t.Context(), snap, ids(snap.Modules[0].Items[0]), ApplyOptions{Now: now}); !errors.Is(err, ErrProtected) || !strings.Contains(err.Error(), "changed since the scan") {
		t.Errorf("changed bundle: %v", err)
	}
}

// A bundle the engine may not rename (installed as root) goes to the
// Finder, which asks for an administrator's password; the Clean
// modules never do that.
func TestApplyUninstallPermissionFallsBackToFinder(t *testing.T) {
	home, bundle, items := fakeApp(t)
	snap, err := NewSnapshotForApp(home, AppInfo{Name: "Demo", ID: "com.example.demo", Path: bundle}, items, now)
	if err != nil {
		t.Fatal(err)
	}
	denied := &os.LinkError{Op: "rename", Old: bundle, New: "x", Err: syscall.EACCES}
	mv := &recordingMover{real: NewMover(home, now), failOn: map[string]error{bundle: denied}}
	var finder []string
	a, err := StartApply(t.Context(), snap, ids(snap.Modules[0].Items...), ApplyOptions{Mover: mv, Now: now, FinderTrash: func(p string) error { finder = append(finder, p); return nil }})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	if as := a.Snapshot(); as.Summary.Trashed != 3 || len(finder) != 1 || finder[0] != bundle {
		t.Errorf("summary %+v finder %v", as.Summary, finder)
	}
	// EPERM too; and without a Finder the item fails
	home, bundle, items = fakeApp(t)
	snap, _ = NewSnapshotForApp(home, AppInfo{Name: "Demo", Path: bundle}, items, now)
	mv = &recordingMover{real: NewMover(home, now), failOn: map[string]error{bundle: &os.LinkError{Err: syscall.EPERM}}}
	a, err = StartApply(t.Context(), snap, ids(snap.Modules[0].Items[0]), ApplyOptions{Mover: mv, Now: now, FinderTrash: func(string) error { return ErrUnsupported }})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	if as := a.Snapshot(); as.Summary.Failed != 1 || !strings.Contains(as.Results[0].Error, ErrUnsupported.Error()) {
		t.Errorf("%+v", as.Results)
	}
	if op := a.Snapshot(); op.Status != StatusDone {
		t.Error("status")
	}
	// a Clean module item with a permission error is not handed to the Finder
	h := fakeHome(t)
	cs := scanAll(t, h)
	old := itemByName(t, moduleOf(t, cs, ModInstallers), "old.dmg")
	mv = &recordingMover{real: NewMover(h, now), failOn: map[string]error{old.Path: denied}}
	finder = nil
	a, err = StartApply(t.Context(), cs, ids(old), ApplyOptions{Mover: mv, Now: now, FinderTrash: func(p string) error { finder = append(finder, p); return nil }})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	if as := a.Snapshot(); as.Summary.Failed != 1 || len(finder) != 0 {
		t.Errorf("clean module: %+v finder %v", as.Summary, finder)
	}
}

func TestOpLogReadsEntriesWithoutApp(t *testing.T) {
	path := filepath.Join(t.TempDir(), "operations.json")
	oldEntry := `[{"id":"a","at":"2026-11-30T12:34:56Z","kind":"clean","modules":["caches"],"items":1,"bytes":5,"trashed":1,"deleted":0,"failed":0,"details":[]}]`
	if err := os.WriteFile(path, []byte(oldEntry), 0o644); err != nil {
		t.Fatal(err)
	}
	l, err := OpenOpLog(path)
	if err != nil {
		t.Fatal(err)
	}
	if op, ok := l.Last(); !ok || op.App != "" || op.Kind != OpClean {
		t.Errorf("old entry %+v", op)
	}
	if err := l.Append(Operation{ID: "b", Kind: OpUninstall, App: "Slack", Modules: []string{"com.tinyspeck.slackmacgap"}}); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(path)
	if !strings.Contains(string(data), `"app": "Slack"`) || strings.Count(string(data), `"app"`) != 1 {
		t.Errorf("file: %s", data)
	}
	if ModuleByIDMust(t, ModApp).PermanentAllowed {
		t.Error("the app module must never allow a permanent delete")
	}
	if len(Modules()) != 5 {
		t.Error("the app module must not be offered on the Clean screen")
	}
}

func ModuleByIDMust(t *testing.T, id string) Module {
	t.Helper()
	m, ok := ModuleByID(id)
	if !ok {
		t.Fatalf("module %s unknown", id)
	}
	return m
}

// A related file that is protected (a cache folder named like a system
// service the app happens to share a name with, or a path under a link)
// is left out of the snapshot and named in the module's errors; it does
// not fail the whole scan. The home boundary still does.
func TestNewSnapshotForAppLeavesProtectedItemsOut(t *testing.T) {
	home, bundle, items := fakeApp(t)
	old := fixedNow.Add(-5 * 24 * time.Hour)
	prot := filepath.Join(cachesDir(home), "CloudKit")
	writeFile(t, filepath.Join(prot, "x"), 5, old)
	mkdir(t, prot, old)
	linkedDir := filepath.Join(home, "Library", "Logs")
	if err := os.Symlink(filepath.Join(home, "Library", "Application Support"), linkedDir); err != nil {
		t.Fatal(err)
	}
	underLink := filepath.Join(linkedDir, "com.example.demo")
	all := append(append([]Item{}, items...), Item{Path: prot, Bytes: 5, Files: 1, Safe: true}, Item{Path: underLink, Bytes: 50, Files: 1, Safe: true}, Item{Path: filepath.Join(cachesDir(home), ".DS_Store"), Bytes: 1, Files: 1})
	snap, err := NewSnapshotForApp(home, AppInfo{Name: "CloudKit", ID: "com.example.demo", Path: bundle}, all, now)
	if err != nil {
		t.Fatal(err)
	}
	m := snap.Modules[0]
	if len(m.Items) != 3 || m.Items[0].Path != bundle || m.Bytes != 1057 || snap.Progress.Items != 3 {
		t.Errorf("items %+v", m.Items)
	}
	for _, it := range m.Items {
		if it.Path == prot || it.Path == underLink {
			t.Errorf("protected item kept: %s", it.Path)
		}
	}
	if len(m.Errors) != 3 || !strings.Contains(m.Errors[0], "protected system cache") || !strings.Contains(m.Errors[1], "inside a symbolic link") || !strings.Contains(m.Errors[2], "bookkeeping") {
		t.Errorf("errors %v", m.Errors)
	}
	if exists(filepath.Join(prot, "x")) != true {
		t.Error("the protected folder was touched")
	}
	// a path outside home is still a refusal of the whole snapshot
	outside := filepath.Join(filepath.Dir(bundle), "stray.txt")
	writeFile(t, outside, 1, old)
	if _, err := NewSnapshotForApp(home, AppInfo{Name: "Demo", Path: bundle}, append(items, Item{Path: outside}), now); err == nil || !strings.Contains(err.Error(), "outside the home folder") {
		t.Errorf("outside home: %v", err)
	}
	if _, err := NewSnapshotForApp(home, AppInfo{Name: "Demo", Path: bundle}, append(items, Item{Path: "Library/x"}), now); err == nil || !strings.Contains(err.Error(), "not a clean absolute path") {
		t.Errorf("relative: %v", err)
	}
}

// The cleanup modules never touch a network volume (spec §3): every
// root lies under the home folder, so a scan lists nothing under
// /Volumes even when the home folder links to one, and an apply refuses
// any item there, whether handed in as a cleanup item or as an app
// bundle. Nothing under /Volumes is created or needed for this: the
// rules refuse the path before looking at the disk.
func TestCleanNeverTouchesANetworkVolume(t *testing.T) {
	home := fakeHome(t)
	// a link from a cache folder to a "mounted share": followed by nothing
	share := filepath.Join(t.TempDir(), "Volumes", "Media")
	writeFile(t, filepath.Join(share, "movie.mkv"), 5000, fixedNow.Add(-30*24*time.Hour))
	if err := os.Symlink(share, filepath.Join(cachesDir(home), "nas")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(share, filepath.Join(home, "Downloads", "nas.zip")); err != nil {
		t.Fatal(err)
	}
	snap := scanAll(t, home)
	for _, r := range Modules() {
		for _, root := range r.Roots(home) {
			if !isWithin(home, root.Path) {
				t.Errorf("module %s root outside home: %s", r.ID, root.Path)
			}
		}
	}
	for _, m := range snap.Modules {
		for _, it := range m.Items {
			if !isWithin(home, it.Path) || strings.Contains(it.Path, "nas") {
				t.Errorf("%s listed %s", m.ID, it.Path)
			}
		}
	}
	// a cleanup item forged onto the share: refused, nothing moved
	bad := snap.clone()
	caches := moduleOf(t, bad, ModCaches)
	bad.Modules[0].Items[0].Path = filepath.Join("/Volumes", "Media", "cache")
	if _, err := StartApply(t.Context(), bad, []string{bad.Modules[0].Items[0].ID}, ApplyOptions{Now: now}); !errors.Is(err, ErrProtected) {
		t.Errorf("item on a volume: %v (module %s)", err, caches.ID)
	}
	for _, p := range []string{"/Volumes/Media/x", "/Volumes/Media"} {
		if why := ProtectReason(home, p); why != "outside the home folder" {
			t.Errorf("ProtectReason(%s) = %q", p, why)
		}
	}
	// an app bundle on the share: refused by the snapshot builder and
	// by the apply, whatever the snapshot says
	if why := appBundleReason("/Volumes/Media/Tool.app"); why != "inside /Volumes" {
		t.Errorf("appBundleReason = %q", why)
	}
	if _, err := NewSnapshotForApp(home, AppInfo{Name: "Tool", Path: "/Volumes/Media/Tool.app"}, []Item{{Path: "/Volumes/Media/Tool.app"}}, now); err == nil || !strings.Contains(err.Error(), "/Volumes") {
		t.Errorf("snapshot for an app on a volume: %v", err)
	}
	_, bundle, items := fakeApp(t)
	as, err := NewSnapshotForApp(home, AppInfo{Name: "Demo", ID: "com.example.demo", Path: bundle}, items[:1], now)
	if err != nil {
		t.Fatal(err)
	}
	as.App.Path = "/Volumes/Media/Demo.app"
	as.Modules[0].Items[0].Path = as.App.Path
	if _, err := StartApply(t.Context(), as, []string{as.Modules[0].Items[0].ID}, ApplyOptions{Now: now}); !errors.Is(err, ErrProtected) {
		t.Errorf("bundle on a volume: %v", err)
	}
	if !exists(filepath.Join(share, "movie.mkv")) {
		t.Error("the share was touched")
	}
}
