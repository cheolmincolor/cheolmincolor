package sys

import (
	"encoding/binary"
	"testing"
)

// vmStatFixture is the output of `vm_stat` on an Apple-silicon Mac
// (macOS 14), kept verbatim including the trailing periods.
const vmStatFixture = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               22714.
Pages active:                            351938.
Pages inactive:                          342580.
Pages speculative:                         2345.
Pages throttled:                              0.
Pages wired down:                        133858.
Pages purgeable:                          10234.
"Translation faults":                 123456789.
Pages copy-on-write:                    1234567.
Pages zero filled:                     123456789.
Pages reactivated:                      1234567.
Pages purged:                            123456.
File-backed pages:                       204321.
Anonymous pages:                         490197.
Pages stored in compressor:              812345.
Pages occupied by compressor:            201234.
Decompressions:                         1234567.
Compressions:                           2345678.
Pageins:                                1234567.
Pageouts:                                 12345.
Swapins:                                      0.
Swapouts:                                     0.
`

func TestParseVMStat(t *testing.T) {
	v, err := ParseVMStat(vmStatFixture, 16384)
	if err != nil {
		t.Fatal(err)
	}
	want := VMStat{PageSize: 16384, Free: 22714, Active: 351938, Inactive: 342580, Speculative: 2345,
		Wired: 133858, Purgeable: 10234, FileBacked: 204321, Anonymous: 490197, Compressor: 201234}
	if v != want {
		t.Fatalf("got %+v\nwant %+v", v, want)
	}
	if got, want := v.Used(), uint64(133858+490197+201234)*16384; got != want {
		t.Fatalf("Used = %d, want %d", got, want)
	}
}

func TestParseVMStatPageSizeFromHeader(t *testing.T) {
	v, err := ParseVMStat(vmStatFixture, 0)
	if err != nil {
		t.Fatal(err)
	}
	if v.PageSize != 16384 {
		t.Fatalf("PageSize = %d, want 16384 from header", v.PageSize)
	}
	// An explicit page size wins over the header.
	v, _ = ParseVMStat(vmStatFixture, 4096)
	if v.PageSize != 4096 {
		t.Fatalf("PageSize = %d, want 4096", v.PageSize)
	}
}

func TestParseVMStatErrors(t *testing.T) {
	if _, err := ParseVMStat("garbage\n", 16384); err == nil {
		t.Fatal("want error for no counters")
	}
	if _, err := ParseVMStat("Pages free:  12.\n", 0); err == nil {
		t.Fatal("want error for unknown page size")
	}
}

func TestParseLoadavgRaw(t *testing.T) {
	// struct loadavg { uint32 ldavg[3]; (pad) ; int64 fscale } with fscale 2048.
	b := make([]byte, 24)
	binary.LittleEndian.PutUint32(b[0:], 2048*3/2) // 1.50
	binary.LittleEndian.PutUint32(b[4:], 2048)     // 1.00
	binary.LittleEndian.PutUint32(b[8:], 512)      // 0.25
	binary.LittleEndian.PutUint64(b[16:], 2048)
	l1, l5, l15, err := ParseLoadavgRaw(b)
	if err != nil {
		t.Fatal(err)
	}
	if l1 != 1.5 || l5 != 1 || l15 != 0.25 {
		t.Fatalf("got %v %v %v", l1, l5, l15)
	}
	if _, _, _, err := ParseLoadavgRaw(b[:10]); err == nil {
		t.Fatal("want error for short buffer")
	}
	zero := make([]byte, 24)
	if _, _, _, err := ParseLoadavgRaw(zero); err == nil {
		t.Fatal("want error for fscale 0")
	}
}

func TestParseLoadavg(t *testing.T) {
	l1, l5, l15, err := ParseLoadavg("0.52 0.58 0.59 1/1024 12345\n")
	if err != nil {
		t.Fatal(err)
	}
	if l1 != 0.52 || l5 != 0.58 || l15 != 0.59 {
		t.Fatalf("got %v %v %v", l1, l5, l15)
	}
	if _, _, _, err := ParseLoadavg("0.5\n"); err == nil {
		t.Fatal("want error")
	}
}

const meminfoFixture = `MemTotal:       16303360 kB
MemFree:         1234567 kB
MemAvailable:   10485760 kB
Buffers:          345678 kB
Cached:          7654321 kB
SwapCached:            0 kB
Active:          5432100 kB
Inactive:        4321000 kB
SwapTotal:       2097148 kB
SwapFree:        2097148 kB
`

func TestParseMeminfo(t *testing.T) {
	m, err := ParseMeminfo(meminfoFixture)
	if err != nil {
		t.Fatal(err)
	}
	if m.Total != 16303360*1024 || m.Available != 10485760*1024 || m.Free != 1234567*1024 {
		t.Fatalf("got %+v", m)
	}
	if _, err := ParseMeminfo("Cached: 1 kB\n"); err == nil {
		t.Fatal("want error without MemTotal")
	}
}

func TestParseUptime(t *testing.T) {
	s, err := ParseUptime("12345.67 45678.90\n")
	if err != nil || s != 12345.67 {
		t.Fatalf("got %v, %v", s, err)
	}
	if _, err := ParseUptime(""); err == nil {
		t.Fatal("want error")
	}
}

func TestKeepDarwinMount(t *testing.T) {
	cases := []struct {
		point, fstype string
		flags         uint32
		keep          bool
	}{
		{"/", "apfs", mntRdonly | mntSnapshot, true}, // the sealed system snapshot is still "/"
		{"/System/Volumes/Data", "apfs", 0, false},
		{"/System/Volumes/VM", "apfs", 0, false},
		{"/System/Volumes/Preboot", "apfs", 0, false},
		{"/dev", "devfs", 0, false},
		{"/System/Volumes/Data/home", "autofs", 0, false},
		{"/Volumes/External SSD", "apfs", 0, true},
		{"/Volumes/Backup", "hfs", 0, true},
		{"/Volumes/EXFAT", "exfat", 0, true},
		{"/Volumes/Installer", "hfs", mntRdonly, true}, // a mounted DMG shows in Finder
		{"/Volumes/com.apple.TimeMachine.localsnapshots", "apfs", mntRdonly, false},
		{"/Volumes/.timemachine/ABC/2024", "apfs", mntRdonly, false},
		{"/Volumes/Snap", "apfs", mntSnapshot, false},
		{"/Volumes/Share", "smbfs", 0, false},
		{"/Volumes/Nested/Deeper", "apfs", 0, false},
		{"/private/var/vm", "apfs", 0, false},
	}
	for _, c := range cases {
		if got := KeepDarwinMount(c.point, c.fstype, c.flags); got != c.keep {
			t.Errorf("KeepDarwinMount(%q,%q,%#x) = %v, want %v", c.point, c.fstype, c.flags, got, c.keep)
		}
	}
}

const procMountsFixture = `sysfs /sys sysfs rw,nosuid 0 0
proc /proc proc rw,nosuid 0 0
udev /dev devtmpfs rw,nosuid 0 0
/dev/nvme0n1p2 / ext4 rw,relatime 0 0
/dev/nvme0n1p1 /boot/efi vfat rw,relatime 0 0
tmpfs /run tmpfs rw,nosuid 0 0
/dev/nvme0n1p2 /home ext4 rw,relatime 0 0
/dev/sdb1 /media/me/My\040Disk exfat rw,nosuid 0 0
overlay /var/lib/docker/overlay2/abc/merged overlay rw,relatime 0 0
/dev/loop3 /snap/core/123 squashfs ro,nodev 0 0
`

func TestParseProcMountsAndFilter(t *testing.T) {
	entries := ParseProcMounts(procMountsFixture)
	if len(entries) != 10 {
		t.Fatalf("parsed %d entries, want 10", len(entries))
	}
	if entries[7].Point != "/media/me/My Disk" {
		t.Fatalf("octal escape not decoded: %q", entries[7].Point)
	}
	kept := FilterLinuxMounts(entries)
	var points []string
	for _, e := range kept {
		points = append(points, e.Point)
	}
	want := []string{"/", "/media/me/My Disk"}
	if len(points) != len(want) {
		t.Fatalf("kept %v, want %v", points, want)
	}
	for i := range want {
		if points[i] != want[i] {
			t.Fatalf("kept %v, want %v", points, want)
		}
	}
}

func TestPct(t *testing.T) {
	cases := []struct {
		used, total uint64
		want        int
	}{
		{0, 0, 0}, {0, 100, 0}, {91, 100, 91}, {895, 1000, 90}, {894, 1000, 89}, {100, 100, 100},
	}
	for _, c := range cases {
		if got := Pct(c.used, c.total); got != c.want {
			t.Errorf("Pct(%d,%d) = %d, want %d", c.used, c.total, got, c.want)
		}
	}
}
