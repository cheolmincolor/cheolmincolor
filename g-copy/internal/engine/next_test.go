package engine

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// disks makes every folder directly under root a disk of its own.
func disks(t *testing.T, root string) {
	t.Helper()
	if r, err := filepath.EvalSymlinks(root); err == nil {
		root = r
	}
	testDiskKey = func(p string) string {
		if r, err := filepath.EvalSymlinks(p); err == nil {
			p = r
		}
		rel, _ := filepath.Rel(root, p)
		return strings.Split(filepath.ToSlash(rel), "/")[0]
	}
	t.Cleanup(func() { testDiskKey = nil })
}

func shoot(t *testing.T, card string, seed int64, names ...string) {
	t.Helper()
	for i, n := range names {
		writeFile(t, filepath.Join(card, n), randBytes(seed+int64(i), 40000), day.Add(time.Duration(i)*time.Minute))
	}
}

var whole = func(string) bool { return true }

// remember adds a run's reports to what is known, as the server does.
func remember(k *Known, st State) {
	for _, d := range st.Dests {
		k.Reports = append(k.Reports, d.Reports...)
	}
	k.Reports = append(k.Reports, st.Recovered...)
}

// ── 1. the shooting day's folder ───────────────────────────────────────

func TestDayFolderKeepsCardsOfTwoDaysApart(t *testing.T) {
	tmp := t.TempDir()
	card, ssd, nas := filepath.Join(tmp, "A001"), filepath.Join(tmp, "SSD"), filepath.Join(tmp, "NAS")
	os.MkdirAll(ssd, 0o755)
	os.MkdirAll(nas, 0o755)
	shoot(t, card, 1, "C1.mov", "C2.mov")
	o := Options{Sources: []string{card}, Destinations: []string{ssd, nas}, Subfolder: true, Folder: " 영화 / Day03/"}
	if st := runJob(t, o, nil); st.Status != StatusDone || st.Options.Folder != "영화/Day03" {
		t.Fatalf("%s %q %+v", st.Status, st.Options.Folder, st.Errors)
	}
	for _, d := range []string{ssd, nas} {
		sameTree(t, d, treeDigest(t, card, nil), treeDigest(t, filepath.Join(d, "영화", "Day03", "A001"), isReportOrKept))
	}
	// After midnight nothing changes by itself: a clip more, the same folder.
	shoot(t, card, 1, "C1.mov", "C2.mov", "C3.mov")
	if st := runJob(t, o, nil); st.FilesCopied != 1 || st.FilesSkipped != 2 {
		t.Fatalf("copied %d skipped %d", st.FilesCopied, st.FilesSkipped)
	}
	// The next day another card of that name: no question, its own folder.
	os.RemoveAll(card)
	shoot(t, card, 50, "C1.mov", "C2.mov")
	o.Folder = "영화/Day04"
	if st := runJob(t, o, nil); st.Status != StatusDone || st.Clash != "" || st.FilesCopied != 2 {
		t.Fatalf("%s clash %q copied %d", st.Status, st.Clash, st.FilesCopied)
	}
	if n := countMedia(filepath.Join(ssd, "영화", "Day03", "A001")); n != 3 {
		t.Errorf("day 3 has %d files, want 3", n)
	}
	for _, d := range []string{ssd, nas} {
		if ents, _ := os.ReadDir(d); len(ents) != 1 {
			t.Errorf("%s: something was written outside the project folder: %v", d, ents)
		}
	}
}

func TestCleanFolder(t *testing.T) {
	for in, want := range map[string]string{"": "", "/": "", "Day03": "Day03", "//Film//Day 03/ ": "Film/Day 03", "3일차": "3일차"} {
		if got, err := CleanFolder(in); err != nil || got != want {
			t.Errorf("%q: %q %v", in, got, err)
		}
	}
	for _, in := range []string{"..", "a/../b", ".", ".hidden", `a\b`, "a:b", ReplacedDirName, "x/" + RemovedDirName, "$RECYCLE.BIN", strings.Repeat("x", 201), "a\nb"} {
		if got, err := CleanFolder(in); err == nil {
			t.Errorf("%q was accepted as %q", in, got)
		}
	}
}

func TestDayFolderCannotLeadIntoTheSource(t *testing.T) {
	tmp := t.TempDir()
	card := filepath.Join(tmp, "Film", "A001")
	shoot(t, card, 1, "C1.mov")
	if err := Check(Options{Sources: []string{card}, Destinations: []string{tmp}, Subfolder: true, Folder: "Film"}); err == nil {
		t.Fatal("a backup into the card itself was accepted")
	}
}

func TestSharesFolder(t *testing.T) {
	o := func(src, dst, folder string, sub bool) Options {
		return Options{Sources: []string{src}, Destinations: []string{"/SSD", dst}, Folder: folder, Subfolder: sub}
	}
	for _, c := range []struct {
		a, b Options
		want bool
	}{
		{o("/V/A001", "/NAS", "D3", true), o("/W/a001", "/NAS", "d3", true), true},
		{o("/V/A001", "/NAS", "D3", true), o("/V/A001", "/NAS", "D4", true), false},
		{o("/V/A001", "/NAS", "D3", true), o("/V/A002", "/NAS", "D3", true), false},
		{o("/V/A001", "/NAS", "D3", false), o("/V/A002", "/NAS", "D3", true), true},
		{o("/V/A001", "/NAS", "D3", false), o("/V/A002", "/NAS", "D31", true), false},
	} {
		if got := SharesFolder(c.a, c.b); got != c.want {
			t.Errorf("%+v / %+v: %v", c.a, c.b, got)
		}
	}
}

// ── 2. can this card be formatted? ─────────────────────────────────────

func cardSetup(t *testing.T) (card, ssd, nas string, k *Known) {
	tmp := t.TempDir()
	disks(t, tmp)
	card, ssd, nas = filepath.Join(tmp, "A001"), filepath.Join(tmp, "SSD"), filepath.Join(tmp, "NAS")
	os.MkdirAll(ssd, 0o755)
	os.MkdirAll(nas, 0o755)
	shoot(t, card, 1, "C1.mov", "C2.mov", "sub/C3.mov", "C4.mov")
	return card, ssd, nas, &Known{WholeDisk: whole}
}

func mustCheck(t *testing.T, card string, k *Known) CardCheck {
	t.Helper()
	c, err := CheckCard(context.Background(), card, k)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestCardIsAddedUpOverSeveralRuns(t *testing.T) {
	card, ssd, nas, k := cardSetup(t)
	if c := mustCheck(t, card, k); c.Safe(1) || len(c.Copies) != 0 {
		t.Fatalf("a card that was never copied: %+v", c)
	}
	// First run: one of the four cannot be copied.
	os.MkdirAll(filepath.Join(ssd, "A001", "C4.mov"), 0o755)
	o := Options{Sources: []string{card}, Destinations: []string{ssd}, Subfolder: true, Known: k}
	st := runJob(t, o, nil)
	remember(k, st)
	if c := st.Cards[0]; c.Safe(1) || c.Copies[0].Verified != 3 || c.Files != 4 {
		t.Fatalf("with one file missing: %+v", c)
	}
	if mustCheck(t, card, k).Safe(1) {
		t.Fatal("safe with a file missing")
	}
	// Second run copies the one that was left: together they are all four.
	os.Remove(filepath.Join(ssd, "A001", "C4.mov"))
	st = runJob(t, o, nil)
	remember(k, st)
	if c := st.Cards[0]; st.FilesCopied != 1 || !c.Safe(1) || c.Safe(2) || !c.Whole {
		t.Fatalf("copied %d: %+v", st.FilesCopied, c)
	}
	// A third run, to another disk: now it is on two, and the run says so
	// although the SSD was not one of its destinations.
	o.Destinations = []string{nas}
	st = runJob(t, o, nil)
	remember(k, st)
	if c := st.Cards[0]; !c.Safe(2) || len(c.Copies) != 2 {
		t.Fatalf("%+v", c)
	}
	if c := mustCheck(t, card, k); !c.Safe(2) {
		t.Fatalf("%+v", c)
	}
}

func TestCardIsNotSafeWhen(t *testing.T) {
	for name, spoil := range map[string]func(t *testing.T, card, ssd string){
		"a new clip is on the card": func(t *testing.T, card, _ string) {
			writeFile(t, filepath.Join(card, "C9.mov"), randBytes(9, 1000), day)
		},
		"a copy was deleted": func(t *testing.T, _, ssd string) {
			os.Remove(filepath.Join(ssd, "A001", "C2.mov"))
		},
		"a copy was cut short": func(t *testing.T, _, ssd string) {
			os.Truncate(filepath.Join(ssd, "A001", "C2.mov"), 10)
		},
		"a clip was recorded over": func(t *testing.T, card, _ string) {
			writeFile(t, filepath.Join(card, "C2.mov"), randBytes(77, 40000), day.Add(5*time.Hour))
		},
		"the report is gone": func(t *testing.T, _, ssd string) {
			m, _ := filepath.Glob(filepath.Join(ssd, "A001", "*.mhl"))
			os.Remove(m[0])
		},
		"the disk is not connected": func(t *testing.T, _, ssd string) {
			os.Rename(ssd, ssd+"-away")
		},
		"the card is empty": func(t *testing.T, card, _ string) {
			os.RemoveAll(card)
			os.MkdirAll(card, 0o755)
		},
	} {
		t.Run(name, func(t *testing.T) {
			card, ssd, _, k := cardSetup(t)
			remember(k, runJob(t, Options{Sources: []string{card}, Destinations: []string{ssd}, Subfolder: true}, nil))
			if !mustCheck(t, card, k).Safe(1) {
				t.Fatal("not safe to begin with")
			}
			spoil(t, card, ssd)
			if c := mustCheck(t, card, k); c.Safe(1) {
				t.Errorf("still said to be safe: %+v", c)
			}
		})
	}
}

func TestCopiesThatDoNotCount(t *testing.T) {
	card, ssd, nas, k := cardSetup(t)
	// copied without verification
	o := Options{Sources: []string{card}, Destinations: []string{ssd}, Subfolder: true, NoVerify: true, Known: k}
	st := runJob(t, o, nil)
	remember(k, st)
	if st.Cards[0].Safe(1) || mustCheck(t, card, k).Safe(1) {
		t.Fatal("unverified copies counted")
	}
	// checked by the next run: now they do
	o.NoVerify = false
	st = runJob(t, o, nil)
	remember(k, st)
	if !st.Cards[0].Safe(1) || !mustCheck(t, card, k).Safe(1) {
		t.Fatalf("%+v", st.Cards[0])
	}
	// the folder duplicated by hand, its report included, is no second copy,
	// also not after G-Copy found it up to date
	if out, err := exec.Command("cp", "-R", filepath.Join(ssd, "A001"), nas).CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	filepath.WalkDir(filepath.Join(card), func(p string, d os.DirEntry, _ error) error {
		if fi, _ := d.Info(); !d.IsDir() {
			rel, _ := filepath.Rel(card, p)
			os.Chtimes(filepath.Join(nas, "A001", rel), fi.ModTime(), fi.ModTime())
		}
		return nil
	})
	o.Destinations = []string{nas}
	st = runJob(t, o, nil)
	remember(k, st)
	if st.FilesSkipped != 4 {
		t.Fatalf("skipped %d", st.FilesSkipped)
	}
	if c := st.Cards[0]; c.Disks != 1 {
		t.Fatalf("a copy nobody read back counted: %+v", c)
	}
	// Verify Again reads it back
	o.Reverify = true
	st = runJob(t, o, nil)
	if c := st.Cards[0]; !c.Safe(2) {
		t.Fatalf("%+v", c)
	}
}

func TestOneDiskCountsOnceAndTheCardItselfNever(t *testing.T) {
	card, ssd, _, k := cardSetup(t)
	a, b := filepath.Join(ssd, "a"), filepath.Join(ssd, "b")
	os.MkdirAll(a, 0o755)
	os.MkdirAll(b, 0o755)
	st := runJob(t, Options{Sources: []string{card}, Destinations: []string{a, b}, Subfolder: true, Known: k}, nil)
	if c := st.Cards[0]; c.Disks != 1 {
		t.Errorf("two folders of one disk: %d disks", c.Disks)
	}
	// source and destination on one disk: formatting would erase both
	src := filepath.Join(ssd, "DCIM")
	shoot(t, src, 1, "C1.mov")
	st = runJob(t, Options{Sources: []string{src}, Destinations: []string{a}, Subfolder: true, Known: k}, nil)
	remember(k, st)
	if c := st.Cards[0]; c.Safe(1) || !c.Copies[0].SameDisk {
		t.Errorf("%+v", c)
	}
	if c := mustCheck(t, src, k); c.Safe(1) {
		t.Errorf("%+v", c)
	}
}

func TestAnotherCardOfTheSameNameIsNotThisOne(t *testing.T) {
	card, ssd, _, k := cardSetup(t)
	remember(k, runJob(t, Options{Sources: []string{card}, Destinations: []string{ssd}, Subfolder: true, Folder: "Day03"}, nil))
	os.RemoveAll(card)
	shoot(t, card, 90, "C1.mov", "C2.mov", "sub/C3.mov", "C4.mov")
	filepath.WalkDir(card, func(p string, d os.DirEntry, _ error) error {
		if !d.IsDir() {
			os.Chtimes(p, day.AddDate(0, 0, 1), day.AddDate(0, 0, 1))
		}
		return nil
	})
	if c := mustCheck(t, card, k); c.Safe(1) || len(c.Copies) != 0 {
		t.Fatalf("%+v", c)
	}
}

// ── 3. to the fast disk first ──────────────────────────────────────────

func TestRelayReadsTheCardOnlyForTheFirstDestination(t *testing.T) {
	card, ssd, nas, k := cardSetup(t)
	writeFile(t, filepath.Join(card, "big.mov"), randBytes(5, 20<<20), day)
	freed := make(chan struct{})
	k.OnFree = func() {
		os.Rename(card, card+"-out") // the card is pulled out at once
		close(freed)
	}
	k.Gate = make(chan struct{}, 1)
	k.Gate <- struct{}{} // another backup is still going on to the NAS
	want := treeDigest(t, card, nil)
	j, err := start(Options{Sources: []string{card}, Destinations: []string{nas, ssd}, Subfolder: true, First: ssd, Known: k}, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	<-freed
	st := j.Snapshot()
	if r := st.Relay; r == nil || !r.Free || r.Short != 0 || r.First != ssd || r.WorkDone != r.WorkTotal || r.WorkTotal == 0 {
		t.Fatalf("%+v", st.Relay)
	}
	if n := countMedia(nas); n != 0 {
		t.Fatalf("%d files are on the NAS already", n)
	}
	sameTree(t, "SSD", want, treeDigest(t, filepath.Join(ssd, "A001"), func(r string) bool { return isReportOrKept(r) || strings.HasSuffix(r, journalSuffix) }))
	<-k.Gate
	j.Wait()
	st = j.Snapshot()
	if st.Status != StatusDone || st.FilesCopied != 5 || st.WorkDone != st.WorkTotal {
		t.Fatalf("%s copied %d work %d/%d %+v", st.Status, st.FilesCopied, st.WorkDone, st.WorkTotal, st.Errors)
	}
	sameTree(t, "NAS", want, treeDigest(t, filepath.Join(nas, "A001"), isReportOrKept))
	if !st.Cards[0].Safe(2) {
		t.Errorf("%+v", st.Cards[0])
	}
	for _, d := range st.Dests {
		if d.WorkDone != d.WorkTotal || !d.Complete || d.Copied != 5 {
			t.Errorf("%+v", d)
		}
	}
	noPartials(t, ssd, nas)
}

// spoilAt damages a finished copy on the SSD when the card has been freed.
func relayWithDamage(t *testing.T, out bool) (st State, card, ssd, nas string, k *Known) {
	card, ssd, nas, k = cardSetup(t)
	k.Gate = make(chan struct{}, 1)
	k.Gate <- struct{}{}
	k.OnFree = func() {
		p := filepath.Join(ssd, "A001", "C2.mov")
		b, _ := os.ReadFile(p)
		b[100] ^= 1
		fi, _ := os.Stat(p)
		os.WriteFile(p, b, 0o644)
		os.Chtimes(p, fi.ModTime(), fi.ModTime())
		if out {
			os.Rename(card, card+"-out")
		}
		<-k.Gate
	}
	st = runJob(t, Options{Sources: []string{card}, Destinations: []string{ssd, nas}, Subfolder: true, First: ssd, Known: k}, nil)
	return
}

func TestRelayNeverPassesOnADamagedCopy(t *testing.T) {
	// The card is still in: the NAS gets the file from the card.
	st, card, ssd, nas, _ := relayWithDamage(t, false)
	if st.Status != StatusFailed || st.Dests[0].Failed != 1 || st.Dests[1].Failed != 0 || !st.Dests[1].Complete || st.FilesFailed != 1 || st.FilesCopied != 3 {
		t.Fatalf("%s failed %d copied %d %+v", st.Status, st.FilesFailed, st.FilesCopied, st.Errors)
	}
	sameTree(t, "NAS", treeDigest(t, card, nil), treeDigest(t, filepath.Join(nas, "A001"), isReportOrKept))
	if c := st.Cards[0]; c.Safe(2) || !c.Safe(1) {
		t.Errorf("%+v", c)
	}
	if _, err := os.Stat(filepath.Join(ssd, "A001", "C2.mov")); err == nil {
		t.Error("the damaged copy is still in its place")
	}
	// Run Again puts it right.
	st = runJob(t, Options{Sources: []string{card}, Destinations: []string{ssd, nas}, Subfolder: true, First: ssd}, nil)
	if st.Status != StatusDone || st.FilesCopied != 1 {
		t.Fatalf("%s copied %d %+v", st.Status, st.FilesCopied, st.Errors)
	}
	sameTree(t, "SSD", treeDigest(t, card, nil), treeDigest(t, filepath.Join(ssd, "A001"), isReportOrKept))
}

func TestRelayDamagedCopyWithTheCardOut(t *testing.T) {
	st, _, _, nas, _ := relayWithDamage(t, true)
	if st.Status != StatusFailed || st.Dests[1].Failed != 1 || st.Cards[0].Safe(1) {
		t.Fatalf("%s %+v %+v", st.Status, st.Dests[1], st.Cards[0])
	}
	if _, err := os.Stat(filepath.Join(nas, "A001", "C2.mov")); err == nil {
		t.Error("the damaged file was passed on to the NAS")
	}
	if !strings.Contains(st.Errors[len(st.Errors)-1].Message+st.Errors[0].Message, "connect the card") {
		t.Errorf("%+v", st.Errors)
	}
}

func TestRelayGoesRoundADestinationThatFails(t *testing.T) {
	card, ssd, nas, k := cardSetup(t)
	os.MkdirAll(filepath.Join(ssd, "A001", "C2.mov"), 0o755) // blocks one file on the SSD
	st := runJob(t, Options{Sources: []string{card}, Destinations: []string{ssd, nas}, Subfolder: true, First: ssd, Known: k}, nil)
	if st.Status != StatusFailed || st.FilesFailed != 1 || st.FilesCopied != 3 || st.Relay.Short != 1 || st.WorkDone != st.WorkTotal {
		t.Fatalf("%s failed %d copied %d %+v work %d/%d", st.Status, st.FilesFailed, st.FilesCopied, st.Relay, st.WorkDone, st.WorkTotal)
	}
	sameTree(t, "NAS", treeDigest(t, card, nil), treeDigest(t, filepath.Join(nas, "A001"), isReportOrKept))
}

func TestRelayWithACopyThatIsThereAlready(t *testing.T) {
	card, ssd, nas, k := cardSetup(t)
	remember(k, runJob(t, Options{Sources: []string{card}, Destinations: []string{ssd}, Subfolder: true}, nil))
	reads := map[string]int{}
	var mu = make(chan struct{}, 1)
	testIOHook = func(dev string, n int) { mu <- struct{}{}; reads[dev] += n; <-mu }
	defer func() { testIOHook = nil }()
	o := Options{Sources: []string{card}, Destinations: []string{ssd, nas}, Subfolder: true, First: ssd, Known: k}
	st := runJob(t, o, nil)
	if st.Status != StatusDone || st.FilesCopied != 4 || !st.Cards[0].Safe(2) || st.WorkDone != st.WorkTotal {
		t.Fatalf("%s %d %+v", st.Status, st.FilesCopied, st.Cards)
	}
	if reads["src0"] != 0 {
		t.Errorf("%d bytes were read from the card, its checksums are known", reads["src0"])
	}
	// Without the report the checksum is not known: from the card.
	os.RemoveAll(filepath.Join(nas, "A001"))
	o.Known = nil
	if st = runJob(t, o, nil); st.Status != StatusDone || reads["src0"] == 0 || st.WorkDone != st.WorkTotal {
		t.Fatalf("%s, %d bytes from the card", st.Status, reads["src0"])
	}
}

func TestRelayCancelledWhileWaiting(t *testing.T) {
	card, ssd, nas, k := cardSetup(t)
	k.Gate = make(chan struct{}, 1)
	k.Gate <- struct{}{}
	free := make(chan struct{})
	k.OnFree = func() { close(free) }
	j, err := start(Options{Sources: []string{card}, Destinations: []string{ssd, nas}, Subfolder: true, First: ssd, Known: k}, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	<-free
	j.Cancel()
	j.Wait()
	if st := j.Snapshot(); st.Status != StatusCancelled || len(st.Dests[0].Reports) != 1 || st.Dests[1].Copied != 0 {
		t.Fatalf("%+v", st)
	}
	if len(k.Gate) != 1 {
		t.Error("the gate was opened by a run that never went through it")
	}
}

func TestRelayIsLeftOutWhereItMakesNoSense(t *testing.T) {
	card, ssd, nas, _ := cardSetup(t)
	if st := runJob(t, Options{Sources: []string{card}, Destinations: []string{ssd}, First: ssd}, nil); st.Relay != nil || st.Status != StatusDone {
		t.Errorf("one destination: %+v", st.Relay)
	}
	if err := Check(Options{Sources: []string{card}, Destinations: []string{ssd, nas}, First: card}); err == nil {
		t.Error("a first destination that is not one was accepted")
	}
}

// ── 4. checking a backup without the card ──────────────────────────────

func audit(t *testing.T, folder string) AuditState {
	t.Helper()
	a, err := StartAudit(folder)
	if err != nil {
		t.Fatal(err)
	}
	a.Wait()
	return a.Snapshot()
}

func TestAuditFindsExactlyWhatIsWrong(t *testing.T) {
	card, ssd, _, k := cardSetup(t)
	writeFile(t, filepath.Join(card, "big.mov"), randBytes(5, 20<<20), day)
	o := Options{Sources: []string{card}, Destinations: []string{ssd}, Subfolder: true, Folder: "Film/Day03", Known: k}
	runJob(t, o, nil)
	os.RemoveAll(card)
	st := audit(t, ssd)
	if st.Status != StatusDone || st.Good != 5 || st.Files != 5 || st.Lists != 1 || st.BytesDone != st.Bytes || len(st.Problems) != 0 {
		t.Fatalf("a good backup: %+v", st)
	}
	base := filepath.Join(ssd, "Film", "Day03", "A001")
	p := filepath.Join(base, "big.mov")
	b, _ := os.ReadFile(p)
	b[9<<20] ^= 1
	os.WriteFile(p, b, 0o644)
	os.Chtimes(p, day, day) // size and date say nothing
	os.Remove(filepath.Join(base, "sub", "C3.mov"))
	writeFile(t, filepath.Join(base, "extra.txt"), []byte("x"), day)
	st = audit(t, ssd)
	if st.Good != 3 || st.Damaged != 1 || st.Missing != 1 || st.Unlisted != 1 || st.Checked != 5 {
		t.Fatalf("%+v", st)
	}
	if len(st.Problems) != 2 || st.Problems[0].Path != "Film/Day03/A001/big.mov" || st.Problems[0].Kind != "damaged" ||
		st.Problems[1].Path != "Film/Day03/A001/sub/C3.mov" || st.Problems[1].Kind != "missing" {
		t.Errorf("%+v", st.Problems)
	}
	// a file cut short
	os.Truncate(filepath.Join(base, "C1.mov"), 100)
	if st = audit(t, base); st.Damaged != 2 || st.BytesDone != st.Bytes {
		t.Errorf("%+v", st)
	}
}

func TestAuditKnowsReplacedAndRemovedFiles(t *testing.T) {
	card, ssd, _, _ := cardSetup(t)
	o := Options{Sources: []string{card}, Destinations: []string{ssd}, Subfolder: true}
	runJob(t, o, nil)
	// C1 is another file now, C2 is gone and taken out by a sync
	time.Sleep(1100 * time.Millisecond) // reports are named and dated by the second
	writeFile(t, filepath.Join(card, "C1.mov"), randBytes(33, 50000), day.Add(time.Hour))
	os.Remove(filepath.Join(card, "C2.mov"))
	o.Mirror = true
	j := startMirror(t, o)
	if err := j.Confirm(true); err != nil {
		t.Fatal(err)
	}
	j.Wait()
	for _, f := range []string{ssd, filepath.Join(ssd, "A001")} {
		if st := audit(t, f); st.Good != 3 || st.Moved != 1 || len(st.Problems) != 0 || st.Lists != 2 {
			t.Errorf("%s: %+v", f, st)
		}
	}
}

func TestAuditWithNothingToCompareWith(t *testing.T) {
	card, ssd, _, _ := cardSetup(t)
	runJob(t, Options{Sources: []string{card}, Destinations: []string{ssd}, Subfolder: true, NoVerify: true}, nil)
	if st := audit(t, ssd); st.Status != StatusFailed || !strings.Contains(st.Message, "no checksum report") {
		t.Errorf("%+v", st)
	}
	if _, err := StartAudit(filepath.Join(ssd, "nowhere")); err == nil {
		t.Error("a folder that is not there was accepted")
	}
}

func TestAuditCancel(t *testing.T) {
	card, ssd, _, _ := cardSetup(t)
	runJob(t, Options{Sources: []string{card}, Destinations: []string{ssd}, Subfolder: true}, nil)
	a, err := StartAudit(ssd)
	if err != nil {
		t.Fatal(err)
	}
	a.Cancel()
	a.Wait()
	if st := a.Snapshot(); st.Status != StatusCancelled {
		t.Errorf("%+v", st)
	}
}
