package apps

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"gcare/internal/clean"
)

// fakeMover fails chosen paths and otherwise renames into the Trash.
type fakeMover struct {
	real    clean.Mover
	failOn  map[string]error
	trashed []string
}

func (m *fakeMover) Trash(p string) (string, error) {
	if err := m.failOn[p]; err != nil {
		return "", err
	}
	dest, err := m.real.Trash(p)
	if err == nil {
		m.trashed = append(m.trashed, p)
	}
	return dest, err
}

func (m *fakeMover) Delete(p string) error { return errors.New("never") }

func listed(t *testing.T, home, dir string, running []string) []App {
	t.Helper()
	apps, err := List(Options{Home: home, Dirs: []string{dir}, Running: func() []string { return running }, Sizes: NewSizeCache(time.Minute), Now: now})
	if err != nil {
		t.Fatal(err)
	}
	return apps
}

func TestPrepareBuildsSnapshot(t *testing.T) {
	home, sysLib := fakeLibrary(t)
	dir := filepath.Join(realTemp(t), "Applications")
	bundle := writeApp(t, dir, "Foo", xmlPlist("com.foo.app", "Foo", "", "1.0", "Foo"), "", 100)
	app := appByName(t, listed(t, home, dir, nil), "Foo")
	files, _, err := related(home, sysLib, app)
	if err != nil {
		t.Fatal(err)
	}
	snap, err := Prepare(home, app, files)
	if err != nil {
		t.Fatal(err)
	}
	if snap.Status != clean.StatusDone || snap.Home != home || snap.ID == "" || snap.App != (clean.AppInfo{Name: "Foo", ID: "com.foo.app", Path: bundle}) {
		t.Errorf("header %+v", snap)
	}
	if len(snap.Modules) != 1 || snap.Modules[0].ID != clean.ModApp || snap.Modules[0].Name != "Foo" || len(snap.Modules[0].Items) != len(files) {
		t.Errorf("module %+v", snap.Modules)
	}
	for i, it := range snap.Modules[0].Items {
		f := files[i]
		if it.Path != f.Path || it.ID != clean.ItemID(snap.ID, f.Path) || it.Module != clean.ModApp || it.Bytes != f.Bytes || it.Files != f.Files || !it.Modified.Equal(f.Modified) || it.Safe != f.Safe || it.Note != f.Category {
			t.Errorf("item %d %+v vs %+v", i, it, f)
		}
		if it.Kind != "dir" && it.Kind != "file" {
			t.Errorf("item %d kind %q", i, it.Kind)
		}
	}
	if snap.Modules[0].Items[0].Kind != "dir" || snap.Modules[0].Items[0].Path != bundle {
		t.Error("the bundle is the first item, a folder")
	}
	if _, err := Prepare(home, app, files[1:]); err == nil {
		t.Error("related files without the bundle accepted")
	}
	if _, err := Prepare(home, app, nil); err == nil {
		t.Error("no files accepted")
	}
}

func TestPrepareRefuses(t *testing.T) {
	home, sysLib := fakeLibrary(t)
	dir, paths := fakeApplications(t)
	running := []string{"  42 " + paths["MailMate"] + "/Contents/MacOS/MailMate"}
	apps := listed(t, home, dir, running)
	for name, want := range map[string]string{"Mail": ReasonApple, "G-Care": ReasonSelf, "MailMate": ReasonRunning, "NoPlist": ReasonNoID} {
		a := appByName(t, apps, name)
		files, _, err := related(home, sysLib, a)
		if err != nil {
			t.Fatal(err)
		}
		_, err = Prepare(home, a, files)
		var nr *NotRemovableError
		if !errors.As(err, &nr) || nr.Reason != want || !errors.Is(err, ErrNotRemovable) || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: %v, want reason %s", name, err, want)
		}
	}
	// a forged App: Removable set by hand on something the rules refuse
	slack := appByName(t, apps, "Slack")
	files, _, _ := related(home, sysLib, slack)
	for _, tc := range []struct {
		app  App
		want string
	}{
		{App{Path: slack.Path, Name: "Slack", ID: "com.apple.Slack", Removable: true}, ReasonApple},
		{App{Path: slack.Path, Name: "Slack", ID: DefaultSelfBundleID, Removable: true}, ReasonSelf},
		{App{Path: "/Volumes/USB/Slack.app", Name: "Slack", ID: "com.x.y", Removable: true}, ReasonVolume},
		{App{Path: "/System/Applications/Slack.app", Name: "Slack", ID: "com.x.y", Removable: true}, ReasonApple},
		{App{Path: slack.Path, Name: "Slack", Removable: true}, ReasonNoID},
		{App{Path: slack.Path, Name: "Slack", ID: "com.x.y", Removable: false}, ReasonNoID},
	} {
		_, err := Prepare(home, tc.app, files)
		var nr *NotRemovableError
		if !errors.As(err, &nr) || nr.Reason != tc.want {
			t.Errorf("%+v: %v, want %s", tc.app, err, tc.want)
		}
	}
	// a bundle that is a link is refused even with everything else right
	link := filepath.Join(dir, "Linked.app")
	if err := os.Symlink(slack.Path, link); err != nil {
		t.Fatal(err)
	}
	linked := App{Path: link, Name: "Linked", ID: "com.x.linked", Removable: true}
	if _, _, err := related(home, sysLib, linked); err == nil {
		t.Error("Related accepted a linked bundle")
	}
	if _, err := Prepare(home, linked, []RelatedFile{{Path: link, Category: CategoryApp}}); err == nil || !strings.Contains(err.Error(), "symbolic link") {
		t.Errorf("Prepare with a linked bundle: %v", err)
	}
}

func TestUninstallThroughApply(t *testing.T) {
	home, sysLib := fakeLibrary(t)
	dir := filepath.Join(realTemp(t), "Applications")
	bundle := writeApp(t, dir, "Foo", xmlPlist("com.foo.app", "Foo", "", "1.0", "Foo"), "", 100)
	app := appByName(t, listed(t, home, dir, nil), "Foo")
	files, _, _ := related(home, sysLib, app)
	snap, err := Prepare(home, app, files)
	if err != nil {
		t.Fatal(err)
	}
	log, err := clean.OpenOpLog(filepath.Join(realTemp(t), "operations.json"))
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, it := range snap.Modules[0].Items {
		ids = append(ids, it.ID)
	}
	// an id from outside the snapshot refuses the whole request
	other, _ := Prepare(home, app, files)
	if _, err := clean.StartApply(t.Context(), snap, append(ids, other.Modules[0].Items[0].ID), clean.ApplyOptions{Now: now}); !errors.Is(err, clean.ErrUnknownItem) {
		t.Errorf("foreign id: %v", err)
	}
	if !exists(bundle) {
		t.Fatal("the bundle was touched by a refused request")
	}
	mv := &fakeMover{real: clean.NewMover(home, now)}
	var finder []string
	a, err := clean.StartApply(t.Context(), snap, ids, clean.ApplyOptions{Mover: mv, Log: log, Now: now, FinderTrash: func(p string) error { finder = append(finder, p); return nil }})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	as := a.Snapshot()
	if as.Status != clean.StatusDone || as.Summary.Trashed != len(files) || as.Summary.Failed != 0 || len(finder) != 0 {
		t.Errorf("summary %+v results %+v finder %v", as.Summary, as.Results, finder)
	}
	if mv.trashed[0] != bundle || len(mv.trashed) != len(files) {
		t.Errorf("mover calls %v: the bundle goes first, in one rename", mv.trashed)
	}
	if exists(bundle) || !exists(filepath.Join(clean.DefaultTrashDir(home), "Foo.app", "Contents", "MacOS", "Foo")) {
		t.Error("bundle not moved whole")
	}
	for _, f := range files {
		if exists(f.Path) {
			t.Errorf("%s still there", f.Path)
		}
	}
	// nothing else in the Library moved
	for _, keep := range []string{"Application Support/com.foo.app2", "Application Support/FooBar", "Caches/com.foo.application", "Preferences/com.foo.app2.plist", "Group Containers/ABC123.com.foo.app2", "LaunchAgents/com.foo.app2.plist"} {
		if !exists(filepath.Join(home, "Library", keep)) {
			t.Errorf("%s was removed", keep)
		}
	}
	op, ok := log.Last()
	if !ok || op.Kind != clean.OpUninstall || op.App != "Foo" || len(op.Modules) != 1 || op.Modules[0] != "com.foo.app" || op.Items != len(files) || op.Trashed != len(files) || op.Bytes != as.Summary.Bytes {
		t.Errorf("logged %+v", op)
	}
}

func TestUninstallRootOwnedAppGoesToFinder(t *testing.T) {
	home, sysLib := fakeLibrary(t)
	dir := filepath.Join(realTemp(t), "Applications")
	bundle := writeApp(t, dir, "Foo", xmlPlist("com.foo.app", "Foo", "", "1.0", "Foo"), "", 100)
	app := appByName(t, listed(t, home, dir, nil), "Foo")
	files, _, _ := related(home, sysLib, app)
	snap, err := Prepare(home, app, files)
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, it := range snap.Modules[0].Items {
		ids = append(ids, it.ID)
	}
	denied := &os.LinkError{Op: "rename", Old: bundle, New: filepath.Join(clean.DefaultTrashDir(home), "Foo.app"), Err: syscall.EACCES}
	mv := &fakeMover{real: clean.NewMover(home, now), failOn: map[string]error{bundle: denied}}
	var finder []string
	a, err := clean.StartApply(t.Context(), snap, ids, clean.ApplyOptions{Mover: mv, Now: now, FinderTrash: func(p string) error { finder = append(finder, p); return nil }})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	as := a.Snapshot()
	if as.Summary.Trashed != len(files) || as.Summary.Failed != 0 {
		t.Errorf("summary %+v results %+v", as.Summary, as.Results)
	}
	if len(finder) != 1 || finder[0] != bundle {
		t.Errorf("Finder calls %v, want just the bundle", finder)
	}
	if as.Results[0].Action != clean.ActionTrashed || as.Results[0].Path != bundle {
		t.Errorf("bundle result %+v", as.Results[0])
	}
	// a cross-device bundle takes the same road
	home, sysLib = fakeLibrary(t)
	bundle = writeApp(t, dir, "Bar", xmlPlist("com.bar.app", "Bar", "", "1.0", "Bar"), "", 100)
	app = appByName(t, listed(t, home, dir, nil), "Bar")
	files, _, _ = related(home, sysLib, app)
	snap, _ = Prepare(home, app, files)
	mv = &fakeMover{real: clean.NewMover(home, now), failOn: map[string]error{bundle: clean.ErrCrossDevice}}
	finder = nil
	a, err = clean.StartApply(t.Context(), snap, []string{snap.Modules[0].Items[0].ID}, clean.ApplyOptions{Mover: mv, Now: now, FinderTrash: func(p string) error { finder = append(finder, p); return nil }})
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	if as := a.Snapshot(); as.Summary.Trashed != 1 || len(finder) != 1 {
		t.Errorf("cross-device: %+v finder %v", as.Summary, finder)
	}
}

// An app without a bundle id is refused by Prepare, but Listing still
// builds its snapshot so the files found by name can be shown: every
// item unselected, the bundle first, ids like any snapshot's.
func TestListingShowsNameOnlyFilesUnselected(t *testing.T) {
	home, sysLib := fakeLibrary(t)
	dir, _ := fakeApplications(t)
	apps := listed(t, home, dir, nil)
	np := appByName(t, apps, "NoPlist")
	if np.Reason != ReasonNoID || np.Removable {
		t.Fatalf("NoPlist %+v", np)
	}
	writeFile(t, filepath.Join(home, "Library", "Application Support", "NoPlist", "x"), 10, fixedNow.Add(-time.Hour))
	files, _, err := related(home, sysLib, np)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) < 2 {
		t.Fatalf("name-only files not found: %+v", files)
	}
	if _, err := Prepare(home, np, files); !errors.Is(err, ErrNotRemovable) {
		t.Errorf("Prepare: %v", err)
	}
	snap, err := Listing(home, np, files)
	if err != nil {
		t.Fatal(err)
	}
	items := snap.Modules[0].Items
	if len(items) != len(files) || items[0].Path != np.Path || items[0].Note != CategoryApp || snap.App.ID != "" || snap.App.Name != "NoPlist" {
		t.Errorf("snapshot %+v", snap)
	}
	for _, it := range items {
		if it.Safe || it.ID != clean.ItemID(snap.ID, it.Path) {
			t.Errorf("item %+v: must be unselected", it)
		}
	}
	// a removable app's Listing keeps the selection; a forged Safe on a
	// refused app is dropped
	slack := appByName(t, apps, "Slack")
	sf, _, _ := related(home, sysLib, slack)
	if snap, err := Listing(home, slack, sf); err != nil || !snap.Modules[0].Items[0].Safe {
		t.Errorf("removable app: %v %+v", err, snap.Modules)
	}
	forged := slack
	forged.Removable, forged.Reason = false, ReasonApple
	if snap, err := Listing(home, forged, sf); err != nil || snap.Modules[0].Items[0].Safe {
		t.Errorf("refused app: %v", err)
	}
	// Listing still refuses a bundle the engine never removes
	if _, err := Listing(home, App{Path: "/Volumes/USB/X.app", Name: "X"}, []RelatedFile{{Path: "/Volumes/USB/X.app", Category: CategoryApp}}); err == nil {
		t.Error("a bundle on another volume accepted")
	}
}
