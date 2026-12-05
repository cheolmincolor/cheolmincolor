package server

import (
	"context"
	"errors"
	"log"
	"net/http"
	"time"

	"gcare/internal/memapps"
	"gcare/internal/sys"
)

// The apps using the most memory, and a graceful quit of one of them.
//
//	GET  /api/memory/apps          {at, total, used, pressure, apps:[{name,id,path,bytes,procs,quittable,reason}]}
//	                               the TopN apps, largest first; listed at most every memapps.CacheTTL
//	POST /api/memory/quit {path}   starts quitting a listed, quittable app: the job as it starts
//	                               (400 not listed, 403 {error, reason} not quittable, 409 one already waiting
//	                               or another copy of the app — same bundle id, another path — is running)
//	GET  /api/memory/quit          {status, name, path, freedApp, freedSystem, error}; status "idle" when none
//	POST /api/memory/quit/dismiss  {ok:true}; 409 while the quit is still waiting
//
// The memory alert names the top memapps.AlertApps apps through the
// monitor's apps provider (wired in newServer): sys does not import
// memapps; the server hands the ranking over.

// memoryAppsDoc is the GET /api/memory/apps document.
type memoryAppsDoc struct {
	At       time.Time     `json:"at"`
	Total    uint64        `json:"total"`
	Used     uint64        `json:"used"`
	Pressure string        `json:"pressure"` // "normal" | "warn" | "critical"
	Apps     []memapps.App `json:"apps"`
}

// newMemApps makes the memory apps engine: from the fixture named by
// GCARE_MEMAPPS_FIXTURE when set (a file that cannot be read is logged,
// and the real list is used), otherwise the running processes. The
// system's used memory for freedSystem comes from the live monitor.
func (s *Server) newMemApps() *memapps.Engine {
	opts := memapps.Options{Used: s.liveUsed}
	e, err := memapps.FromEnv(opts)
	if err != nil {
		log.Printf("memory apps: %v (listing the running apps instead)", err)
		e, _ = memapps.New(opts) // no fixture: cannot fail
	}
	return e
}

// memApps is the engine in use.
func (s *Server) memApps() *memapps.Engine { return s.mem.Load() }

// setMemApps replaces the engine (tests), closing the one it replaces.
func (s *Server) setMemApps(e *memapps.Engine) {
	if old := s.mem.Swap(e); old != nil && old != e {
		old.Close()
	}
}

// liveUsed is the system's used memory as the live monitor last read it.
func (s *Server) liveUsed() (uint64, time.Time, bool) {
	l, ok := s.live.Latest()
	if !ok || l.Memory.Total == 0 {
		return 0, time.Time{}, false
	}
	return l.Memory.Used, l.At, true
}

// topMemoryApps is the memory alert's apps provider.
func (s *Server) topMemoryApps() []sys.AlertApp {
	top := s.memApps().Top(sys.AlertApps)
	out := make([]sys.AlertApp, 0, len(top))
	for _, a := range top {
		out = append(out, sys.AlertApp{Name: a.Name, Bytes: a.Bytes})
	}
	return out
}

// fixtureMemorySampler puts a fixture's memory reading into every
// sample, so /api/status and the memory alert follow the fixture.
type fixtureMemorySampler struct {
	sys.Sampler
	mem func() (memapps.Memory, bool)
}

func (f fixtureMemorySampler) Sample() (sys.Sample, error) {
	smp, err := f.Sampler.Sample()
	if m, ok := f.mem(); ok {
		free := uint64(0)
		if m.Total > m.Used {
			free = m.Total - m.Used
		}
		smp.Memory = sys.Memory{Total: m.Total, Used: m.Used, Free: free, Pressure: m.Pressure}
	}
	return smp, err
}

// fixtureLiveMemory puts a fixture's memory reading into the /api/live
// document, so the Monitor's memory card and the popover agree with the
// fixture's apps list and alert. Fixture mode only; the history keeps the
// real samples.
func fixtureLiveMemory(lm sys.LiveMemory, m memapps.Memory) sys.LiveMemory {
	free := uint64(0)
	if m.Total > m.Used {
		free = m.Total - m.Used
	}
	pct := 0
	if m.Total > 0 {
		pct = int(m.Used * 100 / m.Total)
	}
	lm.Total, lm.Used, lm.Free, lm.Pct, lm.Pressure = m.Total, m.Used, free, pct, m.Pressure
	lm.App, lm.Wired, lm.Compressed = m.Used, 0, 0
	return lm
}

// memoryNow is the memory header of /api/memory/apps: the fixture's when
// it has one, else the live monitor's latest sample, else the monitor's.
func (s *Server) memoryNow() (total, used uint64, pressure string) {
	if m, ok := s.memApps().Memory(); ok {
		total, used, pressure = m.Total, m.Used, m.Pressure
	} else if l, ok := s.liveSample(); ok && l.Memory.Total > 0 {
		total, used, pressure = l.Memory.Total, l.Memory.Used, l.Memory.Pressure
	} else {
		smp, _, _ := s.monitor.Latest()
		total, used, pressure = smp.Memory.Total, smp.Memory.Used, smp.Memory.Pressure
	}
	if pressure == "" {
		pressure = sys.PressureNormal
	}
	return total, used, pressure
}

func (s *Server) handleMemoryApps(w http.ResponseWriter, r *http.Request) {
	list, at, err := s.memApps().Apps()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "Cannot list the running apps: "+err.Error())
		return
	}
	if list == nil {
		list = []memapps.App{}
	}
	doc := memoryAppsDoc{At: at, Apps: list}
	doc.Total, doc.Used, doc.Pressure = s.memoryNow()
	writeJSON(w, http.StatusOK, doc)
}

// handleMemoryQuitStart asks one app to quit. Only a path in the
// current list, of an app that may be quit, and one at a time; the
// engine decides it again from a listing at most memapps.CacheTTL old.
func (s *Server) handleMemoryQuitStart(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.mu.Lock()
	closing := s.closing
	s.mu.Unlock()
	if closing {
		writeErr(w, http.StatusConflict, "G-Care is quitting")
		return
	}
	st, err := s.memApps().StartQuit(req.Path)
	var nq *memapps.NotQuittableError
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, st)
	case errors.Is(err, memapps.ErrNotListed):
		writeErr(w, http.StatusBadRequest, "The app is not in the list. Refresh the list.")
	case errors.As(err, &nq):
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "The app cannot be quit", "reason": nq.Reason})
	case errors.Is(err, memapps.ErrBusy):
		writeErr(w, http.StatusConflict, "Another app is being quit")
	case errors.Is(err, memapps.ErrSameID):
		writeErr(w, http.StatusConflict, "Another copy of this app is running; quit it from the app itself")
	case errors.Is(err, context.Canceled):
		writeErr(w, http.StatusConflict, "G-Care is quitting")
	default:
		writeErr(w, http.StatusInternalServerError, "Cannot list the running apps: "+err.Error())
	}
}

func (s *Server) handleMemoryQuitGet(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.memApps().Quit())
}

func (s *Server) handleMemoryQuitDismiss(w http.ResponseWriter, r *http.Request) {
	var req struct{}
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.memApps().Dismiss(); err != nil {
		writeErr(w, http.StatusConflict, "The app is still being quit")
		return
	}
	writeOK(w)
}
