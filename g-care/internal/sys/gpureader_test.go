package sys

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// logRecorder captures what the reader logs.
type logRecorder struct {
	mu    sync.Mutex
	lines []string
}

func (r *logRecorder) logf(format string, args ...any) {
	r.mu.Lock()
	r.lines = append(r.lines, fmt.Sprintf(format, args...))
	r.mu.Unlock()
}

func (r *logRecorder) all() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]string(nil), r.lines...)
}

func newTestGPUReader(run func(context.Context) (string, error), rec *logRecorder) *gpuReader {
	g := newGPUReader(run)
	g.logf = rec.logf
	return g
}

// waitGPUIdle waits until the reader's last command has ended.
func waitGPUIdle(t *testing.T, g *gpuReader) {
	t.Helper()
	for deadline := time.Now().Add(time.Second); ; time.Sleep(time.Millisecond) {
		g.mu.Lock()
		idle := g.cancel == nil
		g.mu.Unlock()
		if idle {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("the command did not end")
		}
	}
}

func TestGPUReaderReads(t *testing.T) {
	rec := &logRecorder{}
	var calls atomic.Int32
	g := newTestGPUReader(func(context.Context) (string, error) { calls.Add(1); return appleM2, nil }, rec)
	t0 := time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC)
	for i := 0; i < 3; i++ { // every tick reads afresh
		got := g.Read(t0.Add(time.Duration(i) * 2 * time.Second))
		if len(got) != 1 || got[0].Name != "Apple M2" || got[0].Pct != 37 {
			t.Fatalf("read %d: %s", i, gpuString(got))
		}
	}
	if calls.Load() != 3 || len(rec.all()) != 0 {
		t.Fatalf("calls %d, log %v", calls.Load(), rec.all())
	}
}

// Reads straight after one another each run the command: a Read never
// finds the previous, finished command still registered (under -race this
// used to return nil now and then and make the tests below flaky).
func TestGPUReaderBackToBack(t *testing.T) {
	var calls atomic.Int32
	g := newTestGPUReader(func(context.Context) (string, error) { calls.Add(1); return appleM2, nil }, &logRecorder{})
	t0 := time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC)
	const n = 3000
	missed := 0
	for i := 0; i < n; i++ {
		if got := g.Read(t0.Add(time.Duration(i) * time.Second)); len(got) != 1 {
			missed++
		}
	}
	if missed != 0 || calls.Load() != n {
		t.Fatalf("%d of %d reads came back empty, %d runs", missed, n, calls.Load())
	}
}

// Review focus 3: one failed read (a slow ioreg under load) keeps the last
// reading for that tick, so the menu bar item and the cards do not vanish
// for a minute; the command still runs every tick and nothing is logged.
func TestGPUReaderOneFailureKeepsReading(t *testing.T) {
	rec := &logRecorder{}
	var calls atomic.Int32
	var fail atomic.Bool
	g := newTestGPUReader(func(context.Context) (string, error) {
		calls.Add(1)
		if fail.Load() {
			return "", errors.New("exit status 1")
		}
		return appleM2, nil
	}, rec)
	t0 := time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC)
	for i, f := range []bool{false, true, false, true, false, true, false} {
		fail.Store(f)
		got := g.Read(t0.Add(time.Duration(i) * 2 * time.Second))
		if len(got) != 1 || got[0].Name != "Apple M2" {
			t.Fatalf("tick %d (fail %v): %s", i, f, gpuString(got))
		}
	}
	if calls.Load() != 7 || len(rec.all()) != 0 {
		t.Fatalf("calls %d, log %q", calls.Load(), rec.all())
	}
}

// Review focus 3: failing reads in a row (gpuFailLimit) make the reader
// rest gpuBackoff, and only the first rest of a run of failures is logged.
func TestGPUReaderBackoff(t *testing.T) {
	if gpuFailLimit != 2 {
		t.Fatalf("gpuFailLimit = %d", gpuFailLimit)
	}
	rec := &logRecorder{}
	var calls atomic.Int32
	var fail atomic.Bool
	g := newTestGPUReader(func(context.Context) (string, error) {
		calls.Add(1)
		if fail.Load() {
			return "", errors.New("exit status 1")
		}
		return appleM2, nil
	}, rec)
	t0 := time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC)
	step := func(d time.Duration, wantGPUs, wantCalls int, what string) {
		t.Helper()
		if got := g.Read(t0.Add(d)); len(got) != wantGPUs || int(calls.Load()) != wantCalls {
			t.Fatalf("%s: %s, %d calls (want %d GPUs, %d calls)", what, gpuString(got), calls.Load(), wantGPUs, wantCalls)
		}
	}

	step(0, 1, 1, "first read")
	fail.Store(true)
	step(2*time.Second, 1, 2, "one failure (last reading kept)")
	if lines := rec.all(); len(lines) != 0 {
		t.Fatalf("one failure logged: %q", lines)
	}
	step(4*time.Second, 0, 3, "second failure in a row (rest)")
	step(34*time.Second, 0, 3, "30 s into the rest (no new run)")
	step(65*time.Second, 0, 4, "after the rest (a retry, still failing)")
	step(95*time.Second, 0, 4, "resting again")
	step(126*time.Second, 0, 5, "second retry")
	if lines := rec.all(); len(lines) != 1 || !strings.Contains(lines[0], "exit status 1") {
		t.Fatalf("log: %q (want the first rest only)", lines)
	}

	// It works again: read every tick, and a later run of failures is news again.
	fail.Store(false)
	step(190*time.Second, 1, 6, "recovered")
	step(192*time.Second, 1, 7, "after recovery")
	fail.Store(true)
	step(194*time.Second, 1, 8, "a new failure (last reading kept)")
	step(196*time.Second, 0, 9, "a new rest")
	if lines := rec.all(); len(lines) != 2 {
		t.Fatalf("log after a new run of failures: %q", lines)
	}
}

// A Mac whose ioreg lists no accelerator with statistics (GitHub's virtual
// machines) never shows a GPU, rests the same way and says so once.
func TestGPUReaderNoGPUBacksOff(t *testing.T) {
	rec := &logRecorder{}
	var calls atomic.Int32
	g := newTestGPUReader(func(context.Context) (string, error) { calls.Add(1); return "", nil }, rec)
	t0 := time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC)
	for _, d := range []time.Duration{0, 2 * time.Second, 4 * time.Second, 61 * time.Second} {
		if got := g.Read(t0.Add(d)); got != nil {
			t.Fatalf("%s: %s", d, gpuString(got))
		}
	}
	if calls.Load() != 2 {
		t.Fatalf("calls %d, want 2 before the rest", calls.Load())
	}
	g.Read(t0.Add(63 * time.Second))
	if lines := rec.all(); calls.Load() != 3 || len(lines) != 1 || !strings.Contains(lines[0], "no GPU") {
		t.Fatalf("calls %d log %q", calls.Load(), lines)
	}
}

// Review focus 3: a hanging ioreg costs one tick at most gpuTimeout, then
// counts as a failure.
func TestGPUReaderTimeout(t *testing.T) {
	if gpuTimeout != 3*time.Second || gpuBackoff != 60*time.Second {
		t.Fatalf("gpuTimeout %s gpuBackoff %s", gpuTimeout, gpuBackoff)
	}
	rec := &logRecorder{}
	sawDeadline := make(chan bool, 1)
	g := newTestGPUReader(func(ctx context.Context) (string, error) {
		_, ok := ctx.Deadline()
		sawDeadline <- ok
		<-ctx.Done()
		return "", ctx.Err()
	}, rec)
	g.timeout = 150 * time.Millisecond
	for i := 1; i <= gpuFailLimit; i++ {
		start := time.Now()
		got := g.Read(time.Now())
		took := time.Since(start)
		if got != nil || took < 100*time.Millisecond || took > time.Second {
			t.Fatalf("hanging run %d: %s after %s", i, gpuString(got), took)
		}
		if !<-sawDeadline {
			t.Error("run's context had no deadline")
		}
		waitGPUIdle(t, g) // the timed-out run has ended (it obeys its context)
	}
	if lines := rec.all(); len(lines) != 1 || !strings.Contains(lines[0], "timed out") {
		t.Errorf("timeouts in a row not logged as a failure: %q", lines)
	}

	// A run that ignores its context does not hold the loop either; the
	// next Read does not start a second one while it is still running.
	release := make(chan struct{})
	var calls atomic.Int32
	g2 := newTestGPUReader(func(context.Context) (string, error) {
		calls.Add(1)
		<-release
		return appleM2, nil
	}, &logRecorder{})
	g2.timeout = 100 * time.Millisecond
	g2.backoff = 0
	start := time.Now()
	if got := g2.Read(time.Now()); got != nil || time.Since(start) > time.Second {
		t.Fatalf("stuck run: %s after %s", gpuString(got), time.Since(start))
	}
	if got := g2.Read(time.Now()); got != nil || calls.Load() != 1 {
		t.Fatalf("second read while the first runs: %s, %d calls", gpuString(got), calls.Load())
	}
	close(release)
	g2.Stop() // waits for the stuck run to end
	g2.Start()
	if got := g2.Read(time.Now()); len(got) != 1 || calls.Load() != 2 {
		t.Fatalf("after the stuck run ended: %s, %d calls", gpuString(got), calls.Load())
	}
}

// Review focus 3: Stop cancels a running ioreg and waits for it; a read
// cut short by Stop is not a failure, and nothing runs until Start.
func TestGPUReaderStop(t *testing.T) {
	rec := &logRecorder{}
	started := make(chan struct{})
	cancelled := make(chan struct{})
	var calls atomic.Int32
	g := newTestGPUReader(func(ctx context.Context) (string, error) {
		if calls.Add(1) == 1 {
			close(started)
			<-ctx.Done()
			close(cancelled)
			return "", ctx.Err()
		}
		return appleM2, nil
	}, rec)
	result := make(chan []GPU, 1)
	go func() { result <- g.Read(time.Now()) }()
	<-started

	stopped := make(chan struct{})
	go func() { g.Stop(); close(stopped) }()
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("Stop did not return within 1 s")
	}
	select {
	case <-cancelled:
	default:
		t.Fatal("Stop returned before the run saw its context cancelled")
	}
	if got := <-result; got != nil {
		t.Fatalf("cut-short read: %s", gpuString(got))
	}
	if lines := rec.all(); len(lines) != 0 {
		t.Errorf("a stop was logged as a failure: %q", lines)
	}
	if got := g.Read(time.Now()); got != nil || calls.Load() != 1 {
		t.Fatalf("read after Stop: %s, %d calls", gpuString(got), calls.Load())
	}
	g.Stop() // idempotent
	// Started again: no back-off from the cut-short read.
	g.Start()
	if got := g.Read(time.Now()); len(got) != 1 || calls.Load() != 2 {
		t.Fatalf("after Start: %s, %d calls", gpuString(got), calls.Load())
	}
}

// Review focus 2: the history's gpu series is the busiest GPU; 0 without one.
func TestHistoryGPUMax(t *testing.T) {
	if HistorySeries != 13 {
		t.Fatalf("HistorySeries = %d, want 13", HistorySeries)
	}
	var h History
	h.Append(Live{GPU: []GPU{{Name: "Intel Graphics", Pct: 20}, {Name: "AMD Radeon", Pct: 70}}})
	h.Append(Live{GPU: []GPU{{Name: "Intel Graphics", Pct: 45.5}, {Name: "AMD Radeon", Pct: 3}}})
	h.Append(Live{})
	h.Append(Live{Battery: &Battery{Pct: 50}, CPU: LiveCPU{Pct: 12}})
	snap := h.Snapshot()
	if want := []float32{70, 45.5, 0, 0}; fmt.Sprint(snap.GPU) != fmt.Sprint(want) {
		t.Fatalf("gpu series %v, want %v", snap.GPU, want)
	}
	if fmt.Sprint(snap.CPU) != fmt.Sprint([]float32{0, 0, 0, 12}) || fmt.Sprint(snap.Battery) != fmt.Sprint([]float32{0, 0, 0, 50}) {
		t.Fatalf("other series moved: cpu %v battery %v", snap.CPU, snap.Battery)
	}
	b, _ := json.Marshal(snap)
	var keys map[string]json.RawMessage
	if err := json.Unmarshal(b, &keys); err != nil || len(keys) != HistorySeries || string(keys["gpu"]) != "[70,45.5,0,0]" {
		t.Fatalf("history JSON: %s", b)
	}
}

// /api/live's gpu: null without a GPU, the list otherwise, with null for
// a figure not read.
func TestLiveGPUJSON(t *testing.T) {
	b, _ := json.Marshal(Live{})
	if !strings.Contains(string(b), `"gpu":null`) {
		t.Fatalf("no GPU: %s", b)
	}
	b, _ = json.Marshal(Live{GPU: ParseIoregGPU(intelOnlyDevice)})
	if !strings.Contains(string(b), `"gpu":[{"name":"Intel Graphics","cores":0,"pct":8,"renderer":null,"tiler":null,"memUsed":null,"memTotal":null}]`) {
		t.Fatalf("Intel: %s", b)
	}
	b, _ = json.Marshal(ParseIoregGPU(appleM2))
	if string(b) != `[{"name":"Apple M2","cores":10,"pct":37,"renderer":35,"tiler":12,"memUsed":380190720,"memTotal":null}]` {
		t.Fatalf("Apple M2: %s", b)
	}
	// The key follows battery.
	b, _ = json.Marshal(Live{})
	if i, j := strings.Index(string(b), `"battery"`), strings.Index(string(b), `"gpu"`); i < 0 || j < i {
		t.Fatalf("key order: %s", b)
	}
}
