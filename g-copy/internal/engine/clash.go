package engine

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"strings"
)

// Another card with the same name. Cards are often named alike (A001_C001
// on the second day, "Untitled", "NO NAME"), and a backup into the folder
// of yesterday's card would mix the two and replace yesterday's clips of
// the same name. Those are kept in _G-Copy_Replaced, but the folder no
// longer matches either card and nobody would know. So when the folder
// named after the source already holds files of the same name and another
// size — more of them than files that are the same, so a folder in which
// a few files were edited is not taken for another card — the run stops
// and asks: copy into a new folder (NAME-2), replace,
// or cancel.

const (
	ClashPending   = "pending"   // waiting for the person
	ClashReplace   = "replace"   // replace them (the old ones are kept)
	ClashNewFolder = "newfolder" // copy into a new folder next to it
	ClashAuto      = "auto"      // a scheduled run: replaced, the old ones kept, and said so
)

// suspect returns how many files of source s look like another card's on
// this destination: those of the same name and another size, if they are
// more than the files that match. Otherwise 0.
func (dr *destRun) suspect(s int) int64 {
	if s >= len(dr.clash) {
		return 0
	}
	if c := dr.clash[s].Load(); c > dr.same[s].Load() {
		return c
	}
	return 0
}

// askClash runs between compareFiles and tally.
func (j *Job) askClash() error {
	if j.opts.ReplaceOK || j.opts.Mirror { // sync makes the destination match the source by design
		return nil
	}
	var n int64
	for _, dr := range j.dests {
		for s, b := range dr.bases {
			c := dr.suspect(s)
			n += c
			if c > 0 && j.opts.Subfolder {
				to := freeFolder(b)
				dr.baseMu.Lock()
				dr.clashTo[s] = to
				dr.baseMu.Unlock()
			}
		}
	}
	if n == 0 {
		return nil
	}
	if j.opts.Unattended {
		j.mu.Lock()
		j.clash = ClashAuto
		j.mu.Unlock()
		j.warnOnce("clash", fmt.Sprintf("%s on the destination had the same name as files in the source but another size — this may be another card with the same name. They were replaced; the old ones are kept in %s.", countFiles(n), ReplacedDirName))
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
		nd := len(j.dests)
		for d, dr := range j.dests {
			for s, to := range dr.clashTo {
				if to == "" {
					continue
				}
				dr.baseMu.Lock()
				dr.bases[s] = to
				dr.baseMu.Unlock()
				dr.unverified[s] = loadUnverified(to)
				dr.clash[s].Store(0)
				dr.same[s].Store(0)
				for i := range j.files {
					if j.files[i].src == s && j.acts[i*nd+d] != actBlocked {
						j.acts[i*nd+d] = actCopy // the new folder is empty
					}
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

// freeFolder returns base-2, base-3, … : the first that does not exist.
func freeFolder(base string) string {
	for n := 2; ; n++ {
		c := fmt.Sprintf("%s-%d", strings.TrimRight(base, `/\`), n)
		if _, err := os.Lstat(c); errors.Is(err, fs.ErrNotExist) {
			return c
		}
	}
}
