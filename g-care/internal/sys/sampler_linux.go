//go:build !darwin

package sys

import (
	"errors"
	"fmt"
	"io"
	"os"
	"runtime"
	"time"

	"golang.org/x/sys/unix"
)

// linuxSampler reads /proc so the dashboard works while developing on
// Linux. It is the twin of the darwin sampler, not a product feature.
type linuxSampler struct {
	readFile func(string) ([]byte, error) // injectable for tests
}

func platformSampler() Sampler {
	return &linuxSampler{readFile: os.ReadFile}
}

func (s *linuxSampler) Sample() (Sample, error) {
	var errs []error
	out := Sample{At: time.Now()}

	disks, err := s.disks()
	if err != nil {
		errs = append(errs, err)
	}
	out.Disks = disks

	out.Memory, err = s.memory()
	if err != nil {
		errs = append(errs, err)
	}

	out.CPU, err = s.cpu()
	if err != nil {
		errs = append(errs, err)
	}

	out.Uptime, err = s.uptime()
	if err != nil {
		errs = append(errs, err)
	}
	return out, errors.Join(errs...)
}

func (s *linuxSampler) disks() ([]Disk, error) {
	raw, err := s.readFile("/proc/self/mounts")
	if err != nil {
		return nil, fmt.Errorf("mounts: %w", err)
	}
	var disks []Disk
	var errs []error
	for _, m := range FilterLinuxMounts(ParseProcMounts(string(raw))) {
		var st unix.Statfs_t
		if err := unix.Statfs(m.Point, &st); err != nil {
			errs = append(errs, fmt.Errorf("statfs %s: %w", m.Point, err))
			continue
		}
		bs := uint64(st.Bsize)
		d := Disk{
			Name:  diskName(m.Point, "System"),
			Path:  m.Point,
			Kind:  KindExternal,
			Total: st.Blocks * bs,
			Free:  st.Bavail * bs,
		}
		if m.Point == "/" {
			d.Kind = KindSystem
		}
		if d.Total >= d.Free {
			d.Used = d.Total - d.Free
		}
		disks = append(disks, d)
	}
	return disks, errors.Join(errs...)
}

func (s *linuxSampler) memory() (Memory, error) {
	m := Memory{Pressure: PressureNormal}
	raw, err := s.readFile("/proc/meminfo")
	if err != nil {
		return m, fmt.Errorf("meminfo: %w", err)
	}
	mi, err := ParseMeminfo(string(raw))
	if err != nil {
		return m, err
	}
	m.Total = mi.Total
	m.Free = mi.Available
	if m.Total >= m.Free {
		m.Used = m.Total - m.Free
	}
	return m, nil
}

func (s *linuxSampler) cpu() (CPU, error) {
	c := CPU{Cores: runtime.NumCPU()}
	raw, err := s.readFile("/proc/loadavg")
	if err != nil {
		return c, fmt.Errorf("loadavg: %w", err)
	}
	c.Load1, c.Load5, c.Load15, err = ParseLoadavg(string(raw))
	return c, err
}

func (s *linuxSampler) uptime() (time.Duration, error) {
	raw, err := s.readFile("/proc/uptime")
	if err != nil {
		return 0, fmt.Errorf("uptime: %w", err)
	}
	secs, err := ParseUptime(string(raw))
	if err != nil {
		return 0, err
	}
	return time.Duration(secs * float64(time.Second)).Truncate(time.Second), nil
}

func platformProbe(w io.Writer) error {
	var failed []string
	pr := func(src string, v any, err error) {
		if err != nil {
			fmt.Fprintf(w, "%-30s ERROR %v\n", src, err)
			failed = append(failed, src)
			return
		}
		fmt.Fprintf(w, "%-30s %v\n", src, v)
	}
	for _, f := range []string{"/proc/meminfo", "/proc/loadavg", "/proc/uptime"} {
		raw, err := os.ReadFile(f)
		pr(f, "", err)
		if err == nil {
			fmt.Fprint(w, string(raw))
		}
	}
	raw, err := os.ReadFile("/proc/self/mounts")
	pr("/proc/self/mounts", "", err)
	if err == nil {
		for _, m := range ParseProcMounts(string(raw)) {
			fmt.Fprintf(w, "  mount %-40s %-10s keep=%v\n", m.Point, m.FSType, KeepLinuxMount(m.Point, m.FSType))
		}
	}
	pr("runtime.NumCPU", runtime.NumCPU(), nil)
	smp, err := platformSampler().Sample()
	pr("Sample()", fmt.Sprintf("%+v", smp), err)
	if err := probeLive(w); err != nil {
		pr("live source", nil, err)
	}
	if len(failed) > 0 {
		return fmt.Errorf("%d reading(s) failed: %v", len(failed), failed)
	}
	return nil
}
