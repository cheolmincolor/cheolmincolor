package server

import (
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// handleReveal shows a path in the Finder (or the file manager). Only
// paths inside the home folder are shown: that is all G-Care ever lists.
func (s *Server) handleReveal(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	p := req.Path
	if !filepath.IsAbs(p) || p != filepath.Clean(p) || !within(s.home, p) {
		writeErr(w, http.StatusBadRequest, "Only files inside the home folder can be shown")
		return
	}
	if _, err := os.Lstat(p); err != nil {
		writeErr(w, http.StatusNotFound, "File not found")
		return
	}
	if err := s.reveal(p); err != nil {
		writeErr(w, http.StatusInternalServerError, "Cannot show the file: "+p)
		return
	}
	writeOK(w)
}

// within says whether path is dir or inside it.
func within(dir, path string) bool {
	return path == dir || strings.HasPrefix(path, dir+string(filepath.Separator))
}

// revealPath opens the system file manager on path: the Finder selects
// the file itself; elsewhere its folder is opened.
func revealPath(path string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", "-R", "--", path)
	case "windows":
		cmd = exec.Command("explorer", "/select,", path)
	default:
		dir := path
		if info, err := os.Stat(path); err != nil || !info.IsDir() {
			dir = filepath.Dir(path)
		}
		cmd = exec.Command("xdg-open", dir)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
