package sys

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"path"
	"strconv"
	"strings"
)

// This file holds the pure parsers and filters shared by the platform
// samplers, so they can be tested on any OS with captured fixtures.

// VMStat is the page-count picture `vm_stat` prints on macOS.
type VMStat struct {
	PageSize    uint64 // bytes per page
	Free        uint64
	Active      uint64
	Inactive    uint64
	Speculative uint64
	Wired       uint64 // "Pages wired down"
	Purgeable   uint64
	FileBacked  uint64 // "File-backed pages"
	Anonymous   uint64 // "Anonymous pages"
	Compressor  uint64 // "Pages occupied by compressor"
}

// Used is the bytes Activity Monitor counts as in use:
// wired + anonymous (app memory) + what the compressor occupies.
func (v VMStat) Used() uint64 {
	return (v.Wired + v.Anonymous + v.Compressor) * v.PageSize
}

// vmStatHeader is the first line of vm_stat output.
const vmStatHeader = "Mach Virtual Memory Statistics: (page size of "

// ParseVMStat parses `vm_stat` output. pageSize is the value of
// hw.pagesize; pass 0 to use the page size from the header line instead.
// Counters that are missing stay 0; an error is returned only when the
// page size is unknown or none of the counters we need was found.
func ParseVMStat(text string, pageSize uint64) (VMStat, error) {
	var v VMStat
	v.PageSize = pageSize
	found := 0
	sc := bufio.NewScanner(strings.NewReader(text))
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if strings.HasPrefix(line, vmStatHeader) {
			rest := strings.TrimPrefix(line, vmStatHeader)
			rest = strings.TrimSuffix(strings.TrimSpace(rest), ")")
			rest = strings.TrimSuffix(rest, " bytes")
			if n, err := strconv.ParseUint(strings.TrimSpace(rest), 10, 64); err == nil && v.PageSize == 0 {
				v.PageSize = n
			}
			continue
		}
		key, val, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		val = strings.TrimSuffix(strings.TrimSpace(val), ".")
		n, err := strconv.ParseUint(val, 10, 64)
		if err != nil {
			continue
		}
		switch strings.TrimSpace(key) {
		case "Pages free":
			v.Free = n
		case "Pages active":
			v.Active = n
		case "Pages inactive":
			v.Inactive = n
		case "Pages speculative":
			v.Speculative = n
		case "Pages wired down":
			v.Wired = n
		case "Pages purgeable":
			v.Purgeable = n
		case "File-backed pages":
			v.FileBacked = n
		case "Anonymous pages":
			v.Anonymous = n
		case "Pages occupied by compressor":
			v.Compressor = n
		default:
			continue
		}
		found++
	}
	if found == 0 {
		return v, errors.New("vm_stat: no page counters found")
	}
	if v.PageSize == 0 {
		return v, errors.New("vm_stat: unknown page size")
	}
	return v, nil
}

// ParseLoadavgRaw decodes the bytes of sysctl vm.loadavg on macOS:
// struct loadavg { fixpt_t ldavg[3]; long fscale; } from <sys/sysctl.h>.
// fixpt_t is a uint32 and long is 8 bytes on every 64-bit Mac, so the
// struct is 24 bytes with 4 bytes of padding before fscale.
func ParseLoadavgRaw(b []byte) (load1, load5, load15 float64, err error) {
	var fscale uint64
	switch len(b) {
	case 24:
		fscale = binary.LittleEndian.Uint64(b[16:24])
	case 16: // 32-bit layout, kept for completeness
		fscale = uint64(binary.LittleEndian.Uint32(b[12:16]))
	default:
		return 0, 0, 0, fmt.Errorf("vm.loadavg: unexpected size %d", len(b))
	}
	if fscale == 0 {
		return 0, 0, 0, errors.New("vm.loadavg: fscale is 0")
	}
	f := float64(fscale)
	load1 = float64(binary.LittleEndian.Uint32(b[0:4])) / f
	load5 = float64(binary.LittleEndian.Uint32(b[4:8])) / f
	load15 = float64(binary.LittleEndian.Uint32(b[8:12])) / f
	return load1, load5, load15, nil
}

// ParseLoadavg parses /proc/loadavg ("0.52 0.58 0.59 1/1024 12345").
func ParseLoadavg(text string) (load1, load5, load15 float64, err error) {
	f := strings.Fields(text)
	if len(f) < 3 {
		return 0, 0, 0, fmt.Errorf("loadavg: want 3 fields, got %q", strings.TrimSpace(text))
	}
	var out [3]float64
	for i := range out {
		out[i], err = strconv.ParseFloat(f[i], 64)
		if err != nil {
			return 0, 0, 0, fmt.Errorf("loadavg: %w", err)
		}
	}
	return out[0], out[1], out[2], nil
}

// Meminfo is the part of /proc/meminfo the sampler uses, in bytes.
type Meminfo struct {
	Total     uint64
	Available uint64
	Free      uint64
}

// ParseMeminfo parses /proc/meminfo (values are in kB).
func ParseMeminfo(text string) (Meminfo, error) {
	var m Meminfo
	seen := 0
	sc := bufio.NewScanner(strings.NewReader(text))
	for sc.Scan() {
		key, val, ok := strings.Cut(sc.Text(), ":")
		if !ok {
			continue
		}
		f := strings.Fields(val)
		if len(f) == 0 {
			continue
		}
		n, err := strconv.ParseUint(f[0], 10, 64)
		if err != nil {
			continue
		}
		if len(f) > 1 && strings.EqualFold(f[1], "kB") {
			n *= 1024
		}
		switch key {
		case "MemTotal":
			m.Total = n
		case "MemAvailable":
			m.Available = n
		case "MemFree":
			m.Free = n
		default:
			continue
		}
		seen++
	}
	if m.Total == 0 {
		return m, errors.New("meminfo: MemTotal not found")
	}
	if m.Available == 0 && seen > 0 {
		m.Available = m.Free // very old kernels
	}
	return m, nil
}

// ParseUptime parses /proc/uptime ("12345.67 45678.90") into seconds.
func ParseUptime(text string) (float64, error) {
	f := strings.Fields(text)
	if len(f) == 0 {
		return 0, errors.New("uptime: empty")
	}
	s, err := strconv.ParseFloat(f[0], 64)
	if err != nil {
		return 0, fmt.Errorf("uptime: %w", err)
	}
	return s, nil
}

// Mount flags from <sys/mount.h> on macOS, duplicated here so the filter
// can be tested on Linux.
const (
	mntRdonly   = 0x1
	mntSnapshot = 0x40000000
)

// KeepDarwinMount says whether a macOS mount belongs on the dashboard:
// the startup disk "/" and the volumes directly under /Volumes, but not
// /System/Volumes/*, devfs, autofs, hidden names or read-only snapshots.
func KeepDarwinMount(mountPoint, fstype string, flags uint32) bool {
	if mountPoint == "/" {
		return true
	}
	switch fstype {
	case "devfs", "autofs", "nullfs", "lifs", "nfs", "smbfs", "afpfs", "webdav":
		// Pseudo filesystems and network shares: not what we clean or watch.
		return false
	}
	dir, name := path.Split(mountPoint)
	if dir != "/Volumes/" || name == "" || strings.HasPrefix(name, ".") {
		return false
	}
	if flags&mntSnapshot != 0 {
		return false
	}
	if flags&mntRdonly != 0 && (fstype == "apfs" && strings.HasPrefix(name, "com.apple.")) {
		return false
	}
	return true
}

// MountEntry is one line of /proc/self/mounts.
type MountEntry struct {
	Device string
	Point  string
	FSType string
}

// ParseProcMounts parses /proc/self/mounts. Octal escapes in mount
// points (\040 for space) are decoded.
func ParseProcMounts(text string) []MountEntry {
	var out []MountEntry
	sc := bufio.NewScanner(strings.NewReader(text))
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) < 3 {
			continue
		}
		out = append(out, MountEntry{Device: f[0], Point: unescapeMount(f[1]), FSType: f[2]})
	}
	return out
}

func unescapeMount(s string) string {
	if !strings.Contains(s, `\`) {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+3 < len(s) {
			if n, err := strconv.ParseUint(s[i+1:i+4], 8, 8); err == nil {
				b.WriteByte(byte(n))
				i += 3
				continue
			}
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

// linuxRealFS lists the filesystem types that hold user data on Linux.
var linuxRealFS = map[string]bool{
	"ext2": true, "ext3": true, "ext4": true, "xfs": true, "btrfs": true,
	"f2fs": true, "zfs": true, "overlay": true, "vfat": true, "exfat": true,
	"ntfs": true, "ntfs3": true, "fuseblk": true, "hfsplus": true, "apfs": true,
}

// KeepLinuxMount says whether a Linux mount belongs on the dashboard:
// a real filesystem that is "/" or a user-visible mount, not the kernel's
// pseudo mounts nor the boot, snap and container plumbing.
func KeepLinuxMount(mountPoint, fstype string) bool {
	if !linuxRealFS[fstype] {
		return false
	}
	if mountPoint == "/" {
		return true
	}
	for _, p := range []string{"/proc", "/sys", "/dev", "/run", "/boot", "/snap", "/var/lib/docker", "/var/snap", "/etc/"} {
		if mountPoint == p || strings.HasPrefix(mountPoint, p+"/") {
			return false
		}
	}
	return true
}

// FilterLinuxMounts applies KeepLinuxMount and drops repeat mounts of the
// same device (bind mounts), keeping the first.
func FilterLinuxMounts(entries []MountEntry) []MountEntry {
	seen := map[string]bool{}
	var out []MountEntry
	for _, e := range entries {
		if !KeepLinuxMount(e.Point, e.FSType) {
			continue
		}
		key := e.Device
		if !strings.HasPrefix(key, "/") { // overlay, zfs datasets: key by mount point
			key = e.Point
		}
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, e)
	}
	return out
}

// diskName names a mount point: the last path element, or fallback for "/".
func diskName(mountPoint, fallback string) string {
	if mountPoint == "/" {
		return fallback
	}
	return path.Base(mountPoint)
}
