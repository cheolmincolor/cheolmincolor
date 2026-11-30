package clean

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestOpLogRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cfg", "operations.json")
	l, err := OpenOpLog(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := l.Last(); ok || len(l.List()) != 0 {
		t.Error("new log is not empty")
	}
	op := Operation{ID: "op1", At: fixedNow, Kind: OpClean, Modules: []string{"caches"}, Items: 2, Bytes: 10, Trashed: 1, Failed: 1,
		Details: []Result{{ID: "i1", Path: "/a", Bytes: 10, Action: ActionTrashed}, {ID: "i2", Path: "/b", Action: ActionFailed, Error: "x"}}}
	if err := l.Append(op); err != nil {
		t.Fatal(err)
	}
	if err := l.Append(Operation{ID: "op2", At: fixedNow.Add(time.Minute), Kind: OpEmptyTrash}); err != nil {
		t.Fatal(err)
	}
	if exists(path + ".tmp") {
		t.Error("temporary file left behind")
	}
	last, ok := l.Last()
	if !ok || last.ID != "op2" || last.Details == nil || last.Modules == nil {
		t.Errorf("last %+v", last)
	}
	list := l.List()
	if len(list) != 2 || list[0].ID != "op2" || list[1].ID != "op1" {
		t.Errorf("list %+v", list)
	}
	list[1].Details[0].Path = "changed"
	if l.List()[1].Details[0].Path == "changed" {
		t.Error("List shares memory with the log")
	}
	l2, err := OpenOpLog(path)
	if err != nil {
		t.Fatal(err)
	}
	got := l2.List()
	if len(got) != 2 || got[1].Details[1].Error != "x" || !got[1].At.Equal(fixedNow) || got[1].Modules[0] != "caches" {
		t.Errorf("reloaded %+v", got)
	}
	data, _ := os.ReadFile(path)
	for _, key := range []string{`"id"`, `"at"`, `"kind"`, `"modules"`, `"items"`, `"bytes"`, `"trashed"`, `"deleted"`, `"failed"`, `"details"`, `"path"`, `"action"`, `"error"`} {
		if !strings.Contains(string(data), key) {
			t.Errorf("file lacks %s", key)
		}
	}
	var raw []map[string]any
	if err := json.Unmarshal(data, &raw); err != nil {
		t.Fatal(err)
	}
	if _, ok := raw[0]["At"]; ok {
		t.Error("keys must be lower camel")
	}
}

func TestOpLogLimits(t *testing.T) {
	l, err := OpenOpLog(filepath.Join(t.TempDir(), "operations.json"))
	if err != nil {
		t.Fatal(err)
	}
	details := make([]Result, 350)
	for i := range details {
		details[i] = Result{ID: fmt.Sprint(i), Action: ActionTrashed}
	}
	for i := 0; i < 505; i++ {
		op := Operation{ID: fmt.Sprint(i)}
		if i == 504 {
			op.Details = details // only the last one is big: the file is rewritten at every append
		}
		if err := l.Append(op); err != nil {
			t.Fatal(err)
		}
	}
	list := l.List()
	if len(list) != 500 || list[0].ID != "504" || list[499].ID != "5" {
		t.Errorf("kept %d, first %s, last %s", len(list), list[0].ID, list[len(list)-1].ID)
	}
	if len(list[0].Details) != 300 {
		t.Errorf("details %d", len(list[0].Details))
	}
}

func TestOpLogBadFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "operations.json")
	if err := os.WriteFile(path, []byte("{not json"), 0o644); err != nil {
		t.Fatal(err)
	}
	l, err := OpenOpLog(path)
	if err == nil {
		t.Error("a corrupt file should be reported")
	}
	if l == nil || len(l.List()) != 0 {
		t.Error("but a usable empty log returned")
	}
	if err := l.Append(Operation{ID: "x"}); err != nil {
		t.Fatal(err)
	}
	if l2, err := OpenOpLog(path); err != nil || len(l2.List()) != 1 {
		t.Errorf("after overwrite: %v", err)
	}
}
