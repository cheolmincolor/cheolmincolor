package server

// Cards that can leave: what is known about where a card is backed up, the
// backups that go on after their card is out, and the check of a backup
// that needs no card at all.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"

	"gcopy/internal/engine"
)

// ── the reports G-Copy has written ─────────────────────────────────────

const reportsMax = 20000

func (s *Server) reportsPath() string { return filepath.Join(s.configDir, "reports.json") }

// reportsLocked lists every checksum report G-Copy is known to have written,
// newest first: the kept list, and what the history has from before there
// was one. Clearing the history does not touch the list. Called with
// historyMu held.
func (s *Server) reportsLocked() []string {
	var list []string
	if data, err := os.ReadFile(s.reportsPath()); err == nil {
		_ = json.Unmarshal(data, &list)
	}
	seen := map[string]bool{}
	out := list[:0:0]
	add := func(p string) {
		if !seen[p] {
			seen[p] = true
			out = append(out, p)
		}
	}
	for _, p := range list {
		add(p)
	}
	for _, st := range s.loadHistory() {
		for _, d := range st.Dests {
			for _, p := range d.Reports {
				add(p)
			}
		}
	}
	return out
}

// keepReports adds a finished run's reports to the list.
func (s *Server) keepReports(st engine.State) {
	now := append([]string(nil), st.Recovered...)
	for _, d := range st.Dests {
		now = append(now, d.Reports...)
	}
	if len(now) == 0 {
		return
	}
	historyMu.Lock()
	defer historyMu.Unlock()
	list := append(now, s.reportsLocked()...)
	if len(list) > reportsMax {
		list = list[:reportsMax]
	}
	data, _ := json.MarshalIndent(list, "", " ")
	if os.MkdirAll(s.configDir, 0o755) != nil {
		return
	}
	tmp := s.reportsPath() + ".tmp"
	if os.WriteFile(tmp, data, 0o644) == nil {
		_ = os.Rename(tmp, s.reportsPath())
	}
}

// known is what the engine is told about earlier runs.
func (s *Server) known() *engine.Known {
	historyMu.Lock()
	defer historyMu.Unlock()
	return &engine.Known{Reports: s.reportsLocked(), WholeDisk: s.wholeDisk, OnFree: s.startQueued, Gate: s.gate}
}

// wholeDisk reports whether path is a card or external disk itself.
func (s *Server) wholeDisk(path string) bool {
	for _, v := range s.volumes() {
		if v.Kind == "external" && within(path, v.Path) && within(v.Path, path) {
			return true
		}
	}
	return false
}

// GET /api/card?path=… : where every file of this card is, verified.
func (s *Server) handleCard(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query().Get("path")
	if p == "" || !filepath.IsAbs(p) {
		writeErr(w, http.StatusBadRequest, "Enter a full path (for example /Volumes/NAS/Project)")
		return
	}
	c, err := engine.CheckCard(r.Context(), filepath.Clean(p), s.known())
	if err != nil {
		writeErr(w, http.StatusNotFound, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, c)
}

// ── backups that go on without their card ──────────────────────────────

func running(j *engine.Job) bool { return j != nil && !j.Snapshot().Status.Finished() }

// busyLocked reports whether a backup has to wait: another one needs its
// card, or is still copying into the same folder. Called with s.mu held.
func (s *Server) busyLocked(o engine.Options) bool {
	if running(s.job) && !s.job.Free() {
		return true
	}
	for _, j := range append(append([]*engine.Job(nil), s.tails...), s.job) {
		if running(j) && engine.SharesFolder(j.Snapshot().Options, o) {
			return true
		}
	}
	return false
}

// startLocked starts a backup. One that no longer needs its card makes way
// and copies on behind it. Called with s.mu held, after busyLocked.
func (s *Server) startLocked(o engine.Options) (*engine.Job, error) {
	o.Known = s.known()
	j, err := engine.Start(o, s.jobFinished)
	if err != nil {
		return nil, err
	}
	if running(s.job) {
		s.tails = append(s.tails, s.job)
	}
	s.job = j
	return j, nil
}

func (s *Server) endTail(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, j := range s.tails {
		if j.ID() == id {
			s.tails = append(s.tails[:i:i], s.tails[i+1:]...)
			return
		}
	}
}

func (s *Server) handleTailCancel(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	for _, j := range s.tails {
		if j.ID() == r.PathValue("id") {
			j.Cancel()
		}
	}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, s.queueView())
}

// freeCard says what a running backup by relay has done for the card at
// mount, once it no longer needs it.
func (s *Server) freeCard(mount string) lastBackup {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, j := range append(append([]*engine.Job(nil), s.tails...), s.job) {
		if !running(j) || !j.Free() {
			continue
		}
		st := j.Snapshot()
		var files int64
		found := false
		for _, src := range st.Sources {
			if within(src.Path, mount) {
				found = true
				files += src.Files
			}
		}
		if !found {
			continue
		}
		first := filepath.Base(st.Relay.First)
		if st.Relay.Short > 0 || files == 0 {
			return lastBackup{Found: true, Why: fmt.Sprintf("%d of its files are not verified on %s", st.Relay.Short, first)}
		}
		return lastBackup{Found: true, Safe: true, Summary: fmt.Sprintf("All %d files are verified on %s; the other copies are still being made.", files, first)}
	}
	return lastBackup{}
}

// ── checking a backup without the card ─────────────────────────────────

func (s *Server) auditView() any {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.audit == nil {
		return map[string]string{"status": "idle"}
	}
	return s.audit.Snapshot()
}

func (s *Server) handleAudit(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.auditView())
}

// POST /api/audit {"path": "..."} starts a check. Not next to a backup: both
// would read and write the same disks, and the backup comes first.
func (s *Server) handleAuditStart(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.mu.Lock()
	busy := running(s.job) || len(s.tails) > 0
	again := s.audit != nil && !s.audit.Snapshot().Status.Finished()
	closing := s.closing
	s.mu.Unlock()
	switch {
	case closing:
		writeErr(w, http.StatusConflict, "G-Copy is quitting")
		return
	case busy:
		writeErr(w, http.StatusConflict, "A backup is running. Check this folder when it has finished.")
		return
	case again:
		writeErr(w, http.StatusConflict, "Another folder is being checked")
		return
	}
	a, err := engine.StartAudit(req.Path)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	s.mu.Lock()
	s.audit = a
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, a.Snapshot())
}

func (s *Server) handleAuditCancel(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	if s.audit != nil {
		s.audit.Cancel()
	}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, s.auditView())
}
