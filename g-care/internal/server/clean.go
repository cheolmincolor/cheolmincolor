package server

import (
	"context"
	"errors"
	"io/fs"
	"net/http"
	"path/filepath"

	"gcare/internal/clean"
)

// handleCleanStart moves the chosen items of the current scan to the
// Trash. The safety invariant lives in clean.StartApply: only ids the
// scan listed are accepted, and the whole request is refused otherwise.
func (s *Server) handleCleanStart(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ScanID string   `json:"scanId"`
		Items  []string `json:"items"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closing {
		writeErr(w, http.StatusConflict, "G-Care is quitting")
		return
	}
	if s.applyRunning() {
		writeErr(w, http.StatusConflict, "A cleanup is already running")
		return
	}
	if s.trashBusy {
		writeErr(w, http.StatusConflict, "The Trash is being emptied")
		return
	}
	if s.scan == nil || s.scan.ID() != req.ScanID {
		writeErr(w, http.StatusConflict, "The scan is no longer current. Scan again.")
		return
	}
	snap := s.scan.Snapshot()
	if snap.Status != clean.StatusDone {
		writeErr(w, http.StatusConflict, "The scan has not finished")
		return
	}
	perm := map[string]bool{}
	for _, m := range clean.Modules() {
		if m.PermanentAllowed && s.settings.Permanent[m.ID] {
			perm[m.ID] = true
		}
	}
	ap, err := clean.StartApply(context.Background(), snap, req.Items, clean.ApplyOptions{
		Permanent: perm,
		Log:       s.log,
		Now:       s.now,
	})
	if err != nil {
		code := http.StatusInternalServerError
		if errors.Is(err, clean.ErrUnknownItem) || errors.Is(err, clean.ErrProtected) || errors.Is(err, clean.ErrNoItems) {
			code = http.StatusBadRequest
		}
		writeErr(w, code, err.Error())
		return
	}
	s.apply = ap
	writeJSON(w, http.StatusOK, ap.Snapshot())
}

func (s *Server) handleCleanGet(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	ap := s.apply
	s.mu.Unlock()
	if ap == nil {
		writeJSON(w, http.StatusOK, map[string]string{"status": "idle"})
		return
	}
	writeJSON(w, http.StatusOK, ap.Snapshot())
}

func (s *Server) handleCleanDismiss(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID string `json:"id"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if req.ID != "" && (s.apply == nil || s.apply.ID() != req.ID) {
		writeOK(w) // already gone
		return
	}
	if s.applyRunning() {
		writeErr(w, http.StatusConflict, "The cleanup is still running")
		return
	}
	s.apply = nil
	writeOK(w)
}

// handleTrashEmpty empties the Trash right away (through the Finder on a
// Mac) and records it as an "empty-trash" operation. A cleanup and an
// empty-trash never run at the same time; the lock itself is not held
// meanwhile, since the Finder can take a while and may ask the user.
func (s *Server) handleTrashEmpty(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	if s.applyRunning() {
		s.mu.Unlock()
		writeErr(w, http.StatusConflict, "A cleanup is still running")
		return
	}
	if s.trashBusy {
		s.mu.Unlock()
		writeErr(w, http.StatusConflict, "The Trash is already being emptied")
		return
	}
	s.trashBusy = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.trashBusy = false
		s.mu.Unlock()
	}()
	dir := clean.DefaultTrashDir(s.home)
	bytes := dirSize(dir)
	err := clean.EmptyTrash(s.home)
	op := clean.Operation{
		ID:      newOpID(),
		At:      s.now(),
		Kind:    clean.OpEmptyTrash,
		Modules: []string{clean.ModTrash},
		Items:   1,
		Details: []clean.Result{{ID: "", Path: dir, Bytes: bytes, Action: clean.ActionDeleted}},
	}
	if err != nil {
		if errors.Is(err, clean.ErrUnsupported) {
			writeErr(w, http.StatusNotImplemented, "Emptying the Trash is not supported on this system")
			return
		}
		op.Failed = 1
		op.Details[0].Action = clean.ActionFailed
		op.Details[0].Error = err.Error()
		appendLog(s.log, op)
		writeErr(w, http.StatusInternalServerError, "Cannot empty the Trash: "+err.Error())
		return
	}
	op.Deleted = 1
	op.Bytes = bytes
	appendLog(s.log, op)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "bytes": bytes, "opId": op.ID})
}

// dirSize adds up the files under dir without following links; a folder
// it cannot read is skipped.
func dirSize(dir string) int64 {
	var total int64
	_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.Type().IsRegular() {
			if info, err := d.Info(); err == nil {
				total += info.Size()
			}
		}
		return nil
	})
	return total
}

// newOpID is a random hex id for an operation the server records itself.
func newOpID() string { return randomHex(8) }
