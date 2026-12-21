package server

// The copy report: what a finished backup did, with the list of files that
// were read back and their checksums, taken from the backup's own Media Hash
// Lists. The window shows it when a backup finishes, and it can be printed
// or saved as a PDF from there.

import (
	"encoding/xml"
	"net/http"
	"os"
	"path/filepath"
	"sort"

	"gcopy/internal/engine"
)

const reportMaxFiles = 5000

type reportFile struct {
	File  string   `json:"file"` // relative to the report's folder
	Size  int64    `json:"size"`
	Hash  string   `json:"hash"`
	Dests []string `json:"dests"` // destination names that hold this verified copy
}

type mhlRead struct {
	Hashes []struct {
		File string `xml:"file"`
		Size int64  `xml:"size"`
		XXH  string `xml:"xxhash64be"`
		MD5  string `xml:"md5"`
	} `xml:"hash"`
}

// findState returns the finished job with this id: the one on screen, or one
// from the history.
func (s *Server) findState(id string) (engine.State, bool) {
	s.mu.Lock()
	if s.job != nil {
		if st := s.job.Snapshot(); st.ID == id && st.Status.Finished() {
			s.mu.Unlock()
			return st, true
		}
	}
	for _, st := range s.session {
		if st.ID == id {
			s.mu.Unlock()
			return st, true
		}
	}
	s.mu.Unlock()
	historyMu.Lock()
	h := s.loadHistory()
	historyMu.Unlock()
	for _, st := range h {
		if st.ID == id {
			return st, true
		}
	}
	return engine.State{}, false
}

// reportFiles merges the Media Hash Lists the job wrote on each destination.
// Only those files are read: the paths come from the job's own record.
func reportFiles(st engine.State) (files []reportFile, more int) {
	byName := map[string]*reportFile{}
	for _, d := range st.Dests {
		name := filepath.Base(d.Path)
		for _, rp := range d.Reports {
			data, err := os.ReadFile(rp)
			if err != nil || len(data) > 64<<20 {
				continue
			}
			var doc mhlRead
			if xml.Unmarshal(data, &doc) != nil {
				continue
			}
			for _, x := range doc.Hashes {
				hash := x.XXH
				if hash == "" {
					hash = x.MD5
				}
				key := filepath.Base(filepath.Dir(rp)) + "/" + x.File
				f := byName[key]
				if f == nil {
					f = &reportFile{File: x.File, Size: x.Size, Hash: hash}
					byName[key] = f
				}
				f.Dests = append(f.Dests, name)
			}
		}
	}
	for _, f := range byName {
		files = append(files, *f)
	}
	sort.Slice(files, func(i, k int) bool { return files[i].File < files[k].File })
	if len(files) > reportMaxFiles {
		more = len(files) - reportMaxFiles
		files = files[:reportMaxFiles]
	}
	return files, more
}

func (s *Server) handleReport(w http.ResponseWriter, r *http.Request) {
	st, ok := s.findState(r.URL.Query().Get("id"))
	if !ok {
		writeErr(w, http.StatusNotFound, "This backup is no longer in the history.")
		return
	}
	files, more := reportFiles(st)
	if files == nil {
		files = []reportFile{}
	}
	host, _ := os.Hostname()
	writeJSON(w, http.StatusOK, map[string]any{"job": st, "files": files, "moreFiles": more, "host": host, "version": engine.Version})
}
