package engine

// "Can I format this card now?"
//
// The answer adds up every run, not just the last one: a card copied in two
// goes, or to the SSD in the morning and to the NAS at night. It counts, for
// each folder that G-Copy copied the card into, the files of the card that
//   - are in a checksum report (MHL) that G-Copy wrote there, which only
//     lists files that were read back and matched the source,
//   - with the size and date the file on the card has now,
//   - are still there with that size and date, and
//   - are not on the list of copies made without verification.
//
// A copy on the card's own disk does not count (formatting would erase it),
// and two copies on one disk count as one. Reports that G-Copy did not write
// at that very place do not count either: a folder duplicated in the Finder
// carries the reports of the original, but nobody has read it back.

import (
	"context"
	"encoding/hex"
	"encoding/xml"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Known is what the caller of the engine remembers between runs.
type Known struct {
	// Reports are the checksum reports (MHL files) G-Copy has written.
	Reports []string
	// WholeDisk says whether a source is a whole card or disk. Only then
	// may "format" be said: a folder may have other things next to it.
	WholeDisk func(path string) bool
	// OnFree is called when a run by relay no longer needs its sources.
	OnFree func()
	// Gate lets one run at a time copy on from its first destination.
	Gate chan struct{}
}

func (k *Known) wholeDisk(p string) bool { return k != nil && k.WholeDisk != nil && k.WholeDisk(p) }

func (k *Known) reports() []string {
	if k == nil {
		return nil
	}
	return k.Reports
}

// CardCopy is one folder a card was copied into.
type CardCopy struct {
	Name     string `json:"name"`     // of the destination
	Folder   string `json:"folder"`   // the folder that holds the copy
	Disk     string `json:"disk"`     // see VolumeKey
	Verified int64  `json:"verified"` // files of the card that are there, verified
	Offline  bool   `json:"offline"`  // its disk is not connected, or did not answer
	SameDisk bool   `json:"sameDisk"` // on the card itself: does not count
}

// CardCheck says where the files of one card are.
type CardCheck struct {
	Path   string     `json:"path"`
	Name   string     `json:"name"`
	Whole  bool       `json:"whole"` // a whole card or disk
	Files  int64      `json:"files"`
	Bytes  int64      `json:"bytes"`
	Unread bool       `json:"unread"` // part of the card could not be read
	Copies []CardCopy `json:"copies"`
	Disks  int        `json:"disks"` // disks that hold every file, verified
	At     time.Time  `json:"at"`
}

// Safe reports whether every file is verified on at least need disks.
func (c CardCheck) Safe(need int) bool {
	return !c.Unread && c.Files > 0 && c.Disks >= max(need, 1)
}

func (c *CardCheck) count() {
	disks := map[string]bool{}
	for _, k := range c.Copies {
		if !k.SameDisk && !k.Offline && k.Verified == c.Files && c.Files > 0 {
			disks[k.Disk] = true
		}
	}
	c.Disks = len(disks)
	sort.SliceStable(c.Copies, func(a, b int) bool { return c.Copies[a].Verified > c.Copies[b].Verified })
}

// ── reports ────────────────────────────────────────────────────────────

// listed is one file as a checksum report lists it.
type listed struct {
	rel    string // slash separated, relative to the report's folder
	size   int64
	mod    time.Time
	algo   string // "" if the report has no checksum G-Copy can work out
	sum    []byte
	hashed time.Time
}

func readList(path string) ([]listed, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var doc struct {
		Hashes []struct {
			File   string `xml:"file"`
			Size   int64  `xml:"size"`
			Mod    string `xml:"lastmodificationdate"`
			Hashed string `xml:"hashdate"`
			XXH    string `xml:"xxhash64be"`
			MD5    string `xml:"md5"`
		} `xml:"hash"`
	}
	if err := xml.Unmarshal(data, &doc); err != nil {
		return nil, err
	}
	out := make([]listed, 0, len(doc.Hashes))
	for _, x := range doc.Hashes {
		e := listed{rel: x.File, size: x.Size}
		e.mod, _ = time.Parse(time.RFC3339, x.Mod)
		e.hashed, _ = time.Parse(time.RFC3339, x.Hashed)
		sum, algo := x.XXH, "xxh64"
		if sum == "" {
			sum, algo = x.MD5, "md5"
		}
		if b, err := hex.DecodeString(strings.TrimSpace(sum)); err == nil && len(b) > 0 {
			e.sum, e.algo = b, algo
		}
		out = append(out, e)
	}
	return out, nil
}

var reportName = regexp.MustCompile(`^(.+)_\d{4}-\d{2}-\d{2}_\d{6}\.mhl$`)

// reportOf returns the source name in a report's file name ("" if it is not
// named as G-Copy names them).
func reportOf(path string) string {
	if m := reportName.FindStringSubmatch(filepath.Base(path)); m != nil {
		return m[1]
	}
	return ""
}

// proven is what the reports in one folder say was verified.
type proven map[string][]listed

func readProven(base string, reports []string) proven {
	p := proven{}
	for _, r := range reports {
		if filepath.Dir(r) != base {
			continue
		}
		list, err := readList(r)
		if err != nil {
			continue
		}
		for _, e := range list {
			p[e.rel] = append(p[e.rel], e)
		}
	}
	return p
}

// find returns the newest entry for the file as it is on the source now.
func (p proven) find(f *srcFile) (listed, bool) {
	var best listed
	ok := false
	for _, e := range p[filepath.ToSlash(f.rel)] {
		if e.size == f.size && e.algo != "" && sameTime(e.mod, f.modTime, mtimeTolerance+time.Second) && (!ok || e.hashed.After(best.hashed)) {
			best, ok = e, true
		}
	}
	return best, ok
}

func sameTime(a, b time.Time, tolerance time.Duration) bool {
	return a.Sub(b).Abs() <= tolerance
}

// ── one folder ─────────────────────────────────────────────────────────

// verifiedIn counts the files that are in base, verified. It returns early
// with 0 when the folder has nothing of this card.
func verifiedIn(ctx context.Context, files []*srcFile, base string, reports []string) int64 {
	there := func(f *srcFile) bool {
		fi, err := os.Lstat(filepath.Join(base, f.rel))
		return err == nil && fi.Mode().IsRegular() && fi.Size() == f.size && sameTime(fi.ModTime(), f.modTime, mtimeTolerance)
	}
	any := false // cards often share a name: look at a few files before reading all
	for k := 0; k < sampleFiles && k < len(files) && !any; k++ {
		any = there(files[k*len(files)/min(sampleFiles, len(files))])
	}
	if !any && len(files) > 64 {
		return 0
	}
	p := readProven(base, reports)
	if len(p) == 0 {
		return 0
	}
	unv := loadUnverified(base)
	var next, n atomic.Int64
	var wg sync.WaitGroup
	for w := 0; w < statWorkers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				i := int(next.Add(1) - 1)
				if i >= len(files) || ctx.Err() != nil {
					return
				}
				f := files[i]
				if _, ok := p.find(f); ok && !unv.has(filepath.ToSlash(f.rel), f.size, f.modTime) && there(f) {
					n.Add(1)
				}
			}
		}()
	}
	wg.Wait()
	return n.Load()
}

// destName is what to call the place of a copy: its disk or share ("SSD",
// also for /Volumes/SSD/Film/Day03/A001), or, for a folder on the startup
// disk, the folder that holds the copy.
func destName(base string) string {
	if rest, ok := strings.CutPrefix(base, "/Volumes/"); ok {
		name, _, _ := strings.Cut(rest, "/")
		return name
	}
	parent := filepath.Dir(base)
	if dev := diskKey(parent); dev != "" {
		for root := parent; root != filepath.Dir(root); root = filepath.Dir(root) {
			if diskKey(filepath.Dir(root)) != dev {
				return filepath.Base(root) // mounted here
			}
		}
	}
	return filepath.Base(parent)
}

// elsewhere looks at the folders that earlier runs copied a source of this
// name into, except those in skip. A disk that does not answer in time is
// reported as offline, so a sleeping NAS cannot hold up the answer.
func elsewhere(ctx context.Context, name string, files []*srcFile, reports []string, skip map[string]bool, srcDisk string, patience time.Duration) []CardCopy {
	seen := map[string]bool{}
	var bases []string
	for _, r := range reports {
		if b := filepath.Dir(r); reportOf(r) == name && !skip[b] && !seen[b] {
			seen[b] = true
			bases = append(bases, b)
		}
	}
	type answer struct {
		i int
		c CardCopy
	}
	ch := make(chan answer, len(bases))
	ctx, cancel := context.WithTimeout(ctx, patience)
	defer cancel()
	for i, b := range bases {
		go func() {
			c := CardCopy{Name: destName(b), Folder: b}
			if fi, err := os.Stat(b); err != nil || !fi.IsDir() {
				c.Offline = true
			} else {
				c.Disk = volumeKey(b)
				c.SameDisk = c.Disk == srcDisk
				c.Verified = verifiedIn(ctx, files, b, reports)
			}
			ch <- answer{i, c}
		}()
	}
	got := make([]*CardCopy, len(bases))
	for range bases {
		select {
		case a := <-ch:
			got[a.i] = &a.c
			continue
		case <-ctx.Done():
		}
		break
	}
	var out []CardCopy
	for i, b := range bases {
		switch c := got[i]; {
		case c == nil:
			out = append(out, CardCopy{Name: destName(b), Folder: b, Offline: true})
		case c.Offline:
			// not connected: it cannot be told whether it held this card or
			// another one of the same name, so it is only mentioned
			out = append(out, *c)
		case c.Verified > 0: // else: another card's folder
			out = append(out, *c)
		}
	}
	return out
}

// ── after a run ────────────────────────────────────────────────────────

const cardPatience = 15 * time.Second

// checkCards works out, at the end of a run, where each source stands. The
// run's own destinations need no second look: it has just been there.
func (j *Job) checkCards() {
	nd := len(j.dests)
	reports := append(append([]string(nil), j.opts.Known.reports()...), j.recovered...)
	var cards []CardCheck
	for s := range j.srcRoots {
		c := CardCheck{Path: j.opts.Sources[s], Name: j.srcNames[s], Whole: j.srcWhole[s], Unread: j.srcUnreadable[s], Copies: []CardCopy{}, At: time.Now()}
		var files []*srcFile
		var idx []int
		for i := range j.files {
			if j.files[i].src == s {
				files = append(files, &j.files[i])
				idx = append(idx, i)
				c.Bytes += j.files[i].size
			}
		}
		c.Files = int64(len(files))
		skip := map[string]bool{}
		for d, dr := range j.dests {
			base := dr.bases[s]
			skip[base] = true
			now := map[string]bool{}
			if !dr.noReport[s] {
				for _, e := range dr.entries[s] {
					now[e.rel] = true
				}
			}
			var before proven
			k := CardCopy{Name: filepath.Base(dr.shown), Folder: base, Disk: volumeKey(dr.path)}
			k.SameDisk = k.Disk == j.srcDisk[s]
			for n, f := range files {
				if j.relay != nil && d == j.relay.first && j.relay.isBad(idx[n]) {
					continue // went bad since
				}
				rel := filepath.ToSlash(f.rel)
				if now[rel] {
					k.Verified++
					continue
				}
				if j.acts[idx[n]*nd+d] != actNone || dr.unverified[s].has(rel, f.size, f.modTime) {
					continue
				}
				if before == nil {
					before = readProven(base, reports)
				}
				if _, ok := before.find(f); ok {
					k.Verified++
				}
			}
			c.Copies = append(c.Copies, k)
		}
		c.Copies = append(c.Copies, elsewhere(j.ctx, j.srcNames[s], files, reports, skip, j.srcDisk[s], cardPatience)...)
		c.count()
		cards = append(cards, c)
	}
	j.mu.Lock()
	j.cards = cards
	j.mu.Unlock()
}

// CheckCard answers the question for a card that is connected now, without
// copying anything.
func CheckCard(ctx context.Context, source string, known *Known) (CardCheck, error) {
	root, _, err := resolveDir(source, "Source")
	if err != nil {
		return CardCheck{}, err
	}
	name := sourceName(root)
	c := CardCheck{Path: source, Name: name, Whole: known.wholeDisk(root), Copies: []CardCopy{}, At: time.Now()}
	some := false
	for _, r := range known.reports() {
		some = some || reportOf(r) == name
	}
	if !some {
		return c, nil // never copied: do not read the whole card for that
	}
	j := &Job{srcRoots: []string{root}, srcNames: []string{name}, srcUnreadable: []bool{false}, ctx: ctx, warned: map[string]bool{}}
	if err := j.scan(); err != nil {
		return CardCheck{}, err
	}
	files := make([]*srcFile, len(j.files))
	for i := range j.files {
		files[i] = &j.files[i]
		c.Bytes += files[i].size
	}
	c.Files, c.Unread = int64(len(files)), j.srcUnreadable[0]
	c.Copies = append(c.Copies, elsewhere(ctx, name, files, known.reports(), nil, volumeKey(root), time.Minute)...)
	if err := ctx.Err(); err != nil {
		return CardCheck{}, err
	}
	c.count()
	return c, nil
}
