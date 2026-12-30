// Package engine copies source folders to one or more destinations and
// verifies every copied file by reading it back and comparing checksums.
package engine

import "time"

const (
	// Version is written into reports.
	Version = "0.8.13"

	chunkSize       = 4 << 20  // read/write unit
	bigFileSize     = 16 << 20 // files this size or larger are copied one at a time
	fileWorkers     = 4        // small files copied in parallel
	netFileWorkers  = 8        // the same with a network share: hides its latency
	statWorkers     = 16
	mtimeTolerance  = 2 * time.Second // FAT/exFAT/SMB round modification times
	maxErrors       = 200
	deadAfterFails  = 10 // consecutive failed files before a destination is given up
	partialSuffix   = ".gcopy-partial"
	journalSuffix   = ".gcopy-journal"
	ReplacedDirName = "_G-Copy_Replaced"
	RemovedDirName  = "_G-Copy_Removed"

	maxRemoveList = 300 // file names shown per destination before syncing

	// In an unattended run, sync moves files aside without asking, unless
	// that would take out more than 1/unattendedMaxShare of a destination.
	unattendedMaxShare = 4
)

// Options describes one backup run.
type Options struct {
	Sources      []string `json:"sources"`
	Destinations []string `json:"destinations"`
	Algo         string   `json:"algo"`      // "xxh64" (default) or "md5"
	Subfolder    bool     `json:"subfolder"` // copy into <destination>/<source name>/
	Reverify     bool     `json:"reverify"`  // re-hash files that are already up to date
	Mirror       bool     `json:"mirror"`    // sync: move aside destination files the source no longer has

	// NoVerify copies without reading the copies back. Such copies are not
	// verified: they get no entry in a checksum report, and the screen says
	// so. The default (false) verifies every copy.
	NoVerify bool `json:"noVerify,omitempty"`

	// ReplaceOK: replace files of the same name and another size without
	// asking first (askClash). The files replaced are kept either way.
	ReplaceOK bool `json:"replaceOK,omitempty"`

	// Folder is put between the destination and the source's own folder, for
	// example "Film/Day03": <destination>/Film/Day03/A001. A person moves on
	// to the next shooting day; the clock never does (see folder.go).
	Folder string `json:"folder,omitempty"`

	// First, one of Destinations: copy to it first and to the others from
	// there, so the card is free as soon as that copy is verified (see
	// relay.go). "" copies to all of them at once.
	First string `json:"first,omitempty"`

	// Known is what the caller remembers of earlier runs (see card.go).
	Known *Known `json:"-"`

	// Set by the scheduler, not by the screen.
	Label      string `json:"label,omitempty"`      // name of the schedule (or queued backup) that started the run
	Queued     bool   `json:"queued,omitempty"`     // started from the queue, after another backup
	Unattended bool   `json:"unattended,omitempty"` // nobody is there to answer questions

	// Speed of an earlier run to the same destinations (bytes of work per
	// second), so the remaining time can be estimated from the start.
	HintSpeed float64 `json:"hintSpeed,omitempty"`
}

// Status is the lifecycle stage of a job.
type Status string

const (
	StatusScanning   Status = "scanning"
	StatusComparing  Status = "comparing"
	StatusConfirming Status = "confirming" // sync: waiting for the user to approve the list
	StatusCopying    Status = "copying"
	StatusDone       Status = "done"
	StatusFailed     Status = "failed"
	StatusCancelled  Status = "cancelled"
)

// Sync outcomes, reported in State.Mirror.
const (
	MirrorOff      = ""         // sync not requested
	MirrorNothing  = "nothing"  // requested; the destinations had nothing extra
	MirrorPending  = "pending"  // waiting for the user's answer
	MirrorApproved = "approved" // the user agreed; files are moved aside
	MirrorDeclined = "declined" // the user chose to leave them
	MirrorSkipped  = "skipped"  // not done for safety (see Warnings)
)

// Finished reports whether the job has stopped running.
func (s Status) Finished() bool {
	return s == StatusDone || s == StatusFailed || s == StatusCancelled
}

// FileError is one problem found during a run.
type FileError struct {
	Path    string `json:"path"`
	Dest    string `json:"dest,omitempty"`
	Message string `json:"message"`
}

// DestState is the per-destination part of a job snapshot.
type DestState struct {
	Path          string   `json:"path"`
	Free          int64    `json:"free"`
	Total         int64    `json:"total"` // size of the disk (0 if unknown)
	Need          int64    `json:"need"`
	Copied        int64    `json:"copied"`
	Skipped       int64    `json:"skipped"`
	Reverified    int64    `json:"reverified"`
	Replaced      int64    `json:"replaced"`
	DatesFixed    int64    `json:"datesFixed"` // same content, only the date was corrected
	Failed        int64    `json:"failed"`
	Bytes         int64    `json:"bytes"`
	Stopped       bool     `json:"stopped"`
	Network       bool     `json:"network"`    // a network share
	Unverified    int64    `json:"unverified"` // files here that were copied without verification and not checked since
	ToRemove      int64    `json:"toRemove"`   // sync: files found that the source no longer has
	ToRemoveBytes int64    `json:"toRemoveBytes"`
	RemoveList    []string `json:"removeList"` // their names (at most maxRemoveList)
	Removed       int64    `json:"removed"`    // moved to _G-Copy_Removed
	Complete      bool     `json:"complete"`   // finished, and holds every file it should
	WorkTotal     int64    `json:"workTotal"`  // this destination's progress: bytes to write + read back
	WorkDone      int64    `json:"workDone"`
	Reports       []string `json:"reports"`
	Folders       []string `json:"folders"`
	Clash         int64    `json:"clash"`   // files there with the same name and other content (maybe another card)
	Others        int64    `json:"others"`  // files there that are not in the source, when hardly any are (maybe another card)
	ClashTo       []string `json:"clashTo"` // the new folders a "Copy to a New Folder" answer would use
}

// SourceState is the per-source part of a job snapshot, known once the
// source has been read and compared with the destinations.
type SourceState struct {
	Path      string `json:"path"`
	Files     int64  `json:"files"` // files in the source (without system files)
	Bytes     int64  `json:"bytes"`
	CopyFiles int64  `json:"copyFiles"` // of those, files this run copies to at least one destination
	CopyBytes int64  `json:"copyBytes"`
}

// State is a point-in-time snapshot of a job, safe to serialise.
type State struct {
	ID            string        `json:"id"`
	Status        Status        `json:"status"`
	Message       string        `json:"message,omitempty"`
	Options       Options       `json:"options"`
	StartedAt     time.Time     `json:"startedAt"`
	EndedAt       *time.Time    `json:"endedAt,omitempty"`
	Seconds       float64       `json:"seconds"`
	ScanFiles     int64         `json:"scanFiles"`
	ScanBytes     int64         `json:"scanBytes"`
	Excluded      int64         `json:"excluded"`
	Special       int64         `json:"special"`
	WorkTotal     int64         `json:"workTotal"`
	WorkDone      int64         `json:"workDone"`
	Speed         float64       `json:"speed"`
	ETA           float64       `json:"eta"`                // seconds left; 0 while still estimating
	FinishAt      *time.Time    `json:"finishAt,omitempty"` // estimated finish (while copying)
	CopyRate      float64       `json:"copyRate,omitempty"` // average speed of the copy phase, for the next estimate
	FilesCopied   int64         `json:"filesCopied"`
	FilesSkipped  int64         `json:"filesSkipped"`
	FilesVerified int64         `json:"filesVerified"`
	FilesFailed   int64         `json:"filesFailed"`
	DatesFixed    int64         `json:"datesFixed"` // files whose content matched and only the date was corrected
	Retried       int64         `json:"retried"`    // second tries after a temporary error
	BytesCopied   int64         `json:"bytesCopied"`
	ErrorCount    int64         `json:"errorCount"`
	Errors        []FileError   `json:"errors"`
	Warnings      []string      `json:"warnings"`
	Mirror        string        `json:"mirror"` // sync outcome; see the Mirror* constants
	Clash         string        `json:"clash"`  // another card with the same name; see the Clash* constants
	Current       []string      `json:"current"`
	Dests         []DestState   `json:"dests"`
	Sources       []SourceState `json:"sources"`             // filled in once comparing is done
	Paused        bool          `json:"paused"`              // copying is on hold until resumed
	Cards         []CardCheck   `json:"cards,omitempty"`     // per source, at the end of a run: where every file of it is verified
	Recovered     []string      `json:"recovered,omitempty"` // reports of an interrupted run that this one wrote
	Relay         *RelayState   `json:"relay,omitempty"`     // copying to one destination first
}
