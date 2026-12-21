package server

import (
	"context"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"gcopy/internal/engine"
)

// fakeDisks makes every folder in a volumes dir look like a mounted disk,
// and records eject commands instead of running them.
func fakeDisks(t *testing.T, fail string) (dir string, ejected func() []string) {
	t.Helper()
	dir = t.TempDir()
	var mu sync.Mutex
	gone := map[string]bool{}
	var log []string
	oldMount, oldCmd := isMount, ejectCommand
	isMount = func(p string) bool {
		mu.Lock()
		defer mu.Unlock()
		return filepath.Dir(p) == dir && !gone[p]
	}
	ejectCommand = func(ctx context.Context, mount string, network bool) *exec.Cmd {
		mu.Lock()
		defer mu.Unlock()
		log = append(log, filepath.Base(mount))
		if fail != "" {
			return exec.CommandContext(ctx, "sh", "-c", "echo '"+fail+"'; exit 1")
		}
		gone[mount] = true
		return exec.CommandContext(ctx, "true")
	}
	t.Cleanup(func() { isMount, ejectCommand = oldMount, oldCmd })
	return dir, func() []string { mu.Lock(); defer mu.Unlock(); return append([]string(nil), log...) }
}

func ejectSetup(t *testing.T, fail string) (*Server, *client, string, func() []string) {
	t.Helper()
	dir, ejected := fakeDisks(t, fail)
	for _, n := range []string{"CARD_A", "SHUTTLE"} {
		os.MkdirAll(filepath.Join(dir, n, "DCIM"), 0o755)
	}
	s, _, c := setup(t)
	s.extraVolDir = []string{dir}
	return s, c, dir, ejected
}

func TestEjectableDisksAreMarked(t *testing.T) {
	_, c, _, _ := ejectSetup(t, "")
	_, out := c.do("GET", "/api/volumes", nil, nil)
	found := 0
	for _, v := range out["volumes"].([]any) {
		m := v.(map[string]any)
		if m["name"] == "CARD_A" || m["name"] == "SHUTTLE" {
			found++
			if m["ejectable"] != true {
				t.Errorf("%v: ejectable = %v", m["name"], m["ejectable"])
			}
		}
		if m["kind"] == "home" && m["ejectable"] == true {
			t.Error("home folder marked ejectable")
		}
	}
	if found != 2 {
		t.Fatalf("found %d test disks in %v", found, out)
	}
}

func TestEjectAFolderOnADisk(t *testing.T) {
	_, c, dir, ejected := ejectSetup(t, "")
	code, out := c.do("POST", "/api/eject", map[string]any{"path": filepath.Join(dir, "CARD_A", "DCIM")}, nil)
	if code != http.StatusOK || out["ejected"] != "CARD_A" {
		t.Fatalf("eject: %d %v", code, out)
	}
	if got := ejected(); len(got) != 1 || got[0] != "CARD_A" {
		t.Errorf("commands run for %v", got)
	}
	// it is gone now, so a second try is refused
	if code, _ := c.do("POST", "/api/eject", map[string]any{"path": filepath.Join(dir, "CARD_A")}, nil); code != http.StatusBadRequest {
		t.Errorf("second eject: %d, want 400", code)
	}
}

func TestEjectRefusesFoldersNotOnADisk(t *testing.T) {
	_, c, _, ejected := ejectSetup(t, "")
	home, _ := os.UserHomeDir()
	for _, p := range []string{home, t.TempDir(), "/", ""} {
		code, out := c.do("POST", "/api/eject", map[string]any{"path": p}, nil)
		if code != http.StatusBadRequest || !strings.Contains(out["error"].(string), "not on a disk") {
			t.Errorf("%q: %d %v", p, code, out)
		}
	}
	if len(ejected()) != 0 {
		t.Error("an eject command ran")
	}
}

func TestEjectRefusesADiskAQueuedBackupUses(t *testing.T) {
	s, c, dir, ejected := ejectSetup(t, "")
	s.mu.Lock()
	s.queue = append(s.queue, &QueueItem{ID: "q1", Name: "Day 2", Options: engine.Options{
		Sources: []string{filepath.Join(dir, "CARD_A", "DCIM")}, Destinations: []string{t.TempDir()}}})
	s.mu.Unlock()
	code, out := c.do("POST", "/api/eject", map[string]any{"path": filepath.Join(dir, "CARD_A")}, nil)
	if code != http.StatusConflict || !strings.Contains(out["error"].(string), "queue (Day 2)") {
		t.Fatalf("eject used disk: %d %v", code, out)
	}
	// the other disk is free
	if code, out := c.do("POST", "/api/eject", map[string]any{"path": filepath.Join(dir, "SHUTTLE")}, nil); code != http.StatusOK {
		t.Fatalf("eject free disk: %d %v", code, out)
	}
	if got := ejected(); len(got) != 1 || got[0] != "SHUTTLE" {
		t.Errorf("commands run for %v", got)
	}
}

func TestEjectFailureIsSaidPlainly(t *testing.T) {
	_, c, dir, _ := ejectSetup(t, "Volume CARD_A on disk4s1 failed to unmount: dissented by PID 812 (/Applications/Preview.app)")
	code, out := c.do("POST", "/api/eject", map[string]any{"path": filepath.Join(dir, "CARD_A")}, nil)
	msg, _ := out["error"].(string)
	if code != http.StatusConflict || !strings.Contains(msg, "another app is using it") {
		t.Fatalf("got %d %q", code, msg)
	}
}

func TestEjectProblemText(t *testing.T) {
	for out, want := range map[string]string{
		"":                        "could not be ejected. Try again",
		"Resource busy":           "another app is using it",
		"Unknown error -69888\nx": "(Unknown error -69888)",
	} {
		if got := ejectProblem("CARD", out); !strings.Contains(got, want) {
			t.Errorf("%q → %q, want %q", out, got, want)
		}
	}
}

// A card whose last backup is not complete is not ejected unless asked twice.
func TestEjectAsksAboutACardThatIsNotFullyBackedUp(t *testing.T) {
	s, c, dir, ejected := ejectSetup(t, "")
	card := filepath.Join(dir, "CARD_A")
	s.appendHistory(engine.State{Status: engine.StatusFailed, FilesCopied: 2, FilesFailed: 1,
		Options: engine.Options{Sources: []string{card}, Destinations: []string{"/x/SSD"}},
		Sources: []engine.SourceState{{Path: card, Files: 3}},
		Dests:   []engine.DestState{{Path: "/x/SSD", Failed: 1}}})
	code, out := c.do("POST", "/api/eject", map[string]any{"path": card}, nil)
	if code != http.StatusConflict || out["notBackedUp"] != true || !strings.Contains(out["error"].(string), "missing files on SSD") {
		t.Fatalf("not refused: %d %v", code, out)
	}
	if len(ejected()) != 0 {
		t.Fatal("ejected anyway")
	}
	code, out = c.do("POST", "/api/eject", map[string]any{"path": card, "force": true}, nil)
	if code != http.StatusOK || len(ejected()) != 1 {
		t.Fatalf("force did not eject: %d %v", code, out)
	}
}

func TestEjectSaysAVerifiedCardIsSafe(t *testing.T) {
	s, c, dir, _ := ejectSetup(t, "")
	card := filepath.Join(dir, "CARD_A")
	s.appendHistory(engine.State{Status: engine.StatusDone, FilesCopied: 8,
		Options: engine.Options{Sources: []string{card}, Destinations: []string{"/x/SSD", "/x/RAID"}},
		Sources: []engine.SourceState{{Path: card, Files: 8}},
		Dests:   []engine.DestState{{Path: "/x/SSD", Complete: true, Copied: 8}, {Path: "/x/RAID", Complete: true, Copied: 8}}})
	code, out := c.do("POST", "/api/eject", map[string]any{"path": card}, nil)
	if code != http.StatusOK || out["backedUp"] != "All 8 files are on 2 destinations, verified." {
		t.Fatalf("%d %v", code, out)
	}
}

func TestJudgeBackup(t *testing.T) {
	cases := []struct {
		st    engine.State
		files int64
		why   string
	}{
		{engine.State{Status: engine.StatusCancelled}, 3, "cancelled"},
		{engine.State{Status: engine.StatusFailed}, 3, "could not run"},
		{engine.State{Status: engine.StatusDone, Dests: []engine.DestState{{Complete: true}}}, 0, "found no files"},
		{engine.State{Status: engine.StatusDone, FilesCopied: 2, Options: engine.Options{NoVerify: true}, Dests: []engine.DestState{{Complete: true, Copied: 2}}}, 2, "without verification"},
		{engine.State{Status: engine.StatusDone, FilesSkipped: 2, Dests: []engine.DestState{{Complete: true, Unverified: 2}}}, 2, "without verification"},
		{engine.State{Status: engine.StatusDone, FilesSkipped: 2, Dests: []engine.DestState{{Complete: true, Skipped: 2}}}, 2, ""},
	}
	for i, k := range cases {
		b := judgeBackup(k.st, k.files)
		if k.why == "" && !b.Safe || k.why != "" && (b.Safe || !strings.Contains(b.Why, k.why)) {
			t.Errorf("%d: %+v", i, b)
		}
	}
}
