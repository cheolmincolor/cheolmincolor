package server

import (
	"context"
	"net/http"

	"gcare/internal/clean"
)

// moduleInfo is one entry of /api/modules: the module, the user's
// "permanent" choice for it and where it looks on this machine.
type moduleInfo struct {
	clean.Module
	Permanent bool         `json:"permanent"`
	Roots     []clean.Root `json:"roots"`
}

func (s *Server) handleModules(w http.ResponseWriter, r *http.Request) {
	st := s.currentSettings()
	var out []moduleInfo
	for _, m := range clean.Modules() {
		roots := m.Roots(s.home)
		if roots == nil {
			roots = []clean.Root{}
		}
		out = append(out, moduleInfo{Module: m, Permanent: m.PermanentAllowed && st.Permanent[m.ID], Roots: roots})
	}
	writeJSON(w, http.StatusOK, map[string]any{"modules": out})
}

// handleScanStart measures the given modules, or the ones switched on in
// the settings. One scan at a time, and never during a cleanup.
func (s *Server) handleScanStart(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Modules []string `json:"modules"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	var ids []string
	for _, m := range clean.Modules() {
		for _, id := range req.Modules {
			if id == m.ID {
				ids = append(ids, m.ID)
				break
			}
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(req.Modules) == 0 {
		for _, m := range clean.Modules() {
			if s.settings.ModulesOn[m.ID] {
				ids = append(ids, m.ID)
			}
		}
	}
	if len(ids) == 0 {
		writeErr(w, http.StatusBadRequest, "No module is switched on")
		return
	}
	if s.closing {
		writeErr(w, http.StatusConflict, "G-Care is quitting")
		return
	}
	if s.scanRunning() {
		writeErr(w, http.StatusConflict, "A scan is already running")
		return
	}
	if s.applyRunning() {
		writeErr(w, http.StatusConflict, "A cleanup is still running")
		return
	}
	opts := clean.Options{Home: s.home, Now: s.now, InstallerDays: s.settings.InstallerDays, ReadDir: s.readDir}
	sc := clean.StartScan(context.Background(), opts, ids)
	s.scan = sc
	go func() {
		sc.Wait()
		s.noteScan(sc.Snapshot())
	}()
	writeJSON(w, http.StatusOK, sc.Snapshot())
}

func (s *Server) handleScanGet(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	sc := s.scan
	s.mu.Unlock()
	if sc == nil {
		writeJSON(w, http.StatusOK, map[string]string{"status": "idle"})
		return
	}
	writeJSON(w, http.StatusOK, sc.Snapshot())
}

func (s *Server) handleScanCancel(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	sc := s.scan
	s.mu.Unlock()
	if sc != nil {
		sc.Cancel()
	}
	writeOK(w)
}

// handleScanDismiss forgets a finished scan. A cleanup made from it
// must be finished too, since it refers to the scan's items.
func (s *Server) handleScanDismiss(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID string `json:"id"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if req.ID != "" && (s.scan == nil || s.scan.ID() != req.ID) {
		writeOK(w) // already gone
		return
	}
	if s.scanRunning() {
		writeErr(w, http.StatusConflict, "The scan is still running")
		return
	}
	if s.applyRunning() {
		writeErr(w, http.StatusConflict, "A cleanup is still running")
		return
	}
	s.scan = nil
	writeOK(w)
}
