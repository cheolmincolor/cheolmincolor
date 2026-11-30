package clean

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"
)

func TestModulesOrder(t *testing.T) {
	var ids []string
	for _, m := range Modules() {
		ids = append(ids, m.ID)
	}
	want := []string{"caches", "logs", "installers", "devcaches", "trash"}
	if !reflect.DeepEqual(ids, want) {
		t.Fatalf("Modules() order %v, want %v", ids, want)
	}
	data, _ := json.Marshal(Modules()[0])
	for _, key := range []string{`"id"`, `"name"`, `"description"`, `"defaultOn"`, `"permanentAllowed"`} {
		if !strings.Contains(string(data), key) {
			t.Errorf("Module JSON lacks %s: %s", key, data)
		}
	}
	for _, m := range Modules() {
		if m.ID == ModTrash && m.PermanentAllowed {
			t.Error("trash must not allow permanent delete")
		}
		if len(m.Roots("/Users/x")) == 0 {
			t.Errorf("%s has no roots", m.ID)
		}
	}
}

func TestScanFakeHome(t *testing.T) {
	home := fakeHome(t)
	snap := scanAll(t, home)
	if snap.Home != home || snap.ID == "" || snap.StartedAt != fixedNow || snap.EndedAt != fixedNow {
		t.Errorf("header: %+v", snap)
	}
	if snap.Denied {
		t.Error("nothing was denied")
	}
	if snap.Progress.ModulesDone != 5 || snap.Progress.ModulesTotal != 5 {
		t.Errorf("progress %+v", snap.Progress)
	}

	caches := moduleOf(t, snap, ModCaches)
	got := names(caches)
	sort.Strings(got)
	if want := []string{"com.example.app", "com.other.app", "loose.cache"}; !reflect.DeepEqual(got, want) {
		t.Errorf("caches items %v, want %v (protected names, symlinks, .DS_Store and Homebrew must not be listed)", got, want)
	}
	app := itemByName(t, caches, "com.example.app")
	if app.Bytes != 1500 || app.Files != 2 || app.Kind != "dir" || !app.Safe || app.Note == "" || app.Module != ModCaches {
		t.Errorf("com.example.app: %+v", app)
	}
	if app.ID != ItemID(snap.ID, app.Path) || len(app.ID) != 16 {
		t.Errorf("id %q", app.ID)
	}
	if caches.Bytes != 1500+300+7 {
		t.Errorf("caches bytes %d", caches.Bytes)
	}
	if caches.Items[0].Name != "com.example.app" {
		t.Errorf("items should be sorted by size, got %v", names(caches))
	}
	loose := itemByName(t, caches, "loose.cache")
	if loose.Kind != "file" || loose.Files != 1 || loose.Bytes != 7 {
		t.Errorf("loose.cache: %+v", loose)
	}

	logs := moduleOf(t, snap, ModLogs)
	if logs.Bytes != 1000 || len(logs.Items) != 2 {
		t.Errorf("logs: %d bytes, %v", logs.Bytes, names(logs))
	}

	inst := moduleOf(t, snap, ModInstallers)
	got = names(inst)
	sort.Strings(got)
	if want := []string{"Old.ZIP", "old.dmg"}; !reflect.DeepEqual(got, want) {
		t.Errorf("installers %v, want %v", got, want)
	}
	for _, it := range inst.Items {
		if !it.Safe || it.Kind != "file" {
			t.Errorf("installer %+v", it)
		}
	}

	dev := moduleOf(t, snap, ModDevCaches)
	got = names(dev)
	sort.Strings(got)
	if want := []string{"Homebrew", "_cacache", "go-build"}; !reflect.DeepEqual(got, want) {
		t.Errorf("devcaches %v, want %v (only roots that exist)", got, want)
	}
	if hb := itemByName(t, dev, "Homebrew"); hb.Bytes != 2001 {
		t.Errorf("Homebrew bytes %d", hb.Bytes)
	}
	if dev.Errors != nil {
		t.Errorf("missing devcache roots must not be errors: %v", dev.Errors)
	}

	trash := moduleOf(t, snap, ModTrash)
	if len(trash.Items) != 1 || trash.Items[0].Name != "Trash" || trash.Items[0].Bytes != 250 || trash.Items[0].Safe {
		t.Errorf("trash: %+v", trash.Items)
	}
	if snap.Progress.Items != 3+2+2+3+1 || snap.Progress.Bytes != 1807+1000+5050+4001+250 {
		t.Errorf("progress %+v", snap.Progress)
	}

	// every listed path is inside a root of its module and not protected
	for _, m := range snap.Modules {
		mod, _ := ModuleByID(m.ID)
		for _, it := range m.Items {
			if _, ok := rootOf(it.Path, mod.Roots(home)); !ok {
				t.Errorf("%s is not inside a root of %s", it.Path, m.ID)
			}
			if m.ID != ModTrash && ProtectReason(home, it.Path) != "" {
				t.Errorf("%s is protected", it.Path)
			}
		}
	}
}

func TestScanInstallerDays(t *testing.T) {
	home := fakeHome(t)
	s := StartScan(t.Context(), Options{Home: home, Now: now, InstallerDays: 1}, []string{ModInstallers})
	s.Wait()
	got := names(moduleOf(t, s.Snapshot(), ModInstallers))
	sort.Strings(got)
	if want := []string{"Old.ZIP", "fresh.pkg", "old.dmg"}; !reflect.DeepEqual(got, want) {
		t.Errorf("1 day: %v, want %v", got, want)
	}
	s = StartScan(t.Context(), Options{Home: home, Now: now, InstallerDays: 60}, []string{ModInstallers})
	s.Wait()
	if got := names(moduleOf(t, s.Snapshot(), ModInstallers)); len(got) != 0 {
		t.Errorf("60 days: %v", got)
	}
}

func TestScanSafeByAge(t *testing.T) {
	home := fakeHome(t)
	recent := filepath.Join(cachesDir(home), "com.busy.app")
	writeFile(t, filepath.Join(recent, "x"), 10, fixedNow.Add(-time.Hour))
	mkdir(t, recent, fixedNow.Add(-time.Hour))
	snap := scanAll(t, home)
	if it := itemByName(t, moduleOf(t, snap, ModCaches), "com.busy.app"); it.Safe {
		t.Error("a folder written in the last day is not safe by default")
	}
}

func TestScanDefaultModules(t *testing.T) {
	home := fakeHome(t)
	s := StartScan(t.Context(), Options{Home: home, Now: now}, nil)
	s.Wait()
	var ids []string
	for _, m := range s.Snapshot().Modules {
		ids = append(ids, m.ID)
	}
	if want := []string{"caches", "logs", "installers"}; !reflect.DeepEqual(ids, want) {
		t.Errorf("default modules %v, want %v", ids, want)
	}
	s = StartScan(t.Context(), Options{Home: home, Now: now}, []string{"trash", "nope", "caches"})
	s.Wait()
	ids = nil
	for _, m := range s.Snapshot().Modules {
		ids = append(ids, m.ID)
	}
	if want := []string{"caches", "trash"}; !reflect.DeepEqual(ids, want) {
		t.Errorf("requested modules %v, want %v (fixed order, unknown ignored)", ids, want)
	}
}

func TestScanDeniedIsCounted(t *testing.T) {
	home := fakeHome(t)
	deniedDir := filepath.Join(cachesDir(home), "com.example.app", "sub")
	deniedRoot := moduleRoots(ModLogs, home)[0].Path
	opts := Options{Home: home, Now: now, ReadDir: func(p string) ([]fs.DirEntry, error) {
		if p == deniedDir || p == deniedRoot {
			return nil, &fs.PathError{Op: "open", Path: p, Err: fs.ErrPermission}
		}
		return os.ReadDir(p)
	}}
	s := StartScan(t.Context(), opts, allModuleIDs())
	s.Wait()
	snap := s.Snapshot()
	if snap.Status != StatusDone {
		t.Fatalf("status %q: a permission error must never fail the scan", snap.Status)
	}
	if !snap.Denied {
		t.Error("snapshot.Denied should be set")
	}
	caches := moduleOf(t, snap, ModCaches)
	if caches.Denied != 1 || len(caches.Errors) != 0 {
		t.Errorf("caches denied %d errors %v", caches.Denied, caches.Errors)
	}
	if app := itemByName(t, caches, "com.example.app"); app.Bytes != 1000 || app.Files != 1 {
		t.Errorf("the readable part is still measured: %+v", app)
	}
	logs := moduleOf(t, snap, ModLogs)
	if logs.Denied != 1 || len(logs.Items) != 0 {
		t.Errorf("logs: %+v", logs)
	}
	if other := moduleOf(t, snap, ModInstallers); other.Denied != 0 {
		t.Errorf("installers denied %d", other.Denied)
	}
}

func TestScanOtherErrorsRecorded(t *testing.T) {
	home := fakeHome(t)
	opts := Options{Home: home, Now: now, ReadDir: func(p string) ([]fs.DirEntry, error) {
		if p == cachesDir(home) {
			return nil, &fs.PathError{Op: "open", Path: p, Err: errors.New("input/output error")}
		}
		return os.ReadDir(p)
	}}
	s := StartScan(t.Context(), opts, []string{ModCaches})
	s.Wait()
	snap := s.Snapshot()
	m := moduleOf(t, snap, ModCaches)
	if snap.Status != StatusDone || snap.Denied || m.Denied != 0 || len(m.Errors) != 1 {
		t.Errorf("%+v", m)
	}
}

func TestScanCancel(t *testing.T) {
	home := fakeHome(t)
	// a big tree so the walk takes a while
	for i := 0; i < 200; i++ {
		writeFile(t, filepath.Join(cachesDir(home), "big", "d", string(rune('a'+i%26)), strings.Repeat("x", i%7+1)), 1, time.Time{})
	}
	ctx, cancel := context.WithCancel(context.Background())
	entered := make(chan struct{}, 1)
	release := make(chan struct{})
	opts := Options{Home: home, Now: now, ReadDir: func(p string) ([]fs.DirEntry, error) {
		if filepath.Base(p) == "big" {
			select {
			case entered <- struct{}{}:
			default:
			}
			<-release
		}
		return os.ReadDir(p)
	}}
	s := StartScan(ctx, opts, allModuleIDs())
	<-entered
	if st := s.Snapshot(); st.Status != StatusScanning || st.Progress.Current == "" {
		t.Errorf("while scanning: %+v", st.Progress)
	}
	cancel()
	close(release)
	s.Wait()
	snap := s.Snapshot()
	if snap.Status != StatusCancelled {
		t.Fatalf("status %q", snap.Status)
	}
	if snap.Progress.ModulesDone >= 5 {
		t.Errorf("the scan went on after cancel: %+v", snap.Progress)
	}
	if snap.Progress.Current != "" || snap.EndedAt.IsZero() {
		t.Errorf("not closed off: %+v", snap)
	}
	s.Cancel() // idempotent
}

func TestSnapshotIsACopy(t *testing.T) {
	home := fakeHome(t)
	s := StartScan(t.Context(), Options{Home: home, Now: now}, allModuleIDs())
	s.Wait()
	a := s.Snapshot()
	a.Modules[0].Items[0].Name = "changed"
	a.Modules[0].Items = nil
	b := s.Snapshot()
	if len(b.Modules[0].Items) == 0 || b.Modules[0].Items[0].Name == "changed" {
		t.Error("snapshot shares memory with the scan")
	}
	data, err := json.Marshal(b)
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{`"status":"done"`, `"id":`, `"home":`, `"startedAt"`, `"endedAt"`, `"modulesDone"`, `"modulesTotal"`, `"current"`, `"items"`, `"bytes"`, `"modules"`, `"denied":false`, `"files"`, `"modified"`, `"kind"`, `"safe"`, `"module"`, `"path"`, `"name"`} {
		if !strings.Contains(string(data), key) {
			t.Errorf("JSON lacks %s", key)
		}
	}
}

func TestScanNoHome(t *testing.T) {
	s := StartScan(t.Context(), Options{Home: filepath.Join(t.TempDir(), "missing"), Now: now}, allModuleIDs())
	s.Wait()
	if snap := s.Snapshot(); snap.Status != StatusDone || snap.Progress.Items != 0 {
		t.Errorf("an empty home scans to nothing: %+v", snap)
	}
}

// A root that is a symbolic link, or lies under one, is never entered:
// a user who moved a cache folder to another disk with a link must not
// have the engine follow it out of the home folder.
func TestScanRefusesLinkedRoots(t *testing.T) {
	home := t.TempDir()
	outside := t.TempDir()
	writeFile(t, filepath.Join(outside, "caches", "Foo", "secret.txt"), 10, fixedNow.Add(-10*24*time.Hour))
	writeFile(t, filepath.Join(outside, "caches", "go-build", "x"), 10, fixedNow.Add(-10*24*time.Hour))
	writeFile(t, filepath.Join(outside, "dl", "old.dmg"), 10, fixedNow.Add(-40*24*time.Hour))
	if err := os.MkdirAll(filepath.Dir(cachesDir(home)), 0o755); err != nil {
		t.Fatal(err)
	}
	// the caches root itself is a link (RootChildren), and so is the parent
	// of the go-build devcaches root (RootSelf); Downloads too (RootFiles)
	if err := os.Symlink(filepath.Join(outside, "caches"), cachesDir(home)); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(outside, "dl"), filepath.Join(home, "Downloads")); err != nil {
		t.Fatal(err)
	}
	snap := scanAll(t, home)
	for _, id := range []string{ModCaches, ModInstallers, ModDevCaches} {
		m := moduleOf(t, snap, id)
		if len(m.Items) != 0 {
			t.Errorf("%s listed %v through a link", id, names(m))
		}
	}
	if errs := moduleOf(t, snap, ModCaches).Errors; len(errs) != 1 || !strings.Contains(errs[0], "symbolic link") {
		t.Errorf("the linked root should be reported once: %v", errs)
	}
	// a snapshot that claims such a path is refused by the apply too
	bad := snap.clone()
	bad.Modules[0].Items = []Item{{ID: "x", Module: ModCaches, Path: filepath.Join(cachesDir(home), "Foo"), Kind: "dir"}}
	if _, err := StartApply(t.Context(), bad, []string{"x"}, ApplyOptions{Now: now}); !errors.Is(err, ErrProtected) {
		t.Errorf("apply through a link: %v", err)
	}
	if !exists(filepath.Join(outside, "caches", "Foo", "secret.txt")) || !exists(filepath.Join(outside, "dl", "old.dmg")) {
		t.Error("something outside the home folder was touched")
	}
}
