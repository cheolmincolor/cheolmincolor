package sys

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"path"
	"sort"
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

// networkFS are the filesystem types a Mac mounts from a server. They
// are kept only under /Volumes (where the Finder puts them), and their
// sizes come from the mount listing, never from a fresh statfs.
var networkFS = map[string]bool{"smbfs": true, "nfs": true, "afpfs": true, "webdav": true}

// IsNetworkFS reports whether fstype is a network filesystem on a Mac.
func IsNetworkFS(fstype string) bool { return networkFS[fstype] }

// KeepDarwinMount says whether a macOS mount belongs on the dashboard:
// the startup disk "/" and the volumes directly under /Volumes, local or
// mounted from a server, but not /System/Volumes/*, devfs, autofs,
// hidden names or read-only snapshots.
func KeepDarwinMount(mountPoint, fstype string, flags uint32) bool {
	if mountPoint == "/" {
		return true
	}
	switch fstype {
	case "devfs", "autofs", "nullfs", "lifs":
		// Pseudo filesystems: not what we clean or watch.
		return false
	}
	dir, name := path.Split(mountPoint)
	if dir != "/Volumes/" || name == "" || strings.HasPrefix(name, ".") {
		return false
	}
	if networkFS[fstype] {
		return true // a share: flags say nothing about it we care about
	}
	if flags&mntSnapshot != 0 {
		return false
	}
	if flags&mntRdonly != 0 && (fstype == "apfs" && strings.HasPrefix(name, "com.apple.")) {
		return false
	}
	return true
}

// DarwinMountKind is the Disk.Kind of a kept macOS mount.
func DarwinMountKind(mountPoint, fstype string) string {
	switch {
	case mountPoint == "/":
		return KindSystem
	case networkFS[fstype]:
		return KindNetwork
	}
	return KindExternal
}

// NetworkSource turns a mount's "from" name into the server and share
// shown to the user: "//user@nas/share" and "smb://user@nas/share" give
// "nas/share"; the user name is dropped, the scheme and leading slashes
// too. NFS's "nas:/export" and WebDAV's "https://host/path" keep their
// shape without a user name. Anything else is returned trimmed.
func NetworkSource(from string) string {
	from = strings.TrimSpace(from)
	if i := strings.Index(from, "://"); i >= 0 {
		from = from[i+3:]
	}
	from = strings.TrimLeft(from, "/")
	host, rest, hasPath := strings.Cut(from, "/")
	if i := strings.LastIndex(host, "@"); i >= 0 {
		host = host[i+1:]
	}
	if hasPath {
		return host + "/" + rest
	}
	return host
}

// MountInfo is one mount as the OS lists it (getfsstat on macOS), with
// the sizes that listing carried.
type MountInfo struct {
	Point  string
	FSType string
	From   string // Mntfromname: the device or the server share
	Flags  uint32
	Blocks uint64 // in units of Bsize
	Bavail uint64
	Bsize  uint64
}

// MountSize is what statfs says about a mount.
type MountSize struct {
	Blocks uint64
	Bavail uint64
	Bsize  uint64
}

// DarwinDisks turns the mounts getfsstat listed into the dashboard's
// disks: the kept ones, with their kind, and their sizes. A local volume
// is measured again with statfs, since the listing may be stale (it was
// asked for with MNT_NOWAIT); a network volume is never, since statfs on
// a share whose server has gone away can block for tens of seconds, and
// the listed sizes are used as they are. One failing statfs drops that
// disk and is reported; the rest are still returned.
func DarwinDisks(mounts []MountInfo, rootName string, statfs func(point string) (MountSize, error)) ([]Disk, error) {
	var disks []Disk
	var errs []error
	for _, m := range mounts {
		if !KeepDarwinMount(m.Point, m.FSType, m.Flags) {
			continue
		}
		kind := DarwinMountKind(m.Point, m.FSType)
		size := MountSize{Blocks: m.Blocks, Bavail: m.Bavail, Bsize: m.Bsize}
		if kind != KindNetwork {
			st, err := statfs(m.Point)
			if err != nil {
				errs = append(errs, fmt.Errorf("statfs %s: %w", m.Point, err))
				continue
			}
			size = st
		}
		d := Disk{
			Name:      diskName(m.Point, rootName),
			Path:      m.Point,
			Kind:      kind,
			Total:     size.Blocks * size.Bsize,
			Free:      size.Bavail * size.Bsize,
			Connected: true,
		}
		if kind == KindNetwork {
			d.Source = NetworkSource(m.From)
		}
		if d.Total >= d.Free {
			d.Used = d.Total - d.Free
		}
		disks = append(disks, d)
	}
	sortDisks(disks)
	return disks, errors.Join(errs...)
}

// sortDisks puts "/" first, then the rest by path.
func sortDisks(disks []Disk) {
	sort.SliceStable(disks, func(i, j int) bool {
		if disks[i].Path == "/" {
			return true
		}
		if disks[j].Path == "/" {
			return false
		}
		return disks[i].Path < disks[j].Path
	})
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

// linuxNetworkFS are the Linux twins of the Mac's network mounts.
var linuxNetworkFS = map[string]bool{"cifs": true, "nfs": true, "nfs4": true, "fuse.sshfs": true}

// LinuxMountKind is the Disk.Kind of a kept Linux mount.
func LinuxMountKind(mountPoint, fstype string) string {
	switch {
	case mountPoint == "/":
		return KindSystem
	case linuxNetworkFS[fstype]:
		return KindNetwork
	}
	return KindExternal
}

// KeepLinuxMount says whether a Linux mount belongs on the dashboard:
// a real filesystem (or a network share) that is "/" or a user-visible
// mount, not the kernel's pseudo mounts nor the boot, snap and container
// plumbing.
func KeepLinuxMount(mountPoint, fstype string) bool {
	if !linuxRealFS[fstype] && !linuxNetworkFS[fstype] {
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

// LinuxDisks is the Linux twin of DarwinDisks: the kept entries of
// /proc/self/mounts, measured with statfs (every one, the development
// machine's shares included: the no-hang rule is for the Mac). A share's
// Source is the device field ("//nas/share" for cifs, "nas:/export" for
// nfs) through NetworkSource.
func LinuxDisks(entries []MountEntry, statfs func(point string) (MountSize, error)) ([]Disk, error) {
	var disks []Disk
	var errs []error
	for _, m := range FilterLinuxMounts(entries) {
		st, err := statfs(m.Point)
		if err != nil {
			errs = append(errs, fmt.Errorf("statfs %s: %w", m.Point, err))
			continue
		}
		kind := LinuxMountKind(m.Point, m.FSType)
		d := Disk{
			Name:      diskName(m.Point, "System"),
			Path:      m.Point,
			Kind:      kind,
			Total:     st.Blocks * st.Bsize,
			Free:      st.Bavail * st.Bsize,
			Connected: true,
		}
		if kind == KindNetwork {
			d.Source = NetworkSource(m.Device)
		}
		if d.Total >= d.Free {
			d.Used = d.Total - d.Free
		}
		disks = append(disks, d)
	}
	return disks, errors.Join(errs...)
}

// diskName names a mount point: the last path element, or fallback for "/".
func diskName(mountPoint, fallback string) string {
	if mountPoint == "/" {
		return fallback
	}
	return path.Base(mountPoint)
}
