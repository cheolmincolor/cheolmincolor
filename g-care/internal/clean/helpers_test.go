package clean

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// fixedNow is the clock the tests inject.
var fixedNow = time.Date(2026, 11, 30, 12, 34, 56, 0, time.UTC)

func now() time.Time { return fixedNow }

func writeFile(t *testing.T, path string, size int, modified time.Time) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, make([]byte, size), 0o644); err != nil {
		t.Fatal(err)
	}
	if !modified.IsZero() {
		if err := os.Chtimes(path, modified, modified); err != nil {
			t.Fatal(err)
		}
	}
}

func mkdir(t *testing.T, path string, modified time.Time) {
	t.Helper()
	if err := os.MkdirAll(path, 0o755); err != nil {
		t.Fatal(err)
	}
	if !modified.IsZero() {
		if err := os.Chtimes(path, modified, modified); err != nil {
			t.Fatal(err)
		}
	}
}

// fakeHome fills a home folder with something for every module and
// returns it. Sizes are chosen so each item is recognisable.
func fakeHome(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	old := fixedNow.Add(-10 * 24 * time.Hour)
	caches := cachesDir(home)
	// caches: two app folders (contents), one file, protected names, a symlink
	writeFile(t, filepath.Join(caches, "com.example.app", "a.bin"), 1000, old)
	writeFile(t, filepath.Join(caches, "com.example.app", "sub", "b.bin"), 500, old)
	mkdir(t, filepath.Join(caches, "com.example.app"), old)
	writeFile(t, filepath.Join(caches, "com.other.app", "c.bin"), 300, old)
	mkdir(t, filepath.Join(caches, "com.other.app"), old)
	writeFile(t, filepath.Join(caches, "loose.cache"), 7, old)
	writeFile(t, filepath.Join(caches, "com.apple.bird", "x"), 9999, old)
	writeFile(t, filepath.Join(caches, "CloudKit", "x"), 9999, old)
	writeFile(t, filepath.Join(caches, "com.apple.Safari.Extensions", "x"), 9999, old)
	writeFile(t, filepath.Join(caches, "com.apple.akd", "x"), 9999, old)
	writeFile(t, filepath.Join(caches, ".DS_Store"), 1, old)
	if err := os.Symlink(filepath.Join(home, "Documents"), filepath.Join(caches, "linked")); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(home, "Documents", "keep.txt"), 123, old)
	// Homebrew is a devcaches root: not listed by caches
	writeFile(t, filepath.Join(homebrewCache(home), "downloads", "pkg.tar.gz"), 2000, old)
	writeFile(t, filepath.Join(homebrewCache(home), "locks", "a.lock"), 1, old)
	// logs
	logs := moduleRoots(ModLogs, home)[0].Path
	writeFile(t, filepath.Join(logs, "app.log"), 400, old)
	writeFile(t, filepath.Join(logs, "App", "today.log"), 600, old)
	mkdir(t, filepath.Join(logs, "App"), old)
	// installers: one old, one fresh, one wrong extension, one folder
	dl := filepath.Join(home, "Downloads")
	writeFile(t, filepath.Join(dl, "old.dmg"), 5000, fixedNow.Add(-40*24*time.Hour))
	writeFile(t, filepath.Join(dl, "Old.ZIP"), 50, fixedNow.Add(-31*24*time.Hour))
	writeFile(t, filepath.Join(dl, "fresh.pkg"), 70, fixedNow.Add(-2*24*time.Hour))
	writeFile(t, filepath.Join(dl, "photo.jpg"), 80, fixedNow.Add(-90*24*time.Hour))
	writeFile(t, filepath.Join(dl, "folder.zip", "x"), 90, fixedNow.Add(-90*24*time.Hour))
	// devcaches: npm and go-build exist, the rest do not
	writeFile(t, filepath.Join(home, ".npm", "_cacache", "idx"), 800, old)
	mkdir(t, filepath.Join(home, ".npm", "_cacache"), old)
	// the Go build cache lives under the platform's caches folder
	// (~/Library/Caches on a Mac, ~/.cache elsewhere): the same place
	// modules_*.go lists as the devcaches root
	writeFile(t, filepath.Join(cachesDir(home), "go-build", "00", "x"), 1200, old)
	mkdir(t, filepath.Join(cachesDir(home), "go-build"), old)
	// trash
	writeFile(t, filepath.Join(DefaultTrashDir(home), "gone.txt"), 250, old)
	return home
}

func allModuleIDs() []string {
	var ids []string
	for _, m := range Modules() {
		ids = append(ids, m.ID)
	}
	return ids
}

func scanAll(t *testing.T, home string) ScanSnapshot {
	t.Helper()
	s := StartScan(t.Context(), Options{Home: home, Now: now}, allModuleIDs())
	s.Wait()
	snap := s.Snapshot()
	if snap.Status != StatusDone {
		t.Fatalf("status %q, error %q", snap.Status, snap.Error)
	}
	return snap
}

func moduleOf(t *testing.T, snap ScanSnapshot, id string) ModuleResult {
	t.Helper()
	for _, m := range snap.Modules {
		if m.ID == id {
			return m
		}
	}
	t.Fatalf("module %s not in snapshot", id)
	return ModuleResult{}
}

func itemByName(t *testing.T, m ModuleResult, name string) Item {
	t.Helper()
	for _, it := range m.Items {
		if it.Name == name {
			return it
		}
	}
	t.Fatalf("item %s not in module %s", name, m.ID)
	return Item{}
}

func names(m ModuleResult) []string {
	var out []string
	for _, it := range m.Items {
		out = append(out, it.Name)
	}
	return out
}

func exists(path string) bool {
	_, err := os.Lstat(path)
	return err == nil
}
