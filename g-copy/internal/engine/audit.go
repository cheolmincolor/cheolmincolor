package engine

// Checking a backup without the card.
//
// Every backup leaves checksum reports (MHL) next to its files. An audit
// reads the files of a folder again, from the disk, and compares them with
// those reports: before a drive is sent out, after it arrives, a year later.
// It writes nothing.

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/text/unicode/norm"
)

const auditMaxList = 500 // names kept per kind

// AuditState is a point-in-time snapshot of an audit.
type AuditState struct {
	ID        string     `json:"id"`
	Folder    string     `json:"folder"`
	Status    Status     `json:"status"` // scanning, copying (reading), done, failed, cancelled
	Message   string     `json:"message,omitempty"`
	StartedAt time.Time  `json:"startedAt"`
	EndedAt   *time.Time `json:"endedAt,omitempty"`
	Seconds   float64    `json:"seconds"`
	Lists     int64      `json:"lists"` // checksum reports found
	Files     int64      `json:"files"` // files they list
	Bytes     int64      `json:"bytes"`
	Checked   int64      `json:"checked"`
	BytesDone int64      `json:"bytesDone"`
	Good      int64      `json:"good"`      // read again: as when they were backed up
	Damaged   int64      `json:"damaged"`   // other content than when they were backed up
	Missing   int64      `json:"missing"`   // listed, but not there
	Unread    int64      `json:"unread"`    // could not be read
	NoSum     int64      `json:"noSum"`     // listed with a kind of checksum G-Copy does not know
	Moved     int64      `json:"moved"`     // taken out by a sync, into _G-Copy_Removed
	Unlisted  int64      `json:"unlisted"`  // there, but in no report: nothing to compare with
	Problems  []Finding  `json:"problems"`  // damaged, missing and unreadable files
	Loose     []string   `json:"looseList"` // unlisted files
}

// Finding is one problem an audit found.
type Finding struct {
	Path string `json:"path"` // relative to the audited folder
	Kind string `json:"kind"` // "damaged", "missing" or "unread"
	Why  string `json:"why,omitempty"`
}

// Audit is one check of a folder.
type Audit struct {
	root   string
	ctx    context.Context
	cancel context.CancelFunc
	done   chan struct{}
	bytes  atomic.Int64

	mu sync.Mutex
	st AuditState
}

// StartAudit begins checking folder and everything in it.
func StartAudit(folder string) (*Audit, error) {
	root, _, err := resolveDir(folder, "Backup")
	if err != nil {
		return nil, err
	}
	a := &Audit{root: root, done: make(chan struct{})}
	a.st = AuditState{ID: time.Now().Format("20060102-150405.000"), Folder: folder, Status: StatusScanning, StartedAt: time.Now(), Problems: []Finding{}, Loose: []string{}}
	a.ctx, a.cancel = context.WithCancel(context.Background())
	go func() {
		defer close(a.done)
		err := a.run()
		a.mu.Lock()
		defer a.mu.Unlock()
		now := time.Now()
		a.st.EndedAt = &now
		switch {
		case a.ctx.Err() != nil:
			a.st.Status = StatusCancelled
		case err != nil:
			a.st.Status, a.st.Message = StatusFailed, err.Error()
		default:
			a.st.Status = StatusDone
		}
		sort.Slice(a.st.Problems, func(x, y int) bool { return a.st.Problems[x].Path < a.st.Problems[y].Path })
	}()
	return a, nil
}

// Cancel stops the audit.
func (a *Audit) Cancel() { a.cancel() }

// Wait blocks until the audit has ended.
func (a *Audit) Wait() { <-a.done }

// Snapshot returns the audit's current state.
func (a *Audit) Snapshot() AuditState {
	a.mu.Lock()
	defer a.mu.Unlock()
	st := a.st
	st.Problems = append([]Finding{}, st.Problems...)
	st.Loose = append([]string{}, st.Loose...)
	st.BytesDone = a.bytes.Load()
	end := time.Now()
	if st.EndedAt != nil {
		end = *st.EndedAt
	}
	st.Seconds = end.Sub(st.StartedAt).Seconds()
	return st
}

func (a *Audit) shown(path string) string {
	if rel, err := filepath.Rel(a.root, path); err == nil {
		return filepath.ToSlash(rel)
	}
	return path
}

func (a *Audit) found(kind, path, why string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	switch kind {
	case "damaged":
		a.st.Damaged++
	case "missing":
		a.st.Missing++
	case "unread":
		a.st.Unread++
	}
	if len(a.st.Problems) < auditMaxList {
		a.st.Problems = append(a.st.Problems, Finding{Path: a.shown(path), Kind: kind, Why: why})
	}
}

func (a *Audit) run() error {
	want := map[string]listed{} // by full path, letters composed
	path := map[string]string{} // the path as the report has it
	var there []string
	var lists int64
	err := filepath.WalkDir(a.root, func(p string, d fs.DirEntry, err error) error {
		if a.ctx.Err() != nil {
			return a.ctx.Err()
		}
		if err != nil {
			if p == a.root {
				return errors.New("Cannot read the folder: " + osMsg(err))
			}
			a.found("unread", p, osMsg(err))
			if d != nil && d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		name := d.Name()
		if d.IsDir() {
			if p != a.root && (IsJunk(name) || name == ReplacedDirName || name == RemovedDirName) {
				return fs.SkipDir
			}
			return nil
		}
		if IsJunk(name) || !d.Type().IsRegular() {
			return nil
		}
		if !strings.EqualFold(filepath.Ext(name), ".mhl") {
			there = append(there, p)
			return nil
		}
		list, err := readList(p)
		if err != nil {
			a.found("unread", p, "This checksum report cannot be read")
			return nil
		}
		lists++
		for _, e := range list {
			full := filepath.Join(filepath.Dir(p), filepath.FromSlash(e.rel))
			if r, err := filepath.Rel(a.root, full); err != nil || r == ".." || strings.HasPrefix(r, ".."+string(filepath.Separator)) {
				continue // a report never sends us outside the folder
			}
			k := norm.NFC.String(full)
			// a file copied again has a newer checksum in a later report
			if old, ok := want[k]; !ok || (e.algo != "" && (old.algo == "" || e.hashed.After(old.hashed))) {
				want[k], path[k] = e, full
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	if lists == 0 {
		return errors.New("There is no checksum report (MHL) in this folder, so there is nothing to compare with. Choose a folder that G-Copy backed up into with verification on.")
	}

	// Find each listed file on the disk: by its name, or else (a volume that
	// ignores case may show it otherwise) by the name in lower case.
	exact, lower := map[string]string{}, map[string]string{}
	for _, p := range there {
		exact[norm.NFC.String(p)] = p
		lower[pathKey(p)] = p
	}
	real := map[string]string{} // the path as the disk has it
	used := map[string]bool{}
	keys := make([]string, 0, len(want))
	var total int64
	for k, e := range want {
		keys = append(keys, k)
		on := exact[k]
		if on == "" {
			on = lower[pathKey(k)]
		}
		if on == "" {
			continue
		}
		real[k], used[on] = on, true
		if e.algo != "" {
			total += e.size
		}
	}
	var loose []string
	for _, p := range there {
		if !used[p] {
			loose = append(loose, a.shown(p))
		}
	}
	sort.Strings(keys)
	a.mu.Lock()
	a.st.Status = StatusCopying
	a.st.Lists, a.st.Files, a.st.Bytes = lists, int64(len(keys)), total
	a.st.Unlisted = int64(len(loose))
	a.st.Loose = loose[:min(len(loose), auditMaxList)]
	a.mu.Unlock()

	lane := newSlots(fileWorkers) // big files one after another, small ones side by side
	var wg sync.WaitGroup
	for _, k := range keys {
		weight := 1
		if want[k].size >= bigFileSize {
			weight = lane.cap
		}
		if !lane.take(a.ctx, weight) {
			break
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer lane.give(weight)
			a.file(want[k], path[k], real[k])
		}()
	}
	wg.Wait()
	return a.ctx.Err()
}

// file checks one listed file; on is its path on the disk ("": not there).
func (a *Audit) file(e listed, path, on string) {
	count := func(n *int64) {
		a.mu.Lock()
		*n++
		a.mu.Unlock()
	}
	switch {
	case on == "" && a.inRemoved(path, e.size):
		count(&a.st.Moved)
	case on == "":
		a.found("missing", path, "")
	case e.algo == "":
		count(&a.st.NoSum)
	default:
		if fi, err := os.Stat(on); err == nil && fi.Size() != e.size {
			a.bytes.Add(e.size)
			a.found("damaged", on, fmt.Sprintf("Its size is %d bytes instead of %d", fi.Size(), e.size))
			break
		}
		sum, n, err := hashFile(a.ctx, on, e.algo, a.root, func(n int64) { a.bytes.Add(n) })
		switch {
		case a.ctx.Err() != nil:
			return
		case err != nil:
			a.bytes.Add(e.size - n)
			a.found("unread", on, osMsg(err))
		case !bytes.Equal(sum, e.sum):
			a.found("damaged", on, "Its content is not what was backed up")
		default:
			count(&a.st.Good)
		}
	}
	count(&a.st.Checked)
}

// inRemoved reports whether a sync moved this file out of the backup, into
// the _G-Copy_Removed folder of its destination.
func (a *Audit) inRemoved(path string, size int64) bool {
	for dir := filepath.Dir(path); ; dir = filepath.Dir(dir) {
		runs, _ := os.ReadDir(filepath.Join(dir, RemovedDirName))
		rel, err := filepath.Rel(dir, path)
		for _, r := range runs {
			if fi, e := os.Lstat(filepath.Join(dir, RemovedDirName, r.Name(), rel)); err == nil && e == nil && fi.Mode().IsRegular() && fi.Size() == size {
				return true
			}
		}
		if dir == filepath.Dir(dir) {
			return false
		}
	}
}
