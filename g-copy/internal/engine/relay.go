package engine

// Copying by relay: the card goes to one destination first (the fast one),
// and from there to the others.
//
// Copying to an SSD and a NAS at once runs at the speed of the NAS, and the
// card stays in the reader all that time. By relay the card is read once, to
// the SSD, at the SSD's speed; when that copy is verified the card is free.
//
// The others are still checked against the card, not against the SSD: the
// checksum worked out while the card was read has to come out again when the
// SSD's copy is read, and once more when the new copy is read back.
//
// Files the first destination does not take (it is full, or fails) are
// copied to the others from the card, before the card is declared free.

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"
)

// RelayState is the relay part of a job snapshot.
type RelayState struct {
	First     string     `json:"first"`            // the destination that is served first
	Free      bool       `json:"free"`             // the sources are not needed any more
	FreeAt    *time.Time `json:"freeAt,omitempty"` // since when
	Short     int64      `json:"short"`            // files that are not verified on First: keep the card in
	WorkTotal int64      `json:"workTotal"`        // the part that needs the card: progress
	WorkDone  int64      `json:"workDone"`
	Waiting   bool       `json:"waiting"` // another backup is copying on from its first destination
}

// relayRun is the working state of a run by relay.
type relayRun struct {
	first int      // index into Job.dests
	sums  [][]byte // per file: the card's checksum, once the first destination holds a verified copy

	cardTotal atomic.Int64 // work that needs the card
	planned   atomic.Int64 // all work, before second tries
	freeNano  atomic.Int64
	short     atomic.Int64
	wait      atomic.Bool

	mu  sync.Mutex
	bad map[int]bool // copies on the first destination that went bad since
}

func (r *relayRun) isFree() bool  { return r != nil && r.freeNano.Load() != 0 }
func (r *relayRun) waiting() bool { return r != nil && r.wait.Load() }

func (r *relayRun) isBad(i int) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.bad[i]
}

// etaTotal is what the remaining time is worked out for: until the card is
// free, only the work that needs it.
func (r *relayRun) etaTotal(total int64) int64 {
	if r == nil || r.isFree() {
		return total
	}
	return r.cardTotal.Load() + total - r.planned.Load() // second tries so far
}

func (r *relayRun) state(j *Job) *RelayState {
	if r == nil {
		return nil
	}
	s := &RelayState{First: j.dests[r.first].shown, Free: r.isFree(), Short: r.short.Load(), Waiting: r.wait.Load(), WorkTotal: r.etaTotal(j.workTotal.Load())}
	if s.Free {
		t := time.Unix(0, r.freeNano.Load())
		s.FreeAt = &t
		s.WorkTotal = r.cardTotal.Load()
	}
	s.WorkDone = min(j.workDone.Load(), s.WorkTotal)
	return s
}

// Free reports whether the run no longer needs its sources.
func (j *Job) Free() bool { return j.relay.isFree() }

// chooseFirst validates Options.First. One destination has no others to go
// on to, and an unverified copy is nothing to go on from.
func (j *Job) chooseFirst() error {
	o := &j.opts
	if o.First == "" {
		return nil
	}
	for d := range o.Destinations {
		if o.Destinations[d] != o.First {
			continue
		}
		if len(o.Destinations) < 2 || o.NoVerify {
			o.First = ""
			return nil
		}
		o.HintSpeed = 0 // the card's part and the rest run at different speeds
		j.relay = &relayRun{first: d, bad: map[int]bool{}}
		return nil
	}
	return fmt.Errorf("The destination to copy to first is not one of the destinations: %s", o.First)
}

func (j *Job) others(d int) bool   { return d != j.relay.first }
func (j *Job) theFirst(d int) bool { return d == j.relay.first }

// anyActive reports whether file i has work on a destination in to.
func (j *Job) anyActive(i int, to func(int) bool) bool {
	nd := len(j.dests)
	for d := range j.dests {
		if to(d) && j.acts[i*nd+d].active() {
			return true
		}
	}
	return false
}

// planRelay works out which files go by way of the first destination, and
// returns the extra reading that takes. Called by tally.
func (j *Job) planRelay() (extra int64) {
	r := j.relay
	if r == nil {
		return 0
	}
	nd := len(j.dests)
	r.sums = make([][]byte, len(j.files))
	j.parts = make([]filePart, len(j.files))
	lists := map[int]proven{}
	var card, all int64
	for i := range j.files {
		f := &j.files[i]
		work := func(to func(int) bool) (w int64) {
			for d := range j.dests {
				if a := j.acts[i*nd+d]; to(d) && a.active() {
					w = max(w, f.size) // read once
					if j.readsBack(a) {
						w += f.size
					}
				}
			}
			return w
		}
		first, rest := work(j.theFirst), work(j.others)
		all += first + rest
		switch a := j.acts[i*nd+r.first]; {
		case rest == 0 && !j.anyActive(i, j.others):
			card += first
		case a.active():
			card += first
			extra += min(first, f.size) // the first copy is read once more
		case a == actNone:
			// There from an earlier run: its report has the card's checksum.
			if lists[f.src] == nil {
				lists[f.src] = readProven(j.dests[r.first].bases[f.src], j.opts.Known.reports())
			}
			if e, ok := lists[f.src].find(f); ok && e.algo == j.opts.Algo {
				r.sums[i] = e.sum
			} else {
				card += rest
			}
		default: // blocked there: from the card
			card += rest
		}
	}
	r.cardTotal.Store(card)
	r.planned.Store(all)
	return extra
}

// copyByRelay is copyAll for a run by relay.
func (j *Job) copyByRelay() {
	r := j.relay
	nd := len(j.dests)
	from := func(legs func(i int) (leg, bool)) { // from the cards, one lane per disk
		var wg sync.WaitGroup
		for l, lane := range j.lanes {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for i := range j.files {
					if j.srcLane[j.files[i].src] != l {
						continue
					}
					if g, ok := legs(i); ok {
						g.i, g.lane = i, lane
						if !j.launch(g, &wg) {
							return
						}
					}
				}
			}()
		}
		wg.Wait()
	}

	// 1. every card to the first destination
	from(func(i int) (leg, bool) {
		rest := j.anyActive(i, j.others)
		if j.acts[i*nd+r.first].active() {
			return leg{to: j.theFirst, more: rest}, true
		}
		if !rest {
			j.settle(i, false, false, false, false)
		}
		return leg{}, false
	})
	// 2. what is not there goes to the others from the card
	direct := make([]bool, len(j.files))
	from(func(i int) (leg, bool) {
		if r.sums[i] != nil || !j.anyActive(i, j.others) {
			return leg{}, false
		}
		direct[i] = true
		r.cardTotal.Add(j.restIfPlanned(i))
		return leg{to: j.others}, true
	})
	if j.ctx.Err() != nil {
		return
	}
	for i := range j.files {
		if a := j.acts[i*nd+r.first]; a == actBlocked || (a.active() && r.sums[i] == nil) {
			r.short.Add(1)
		}
	}
	r.freeNano.Store(time.Now().UnixNano())
	k := j.opts.Known
	if k != nil && k.OnFree != nil {
		go k.OnFree()
	}

	// 3. from the first destination to the others
	if k != nil && k.Gate != nil {
		r.wait.Store(true)
		select {
		case k.Gate <- struct{}{}:
			defer func() { <-k.Gate }()
		case <-j.ctx.Done():
			return
		}
		r.wait.Store(false)
	}
	workers := fileWorkers
	for _, dr := range j.dests {
		if dr.network {
			workers = netFileWorkers
		}
	}
	lane := newSlots(workers)
	var wg sync.WaitGroup
	for i := range j.files {
		if direct[i] || !j.anyActive(i, j.others) {
			continue
		}
		if !j.launch(leg{i: i, lane: lane, to: j.others, relay: true}, &wg) {
			break
		}
	}
	wg.Wait()
}

// restIfPlanned is the work of file i that was planned to go on from the
// first destination and now needs the card after all.
func (j *Job) restIfPlanned(i int) (w int64) {
	nd := len(j.dests)
	if !j.acts[i*nd+j.relay.first].active() {
		return 0 // counted as the card's from the start
	}
	size := j.files[i].size
	for d := range j.dests {
		if a := j.acts[i*nd+d]; j.others(d) && a.active() {
			w = max(w, size)
			if j.readsBack(a) {
				w += size
			}
		}
	}
	return w
}

// relayCopy is the copy on the first destination that is read in place of
// the card, and the checksum the card had.
type relayCopy struct {
	path string
	dev  string
	sum  []byte
}

// relayPass is copyPass from the first destination. If the copy there cannot
// be read or is not what the card held, it is looked at once more; if it is
// really bad it is set aside and reported, and the card is used if it is
// still in.
func (j *Job) relayPass(i int, works []*destWork, add func(int64)) []byte {
	r := j.relay
	f := &j.files[i]
	dr := j.dests[r.first]
	want := r.sums[i]
	from := &relayCopy{path: filepath.Join(dr.bases[f.src], f.rel), dev: dr.path, sum: want}
	writes := false
	for _, w := range works {
		writes = writes || w.writes()
	}
	if !writes {
		return want // only compare copies that are there: the checksum is known
	}
	if !r.isBad(i) {
		sum := j.copyPass(f, works, add, from)
		if sum != nil || j.ctx.Err() != nil || !allFailed(works) {
			return sum
		}
		again, n, err := hashFile(j.ctx, from.path, j.opts.Algo, dr.path, nil)
		if j.ctx.Err() != nil || (err == nil && n == f.size && bytes.Equal(again, want)) {
			return nil // it is fine: a passing error, or a problem on the other side
		}
		j.relayWentBad(i, err)
	}
	src := filepath.Join(j.srcRoots[f.src], f.rel)
	if st, err := os.Stat(src); err != nil || st.Size() != f.size || !st.ModTime().Equal(f.modTime) {
		discard(works)
		failAll(works, errors.New("The copy on "+filepath.Base(dr.shown)+" has gone bad and the card is not connected — connect the card and run again"))
		return nil
	}
	discard(works)
	sum := j.copyPass(f, works, add, nil)
	if sum != nil && !bytes.Equal(sum, want) {
		failAll(works, errSourceChanged)
		return nil
	}
	return sum
}

func allFailed(works []*destWork) bool {
	for _, w := range works {
		if w.alive() {
			return false
		}
	}
	return true
}

// relayWentBad takes back what was said about a copy on the first
// destination, and moves it aside so that the next run copies it again.
func (j *Job) relayWentBad(i int, cause error) {
	r := j.relay
	f := &j.files[i]
	dr := j.dests[r.first]
	r.mu.Lock()
	r.bad[i] = true
	r.mu.Unlock()
	rel := filepath.ToSlash(f.rel)
	dr.mu.Lock()
	keep := dr.entries[f.src][:0:0]
	for _, e := range dr.entries[f.src] {
		if e.rel != rel {
			keep = append(keep, e)
		}
	}
	dr.entries[f.src] = keep
	dr.mu.Unlock()
	msg := "This copy was verified, but no longer matches the card"
	if cause != nil {
		msg = "This copy was verified, but can no longer be read: " + osMsg(cause)
	}
	if err := j.setAside(dr, filepath.Join(dr.bases[f.src], f.rel)); err == nil {
		msg += ". It was moved to " + ReplacedDirName + " — run again to copy it from the card once more"
	}
	dr.failed.Add(1)
	j.addError(j.showSrc(f.src, f.rel), dr.shown, msg)
}
