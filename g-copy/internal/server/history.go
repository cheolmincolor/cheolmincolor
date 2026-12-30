package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"gcopy/internal/engine"
)

const historyMax = 200

var historyMu sync.Mutex

func (s *Server) historyPath() string { return filepath.Join(s.configDir, "history.json") }

func (s *Server) loadHistory() []engine.State {
	data, err := os.ReadFile(s.historyPath())
	if err != nil {
		return []engine.State{}
	}
	var h []engine.State
	if json.Unmarshal(data, &h) != nil {
		return []engine.State{}
	}
	return h
}

// appendHistory records a finished job, newest first.
func (s *Server) appendHistory(st engine.State) {
	historyMu.Lock()
	defer historyMu.Unlock()
	if len(st.Errors) > 20 { // the full list is on screen; keep the log small
		st.Errors = st.Errors[:20]
	}
	st.Current = nil
	h := append([]engine.State{st}, s.loadHistory()...)
	if len(h) > historyMax {
		h = h[:historyMax]
	}
	_ = s.saveHistoryLocked(h)
}

// saveHistoryLocked writes the history. Called with historyMu held.
func (s *Server) saveHistoryLocked(h []engine.State) error {
	data, err := json.MarshalIndent(h, "", " ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(s.configDir, 0o755); err != nil {
		return err
	}
	tmp := s.historyPath() + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.historyPath())
}

// Preferences (last destinations, options, recent folders) are kept by the
// engine, not by the browser: the desktop app's window gets a new address at
// every launch, so anything stored on the browser side would be forgotten.

func (s *Server) settingsPath() string { return filepath.Join(s.configDir, "settings.json") }

func (s *Server) handleSettingsGet(w http.ResponseWriter, r *http.Request) {
	historyMu.Lock()
	data, err := os.ReadFile(s.settingsPath())
	historyMu.Unlock()
	var v map[string]any
	if err != nil || json.Unmarshal(data, &v) != nil || v == nil {
		v = map[string]any{}
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *Server) handleSettingsSet(w http.ResponseWriter, r *http.Request) {
	var v map[string]any
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	if err := json.NewDecoder(r.Body).Decode(&v); err != nil || v == nil {
		writeErr(w, http.StatusBadRequest, "Cannot read the settings")
		return
	}
	data, _ := json.MarshalIndent(v, "", " ")
	historyMu.Lock()
	defer historyMu.Unlock()
	if err := os.MkdirAll(s.configDir, 0o755); err != nil {
		writeErr(w, http.StatusInternalServerError, "Cannot save the settings")
		return
	}
	tmp := s.settingsPath() + ".tmp"
	if os.WriteFile(tmp, data, 0o644) != nil || os.Rename(tmp, s.settingsPath()) != nil {
		writeErr(w, http.StatusInternalServerError, "Cannot save the settings")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// speedHint returns the copy speed of the most recent run that went to
// the same destinations, or 0.
func (s *Server) speedHint(dests []string) float64 {
	key := func(d []string) string {
		c := append([]string(nil), d...)
		sort.Strings(c)
		return strings.Join(c, "\x00")
	}
	want := key(dests)
	historyMu.Lock()
	h := s.loadHistory()
	historyMu.Unlock()
	for _, st := range h {
		if st.CopyRate > 0 && st.Options.First == "" && key(st.Options.Destinations) == want {
			return st.CopyRate
		}
	}
	return 0
}

func (s *Server) handleHistory(w http.ResponseWriter, r *http.Request) {
	historyMu.Lock()
	h := s.loadHistory()
	historyMu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"history": h})
}
