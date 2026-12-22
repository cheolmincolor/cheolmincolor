package engine

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Two cards with the same name: the second day's A001 into the folder of
// the first day's.
func clashSetup(t *testing.T) (src, dst string, day1 map[string][]byte) {
	t.Helper()
	tmp := t.TempDir()
	src, dst = filepath.Join(tmp, "A001"), filepath.Join(tmp, "SSD")
	os.MkdirAll(dst, 0o755)
	day1 = map[string][]byte{}
	for i, n := range []string{"C0001.MP4", "C0002.MP4", "C0003.MP4"} {
		day1[n] = randBytes(int64(i+1), 5000+i)
		writeFile(t, filepath.Join(dst, "A001", n), day1[n], day)
		writeFile(t, filepath.Join(src, n), randBytes(int64(i+50), 7000+i), day.Add(24*time.Hour))
	}
	return
}

func startAndWaitForQuestion(t *testing.T, o Options) *Job {
	t.Helper()
	j, err := start(o, nil, nil)
	if err != nil {
		t.Fatalf("start: %v", err)
	}
	deadline := time.Now().Add(20 * time.Second)
	for {
		st := j.Snapshot()
		if st.Status == StatusConfirming || st.Status.Finished() {
			return j
		}
		if time.Now().After(deadline) {
			t.Fatalf("job never asked: %s", st.Status)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestAnotherCardWithTheSameNameGoesToANewFolder(t *testing.T) {
	src, dst, day1 := clashSetup(t)
	j := startAndWaitForQuestion(t, Options{Sources: []string{src}, Destinations: []string{dst}, Subfolder: true})
	st := j.Snapshot()
	if st.Status != StatusConfirming || st.Clash != ClashPending || st.Dests[0].Clash != 3 {
		t.Fatalf("it must stop and ask: %s clash=%q n=%d", st.Status, st.Clash, st.Dests[0].Clash)
	}
	// (compared by their ends: on a Mac the temporary folder is /private/var, shown as /var)
	if len(st.Dests[0].ClashTo) != 1 || !strings.HasSuffix(st.Dests[0].ClashTo[0], string(filepath.Separator)+filepath.Join("SSD", "A001-2")) {
		t.Fatalf("new folder offered: %v", st.Dests[0].ClashTo)
	}
	if err := j.Confirm(true); err == nil {
		t.Errorf("a sync answer must not answer this question")
	}
	if err := j.Choose(ClashNewFolder); err != nil {
		t.Fatal(err)
	}
	j.Wait()
	st = j.Snapshot()
	if st.Status != StatusDone || st.FilesCopied != 3 || st.Dests[0].Replaced != 0 || st.Clash != ClashNewFolder {
		t.Fatalf("after New Folder: %s copied %d replaced %d %+v", st.Status, st.FilesCopied, st.Dests[0].Replaced, st.Errors)
	}
	if !strings.HasSuffix(st.Dests[0].Folders[0], string(filepath.Separator)+filepath.Join("SSD", "A001-2")) {
		t.Errorf("folder: %v", st.Dests[0].Folders)
	}
	for n, want := range day1 { // the first day's card is as it was
		if got, _ := os.ReadFile(filepath.Join(dst, "A001", n)); !bytes.Equal(got, want) {
			t.Errorf("day 1 %s changed", n)
		}
		if _, err := os.Stat(filepath.Join(dst, "A001-2", n)); err != nil {
			t.Errorf("day 2 %s: %v", n, err)
		}
	}
	if _, err := os.Stat(filepath.Join(dst, ReplacedDirName)); err == nil {
		t.Errorf("nothing may be replaced")
	}
}

func TestAnotherCardWithTheSameNameCanReplace(t *testing.T) {
	src, dst, _ := clashSetup(t)
	j := startAndWaitForQuestion(t, Options{Sources: []string{src}, Destinations: []string{dst}, Subfolder: true})
	if err := j.Choose(ClashReplace); err != nil {
		t.Fatal(err)
	}
	j.Wait()
	st := j.Snapshot()
	if st.Status != StatusDone || st.Dests[0].Replaced != 3 || !strings.HasSuffix(st.Dests[0].Folders[0], string(filepath.Separator)+filepath.Join("SSD", "A001")) {
		t.Fatalf("after Replace: %s replaced %d %v", st.Status, st.Dests[0].Replaced, st.Dests[0].Folders)
	}
	if m, _ := filepath.Glob(filepath.Join(dst, ReplacedDirName, "*", "A001", "*.MP4")); len(m) != 3 {
		t.Errorf("the replaced files must be kept: %v", m)
	}
}

func TestAnotherCardWithTheSameNameWhenNobodyIsThere(t *testing.T) {
	src, dst, _ := clashSetup(t)
	st := runJob(t, Options{Sources: []string{src}, Destinations: []string{dst}, Subfolder: true, Unattended: true}, nil)
	if st.Status != StatusDone || st.Clash != ClashAuto || st.Dests[0].Replaced != 3 {
		t.Fatalf("scheduled: %s clash=%q replaced %d", st.Status, st.Clash, st.Dests[0].Replaced)
	}
	if len(st.Warnings) == 0 || !strings.Contains(strings.Join(st.Warnings, " "), "another card") {
		t.Errorf("it must say so: %v", st.Warnings)
	}
}

// A folder in which one file was edited is not another card.
func TestAnEditedFileIsNotAnotherCard(t *testing.T) {
	src, dst, day1 := clashSetup(t)
	for n, b := range day1 { // the source is the same card, with one file grown
		writeFile(t, filepath.Join(src, n), b, day)
	}
	writeFile(t, filepath.Join(src, "C0001.MP4"), append(append([]byte{}, day1["C0001.MP4"]...), 'x'), day.Add(time.Hour))
	st := runJob(t, Options{Sources: []string{src}, Destinations: []string{dst}, Subfolder: true}, nil)
	if st.Status != StatusDone || st.Clash != "" || st.Dests[0].Replaced != 1 {
		t.Fatalf("edited file: %s clash=%q replaced %d", st.Status, st.Clash, st.Dests[0].Replaced)
	}
}

func countMedia(dir string) (n int) {
	filepath.Walk(dir, func(p string, fi os.FileInfo, err error) error {
		if err == nil && !fi.IsDir() && filepath.Ext(p) != ".mhl" {
			n++
		}
		return nil
	})
	return
}

// cards puts day 1's files into SSD/A001 and day 2's into the card A001.
func cards(t *testing.T, day1, day2 map[string][]byte) (src, dst string) {
	t.Helper()
	tmp := t.TempDir()
	src, dst = filepath.Join(tmp, "A001"), filepath.Join(tmp, "SSD")
	os.MkdirAll(dst, 0o755)
	for n, b := range day1 {
		writeFile(t, filepath.Join(dst, "A001", n), b, day)
	}
	for n, b := range day2 {
		writeFile(t, filepath.Join(src, n), b, day.Add(24*time.Hour))
	}
	return
}

func frames(prefix string, n int, seed int64, size int) map[string][]byte {
	m := map[string][]byte{}
	for i := 0; i < n; i++ {
		m[fmt.Sprintf("%s%04d.ari", prefix, i)] = randBytes(seed+int64(i), size)
	}
	return m
}

// Uncompressed frames all have one size: only the content tells.
func TestAnotherCardWithFramesOfTheSameSize(t *testing.T) {
	src, dst := cards(t, frames("F", 20, 1, 300000), frames("F", 20, 500, 300000))
	o := Options{Sources: []string{src}, Destinations: []string{dst}, Subfolder: true}
	j := startAndWaitForQuestion(t, o)
	if st := j.Snapshot(); st.Status != StatusConfirming || st.Dests[0].Clash != 20 {
		t.Fatalf("it must stop and ask: %s n=%d", st.Status, st.Dests[0].Clash)
	}
	j.Choose(ClashNewFolder)
	j.Wait()
	if st := j.Snapshot(); st.Status != StatusDone || st.FilesCopied != 20 || countMedia(filepath.Join(dst, "A001-2")) != 20 {
		t.Fatalf("new folder: %s copied %d %+v", st.Status, st.FilesCopied, st.Errors)
	}
}

// The same files with other dates (a volume that does not keep them) are
// this card.
func TestOtherDatesAreNotAnotherCard(t *testing.T) {
	same := frames("F", 20, 1, 300000)
	src, dst := cards(t, same, same)
	st := runJob(t, Options{Sources: []string{src}, Destinations: []string{dst}, Subfolder: true}, nil)
	if st.Status != StatusDone || st.Clash != "" || st.DatesFixed != 20 {
		t.Fatalf("%s clash=%q dates %d", st.Status, st.Clash, st.DatesFixed)
	}
}

func TestAnotherCardWithOtherFileNames(t *testing.T) {
	day2 := frames("B", 15, 500, 5000)
	day1 := frames("A", 15, 1, 5000)
	day1["INDEX.BIN"], day2["INDEX.BIN"] = []byte("same on every card"), []byte("same on every card")
	src, dst := cards(t, day1, day2)
	o := Options{Sources: []string{src}, Destinations: []string{dst}, Subfolder: true}
	j := startAndWaitForQuestion(t, o)
	if st := j.Snapshot(); st.Status != StatusConfirming || st.Dests[0].Clash != 0 || st.Dests[0].Others != 15 || len(st.Dests[0].ClashTo) != 1 {
		t.Fatalf("it must stop and ask: %s %+v", st.Status, st.Dests[0])
	}
	j.Choose(ClashNewFolder)
	j.Wait()
	if a, b := countMedia(filepath.Join(dst, "A001")), countMedia(filepath.Join(dst, "A001-2")); a != 16 || b != 16 {
		t.Fatalf("kept apart: %d and %d", a, b)
	}
}

// More clips on the same card, and the rest of an interrupted backup, are
// no reason to ask.
func TestTheSameCardWithMoreClipsIsNotAsked(t *testing.T) {
	all := frames("F", 40, 1, 5000)
	src, dst := cards(t, nil, all)
	for _, n := range []string{"F0000.ari", "F0001.ari"} {
		writeFile(t, filepath.Join(dst, "A001", n), all[n], day.Add(24*time.Hour))
	}
	st := runJob(t, Options{Sources: []string{src}, Destinations: []string{dst}, Subfolder: true}, nil)
	if st.Status != StatusDone || st.Clash != "" || st.FilesCopied != 38 {
		t.Fatalf("%s clash=%q copied %d", st.Status, st.Clash, st.FilesCopied)
	}
}

// Run again, the second card goes on in its own folder: without asking, and
// copying only what is missing.
func TestTheSecondCardGoesOnInItsOwnFolder(t *testing.T) {
	src, dst, _ := clashSetup(t)
	o := Options{Sources: []string{src}, Destinations: []string{dst}, Subfolder: true}
	j := startAndWaitForQuestion(t, o)
	j.Choose(ClashNewFolder)
	j.Wait()
	os.Remove(filepath.Join(dst, "A001-2", "C0002.MP4"))
	os.MkdirAll(filepath.Join(dst, "A001", "C0009.MP4"), 0o755) // in the way in the other card's folder only
	writeFile(t, filepath.Join(src, "C0009.MP4"), []byte("one more"), day)

	st := runJob(t, o, nil)
	if st.Status != StatusDone || st.Clash != "" || st.FilesCopied != 2 || st.FilesSkipped != 2 || st.ErrorCount != 0 {
		t.Fatalf("second run: %s clash=%q copied %d skipped %d %+v", st.Status, st.Clash, st.FilesCopied, st.FilesSkipped, st.Errors)
	}
	if !strings.HasSuffix(st.Dests[0].Folders[0], "A001-2") || !strings.Contains(strings.Join(st.Warnings, " "), "continues in A001-2") {
		t.Errorf("folder %v, notes %v", st.Dests[0].Folders, st.Warnings)
	}
	p, err := PreviewBackup(context.Background(), o)
	if err != nil || p.Dests[0].Need != 0 || p.Dests[0].Clash != 0 || p.Dests[0].Others != 0 {
		t.Errorf("preview: %+v %v", p, err)
	}
	o.Unattended = true
	if st = runJob(t, o, nil); st.Status != StatusDone || st.FilesCopied != 0 || st.Dests[0].Replaced != 0 {
		t.Errorf("scheduled: %s copied %d", st.Status, st.FilesCopied)
	}
	if _, err := os.Stat(filepath.Join(dst, "A001-3")); err == nil {
		t.Errorf("no third folder may be made")
	}
	// a third card of that name fits neither folder
	for i, n := range []string{"C0001.MP4", "C0002.MP4", "C0003.MP4", "C0009.MP4"} {
		writeFile(t, filepath.Join(src, n), randBytes(int64(i+900), 9000+i), day.Add(48*time.Hour))
	}
	o.Unattended = false
	j = startAndWaitForQuestion(t, o)
	if st := j.Snapshot(); st.Status != StatusConfirming || !strings.HasSuffix(st.Dests[0].ClashTo[0], "A001-3") || !strings.HasSuffix(st.Dests[0].Folders[0], "A001") {
		t.Errorf("third card: %s %v from %v", st.Status, st.Dests[0].ClashTo, st.Dests[0].Folders)
	}
	j.Cancel()
	j.Wait()
}

// A new folder must not be the one another source of the same run goes into.
func TestTheNewFolderIsNotAnotherSources(t *testing.T) {
	src, dst, _ := clashSetup(t)
	other := filepath.Join(filepath.Dir(src), "A001-2")
	writeFile(t, filepath.Join(other, "X.MP4"), []byte("x"), day)
	j := startAndWaitForQuestion(t, Options{Sources: []string{src, other}, Destinations: []string{dst}})
	if st := j.Snapshot(); len(st.Dests[0].ClashTo) != 1 || !strings.HasSuffix(st.Dests[0].ClashTo[0], "A001-3") {
		t.Errorf("offered: %v", st.Dests[0].ClashTo)
	}
	j.Cancel()
	j.Wait()
}
