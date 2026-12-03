package sys

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

// Volume is one network volume the engine has seen mounted, as kept in
// <config>/volumes.json so it stays on the dashboard while the share is
// away (the laptop left the office, the NAS is off).
type Volume struct {
	Name     string    `json:"name"`
	Path     string    `json:"path"` // the mount point, /Volumes/<name>
	Source   string    `json:"source"`
	Total    uint64    `json:"total"`
	Free     uint64    `json:"free"`
	LastSeen time.Time `json:"lastSeen"`
}

// VolumeStore remembers the network volumes seen, in a JSON file saved
// atomically (a temporary file and a rename, like operations.json).
type VolumeStore struct {
	path string
	mu   sync.Mutex
	vols []Volume
}

// OpenVolumeStore loads the volumes remembered at path (normally
// <config dir>/volumes.json). A missing file gives an empty store; a
// broken one gives an empty store and the error, and is overwritten at
// the next save.
func OpenVolumeStore(path string) (*VolumeStore, error) {
	s := &VolumeStore{path: path, vols: []Volume{}}
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return s, nil
		}
		return s, err
	}
	var vols []Volume
	if err := json.Unmarshal(data, &vols); err != nil {
		return s, err
	}
	for _, v := range vols {
		if v.Path == "" {
			continue
		}
		// one entry per path: the latest seen wins over a duplicate
		dup := false
		for i, have := range s.vols {
			if have.Path == v.Path {
				if v.LastSeen.After(have.LastSeen) {
					s.vols[i] = v
				}
				dup = true
				break
			}
		}
		if !dup {
			s.vols = append(s.vols, v)
		}
	}
	sortVolumes(s.vols)
	return s, nil
}

// Path is where the store is saved.
func (s *VolumeStore) Path() string { return s.path }

// List returns the remembered volumes, by path.
func (s *VolumeStore) List() []Volume {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]Volume{}, s.vols...)
}

// Forget drops the volume at path and saves; it reports whether there
// was one. A volume still mounted comes back at the next reading.
func (s *VolumeStore) Forget(path string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, v := range s.vols {
		if v.Path == path {
			s.vols = append(s.vols[:i], s.vols[i+1:]...)
			_ = s.save()
			return true
		}
	}
	return false
}

// Merge is what a reading goes through: every disk in it is mounted, so
// it is marked connected; each network volume among them is remembered
// as seen at now; and each remembered volume whose path is not in the
// reading at all (a local disk mounted at the same point counts as
// there: one entry per path) is appended as disconnected, with the
// sizes it last had and when it was last seen, so the dashboard keeps
// showing it. The file is saved when a network volume is mounted or
// something changed.
func (s *VolumeStore) Merge(disks []Disk, now time.Time) []Disk {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Disk, 0, len(disks)+len(s.vols))
	mounted := map[string]bool{}
	changed := false
	for _, d := range disks {
		d.Connected = true
		mounted[d.Path] = true
		if d.Kind == KindNetwork {
			d.LastSeen = now
			changed = s.remember(d, now) || changed
		}
		out = append(out, d)
	}
	for _, v := range s.vols {
		if mounted[v.Path] {
			continue
		}
		d := Disk{Name: v.Name, Path: v.Path, Kind: KindNetwork, Total: v.Total, Free: v.Free, Source: v.Source, Connected: false, LastSeen: v.LastSeen}
		if d.Total >= d.Free {
			d.Used = d.Total - d.Free
		}
		out = append(out, d)
	}
	if changed {
		_ = s.save()
	}
	return out
}

// remember records d as seen at now. Caller holds mu. It reports
// whether the store changed.
func (s *VolumeStore) remember(d Disk, now time.Time) bool {
	v := Volume{Name: d.Name, Path: d.Path, Source: d.Source, Total: d.Total, Free: d.Free, LastSeen: now}
	for i, have := range s.vols {
		if have.Path == d.Path {
			if have == v {
				return false
			}
			s.vols[i] = v
			return true
		}
	}
	s.vols = append(s.vols, v)
	sortVolumes(s.vols)
	return true
}

// save writes the file through a temporary file and a rename. Caller
// holds mu.
func (s *VolumeStore) save() error {
	data, err := json.MarshalIndent(s.vols, "", " ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

func sortVolumes(vols []Volume) {
	sort.SliceStable(vols, func(i, j int) bool { return vols[i].Path < vols[j].Path })
}

// volumeSampler wraps a Sampler so that every reading goes through the
// store's Merge: that is how remembered-but-unmounted volumes reach the
// monitor and the dashboard.
type volumeSampler struct {
	inner Sampler
	store *VolumeStore
	now   func() time.Time
}

// WithVolumes returns a Sampler whose disks are s's disks passed through
// store.Merge. now is the clock used for LastSeen (nil means time.Now).
func WithVolumes(s Sampler, store *VolumeStore, now func() time.Time) Sampler {
	if now == nil {
		now = time.Now
	}
	return &volumeSampler{inner: s, store: store, now: now}
}

func (v *volumeSampler) Sample() (Sample, error) {
	smp, err := v.inner.Sample()
	smp.Disks = v.store.Merge(smp.Disks, v.now())
	return smp, err
}

// probeVolumes prints the volumes remembered at path for -probe.
func probeVolumes(w io.Writer, path string) {
	if path == "" {
		return
	}
	store, err := OpenVolumeStore(path)
	if err != nil {
		fmt.Fprintf(w, "%-45s ERROR %v\n", "volumes.json ("+path+")", err)
		return
	}
	vols := store.List()
	fmt.Fprintf(w, "%-45s %d remembered\n", "volumes.json ("+path+")", len(vols))
	for _, v := range vols {
		fmt.Fprintf(w, "  volume %-30s source=%s total=%d free=%d lastSeen=%s\n", v.Path, v.Source, v.Total, v.Free, v.LastSeen.Format(time.RFC3339))
	}
}
