package server

import (
	"net/http"
)

// handleVolumesForget drops a remembered network volume from
// volumes.json and from the status list. A volume that is mounted now
// comes back at the next reading.
func (s *Server) handleVolumesForget(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Path == "" {
		writeErr(w, http.StatusBadRequest, "No path given")
		return
	}
	if !s.volumes.Forget(req.Path) {
		writeErr(w, http.StatusNotFound, "No remembered volume at "+req.Path)
		return
	}
	s.monitor.ForgetDisk(req.Path)
	writeOK(w)
}
