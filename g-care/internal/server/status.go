package server

import (
	"math"
	"net/http"
	"time"

	"gcare/internal/clean"
	"gcare/internal/sys"
)

// Full Disk Access states, as the last finished scan showed them.
const (
	fdaUnknown = "unknown" // no scan has finished yet
	fdaMissing = "missing" // the last scan could not read some folders
	fdaOK      = "ok"      // the last scan read everything
)

// statusDisk is one volume. A network volume (kind "network") carries
// its source; one that is not mounted now is listed with connected false,
// the sizes it last had, level "off" and when it was last seen.
type statusDisk struct {
	Name      string    `json:"name"`
	Path      string    `json:"path"`
	Kind      string    `json:"kind"` // "system" | "external" | "network"
	Total     uint64    `json:"total"`
	Free      uint64    `json:"free"`
	Used      uint64    `json:"used"`
	Pct       int       `json:"pct"`
	Level     string    `json:"level"`            // "ok" | "warn" | "bad" | "off" (not connected)
	Source    string    `json:"source,omitempty"` // network: "nas/share"
	Connected bool      `json:"connected"`
	LastSeen  time.Time `json:"lastSeen,omitzero"` // network: last seen mounted
}

type statusMemory struct {
	Total    uint64 `json:"total"`
	Used     uint64 `json:"used"`
	Free     uint64 `json:"free"`
	Pct      int    `json:"pct"`
	Pressure string `json:"pressure"` // "normal" | "warn" | "critical"
}

type statusCPU struct {
	Load1  float64 `json:"load1"`
	Load5  float64 `json:"load5"`
	Load15 float64 `json:"load15"`
	Cores  int     `json:"cores"`
	// Pct is the live CPU usage (user + sys) once the live monitor has
	// its first sample; until then load1 / cores, as a percentage, 0–100.
	Pct int `json:"pct"`
	// Usage is the live split of Pct, null until the first live sample.
	Usage *statusCPUUsage `json:"usage"`
}

// statusCPUUsage is the live CPU usage in percent, one decimal.
type statusCPUUsage struct {
	User float64 `json:"user"`
	Sys  float64 `json:"sys"`
}

// statusHealth is the one-line summary. Text is the English wording;
// Kind, Name, Pct and More are copied from the worst alert so a client
// can word it in its own language ("" / 0 when there is no alert).
type statusHealth struct {
	Level string `json:"level"` // "ok" | "warn" | "bad"
	Text  string `json:"text"`
	Kind  string `json:"kind"` // "disk" | "memory" | ""
	Name  string `json:"name"` // the disk's name of the worst alert
	Pct   int    `json:"pct"`  // percent used of that disk
	More  int    `json:"more"` // further alerts beyond the worst
}

// status is the /api/status document.
type status struct {
	Version        string       `json:"version"`
	At             time.Time    `json:"at"`
	Disks          []statusDisk `json:"disks"`
	Memory         statusMemory `json:"memory"`
	CPU            statusCPU    `json:"cpu"`
	UptimeSec      int          `json:"uptimeSec"`
	LastClean      *lastClean   `json:"lastClean"`
	Health         statusHealth `json:"health"`
	Alerts         []sys.Alert  `json:"alerts"`
	FullDiskAccess string       `json:"fullDiskAccess"` // "unknown" | "missing" | "ok"
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.status())
}

func (s *Server) status() status {
	smp, alerts, ok := s.monitor.Latest()
	th := s.monitor.Thresholds()
	s.mu.Lock()
	fda := s.fda
	s.mu.Unlock()
	if !ok {
		smp.At = s.now()
	}
	st := status{
		Version:        Version,
		At:             smp.At,
		Disks:          make([]statusDisk, 0, len(smp.Disks)),
		UptimeSec:      int(smp.Uptime.Seconds()),
		LastClean:      s.lastClean(),
		Alerts:         alerts,
		FullDiskAccess: fda,
	}
	if st.Alerts == nil {
		st.Alerts = []sys.Alert{}
	}
	for _, d := range smp.Disks {
		pct := sys.Pct(d.Used, d.Total)
		level := diskLevel(pct, th)
		if !d.Connected {
			level = sys.LevelOff
		}
		st.Disks = append(st.Disks, statusDisk{
			Name: d.Name, Path: d.Path, Kind: d.Kind,
			Total: d.Total, Free: d.Free, Used: d.Used,
			Pct: pct, Level: level,
			Source: d.Source, Connected: d.Connected, LastSeen: d.LastSeen,
		})
	}
	m := smp.Memory
	pressure := m.Pressure
	if pressure == "" {
		pressure = sys.PressureNormal
	}
	st.Memory = statusMemory{Total: m.Total, Used: m.Used, Free: m.Free, Pct: sys.Pct(m.Used, m.Total), Pressure: pressure}
	c := smp.CPU
	st.CPU = statusCPU{Load1: c.Load1, Load5: c.Load5, Load15: c.Load15, Cores: c.Cores, Pct: cpuPct(c.Load1, c.Cores)}
	if l, ok := s.liveSample(); ok {
		st.CPU.Pct = clampPct(int(math.Round(l.CPU.Pct)))
		st.CPU.Usage = &statusCPUUsage{User: l.CPU.User, Sys: l.CPU.Sys}
	}
	st.Health.Level, st.Health.Text = s.monitor.Health()
	if len(alerts) > 0 {
		a := alerts[0]
		st.Health.Kind, st.Health.Name, st.Health.Pct = a.Kind, a.Name, a.Pct
		st.Health.More = len(alerts) - 1
	}
	return st
}

// diskLevel is the dashboard colour of a disk at pct, from the thresholds
// alone (the alerts carry the hysteresis).
func diskLevel(pct int, th sys.Thresholds) string {
	switch {
	case th.DiskBad > 0 && pct >= th.DiskBad:
		return sys.LevelBad
	case th.DiskWarn > 0 && pct >= th.DiskWarn:
		return sys.LevelWarn
	}
	return sys.LevelOK
}

// cpuPct is the 1-minute load as a percentage of the cores, 0–100.
func cpuPct(load1 float64, cores int) int {
	if cores <= 0 || math.IsNaN(load1) || load1 <= 0 {
		return 0
	}
	return clampPct(int(math.Round(load1 / float64(cores) * 100)))
}

func clampPct(p int) int {
	if p < 0 {
		return 0
	}
	if p > 100 {
		return 100
	}
	return p
}

// noteScan records what a finished scan says about Full Disk Access.
func (s *Server) noteScan(snap clean.ScanSnapshot) {
	if snap.Status != clean.StatusDone {
		return // a cancelled or failed scan has not seen everything
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if snap.Denied {
		s.fda = fdaMissing
	} else {
		s.fda = fdaOK
	}
}
