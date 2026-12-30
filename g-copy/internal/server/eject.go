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
	for _, j := range append(append([]*engine.Job(nil), s.tails...), s.job) {
		if !running(j) {
			continue
		}
		o := j.Snapshot().Options
		if j.Free() {
			o.Sources = nil // it goes on without its card
		}
		if uses(o) {
			return "the backup that is running. Eject it when the backup has finished"
		}
	}
	if s.audit != nil {
		if st := s.audit.Snapshot(); !st.Status.Finished() && (within(st.Folder, mount) || within(mount, st.Folder)) {
			return "the check of a backup on it. Eject it when the check has finished"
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
		Path  string `json:"path"`
		Force bool   `json:"force"` // eject even though its last backup is not complete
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
	last := s.lastBackupOf(v.Path)
	if !req.Force && last.Found && !last.Safe {
		writeJSON(w, http.StatusConflict, map[string]any{"error": v.Name + " is not fully backed up: " + last.Why + ".", "notBackedUp": true})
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
	writeJSON(w, http.StatusOK, map[string]string{"ejected": v.Name, "path": v.Path, "backedUp": last.Summary})
}

// lastBackup is what the most recent backup of a disk (as a source) says
// about it, so a card is not ejected — and then formatted — on the strength
// of a backup that failed, was cancelled, found nothing or was not verified.
type lastBackup struct {
	Found   bool   // the disk was a source in some recorded backup
	Safe    bool   // that backup holds every file, verified, on every destination
	Why     string // when not safe: what happened, in plain words
	Summary string // when safe: "All 8 files are verified on 2 destinations."
}

func (s *Server) lastBackupOf(mount string) lastBackup {
	if b := s.freeCard(mount); b.Found {
		return b
	}
	historyMu.Lock()
	h := s.loadHistory()
	historyMu.Unlock()
	for _, st := range h { // newest first
		var files int64
		found := false
		for _, src := range st.Sources {
			if within(src.Path, mount) {
				found = true
				files += src.Files
			}
		}
		if !found {
			for _, p := range st.Options.Sources {
				found = found || within(p, mount)
			}
		}
		if !found {
			continue
		}
		return judgeBackup(st, files)
	}
	return lastBackup{}
}

func judgeBackup(st engine.State, files int64) lastBackup {
	b := lastBackup{Found: true}
	var short []string
	unverified := st.Options.NoVerify && st.FilesCopied > 0
	for _, d := range st.Dests {
		if !d.Complete {
			short = append(short, filepath.Base(d.Path))
		}
		if d.Unverified > 0 {
			unverified = true
		}
	}
	switch {
	case st.Status == engine.StatusCancelled:
		b.Why = "its last backup was cancelled"
	case st.Status == engine.StatusFailed && st.FilesCopied == 0 && st.FilesSkipped == 0:
		b.Why = "its last backup could not run"
	case st.Status == engine.StatusFailed || len(short) > 0:
		b.Why = "its last backup is missing files on " + strings.Join(short, ", ")
		if len(short) == 0 {
			b.Why = "its last backup had problems"
		}
	case files == 0 && st.FilesCopied == 0 && st.FilesSkipped == 0:
		b.Why = "its last backup found no files on it"
	case unverified:
		b.Why = "its last backup was copied without verification"
	default:
		b.Safe = true
		n := len(st.Dests)
		dest := "destination"
		if n != 1 {
			dest = "destinations"
		}
		fileWord := "files are"
		if files == 1 {
			fileWord = "file is"
		}
		b.Summary = fmt.Sprintf("All %d %s on %d %s, verified.", files, fileWord, n, dest)
	}
	return b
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
