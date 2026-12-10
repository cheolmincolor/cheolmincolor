package sys

import (
	"context"
	"errors"
	"log"
	"sync"
	"time"
)

// gpuTimeout bounds one ioreg run: a sampling tick waits at most this long
// for the GPU figures.
const gpuTimeout = 3 * time.Second

// gpuBackoff is how long the reader rests after gpuFailLimit failed reads
// in a row (ioreg failed, hung or listed no GPU) before it runs ioreg again.
const gpuBackoff = 60 * time.Second

// gpuFailLimit is how many failed reads in a row make the reader rest. A
// single failed read (one slow ioreg under load) serves the last reading
// again instead of dropping the GPU for a minute, which would hide the
// menu bar item and the cards and bring them back a minute later.
const gpuFailLimit = 2

// errNoGPU is the failure for an ioreg that ran but listed no accelerator
// with a utilisation figure (a virtual machine, an unknown driver).
var errNoGPU = errors.New("no GPU utilisation in the output")

// gpuReader runs the GPU command once per sampling tick and parses it.
// Read waits for the command at most timeout. A failed read (an error, a
// timeout, no GPU in the output, the previous command still running)
// serves the last good reading once; gpuFailLimit failed reads in a row
// make Read return nil without running the command again for backoff,
// and only the first rest of a run of failures is logged. Stop kills a
// running command and waits for it; a read cut short by Stop is not a
// failure. After Stop, Read returns nil until Start.
type gpuReader struct {
	run     func(ctx context.Context) (string, error)
	timeout time.Duration
	backoff time.Duration
	logf    func(format string, args ...any)

	mu      sync.Mutex
	retryAt time.Time // no run before this; zero: run now
	fails   int       // failed reads in a row
	last    []GPU     // the last good reading; nil after a rest began
	logged  bool      // this run of failures has been logged
	stopped bool
	cancel  context.CancelFunc // the running command's; nil when none runs
	done    chan struct{}      // closed when the running command has ended
}

func newGPUReader(run func(ctx context.Context) (string, error)) *gpuReader {
	return &gpuReader{run: run, timeout: gpuTimeout, backoff: gpuBackoff, logf: log.Printf}
}

type gpuRun struct {
	text string
	err  error
}

// Read returns the GPUs, or nil when there is no reading this tick.
func (g *gpuReader) Read(now time.Time) []GPU {
	g.mu.Lock()
	if g.stopped || now.Before(g.retryAt) {
		g.mu.Unlock()
		return nil
	}
	if g.cancel != nil {
		// A command that outlived its timeout (it ignored the cancel) is
		// still running: never start a second one.
		defer g.mu.Unlock()
		return g.failLocked(now, errors.New("still running after "+g.timeout.String()))
	}
	ctx, cancel := context.WithTimeout(context.Background(), g.timeout)
	defer cancel()
	done := make(chan struct{})
	g.cancel, g.done = cancel, done
	g.mu.Unlock()

	res := make(chan gpuRun, 1)
	go func() {
		text, err := g.run(ctx)
		// The bookkeeping comes before the result, so a Read that got
		// the result never finds this command still registered.
		g.mu.Lock()
		g.cancel, g.done = nil, nil
		close(done)
		g.mu.Unlock()
		res <- gpuRun{text, err}
	}()
	var r gpuRun
	select {
	case r = <-res:
	case <-ctx.Done():
		select {
		case r = <-res: // it ended at the same moment: take what it said
		default:
			r = gpuRun{err: ctx.Err()}
		}
	}

	g.mu.Lock()
	defer g.mu.Unlock()
	if g.stopped {
		return nil // Stop cut it short: not an attempt
	}
	err := r.err
	var gpus []GPU
	if err == nil {
		if gpus = ParseIoregGPU(r.text); gpus == nil {
			err = errNoGPU
		}
	}
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			err = errors.New("timed out after " + g.timeout.String())
		}
		return g.failLocked(now, err)
	}
	g.retryAt, g.fails, g.logged, g.last = time.Time{}, 0, false, gpus
	return gpus
}

// failLocked counts a failed read: the first of a run serves the last good
// reading again; gpuFailLimit in a row start a rest of backoff (logged
// once per run of failures). g.mu is held.
func (g *gpuReader) failLocked(now time.Time, err error) []GPU {
	g.fails++
	if g.fails < gpuFailLimit {
		return g.last
	}
	g.retryAt, g.last = now.Add(g.backoff), nil
	if !g.logged {
		g.logf("live: ioreg (GPU): %v; GPU usage not shown, trying again every %s", err, g.backoff)
		g.logged = true
	}
	return nil
}

// Stop kills a running command and waits for it to end. Read returns nil
// from now until Start.
func (g *gpuReader) Stop() {
	g.mu.Lock()
	g.stopped = true
	cancel, done := g.cancel, g.done
	g.mu.Unlock()
	if cancel != nil {
		cancel()
		<-done
	}
}

// Start lets Read run the command again after Stop. The back-off from an
// earlier failure still applies.
func (g *gpuReader) Start() {
	g.mu.Lock()
	g.stopped = false
	g.mu.Unlock()
}
