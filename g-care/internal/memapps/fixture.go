package memapps

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"sync"
)

// A fixture stands in for the process list while the screens are worked
// on without a Mac: GCARE_MEMAPPS_FIXTURE=<file> lists its apps, and a
// quit is pretended (FixtureQuit later the app leaves the list, or ends
// the way quitAs says). The file is JSON:
//
//	{
//	  "memory": {"total": 17179869184, "used": 14817637171, "pressure": "warn"},
//	  "apps": [
//	    {"name": "Google Chrome", "id": "com.google.Chrome",
//	     "path": "/Applications/Google Chrome.app", "bytes": 3435973837, "procs": 34},
//	    {"name": "Notes", "id": "com.apple.Notes",
//	     "path": "/System/Applications/Notes.app", "bytes": 157286400, "procs": 2,
//	     "quitAs": "still-running"}
//	  ]
//	}
//
// memory is optional: when present, the engine's memory readings (the
// /api/memory/apps header, /api/status and the memory alert) use it, and
// a pretended quit lowers used by the app's bytes. Every app needs a
// path (unique) and a name; id "" means no bundle id. Whether an app can
// be quit follows the real rules (G-Care's id → self; a system id or a
// path under /System/Library/ → system; no id → noid). quitAs is
// optional: "quit" (the default), "still-running", "denied" or "failed".
type fixture struct {
	mu     sync.Mutex
	memory *Memory
	apps   []fixtureApp
}

// Memory is the system memory a fixture reports.
type Memory struct {
	Total    uint64 `json:"total"`
	Used     uint64 `json:"used"`
	Pressure string `json:"pressure"` // "normal" | "warn" | "critical"
}

type fixtureApp struct {
	Name   string `json:"name"`
	ID     string `json:"id"`
	Path   string `json:"path"`
	Bytes  uint64 `json:"bytes"`
	Procs  int    `json:"procs"`
	QuitAs string `json:"quitAs"`

	reason string
}

func loadFixture(path, selfID string) (*fixture, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("memory apps fixture: %w", err)
	}
	var doc struct {
		Memory *Memory      `json:"memory"`
		Apps   []fixtureApp `json:"apps"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, fmt.Errorf("memory apps fixture %s: %w", path, err)
	}
	seen := map[string]bool{}
	for i := range doc.Apps {
		a := &doc.Apps[i]
		if a.Path == "" || strings.TrimSpace(a.Name) == "" || seen[a.Path] {
			return nil, fmt.Errorf("memory apps fixture %s: app %d needs a name and a unique path", path, i+1)
		}
		switch a.QuitAs {
		case "", StatusQuit, StatusStillRunning, StatusDenied, StatusFailed:
		default:
			return nil, fmt.Errorf("memory apps fixture %s: %s: quitAs %q", path, a.Name, a.QuitAs)
		}
		seen[a.Path] = true
		if a.Procs <= 0 {
			a.Procs = 1
		}
		a.reason = Reason(App{ID: a.ID, Path: a.Path}, selfID)
	}
	if doc.Memory != nil && doc.Memory.Pressure == "" {
		doc.Memory.Pressure = "normal"
	}
	return &fixture{memory: doc.Memory, apps: doc.Apps}, nil
}

// list is every fixture app, ranked like real ones.
func (f *fixture) list() []App {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]App, 0, len(f.apps))
	for i, a := range f.apps {
		out = append(out, App{
			Name: a.Name, ID: a.ID, Path: a.Path, Bytes: a.Bytes, Procs: a.Procs,
			PIDs: []int{90000 + i}, Quittable: a.reason == "", Reason: a.reason, main: true,
		})
	}
	rank(out)
	return out
}

// Memory returns the fixture's memory reading, if the engine lists a
// fixture that has one.
func (e *Engine) Memory() (Memory, bool) {
	if e.fixture == nil {
		return Memory{}, false
	}
	e.fixture.mu.Lock()
	defer e.fixture.mu.Unlock()
	if e.fixture.memory == nil {
		return Memory{}, false
	}
	return *e.fixture.memory, true
}

// fixtureQuit pretends to quit app: FixtureQuit later it ends as the
// fixture says; a quit app leaves the list and its bytes come off used.
func (e *Engine) fixtureQuit(app App) QuitState {
	st := QuitState{Status: StatusWaiting, Name: app.Name, Path: app.Path}
	if !e.sleep(FixtureQuit) {
		st.Status, st.Error = StatusFailed, "G-Care is quitting"
		return st
	}
	f := e.fixture
	f.mu.Lock()
	defer f.mu.Unlock()
	idx := -1
	for i, a := range f.apps {
		if a.Path == app.Path {
			idx = i
			break
		}
	}
	if idx < 0 { // already gone
		st.Status = StatusQuit
		return st
	}
	switch f.apps[idx].QuitAs {
	case StatusStillRunning:
		st.Status = StatusStillRunning
		return st
	case StatusDenied:
		st.Status, st.Error = StatusDenied, "Not authorized to send Apple events to "+app.Name+". (-1743)"
		return st
	case StatusFailed:
		st.Status, st.Error = StatusFailed, app.Name+" got an error: fixture failure (-10000)"
		return st
	}
	bytes := f.apps[idx].Bytes
	f.apps = append(f.apps[:idx], f.apps[idx+1:]...)
	st.Status, st.FreedApp, st.FreedSystem = StatusQuit, bytes, bytes
	if f.memory != nil {
		if f.memory.Used > bytes {
			f.memory.Used -= bytes
		} else {
			f.memory.Used = 0
		}
	}
	return st
}
