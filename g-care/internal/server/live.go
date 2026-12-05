package server

import (
	"math"
	"net/http"
	"time"

	"gcare/internal/sys"
)

// The live monitor: the engine runs one sys.LiveSource for as long as it
// lives (the menu bar values must move even when no window is open) and
// keeps the last HistoryPoints samples in a History ring for the graphs.
// GET /api/live serves both.

// liveDoc is the /api/live document: the latest sample, the interval the
// sampler runs at, and the history unless ?history=0 asked to leave it out.
type liveDoc struct {
	sys.Live
	Interval int                  `json:"interval"`
	History  *sys.HistorySnapshot `json:"history,omitempty"`
}

// startLive begins sampling every sec seconds and the loop that copies
// each new sample into the history. Caller holds s.liveMu.
func (s *Server) startLive(sec int) {
	if s.liveStop != nil {
		return
	}
	interval := time.Duration(sec) * time.Second
	s.live.Start(interval)
	s.liveStop = make(chan struct{})
	s.liveDone = make(chan struct{})
	go s.runLive(s.liveStop, s.liveDone, interval)
}

// stopLive ends the history loop and stops the source, which kills the
// children it started (top, iostat on macOS). Caller holds s.liveMu.
func (s *Server) stopLive() {
	if s.liveStop == nil {
		return
	}
	close(s.liveStop)
	<-s.liveDone
	s.liveStop, s.liveDone = nil, nil
	s.live.Stop()
}

// setLiveInterval restarts the sampler at a new interval and forgets the
// history, whose time axis would otherwise mix two scales. It does
// nothing once the engine is shutting down.
func (s *Server) setLiveInterval(sec int) {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	s.mu.Lock()
	closing := s.closing
	s.mu.Unlock()
	if closing {
		return
	}
	s.stopLive()
	s.hist.Reset()
	s.startLive(sec)
}

// StopLive ends the live sampler and its children. CancelRunning calls it;
// it is exported for the engine's own stop path and is idempotent.
func (s *Server) StopLive() {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	s.stopLive()
}

// runLive polls the source twice per interval and appends every sample it
// has not seen yet (told apart by its time) to the history, so each
// sample lands exactly once however the two clocks drift.
func (s *Server) runLive(stop, done chan struct{}, interval time.Duration) {
	defer close(done)
	poll := interval / 2
	if poll < 250*time.Millisecond {
		poll = 250 * time.Millisecond
	}
	tick := time.NewTicker(poll)
	defer tick.Stop()
	var last time.Time
	for {
		select {
		case <-stop:
			return
		case <-tick.C:
		}
		s.liveTick(&last)
	}
}

// liveTick is one poll of runLive: it appends the latest sample to the
// history if its time differs from *last, and remembers that time.
func (s *Server) liveTick(last *time.Time) {
	l, ok := s.live.Latest()
	if !ok || l.At.Equal(*last) {
		return
	}
	s.rememberLive(l)
	*last = l.At
	s.hist.Append(roundLive(l))
}

// rememberLive keeps the sample so that the document never goes back to
// "nothing yet" once there has been one: after a liveSec change the source
// is restarted and has no sample for an interval or two, during which the
// dashboard would otherwise flip back to its load-based CPU card.
func (s *Server) rememberLive(l sys.Live) {
	s.lastMu.Lock()
	s.lastLive = &l
	s.lastMu.Unlock()
}

func (s *Server) lastLiveSample() (sys.Live, bool) {
	s.lastMu.Lock()
	defer s.lastMu.Unlock()
	if s.lastLive == nil {
		return sys.Live{}, false
	}
	return *s.lastLive, true
}

// liveSec is the interval setting in force.
func (s *Server) liveSec() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.settings.LiveSec
}

// liveSample is the latest sample with its numbers rounded for the wire,
// or false before the first one. While a restarted source has none yet,
// the last sample seen stands in.
func (s *Server) liveSample() (sys.Live, bool) {
	l, ok := s.live.Latest()
	if ok {
		s.rememberLive(l)
	} else if l, ok = s.lastLiveSample(); !ok {
		return sys.Live{}, false
	}
	return roundLive(l), true
}

func (s *Server) handleLive(w http.ResponseWriter, r *http.Request) {
	l, ok := s.liveSample()
	if !ok {
		// Nothing yet (the first sample needs two intervals): an empty
		// document stamped now, so a client can show dashes and poll on.
		l.At = s.now()
	}
	if m, ok := s.memApps().Memory(); ok {
		l.Memory = fixtureLiveMemory(l.Memory, m)
	}
	if l.Processes == nil {
		l.Processes = []sys.Proc{}
	}
	if l.Network.Ifaces == nil {
		l.Network.Ifaces = []sys.Iface{}
	}
	if l.DiskIO.Disks == nil {
		l.DiskIO.Disks = []sys.DiskRate{}
	}
	doc := liveDoc{Live: l, Interval: s.liveSec()}
	if r.URL.Query().Get("history") != "0" {
		snap := s.hist.Snapshot()
		doc.History = &snap
	}
	writeJSON(w, http.StatusOK, doc)
}

// roundLive trims the percentages to one decimal so the document (and
// the history, which stores them as float32) stays short. Bytes and
// bytes per second are integers already.
func roundLive(l sys.Live) sys.Live {
	l.CPU.Pct = round1(l.CPU.Pct)
	l.CPU.User = round1(l.CPU.User)
	l.CPU.Sys = round1(l.CPU.Sys)
	l.CPU.Idle = round1(l.CPU.Idle)
	l.CPU.Load1 = round2(l.CPU.Load1)
	if l.Processes != nil {
		procs := make([]sys.Proc, len(l.Processes))
		for i, p := range l.Processes {
			p.CPU = round1(p.CPU)
			procs[i] = p
		}
		l.Processes = procs
	}
	return l
}

func round1(f float64) float64 {
	if math.IsNaN(f) || math.IsInf(f, 0) {
		return 0
	}
	return math.Round(f*10) / 10
}

func round2(f float64) float64 {
	if math.IsNaN(f) || math.IsInf(f, 0) {
		return 0
	}
	return math.Round(f*100) / 100
}
