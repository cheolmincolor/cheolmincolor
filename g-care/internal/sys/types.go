// Package sys reads the machine's vital signs (disks, memory, CPU load,
// uptime) and watches them for threshold crossings.
//
// Readings come from golang.org/x/sys/unix and a small exec of vm_stat on
// macOS, and from /proc on Linux, so the engine cross-compiles with
// CGO_ENABLED=0 and the dashboard also works while developing on Linux.
package sys

import (
	"io"
	"time"
)

// Disk is one mounted volume the user can see in the Finder.
//
// A network volume (Kind KindNetwork) is one the Mac mounted from a server
// under /Volumes. Source names the server and share it came from, with
// any user name removed ("nas/share"). Connected is false for a network
// volume that is remembered from an earlier reading but not mounted now:
// its sizes are then the last ones seen, and LastSeen says when.
type Disk struct {
	Name      string    `json:"name"`
	Path      string    `json:"path"`
	Kind      string    `json:"kind"` // "system" | "external" | "network"
	Total     uint64    `json:"total"`
	Free      uint64    `json:"free"` // bytes available to the user
	Used      uint64    `json:"used"`
	Source    string    `json:"source,omitempty"`  // network: server and share
	Connected bool      `json:"connected"`         // mounted now
	LastSeen  time.Time `json:"lastSeen,omitzero"` // network: when it was last seen mounted
}

// Memory is the physical memory picture at one moment.
type Memory struct {
	Total    uint64 `json:"total"`
	Used     uint64 `json:"used"`
	Free     uint64 `json:"free"`
	Pressure string `json:"pressure"` // "normal" | "warn" | "critical"
}

// CPU is the load average plus the core count it should be read against.
type CPU struct {
	Load1  float64 `json:"load1"`
	Load5  float64 `json:"load5"`
	Load15 float64 `json:"load15"`
	Cores  int     `json:"cores"`
}

// Sample is one complete reading. A sampler fills in what it could read;
// a field it could not read keeps its zero value and the error says why.
type Sample struct {
	At     time.Time     `json:"at"`
	Disks  []Disk        `json:"disks"`
	Memory Memory        `json:"memory"`
	CPU    CPU           `json:"cpu"`
	Uptime time.Duration `json:"uptime"`
}

// Sampler takes one Sample. Sample may return a partial Sample together
// with a non-nil error: the caller should keep the Sample and log the error.
type Sampler interface {
	Sample() (Sample, error)
}

// NewSampler returns the sampler for the platform this binary runs on.
func NewSampler() Sampler { return platformSampler() }

// Probe prints every raw reading with the name of its source, one per
// line, so a Mac can be checked by hand with `gcare-engine -probe`.
// volumesPath is the volumes.json whose remembered network volumes are
// printed too ("" for none). A reading that fails prints its error and
// the next one is still tried; the returned error only summarises which
// readings failed.
func Probe(w io.Writer, volumesPath string) error {
	err := platformProbe(w)
	probeVolumes(w, volumesPath)
	return err
}

// Pct is used as a whole percentage of total, rounded to nearest,
// or 0 when total is 0.
func Pct(used, total uint64) int {
	if total == 0 {
		return 0
	}
	return int((used*200 + total) / (2 * total))
}

// Memory pressure levels as the dashboard and the monitor name them.
const (
	PressureNormal   = "normal"
	PressureWarn     = "warn"
	PressureCritical = "critical"
)

// Disk kinds.
const (
	KindSystem   = "system"
	KindExternal = "external"
	KindNetwork  = "network" // mounted from a server (SMB, NFS, AFP, WebDAV)
)
