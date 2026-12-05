package clean

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"testing"
	"time"
)

func TestTrashRenameAndCollision(t *testing.T) {
	home := t.TempDir()
	mv := NewMover(home, now)
	if mv.TrashDir != DefaultTrashDir(home) {
		t.Fatalf("trash dir %s", mv.TrashDir)
	}
	src := filepath.Join(home, "Downloads", "old.dmg")
	writeFile(t, src, 10, time.Time{})
	dest, err := mv.Trash(src)
	if err != nil {
		t.Fatal(err)
	}
	if dest != filepath.Join(mv.TrashDir, "old.dmg") || exists(src) || !exists(dest) {
		t.Errorf("first move: %s", dest)
	}
	// same name again: Finder-style time suffix before the extension
	writeFile(t, src, 20, time.Time{})
	dest, err = mv.Trash(src)
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(mv.TrashDir, "old 12.34.56.dmg"); dest != want || !exists(dest) {
		t.Errorf("second move: %s, want %s", dest, want)
	}
	// and again at the same second: a counter
	writeFile(t, src, 30, time.Time{})
	dest, err = mv.Trash(src)
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(mv.TrashDir, "old 12.34.56 2.dmg"); dest != want {
		t.Errorf("third move: %s, want %s", dest, want)
	}
	// a folder keeps its dots and gets the suffix at the end
	dir := filepath.Join(home, "Library", "Caches", "com.example.app")
	writeFile(t, filepath.Join(dir, "x"), 1, time.Time{})
	if _, err := mv.Trash(dir); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(dir, "y"), 1, time.Time{})
	dest, err = mv.Trash(dir)
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(mv.TrashDir, "com.example.app 12.34.56"); dest != want || !exists(filepath.Join(dest, "y")) {
		t.Errorf("folder move: %s, want %s", dest, want)
	}
	// a dotfile has no extension to keep
	dot := filepath.Join(home, ".cache", ".hidden")
	writeFile(t, dot, 1, time.Time{})
	writeFile(t, filepath.Join(mv.TrashDir, ".hidden"), 1, time.Time{})
	if dest, err = mv.Trash(dot); err != nil || filepath.Base(dest) != ".hidden 12.34.56" {
		t.Errorf("dotfile: %s %v", dest, err)
	}
	// missing source
	if _, err := mv.Trash(filepath.Join(home, "nope")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("missing: %v", err)
	}
}

func TestTrashDelete(t *testing.T) {
	home := t.TempDir()
	mv := NewMover(home, now)
	dir := filepath.Join(home, ".cache", "go-build")
	writeFile(t, filepath.Join(dir, "a", "b"), 1, time.Time{})
	if err := mv.Delete(dir); err != nil || exists(dir) {
		t.Errorf("delete: %v, exists %v", err, exists(dir))
	}
}

func TestClassifyCrossDevice(t *testing.T) {
	err := ClassifyRename(&os.LinkError{Op: "rename", Old: "a", New: "b", Err: syscall.EXDEV})
	if !errors.Is(err, ErrCrossDevice) {
		t.Errorf("EXDEV not classified: %v", err)
	}
	if err := ClassifyRename(&os.LinkError{Err: syscall.EACCES}); errors.Is(err, ErrCrossDevice) {
		t.Error("EACCES classified as cross-device")
	}
	if ClassifyRename(nil) != nil {
		t.Error("nil")
	}
}

func TestTrashCrossDevice(t *testing.T) {
	// /proc is another file system: renaming out of /dev/shm or /tmp into it
	// is not possible either, so use a file in the home and a Trash on a
	// different mount if one exists; otherwise rely on the classifier test.
	home := t.TempDir()
	other := "/dev/shm"
	if st, err := os.Stat(other); err != nil || !st.IsDir() {
		t.Skip("no second file system")
	}
	var a, b syscall.Stat_t
	if syscall.Stat(home, &a) != nil || syscall.Stat(other, &b) != nil || a.Dev == b.Dev {
		t.Skip("same device")
	}
	tdir, err := os.MkdirTemp(other, "gcare-trash")
	if err != nil {
		t.Skip(err)
	}
	defer os.RemoveAll(tdir)
	mv := &FileMover{TrashDir: tdir, Now: now}
	src := filepath.Join(home, "file")
	writeFile(t, src, 1, time.Time{})
	if _, err := mv.Trash(src); !errors.Is(err, ErrCrossDevice) {
		t.Errorf("want ErrCrossDevice, got %v", err)
	}
	if !exists(src) {
		t.Error("the source must be untouched")
	}
}

func TestEmptyTrash(t *testing.T) {
	if runtime.GOOS == "darwin" {
		t.Skip("asks the Finder on a Mac")
	}
	home := t.TempDir()
	if err := EmptyTrash(home); err != nil {
		t.Errorf("missing Trash: %v", err)
	}
	dir := DefaultTrashDir(home)
	writeFile(t, filepath.Join(dir, "a"), 1, time.Time{})
	writeFile(t, filepath.Join(dir, "d", "b"), 1, time.Time{})
	if err := EmptyTrash(home); err != nil {
		t.Fatal(err)
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 0 || !exists(dir) {
		t.Errorf("Trash not emptied: %d entries, dir exists %v", len(entries), exists(dir))
	}
}

func TestEmptyTrashRefusesLinks(t *testing.T) {
	if runtime.GOOS == "darwin" {
		t.Skip("asks the Finder on a Mac")
	}
	outside := t.TempDir()
	writeFile(t, filepath.Join(outside, "keep.txt"), 1, time.Time{})
	// the Trash folder itself is a link
	home := t.TempDir()
	dir := DefaultTrashDir(home)
	if err := os.MkdirAll(filepath.Dir(dir), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, dir); err != nil {
		t.Fatal(err)
	}
	if err := EmptyTrash(home); err == nil || !exists(filepath.Join(outside, "keep.txt")) {
		t.Errorf("linked Trash: err %v, kept %v", err, exists(filepath.Join(outside, "keep.txt")))
	}
	// a parent of it is a link
	home = t.TempDir()
	parent := filepath.Dir(DefaultTrashDir(home))
	if err := os.MkdirAll(filepath.Dir(parent), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, parent); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(outside, filepath.Base(DefaultTrashDir(home)), "a"), 1, time.Time{})
	if err := EmptyTrash(home); err == nil || !exists(filepath.Join(outside, filepath.Base(DefaultTrashDir(home)), "a")) {
		t.Errorf("Trash under a link: %v", err)
	}
	// a link inside the Trash is removed as a link, its target kept
	home = t.TempDir()
	dir = DefaultTrashDir(home)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(dir, "link")); err != nil {
		t.Fatal(err)
	}
	if err := EmptyTrash(home); err != nil || exists(filepath.Join(dir, "link")) || !exists(filepath.Join(outside, "keep.txt")) {
		t.Errorf("link in the Trash: %v", err)
	}
}

func TestAppleScriptString(t *testing.T) {
	for in, want := range map[string]string{
		`/Users/me/a b`:         `"/Users/me/a b"`,
		`com.evil" to quit--`:   `"com.evil\" to quit--"`,
		`back\slash`:            `"back\\slash"`,
		`a\" & do shell script`: `"a\\\" & do shell script"`,
	} {
		if got := AppleScriptString(in); got != want {
			t.Errorf("AppleScriptString(%q) = %s, want %s", in, got, want)
		}
	}
}
