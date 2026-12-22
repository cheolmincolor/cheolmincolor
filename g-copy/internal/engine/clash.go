package engine

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// Another card with the same name. Cards are often named alike (A001_C001
// on the second day, "Untitled", "NO NAME"), and a backup into the folder
// of yesterday's card would mix the two and replace yesterday's clips of
// the same name. Those are kept in _G-Copy_Replaced, but the folder no
// longer matches either card and nobody would know.
//
// The folder named after the source is taken for another card's when
//   - more of its files have a name of this source and other content than
//     match it (so a folder in which a few files were edited is not), or
//   - it holds files, but hardly any of this source's.
//
// "Other content" is another size, or the same size and another date when
// a few samples differ: camera frames often all have one size.
//
// If a folder NAME-2, NAME-3, … holds this very card, from an earlier run,
// the run goes on there. Otherwise it stops and asks: copy into a new
// folder, use the same one, or cancel.

const (
	ClashPending   = "pending"   // waiting for the person
	ClashReplace   = "replace"   // go on in the same folder; files of the same name are replaced (the old ones are kept)
	ClashNewFolder = "newfolder" // copy into a new folder next to it
	ClashAuto      = "auto"      // a scheduled run: replaced, the old ones kept, and said so
)

// suspect says why the folder of source s on this destination looks like
// another card's: files of the same name with other content, or files that
// this source does not have. Both 0: it does not.
func (dr *destRun) suspect(s int) (clash, others int64) {
	if c := dr.clash[s].Load(); c > dr.same[s].Load() {
		return c, 0
	}
	return 0, dr.others[s].Load()
}

func (dr *destRun) suspicious(s int) bool {
	c, o := dr.suspect(s)
	return c > 0 || o > 0
}

const (
	sampleFiles = 8        // files compared by samples, per source and destination
	sampleSize  = 64 << 10 // bytes per sample; start, middle and end of a file
)

// weighFolder completes what compareDest counted for source s: files of the
// same size and another date are sampled, and if hardly anything matches,
// the files that this source does not have are counted.
func (j *Job) weighFolder(d, s int) {
	nd := len(j.dests)
	dr := j.dests[d]
	var checks []int
	var files int64
	for i := range j.files {
		if j.files[i].src != s {
			continue
		}
		files++
		if j.acts[i*nd+d] == actCheck {
			checks = append(checks, i)
		}
	}
	if n := len(checks); n > 0 {
		k := min(n, sampleFiles)
		differ, read := 0, 0
		for x := 0; x < k && j.ctx.Err() == nil; x++ {
			f := &j.files[checks[x*n/k]]
			same, err := sameSamples(filepath.Join(j.srcRoots[s], f.rel), filepath.Join(dr.bases[s], f.rel), f.size)
			if err != nil {
				continue // the run itself will say so
			}
			read++
			if !same {
				differ++
			}
		}
		c := 0
		if differ > 0 {
			c = max(1, n*differ/read)
		}
		dr.clash[s].Add(int64(c))
		dr.same[s].Add(int64(n - c))
	}
	// Without a folder of its own, the source goes among other things by choice.
	if same := dr.same[s].Load(); j.opts.Subfolder && same*10 < files {
		if o := j.countOthers(dr.bases[s], s); same*10 < same+o {
			dr.others[s].Store(o)
		}
	}
}

// sameSamples compares the start, middle and end of two files of one size.
func sameSamples(a, b string, size int64) (bool, error) {
	fa, err := os.Open(a)
	if err != nil {
		return false, err
	}
	defer fa.Close()
	fb, err := os.Open(b)
	if err != nil {
		return false, err
	}
	defer fb.Close()
	n := min(size, sampleSize)
	ba, bb := make([]byte, n), make([]byte, n)
	for _, off := range []int64{0, (size - n) / 2, size - n} {
		if _, err := fa.ReadAt(ba, off); err != nil && err != io.EOF {
			return false, err
		}
		if _, err := fb.ReadAt(bb, off); err != nil && err != io.EOF {
			return false, err
		}
		if !bytes.Equal(ba, bb) {
			return false, nil
		}
	}
	return true, nil
}

// countOthers counts the files in base that source s does not have. System
// files and checksum reports do not count.
func (j *Job) countOthers(base string, s int) (n int64) {
	_ = filepath.WalkDir(base, func(p string, e fs.DirEntry, err error) error {
		if j.ctx.Err() != nil {
			return fs.SkipAll
		}
		if err != nil || p == base {
			return nil
		}
		if IsJunk(e.Name()) {
			if e.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if e.IsDir() || strings.EqualFold(filepath.Ext(p), ".mhl") {
			return nil
		}
		if rel, err := filepath.Rel(base, p); err == nil && !j.srcKeys[s][pathKey(rel)] {
			n++
		}
		return nil
	})
	return n
}

// rebase makes to the folder that receives source s on destination d.
func (j *Job) rebase(d, s int, to string) error {
	dr := j.dests[d]
	dr.baseMu.Lock()
	dr.bases[s] = to
	dr.baseMu.Unlock()
	if err := j.compareDest(d, s); err != nil {
		return err
	}
	j.blockCollisions(d, false)
	return nil
}

// findOwnFolders looks, for each folder that seems to be another card's,
// for a NAME-2, NAME-3, … that an earlier run made for this one.
func (j *Job) findOwnFolders() error {
	if !j.opts.Subfolder || j.opts.ReplaceOK || j.opts.Mirror {
		return nil
	}
	for d, dr := range j.dests {
		for s, base := range dr.bases {
			if !dr.suspicious(s) {
				continue
			}
			found := false
			for _, c := range dr.numbered(base) {
				if err := j.rebase(d, s, c); err != nil {
					return err
				}
				if !dr.suspicious(s) && dr.same[s].Load() > 0 {
					found = true
					j.warnOnce("own:"+c, fmt.Sprintf("%s: %s holds another card, so this one continues in %s, where it was copied before.", dr.shown, filepath.Base(base), filepath.Base(c)))
					break
				}
			}
			if !found && dr.bases[s] != base {
				if err := j.rebase(d, s, base); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

// askClash runs between compareFiles and tally.
func (j *Job) askClash() error {
	if j.opts.ReplaceOK || j.opts.Mirror { // sync makes the destination match the source by design
		return nil
	}
	var n, others int64
	for _, dr := range j.dests {
		for s, b := range dr.bases {
			c, o := dr.suspect(s)
			n += c
			others += o
			if c+o > 0 && j.opts.Subfolder {
				to := dr.freeFolder(b)
				dr.baseMu.Lock()
				dr.clashTo[s] = to
				dr.baseMu.Unlock()
			}
		}
	}
	if n+others == 0 {
		return nil
	}
	if j.opts.Unattended {
		j.mu.Lock()
		j.clash = ClashAuto
		j.mu.Unlock()
		if n > 0 {
			j.warnOnce("clash", fmt.Sprintf("%s on the destination had the same name as files in the source but other content — this may be another card with the same name. They were replaced; the old ones are kept in %s.", countFiles(n), ReplacedDirName))
		}
		if others > 0 {
			j.warnOnce("others", fmt.Sprintf("The destination folder already held %s that the source does not have — this may be another card with the same name. Both are now in one folder.", countFiles(others)))
		}
		return nil
	}
	j.mu.Lock()
	j.clash = ClashPending
	j.status = StatusConfirming
	j.mu.Unlock()
	var choice string
	select {
	case choice = <-j.clashCh:
	case <-j.ctx.Done():
		return j.ctx.Err()
	}
	if choice == ClashNewFolder {
		for d, dr := range j.dests {
			for s, to := range dr.clashTo {
				if to == "" {
					continue
				}
				if err := j.rebase(d, s, to); err != nil {
					return err
				}
			}
		}
	}
	j.mu.Lock()
	j.clash = choice
	j.status = StatusComparing
	j.mu.Unlock()
	return nil
}

// Choose answers askClash: ClashReplace or ClashNewFolder (to cancel,
// cancel the run).
func (j *Job) Choose(choice string) error {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.status != StatusConfirming || j.clash != ClashPending {
		return errors.New("There is nothing to answer right now")
	}
	switch choice {
	case ClashReplace:
	case ClashNewFolder:
		if !j.opts.Subfolder {
			return errors.New("Without a folder named after the source there is no new folder to copy into")
		}
	default:
		return errors.New("Unknown answer: " + choice)
	}
	j.clash = choice    // seen at once; askClash sets it again
	j.clashCh <- choice // buffered: never blocks
	return nil
}

// numbered lists the folders base-2, base-3, … that exist, in that order,
// without those that another source of this run goes into.
func (dr *destRun) numbered(base string) []string {
	ents, _ := os.ReadDir(filepath.Dir(base))
	var nums []int
	for _, e := range ents {
		rest, ok := strings.CutPrefix(e.Name(), filepath.Base(base)+"-")
		if n, err := strconv.Atoi(rest); ok && err == nil && n >= 2 && strconv.Itoa(n) == rest && e.IsDir() {
			nums = append(nums, n)
		}
	}
	sort.Ints(nums)
	var out []string
	for _, n := range nums {
		if c := fmt.Sprintf("%s-%d", base, n); !dr.taken(c) {
			out = append(out, c)
		}
	}
	return out
}

// taken reports whether a source of this run goes into folder c.
func (dr *destRun) taken(c string) bool {
	for _, b := range dr.bases {
		if strings.EqualFold(b, c) {
			return true
		}
	}
	return false
}

// freeFolder returns base-2, base-3, … : the first that does not exist and
// that no other source of this run goes into.
func (dr *destRun) freeFolder(base string) string {
	for n := 2; ; n++ {
		c := fmt.Sprintf("%s-%d", base, n)
		if _, err := os.Lstat(c); errors.Is(err, fs.ErrNotExist) && !dr.taken(c) {
			return c
		}
	}
}
