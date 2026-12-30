package server

import (
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"

	"gcopy/internal/engine"
)

func mkCard(t *testing.T, dir string, fill byte) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, n := range []string{"C1.mov", "C2.mov"} {
		b := make([]byte, 50000)
		for i := range b {
			b[i] = fill + byte(i)
		}
		if err := os.WriteFile(filepath.Join(dir, n), b, 0o644); err != nil {
			t.Fatal(err)
		}
		shot := time.Date(2026, 12, 1, int(fill)/11, 0, 0, 0, time.UTC) // each card was shot at its own time
		if err := os.Chtimes(filepath.Join(dir, n), shot, shot); err != nil {
			t.Fatal(err)
		}
	}
}

func until(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(15 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatal("timed out: " + what)
}

// The next card starts as soon as the one before it is free; the copy to
// the NAS goes on behind it.
func TestTheNextCardDoesNotWaitForTheNAS(t *testing.T) {
	s, _, c := setup(t)
	tmp := t.TempDir()
	ssd, nas := filepath.Join(tmp, "SSD"), filepath.Join(tmp, "NAS")
	os.MkdirAll(ssd, 0o755)
	os.MkdirAll(nas, 0o755)
	opts := func(card string) map[string]any {
		return map[string]any{"sources": []string{filepath.Join(tmp, card)}, "destinations": []string{ssd, nas}, "subfolder": true, "first": ssd, "folder": "Day03"}
	}
	for i, n := range []string{"A001", "B001"} {
		mkCard(t, filepath.Join(tmp, n), byte(i*50))
	}
	mkCard(t, filepath.Join(tmp, "other", "A001"), 200)

	s.gate <- struct{}{} // the NAS is slow: nothing gets through for now
	if code, r := c.do("POST", "/api/job", opts("A001"), nil); code != http.StatusOK {
		t.Fatalf("%d %v", code, r)
	}
	first := s.job.ID()
	for _, n := range []string{"other/A001", "B001"} {
		if code, r := c.do("POST", "/api/queue", opts(n), nil); code != http.StatusOK {
			t.Fatalf("%d %v", code, r)
		}
	}
	isJob := func(name string) bool {
		s.mu.Lock()
		defer s.mu.Unlock()
		return s.job != nil && filepath.Base(s.job.Snapshot().Options.Sources[0]) == name && s.job.ID() != first && s.job.Free()
	}
	until(t, "B001 is on the SSD while A001 still goes on to the NAS", func() bool { return isJob("B001") })
	_, q := c.do("GET", "/api/queue", nil, nil)
	if tails, _ := q["tails"].([]any); len(tails) != 1 || tails[0].(map[string]any)["id"] != first {
		t.Fatalf("tails %v", q["tails"])
	}
	// The other A001 has to wait: the first one is still going into NAS/Day03/A001.
	if left, _ := q["queue"].([]any); len(left) != 1 || left[0].(map[string]any)["name"] != "A001 → SSD, NAS" {
		t.Fatalf("queue %v", q["queue"])
	}
	if m, _ := filepath.Glob(filepath.Join(nas, "Day03", "*", "*.mov")); len(m) != 0 {
		t.Fatalf("on the NAS already: %v", m)
	}
	// The free card may be ejected, its destination may not.
	if why := s.inUse(filepath.Join(tmp, "A001")); why != "" {
		t.Errorf("the card is in use by %s", why)
	}
	if s.inUse(ssd) == "" {
		t.Error("the SSD can be ejected while it is read")
	}
	if b := s.lastBackupOf(filepath.Join(tmp, "A001")); !b.Safe {
		t.Errorf("%+v", b)
	}

	<-s.gate // now the NAS moves
	until(t, "the other A001 asks which folder", func() bool {
		s.mu.Lock()
		defer s.mu.Unlock()
		return s.job.Snapshot().Status == engine.StatusConfirming
	})
	if code, r := c.do("POST", "/api/job/confirm", map[string]any{"clash": "newfolder"}, nil); code != http.StatusOK {
		t.Fatalf("%d %v", code, r)
	}
	until(t, "all three have finished", func() bool {
		s.mu.Lock()
		defer s.mu.Unlock()
		return len(s.session) == 3 && len(s.tails) == 0
	})
	for _, st := range s.session {
		if st.Status != engine.StatusDone || len(st.Cards) != 1 {
			t.Errorf("%s %+v", st.Status, st.Errors)
		}
	}
	for _, d := range []string{ssd, nas} {
		for _, n := range []string{"A001", "A001-2", "B001"} {
			if m, _ := filepath.Glob(filepath.Join(d, "Day03", n, "*.mov")); len(m) != 2 {
				t.Errorf("%s/%s: %v", d, n, m)
			}
		}
	}
}

func TestTailCanBeCancelledAndQuittingStopsIt(t *testing.T) {
	s, _, c := setup(t)
	tmp := t.TempDir()
	for _, d := range []string{"SSD", "NAS"} {
		os.MkdirAll(filepath.Join(tmp, d), 0o755)
	}
	s.gate <- struct{}{}
	for i, n := range []string{"A001", "B001", "C001"} {
		mkCard(t, filepath.Join(tmp, n), byte(i*50))
		o := map[string]any{"sources": []string{filepath.Join(tmp, n)}, "destinations": []string{filepath.Join(tmp, "SSD"), filepath.Join(tmp, "NAS")}, "subfolder": true, "first": filepath.Join(tmp, "SSD")}
		if code, r := c.do("POST", "/api/queue", o, nil); code != http.StatusOK {
			t.Fatalf("%d %v", code, r)
		}
	}
	tails := func() int { s.mu.Lock(); defer s.mu.Unlock(); return len(s.tails) }
	until(t, "two backups go on behind the third", func() bool { return tails() == 2 })
	s.mu.Lock()
	id := s.tails[0].ID()
	s.mu.Unlock()
	c.do("POST", "/api/tail/"+id+"/cancel", map[string]any{}, nil)
	until(t, "one was cancelled", func() bool { return tails() == 1 })
	done := make(chan struct{})
	go func() { s.CancelRunning(); close(done) }()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("quitting waits for the NAS")
	}
}

func TestCardAndReportsAreRemembered(t *testing.T) {
	s, _, c := setup(t)
	tmp := t.TempDir()
	card, ssd := filepath.Join(tmp, "A001"), filepath.Join(tmp, "SSD")
	mkCard(t, card, 1)
	os.MkdirAll(ssd, 0o755)
	c.do("POST", "/api/job", map[string]any{"sources": []string{card}, "destinations": []string{ssd}, "subfolder": true}, nil)
	until(t, "recorded", func() bool { s.mu.Lock(); defer s.mu.Unlock(); return len(s.session) == 1 })
	c.do("POST", "/api/history/clear", map[string]any{}, nil)
	code, r := c.do("GET", "/api/card?path="+url.QueryEscape(card), nil, nil)
	copies, _ := r["copies"].([]any)
	if code != http.StatusOK || len(copies) != 1 || copies[0].(map[string]any)["verified"] != 2.0 || r["whole"] != false {
		t.Fatalf("%d %v", code, r)
	}
	// both are on one disk here, so it must not count
	if r["disks"] != 0.0 || copies[0].(map[string]any)["sameDisk"] != true {
		t.Errorf("%v", r)
	}
}

func TestReportsOfTheHistoryAreKnownFromTheStart(t *testing.T) {
	s, _, _ := setup(t)
	s.appendHistory(engine.State{ID: "old", Dests: []engine.DestState{{Reports: []string{"/V/A/A_2026-01-01_000000.mhl"}}}})
	if k := s.known(); len(k.Reports) != 1 {
		t.Fatalf("%v", k.Reports)
	}
}

func TestAuditThroughTheAPI(t *testing.T) {
	s, _, c := setup(t)
	tmp := t.TempDir()
	card, ssd := filepath.Join(tmp, "A001"), filepath.Join(tmp, "SSD")
	mkCard(t, card, 1)
	os.MkdirAll(ssd, 0o755)
	if _, r := c.do("GET", "/api/audit", nil, nil); r["status"] != "idle" {
		t.Fatalf("%v", r)
	}
	c.do("POST", "/api/job", map[string]any{"sources": []string{card}, "destinations": []string{ssd}, "subfolder": true}, nil)
	until(t, "recorded", func() bool { s.mu.Lock(); defer s.mu.Unlock(); return len(s.session) == 1 })
	os.RemoveAll(card)
	os.WriteFile(filepath.Join(ssd, "A001", "C2.mov"), make([]byte, 50000), 0o644)
	if code, r := c.do("POST", "/api/audit", map[string]any{"path": ssd}, nil); code != http.StatusOK {
		t.Fatalf("%d %v", code, r)
	}
	var r map[string]any
	until(t, "checked", func() bool { _, r = c.do("GET", "/api/audit", nil, nil); return r["status"] == "done" })
	if r["good"] != 1.0 || r["damaged"] != 1.0 {
		t.Errorf("%v", r)
	}
	if code, _ := c.do("POST", "/api/audit", map[string]any{"path": filepath.Join(tmp, "nowhere")}, nil); code != http.StatusBadRequest {
		t.Errorf("a missing folder: %d", code)
	}
}
