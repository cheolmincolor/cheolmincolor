//go:build darwin

package sys

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"

	"golang.org/x/net/route"
	"golang.org/x/sys/unix"
)

// darwinSampler reads a Mac through sysctl, statfs and vm_stat.
type darwinSampler struct {
	// hooks so tests on a Mac could stub them; the defaults talk to the OS
	vmStat func() ([]byte, error)
}

func platformSampler() Sampler {
	return &darwinSampler{vmStat: runVMStat}
}

func runVMStat() ([]byte, error) {
	return exec.Command("/usr/bin/vm_stat").Output()
}

// Sample reads everything it can; each failing reading degrades its own
// field and adds to the returned error.
func (s *darwinSampler) Sample() (Sample, error) {
	var errs []error
	out := Sample{At: time.Now()}

	disks, err := darwinDisks()
	if err != nil {
		errs = append(errs, err)
	}
	out.Disks = disks

	out.Memory, err = s.memory()
	if err != nil {
		errs = append(errs, err)
	}

	out.CPU, err = darwinCPU()
	if err != nil {
		errs = append(errs, err)
	}

	out.Uptime, err = darwinUptime()
	if err != nil {
		errs = append(errs, err)
	}
	return out, errors.Join(errs...)
}

// darwinDisks lists the volumes Finder shows, with their sizes: the
// mounts from getfsstat(MNT_NOWAIT) through DarwinDisks, which measures
// local volumes again with statfs and takes a network volume's sizes
// from the listing (statfs on a dead share can hang for a long time).
func darwinDisks() ([]Disk, error) {
	mounts, err := darwinMounts()
	if err != nil {
		return nil, err
	}
	return DarwinDisks(mounts, startupDiskName(), darwinStatfs)
}

// darwinMounts is getfsstat(MNT_NOWAIT) as MountInfo: the kernel's
// cached picture of every mount, which never waits on a server.
func darwinMounts() ([]MountInfo, error) {
	n, err := unix.Getfsstat(nil, unix.MNT_NOWAIT)
	if err != nil {
		return nil, fmt.Errorf("getfsstat: %w", err)
	}
	buf := make([]unix.Statfs_t, n+8)
	n, err = unix.Getfsstat(buf, unix.MNT_NOWAIT)
	if err != nil {
		return nil, fmt.Errorf("getfsstat: %w", err)
	}
	out := make([]MountInfo, 0, n)
	for _, m := range buf[:n] {
		out = append(out, MountInfo{
			Point:  unix.ByteSliceToString(m.Mntonname[:]),
			FSType: unix.ByteSliceToString(m.Fstypename[:]),
			From:   unix.ByteSliceToString(m.Mntfromname[:]),
			Flags:  m.Flags,
			Blocks: m.Blocks,
			Bavail: m.Bavail,
			Bsize:  uint64(m.Bsize),
		})
	}
	return out, nil
}

// darwinStatfs is the statfs hook of DarwinDisks, used for local volumes only.
func darwinStatfs(point string) (MountSize, error) {
	var st unix.Statfs_t
	if err := unix.Statfs(point, &st); err != nil {
		return MountSize{}, err
	}
	return MountSize{Blocks: st.Blocks, Bavail: st.Bavail, Bsize: uint64(st.Bsize)}, nil
}

// startupDiskName finds the Finder name of "/": the entry under /Volumes
// whose symlink resolves to "/", or "Macintosh HD" if none does.
func startupDiskName() string {
	entries, _ := os.ReadDir("/Volumes")
	for _, e := range entries {
		if e.Type()&os.ModeSymlink == 0 {
			continue
		}
		p := filepath.Join("/Volumes", e.Name())
		if real, err := filepath.EvalSymlinks(p); err == nil && real == "/" {
			return e.Name()
		}
	}
	return "Macintosh HD"
}

func (s *darwinSampler) memory() (Memory, error) {
	m := Memory{Pressure: PressureNormal}
	var errs []error

	total, err := unix.SysctlUint64("hw.memsize")
	if err != nil {
		errs = append(errs, fmt.Errorf("sysctl hw.memsize: %w", err))
	}
	m.Total = total

	pageSize, err := unix.SysctlUint64("hw.pagesize")
	if err != nil {
		errs = append(errs, fmt.Errorf("sysctl hw.pagesize: %w", err))
		pageSize = 0 // vm_stat's header will supply it
	}

	raw, err := s.vmStat()
	if err != nil {
		errs = append(errs, fmt.Errorf("vm_stat: %w", err))
	} else {
		vs, err := ParseVMStat(string(raw), pageSize)
		if err != nil {
			errs = append(errs, err)
		} else {
			m.Used = vs.Used()
			if m.Total >= m.Used {
				m.Free = m.Total - m.Used
			}
		}
	}

	if p, err := darwinPressure(); err != nil {
		errs = append(errs, err)
	} else {
		m.Pressure = p
	}
	return m, errors.Join(errs...)
}

// darwinPressure maps kern.memorystatus_vm_pressure_level to our names.
func darwinPressure() (string, error) {
	lvl, err := unix.SysctlUint32("kern.memorystatus_vm_pressure_level")
	if err != nil {
		return PressureNormal, fmt.Errorf("sysctl kern.memorystatus_vm_pressure_level: %w", err)
	}
	return pressureName(lvl), nil
}

func pressureName(lvl uint32) string {
	switch lvl {
	case 2:
		return PressureWarn
	case 4:
		return PressureCritical
	default:
		return PressureNormal
	}
}

func darwinCPU() (CPU, error) {
	var c CPU
	var errs []error
	if n, err := unix.SysctlUint32("hw.ncpu"); err != nil {
		errs = append(errs, fmt.Errorf("sysctl hw.ncpu: %w", err))
	} else {
		c.Cores = int(n)
	}
	raw, err := unix.SysctlRaw("vm.loadavg")
	if err != nil {
		errs = append(errs, fmt.Errorf("sysctl vm.loadavg: %w", err))
	} else if c.Load1, c.Load5, c.Load15, err = ParseLoadavgRaw(raw); err != nil {
		errs = append(errs, err)
	}
	return c, errors.Join(errs...)
}

func darwinUptime() (time.Duration, error) {
	tv, err := unix.SysctlTimeval("kern.boottime")
	if err != nil {
		return 0, fmt.Errorf("sysctl kern.boottime: %w", err)
	}
	boot := time.Unix(tv.Sec, int64(tv.Usec)*1000)
	return time.Since(boot).Truncate(time.Second), nil
}

// platformProbe prints each raw reading with its source so a Mac can be
// checked by hand.
func platformProbe(w io.Writer) error {
	var failed []string
	pr := func(src string, v any, err error) {
		if err != nil {
			fmt.Fprintf(w, "%-45s ERROR %v\n", src, err)
			failed = append(failed, src)
			return
		}
		fmt.Fprintf(w, "%-45s %v\n", src, v)
	}

	v64, err := unix.SysctlUint64("hw.memsize")
	pr("sysctl hw.memsize", v64, err)
	pageSize, err := unix.SysctlUint64("hw.pagesize")
	pr("sysctl hw.pagesize", pageSize, err)
	v32, err := unix.SysctlUint32("hw.ncpu")
	pr("sysctl hw.ncpu", v32, err)
	v32, err = unix.SysctlUint32("kern.memorystatus_vm_pressure_level")
	pr("sysctl kern.memorystatus_vm_pressure_level", fmt.Sprintf("%d (%s)", v32, pressureName(v32)), err)
	raw, err := unix.SysctlRaw("vm.loadavg")
	pr("sysctl vm.loadavg (raw)", fmt.Sprintf("% x", raw), err)
	if err == nil {
		l1, l5, l15, err := ParseLoadavgRaw(raw)
		pr("vm.loadavg parsed", fmt.Sprintf("%.2f %.2f %.2f", l1, l5, l15), err)
	}
	tv, err := unix.SysctlTimeval("kern.boottime")
	if err == nil {
		pr("sysctl kern.boottime", time.Unix(tv.Sec, 0).Format(time.RFC3339), nil)
	} else {
		pr("sysctl kern.boottime", nil, err)
	}

	out, err := runVMStat()
	pr("vm_stat (exec)", "", err)
	if err == nil {
		fmt.Fprint(w, string(out))
		vs, err := ParseVMStat(string(out), pageSize)
		pr("vm_stat parsed", fmt.Sprintf("%+v used=%d", vs, vs.Used()), err)
	}

	pr("startup disk name (/Volumes symlink)", startupDiskName(), nil)
	mounts, err := darwinMounts()
	pr("getfsstat (MNT_NOWAIT)", len(mounts), err)
	for _, m := range mounts {
		keep := KeepDarwinMount(m.Point, m.FSType, m.Flags)
		kind := ""
		if keep {
			kind = DarwinMountKind(m.Point, m.FSType)
		}
		fmt.Fprintf(w, "  mount %-40s %-8s from=%q flags=%#x total=%d avail=%d keep=%v kind=%s\n",
			m.Point, m.FSType, m.From, m.Flags, m.Blocks*m.Bsize, m.Bavail*m.Bsize, keep, kind)
	}

	s := platformSampler()
	smp, err := s.Sample()
	pr("Sample()", fmt.Sprintf("%+v", smp), err)

	// Live monitor: the raw NET_RT_IFLIST2 counters, then one sample from
	// the running source (top, iostat, pmset/ioreg) after two intervals.
	rib, err := route.FetchRIB(syscall.AF_UNSPEC, route.RIBType(syscall.NET_RT_IFLIST2), 0)
	pr("sysctl NET_RT_IFLIST2 bytes", len(rib), err)
	if err == nil {
		ifs, err := ParseIfList2(rib)
		pr("NET_RT_IFLIST2 parsed", len(ifs), err)
		for _, c := range ifs {
			fmt.Fprintf(w, "  iface %-10s idx=%-3d in=%d out=%d keep=%v\n", c.Name, c.Index, c.IBytes, c.OBytes, KeepIface(c.Name))
		}
	}
	// v0.5: the interfaces' friendly names and IPv4 addresses.
	ctx, cancel := context.WithTimeout(context.Background(), portLabelsTimeout)
	ports, err := runNetworksetup(ctx)
	cancel()
	pr("networksetup -listallhardwareports", "", err)
	if err == nil {
		labels := ParseHardwarePorts(ports)
		addrs := ifaceAddrs()
		for _, dev := range sortedKeys(labels) {
			fmt.Fprintf(w, "  port %-10s %-28q ipv4=%q keep=%v\n", dev, labels[dev], addrs[dev], KeepIface(dev))
		}
	}
	// v0.6: GPU usage, the raw ioreg output (its start) and what it parses to.
	ctx, cancel = context.WithTimeout(context.Background(), gpuTimeout)
	gpuText, err := runIoregGPU(ctx)
	cancel()
	pr("ioreg -r -d 1 -w 0 -c IOAccelerator (bytes)", len(gpuText), err)
	if err == nil {
		head := gpuText
		if len(head) > 4000 {
			head = head[:4000] + "\n  … (cut)"
		}
		fmt.Fprintln(w, head)
		gpus := ParseIoregGPU(gpuText)
		b, _ := json.Marshal(gpus)
		pr("GPU parsed", fmt.Sprintf("%d GPU(s) %s", len(gpus), b), nil)
	}
	if err := probeLive(w); err != nil {
		pr("live source", nil, err)
	}
	if len(failed) > 0 {
		return fmt.Errorf("%d reading(s) failed: %v", len(failed), failed)
	}
	return nil
}
