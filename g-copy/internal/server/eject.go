package server

// Ejecting a disk from the app, so the next card can go in without leaving
// G-Copy for the Finder. A disk that a running or queued backup uses is not
// ejected.

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"gcopy/internal/engine"
)

// ejectCommand builds the command that ejects a mounted volume. Tests
// replace it.
var ejectCommand = func(ctx context.Context, mount string, network bool) *exec.Cmd {
	switch runtime.GOOS {
	case "darwin":
		if network {
			return exec.CommandContext(ctx, "/usr/sbin/diskutil", "unmount", mount)
		}
		// "eject" also powers the card reader slot or drive down, so it
		// can be pulled out safely; for a disk with several partitions it
		// ejects them all.
		return exec.CommandContext(ctx, "/usr/sbin/diskutil", "eject", mount)
	default:
		return exec.CommandContext(ctx, "umount", mount)
	}
}

// within reports whether path is mount itself or inside it.
func within(path, mount string) bool {
	if r, err := filepath.EvalSymlinks(path); err == nil {
		path = r
	}
	if r, err := filepath.EvalSymlinks(mount); err == nil {
		mount = r
	}
	return path == mount || strings.HasPrefix(path, strings.TrimSuffix(mount, string(filepath.Separator))+string(filepath.Separator))
}

// volumeFor finds the ejectable volume that holds path.
func (s *Server) volumeFor(path string) (Volume, bool) {
	var best Volume
	found := false
	for _, v := range s.volumes() {
		if v.Ejectable && within(path, v.Path) && len(v.Path) > len(best.Path) {
			best, found = v, true
		}
	}
	return best, found
}

// inUse names what is still using the volume at mount, or "".
func (s *Server) inUse(mount string) string {
	uses := func(o engine.Options) bool {
		for _, p := range append(append([]string(nil), o.Sources...), o.Destinations...) {
			if within(p, mount) {
				return true
			}
		}
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.job != nil {
		if st := s.job.Snapshot(); !st.Status.Finished() && uses(st.Options) {
			return "the backup that is running. Eject it when the backup has finished"
		}
	}
	for _, it := range s.queue {
		if uses(it.Options) {
			return "a backup waiting in the queue (" + it.Name + "). Remove that backup from the queue first, or eject the disk after it has run"
		}
	}
	return ""
}

func (s *Server) handleEject(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if runtime.GOOS == "windows" {
		writeErr(w, http.StatusNotImplemented, "Ejecting is not available on this system.")
		return
	}
	v, ok := s.volumeFor(req.Path)
	if !ok {
		writeErr(w, http.StatusBadRequest, "This folder is not on a disk that can be ejected.")
		return
	}
	if why := s.inUse(v.Path); why != "" {
		writeErr(w, http.StatusConflict, v.Name+" is in use by "+why+".")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	out, err := ejectCommand(ctx, v.Path, engine.IsNetwork(v.Path)).CombinedOutput()
	if err == nil {
		// the command can return before the volume is really gone
		for i := 0; i < 50 && isMount(v.Path); i++ {
			time.Sleep(100 * time.Millisecond)
		}
	}
	if err != nil || isMount(v.Path) {
		msg := strings.TrimSpace(string(out))
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			msg = "it did not answer within a minute"
		}
		writeErr(w, http.StatusConflict, ejectProblem(v.Name, msg))
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"ejected": v.Name, "path": v.Path})
}

// ejectProblem says why a disk could not be ejected, in plain words.
func ejectProblem(name, out string) string {
	low := strings.ToLower(out)
	switch {
	case strings.Contains(low, "dissent"), strings.Contains(low, "busy"), strings.Contains(low, "in use"), strings.Contains(low, "could not be unmounted"):
		return name + " could not be ejected because another app is using it. Close files and Finder windows on it, then try again."
	case out == "":
		return name + " could not be ejected. Try again, or eject it in the Finder."
	default:
		return fmt.Sprintf("%s could not be ejected (%s). Try again, or eject it in the Finder.", name, firstLine(out))
	}
}

func firstLine(s string) string {
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		s = s[:i]
	}
	if len(s) > 160 {
		s = s[:160] + "…"
	}
	return s
}

// isMount is isMountPoint; tests replace it.
var isMount = isMountPoint
