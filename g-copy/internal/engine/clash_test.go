package engine

import (
	"bytes"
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
