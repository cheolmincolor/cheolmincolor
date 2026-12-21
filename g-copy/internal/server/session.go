package server

import (
	"net/http"

	"gcopy/internal/engine"
)

// The backups that finished since the app was opened ("This session" on the
// main screen). A queued backup starts 50ms after the one before it ends,
// faster than the screen asks, so its result would otherwise only be in the
// History: kept here, a failure in the middle of a queue stays in view until
// the person clears it.

const sessionMax = 100

// sessionAdd records a finished run, newest first.
func (s *Server) sessionAdd(st engine.State) {
	if len(st.Errors) > 20 {
		st.Errors = st.Errors[:20]
	}
	st.Current = nil
	s.mu.Lock()
	defer s.mu.Unlock()
	s.session = append([]engine.State{st}, s.session...)
	if len(s.session) > sessionMax {
		s.session = s.session[:sessionMax]
	}
}

// sessionList returns the runs, newest first. Called with s.mu held.
func (s *Server) sessionListLocked() []engine.State {
	out := make([]engine.State, len(s.session))
	copy(out, s.session)
	return out
}

// clean reports whether a run can be cleared with the others, without a
// second look: everything copied and read back, on every destination.
func clean(st engine.State) bool {
	if st.Status != engine.StatusDone || st.FilesFailed > 0 || (st.Options.NoVerify && st.FilesCopied > 0) {
		return false
	}
	var files int64
	for _, x := range st.Sources {
		files += x.Files
	}
	if len(st.Sources) > 0 && files == 0 {
		return false // the source was empty: worth a look
	}
	for _, d := range st.Dests {
		if d.Failed > 0 || d.Unverified > 0 || !d.Complete {
			return false
		}
	}
	return true
}

// POST /api/session/clear {"id": "..."} clears one run; {"finished": true}
// clears every clean one and keeps those that need a look.
func (s *Server) handleSessionClear(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID       string `json:"id"`
		Finished bool   `json:"finished"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.mu.Lock()
	keep := s.session[:0:0]
	for _, st := range s.session {
		if (req.ID != "" && st.ID == req.ID) || (req.Finished && clean(st)) {
			continue
		}
		keep = append(keep, st)
	}
	s.session = keep
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, s.queueView())
}

// POST /api/history/remove {"id": "..."} takes one run out of the History;
// POST /api/history/clear empties it. The backups and their reports on the
// destinations are not touched.
func (s *Server) handleHistoryRemove(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID string `json:"id"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	historyMu.Lock()
	defer historyMu.Unlock()
	h := s.loadHistory()
	keep := h[:0]
	for _, st := range h {
		if st.ID != req.ID {
			keep = append(keep, st)
		}
	}
	if err := s.saveHistoryLocked(keep); err != nil {
		writeErr(w, http.StatusInternalServerError, "Cannot save the history")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"history": keep})
}

func (s *Server) handleHistoryClear(w http.ResponseWriter, r *http.Request) {
	historyMu.Lock()
	defer historyMu.Unlock()
	if err := s.saveHistoryLocked([]engine.State{}); err != nil {
		writeErr(w, http.StatusInternalServerError, "Cannot save the history")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"history": []engine.State{}})
}
