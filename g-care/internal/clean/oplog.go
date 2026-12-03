package clean

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// Operation kinds.
const (
	OpClean      = "clean"
	OpEmptyTrash = "empty-trash"
	OpUninstall  = "uninstall" // an app and its files; Modules holds the bundle id, App the name
)

const (
	opLogMax     = 500 // operations kept
	opDetailsMax = 300 // results kept per operation
)

// Operation is one finished cleanup, as recorded in operations.json.
type Operation struct {
	ID      string    `json:"id"`
	At      time.Time `json:"at"`
	Kind    string    `json:"kind"` // clean, empty-trash or uninstall
	Modules []string  `json:"modules"`
	App     string    `json:"app,omitempty"` // uninstall: the app's name (older entries have none)
	Items   int       `json:"items"`
	Bytes   int64     `json:"bytes"` // bytes trashed or deleted
	Trashed int       `json:"trashed"`
	Deleted int       `json:"deleted"`
	Failed  int       `json:"failed"`
	Details []Result  `json:"details"` // at most 300
}

// OpLog is the record of cleanups, newest first, saved atomically.
type OpLog struct {
	path string
	mu   sync.Mutex
	ops  []Operation
}

// OpenOpLog loads the log at path (normally <config dir>/operations.json).
// A missing or unreadable file gives an empty log.
func OpenOpLog(path string) (*OpLog, error) {
	l := &OpLog{path: path, ops: []Operation{}}
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return l, nil
		}
		return l, err
	}
	var ops []Operation
	if err := json.Unmarshal(data, &ops); err != nil {
		return l, err
	}
	if ops != nil {
		l.ops = ops
	}
	return l, nil
}

// Path is where the log is saved.
func (l *OpLog) Path() string { return l.path }

// Append records op as the newest operation and saves the log, keeping
// the newest 500 operations and at most 300 details each.
func (l *OpLog) Append(op Operation) error {
	if len(op.Details) > opDetailsMax {
		op.Details = op.Details[:opDetailsMax]
	}
	if op.Details == nil {
		op.Details = []Result{}
	}
	if op.Modules == nil {
		op.Modules = []string{}
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.ops = append([]Operation{op}, l.ops...)
	if len(l.ops) > opLogMax {
		l.ops = l.ops[:opLogMax]
	}
	return l.save()
}

// save writes the log through a temporary file and a rename, so a crash
// never leaves a half-written log.
func (l *OpLog) save() error {
	data, err := json.MarshalIndent(l.ops, "", " ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(l.path), 0o755); err != nil {
		return err
	}
	tmp := l.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, l.path)
}

// List returns the operations, newest first.
func (l *OpLog) List() []Operation {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]Operation, len(l.ops))
	for i, op := range l.ops {
		out[i] = op
		out[i].Modules = append([]string{}, op.Modules...)
		out[i].Details = append([]Result{}, op.Details...)
	}
	return out
}

// Last returns the newest operation.
func (l *OpLog) Last() (Operation, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.ops) == 0 {
		return Operation{}, false
	}
	op := l.ops[0]
	op.Modules = append([]string{}, op.Modules...)
	op.Details = append([]Result{}, op.Details...)
	return op, true
}
