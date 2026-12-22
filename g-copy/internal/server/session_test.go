package server

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// A queued backup that fails in the middle of a queue stays in "This
// session" after the next one starts; Clear Finished keeps it, Clear by id
// removes it. History rows can be removed one by one, or all.
func TestSessionListKeepsFailuresAndHistoryCanBeCleared(t *testing.T) {
	_, _, c := setup(t)
	tmp := t.TempDir()
	good, bad, dst := filepath.Join(tmp, "A001"), filepath.Join(tmp, "A002"), filepath.Join(tmp, "SSD")
	for _, d := range []string{good, bad, dst} {
		os.MkdirAll(d, 0o755)
	}
	os.WriteFile(filepath.Join(good, "a.mov"), bytes.Repeat([]byte("g"), 4000), 0o644)
	os.WriteFile(filepath.Join(bad, "b.mov"), bytes.Repeat([]byte("b"), 4000), 0o644)

	runs := 0
	run := func(src string) {
		code, out := c.do("POST", "/api/job", map[string]any{"sources": []string{src}, "destinations": []string{dst}, "subfolder": true}, nil)
		if code != 200 {
			t.Fatalf("start %s: %d %v", src, code, out)
		}
		deadline := time.Now().Add(10 * time.Second)
		for {
			_, out = c.do("GET", "/api/job", nil, nil)
			if s := out["status"]; s == "done" || s == "failed" || s == "cancelled" {
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("did not finish: %v", out)
			}
			time.Sleep(20 * time.Millisecond)
		}
		// A run shows as finished a moment before it is on the list.
		for runs++; ; time.Sleep(5 * time.Millisecond) {
			if _, out = c.do("GET", "/api/queue", nil, nil); len(out["finished"].([]any)) == runs {
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("run %d never reached the session list: %v", runs, out["finished"])
			}
		}
		c.do("POST", "/api/job/dismiss", map[string]any{}, nil)
	}
	run(good)
	// The second one cannot make its folder (a file has the name): it fails.
	os.WriteFile(filepath.Join(dst, "A002"), []byte("not a folder"), 0o644)
	run(bad)

	finished := func(out map[string]any) []map[string]any {
		var r []map[string]any
		for _, x := range out["finished"].([]any) {
			r = append(r, x.(map[string]any))
		}
		return r
	}
	_, out := c.do("GET", "/api/queue", nil, nil)
	f := finished(out)
	if len(f) != 2 || f[0]["status"] == "done" || f[1]["status"] != "done" {
		t.Fatalf("session list, newest first, the failed one on top: %v / %v", len(f), out["finished"])
	}
	failedID := f[0]["id"].(string)

	_, out = c.do("POST", "/api/session/clear", map[string]any{"finished": true}, nil)
	if f = finished(out); len(f) != 1 || f[0]["id"] != failedID {
		t.Fatalf("Clear Finished must keep the failed run only: %v", out["finished"])
	}
	_, out = c.do("POST", "/api/session/clear", map[string]any{"id": failedID}, nil)
	if len(out["finished"].([]any)) != 0 {
		t.Fatalf("Clear by id: %v", out["finished"])
	}

	_, out = c.do("GET", "/api/history", nil, nil)
	if n := len(out["history"].([]any)); n != 2 {
		t.Fatalf("history before: %d", n)
	}
	code, out := c.do("POST", "/api/history/remove", map[string]any{"id": failedID}, nil)
	if code != 200 || len(out["history"].([]any)) != 1 {
		t.Fatalf("remove: %d %v", code, out)
	}
	_, out = c.do("GET", "/api/history", nil, nil)
	if h := out["history"].([]any); len(h) != 1 || h[0].(map[string]any)["id"] == failedID {
		t.Fatalf("history after remove: %v", h)
	}
	c.do("POST", "/api/history/clear", map[string]any{}, nil)
	_, out = c.do("GET", "/api/history", nil, nil)
	if len(out["history"].([]any)) != 0 {
		t.Fatalf("history after clear: %v", out["history"])
	}
	// The copied files are still there.
	if _, err := os.Stat(filepath.Join(dst, "A001", "a.mov")); err != nil {
		t.Errorf("clearing the history must not touch the backup: %v", err)
	}
}
