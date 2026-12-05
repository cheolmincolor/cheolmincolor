package sys

import (
	"encoding/binary"
	"encoding/json"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
)

// topFixture is one sample block of
// `top -l 0 -s 2 -n 12 -o cpu -stats pid,command,cpu,mem` on an
// Apple-silicon Mac (macOS 14), trailing spaces as top prints them.
const topFixture = `Processes: 523 total, 2 running, 521 sleeping, 2345 threads
2024/05/01 12:00:02
Load Avg: 1.55, 1.78, 1.93
CPU usage: 3.12% user, 6.25% sys, 90.62% idle
SharedLibs: 400M resident, 80M data, 30M linkedit.
MemRegions: 123456 total, 3000M resident, 100M private, 1500M shared.
PhysMem: 15G used (2500M wired, 1200M compressor), 800M unused.
VM: 200T vsize, 4000M framework vsize, 12(0) swapins, 34(0) swapouts.
Networks: packets: 1234567/1000M in, 1234567/200M out.
Disks: 2563829/61G read, 1859016/50G written.

PID    COMMAND          %CPU MEM
1234   WindowServer     12.3 500M+
0      kernel_task      5.1  2190M
5678   Google Chrome He 2.0  312M-
9012   gcare-engine     0.7  24M
345    mds_stores       0.3  1024K
1      launchd          0.0  18M
`

func TestParseTopSample(t *testing.T) {
	s, err := ParseTopSample(topFixture)
	if err != nil {
		t.Fatal(err)
	}
	if !s.HasCPU || s.CPUUser != 3.12 || s.CPUSys != 6.25 || s.CPUIdle != 90.62 {
		t.Fatalf("cpu: %+v", s)
	}
	if !s.HasMem || s.MemUsed != 15<<30 || s.MemWired != 2500<<20 || s.MemCompressor != 1200<<20 || s.MemUnused != 800<<20 {
		t.Fatalf("mem: used=%d wired=%d comp=%d unused=%d", s.MemUsed, s.MemWired, s.MemCompressor, s.MemUnused)
	}
	if !s.HasVM || s.SwapIns != 12 || s.SwapOuts != 34 || s.SwapInsNow != 0 || s.SwapOutsNow != 0 {
		t.Fatalf("vm: %+v", s)
	}
	if !s.HasDisks || s.DiskReadOps != 2563829 || s.DiskWriteOps != 1859016 || s.DiskReadBytes != 61<<30 || s.DiskWriteBytes != 50<<30 {
		t.Fatalf("disks: %+v", s)
	}
	want := []Proc{
		{PID: 1234, Name: "WindowServer", CPU: 12.3, Mem: 500 << 20},
		{PID: 0, Name: "kernel_task", CPU: 5.1, Mem: 2190 << 20},
		{PID: 5678, Name: "Google Chrome He", CPU: 2.0, Mem: 312 << 20},
		{PID: 9012, Name: "gcare-engine", CPU: 0.7, Mem: 24 << 20},
		{PID: 345, Name: "mds_stores", CPU: 0.3, Mem: 1024 << 10},
		{PID: 1, Name: "launchd", CPU: 0.0, Mem: 18 << 20},
	}
	if len(s.Procs) != len(want) {
		t.Fatalf("procs = %d, want %d: %+v", len(s.Procs), len(want), s.Procs)
	}
	for i := range want {
		if s.Procs[i] != want[i] {
			t.Errorf("proc %d = %+v, want %+v", i, s.Procs[i], want[i])
		}
	}
}

func TestParseTopSampleVariants(t *testing.T) {
	// Older macOS: no compressor part, swap counts with deltas, 1-process table.
	old := "PhysMem: 7900M used (1200M wired), 290M unused.\n" +
		"VM: 1234G vsize, 1200M framework vsize, 100(5) swapins, 250(7) swapouts.\n" +
		"CPU usage: 50.0% user, 25.0% sys, 25.0% idle\n" +
		"PID   COMMAND      %CPU MEM\n" +
		"42    a b c d      100.0 1G\n"
	s, err := ParseTopSample(old)
	if err != nil {
		t.Fatal(err)
	}
	if s.MemUsed != 7900<<20 || s.MemWired != 1200<<20 || s.MemCompressor != 0 || s.MemUnused != 290<<20 {
		t.Fatalf("mem: %+v", s)
	}
	if s.SwapIns != 100 || s.SwapInsNow != 5 || s.SwapOuts != 250 || s.SwapOutsNow != 7 {
		t.Fatalf("swap: %+v", s)
	}
	if len(s.Procs) != 1 || s.Procs[0] != (Proc{PID: 42, Name: "a b c d", CPU: 100, Mem: 1 << 30}) {
		t.Fatalf("procs: %+v", s.Procs)
	}
	if s.HasDisks {
		t.Fatal("no Disks line, HasDisks should be false")
	}
	if _, err := ParseTopSample("garbage\nmore garbage\n"); err == nil {
		t.Fatal("want error for nothing recognised")
	}
}

func TestParseTopSize(t *testing.T) {
	cases := map[string]uint64{
		"0B": 0, "512B": 512, "1024K": 1 << 20, "24M": 24 << 20, "500M+": 500 << 20,
		"312M-": 312 << 20, "15G": 15 << 30, "2T": 2 << 40, "1.5G": 3 << 29,
	}
	for in, want := range cases {
		got, err := ParseTopSize(in)
		if err != nil || got != want {
			t.Errorf("ParseTopSize(%q) = %d, %v; want %d", in, got, err, want)
		}
	}
	for _, bad := range []string{"", "+", "abc", "-5M"} {
		if _, err := ParseTopSize(bad); err == nil {
			t.Errorf("ParseTopSize(%q): want error", bad)
		}
	}
}

// iostatFixture is `iostat -d -n 8 -w 2` on a Mac with two disks; the
// header pair repeats every screenful. The first data row is since boot.
const iostatFixture = `              disk0               disk4
    KB/t  tps  MB/s     KB/t  tps  MB/s
   22.14   33  0.72    12.00    1  0.01
   16.00  120  1.88     0.00    0  0.00
    4.00    5  0.02   128.00   40  5.00
              disk0               disk4
    KB/t  tps  MB/s     KB/t  tps  MB/s
   64.00   10  0.63     0.00    0  0.00
`

func TestParseIostat(t *testing.T) {
	rows := ParseIostat(iostatFixture)
	if len(rows) != 4 {
		t.Fatalf("rows = %d, want 4", len(rows))
	}
	for i, r := range rows {
		if strings.Join(r.Disks, " ") != "disk0 disk4" {
			t.Fatalf("row %d disks = %v", i, r.Disks)
		}
	}
	mb := func(f float64) uint64 { return uint64(f*1024*1024 + 0.5) }
	if rows[0].Bps[0] != mb(0.72) || rows[0].Bps[1] != mb(0.01) {
		t.Fatalf("row0 = %v", rows[0].Bps)
	}
	if rows[2].Bps[0] != mb(0.02) || rows[2].Bps[1] != mb(5.00) {
		t.Fatalf("row2 = %v", rows[2].Bps)
	}
	if rows[3].Bps[0] != mb(0.63) || rows[3].Bps[1] != 0 {
		t.Fatalf("row3 = %v", rows[3].Bps)
	}
	// Data before any header, or a short row, is skipped.
	var st IostatState
	if _, ok := st.ParseIostatLine("   22.14   33  0.72"); ok {
		t.Fatal("row without header should be skipped")
	}
	st.ParseIostatLine("   disk0   disk4")
	if _, ok := st.ParseIostatLine("   22.14   33"); ok {
		t.Fatal("short row should be skipped")
	}
}

func TestParsePmsetBatt(t *testing.T) {
	cases := []struct {
		name string
		text string
		want *Battery
	}{
		{"discharging", "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1234567)\t87%; discharging; 3:45 remaining present: true\n",
			&Battery{Pct: 87, State: BatteryDischarging, TimeToEmptyMin: 225}},
		{"charging", "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1234567)\t45%; charging; 1:10 remaining present: true\n",
			&Battery{Pct: 45, State: BatteryCharging, Charging: true, Plugged: true, TimeToFullMin: 70}},
		{"charged", "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1234567)\t100%; charged; 0:00 remaining present: true\n",
			&Battery{Pct: 100, State: BatteryCharged, Plugged: true}},
		{"not charging", "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1234567)\t80%; AC attached; not charging present: true\n",
			&Battery{Pct: 80, State: BatteryAC, Plugged: true}},
		{"no estimate", "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1234567)\t92%; discharging; (no estimate) remaining present: true\n",
			&Battery{Pct: 92, State: BatteryDischarging}},
		{"finishing", "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1234567)\t99%; finishing charge; 0:05 remaining present: true\n",
			&Battery{Pct: 99, State: BatteryFinishing, Charging: true, Plugged: true, TimeToFullMin: 5}},
		{"desktop", "Now drawing from 'AC Power'\n", nil},
		{"empty", "", nil},
	}
	for _, c := range cases {
		got := ParsePmsetBatt(c.text)
		if (got == nil) != (c.want == nil) {
			t.Errorf("%s: got %+v, want %+v", c.name, got, c.want)
			continue
		}
		if got != nil && *got != *c.want {
			t.Errorf("%s: got %+v, want %+v", c.name, *got, *c.want)
		}
	}
}

// ioregFixture is the head of `ioreg -rn AppleSmartBattery` on an
// Apple-silicon MacBook, where MaxCapacity is a percentage and the
// real figure is AppleRawMaxCapacity.
const ioregFixture = `+-o AppleSmartBattery  <class AppleSmartBattery, id 0x100000321, registered, matched, active, busy 0 (0 ms), retain 7>
    {
      "BatteryInstalled" = Yes
      "CycleCount" = 123
      "DesignCapacity" = 5000
      "AppleRawMaxCapacity" = 4500
      "MaxCapacity" = 100
      "CurrentCapacity" = 87
      "Temperature" = 3012
      "ExternalConnected" = No
      "IsCharging" = No
      "Serial" = "F8Y12345ABCDEF"
    }
`

func TestParseIoregBattery(t *testing.T) {
	b, err := ParseIoregBattery(ioregFixture)
	if err != nil {
		t.Fatal(err)
	}
	if b.CycleCount != 123 || b.DesignCapacity != 5000 || b.AppleRawMaxCapacity != 4500 || b.MaxCapacity != 100 {
		t.Fatalf("got %+v", b)
	}
	if b.Health() != 90 {
		t.Fatalf("Health = %d, want 90", b.Health())
	}
	// Intel Macs: no AppleRawMaxCapacity, MaxCapacity is the real figure.
	intel := IoregBattery{DesignCapacity: 6000, MaxCapacity: 5400}
	if intel.Health() != 90 {
		t.Fatalf("intel Health = %d", intel.Health())
	}
	if (IoregBattery{DesignCapacity: 5000, AppleRawMaxCapacity: 5200}).Health() != 100 {
		t.Fatal("health should cap at 100")
	}
	if (IoregBattery{}).Health() != 0 {
		t.Fatal("unknown health should be 0")
	}
	if _, err := ParseIoregBattery("nothing here\n"); err == nil {
		t.Fatal("want error")
	}
}

// ifinfo2 builds one RTM_IFINFO2 message as the kernel lays it out.
func ifinfo2(name string, index int, flags uint32, ibytes, obytes uint64) []byte {
	sdl := make([]byte, 20)
	sdl[0] = 20 // sdl_len
	sdl[1] = 18 // AF_LINK
	binary.LittleEndian.PutUint16(sdl[2:], uint16(index))
	sdl[5] = byte(len(name))
	copy(sdl[8:], name)
	msg := make([]byte, ifm2Len, ifm2Len+len(sdl))
	binary.LittleEndian.PutUint16(msg[0:], uint16(ifm2Len+len(sdl)))
	msg[2] = 5 // RTM_VERSION
	msg[3] = rtmIfinfo2
	binary.LittleEndian.PutUint32(msg[ifm2OffAddrs:], rtaIFP)
	binary.LittleEndian.PutUint32(msg[ifm2OffFlags:], flags)
	binary.LittleEndian.PutUint16(msg[ifm2OffIndex:], uint16(index))
	binary.LittleEndian.PutUint64(msg[ifm2OffData+ifData64OffIBytes:], ibytes)
	binary.LittleEndian.PutUint64(msg[ifm2OffData+ifData64OffOBytes:], obytes)
	return append(msg, sdl...)
}

// newaddr builds a short RTM_NEWADDR-like message that must be skipped.
func newaddr() []byte {
	b := make([]byte, 20)
	binary.LittleEndian.PutUint16(b[0:], 20)
	b[3] = 0xc // RTM_NEWADDR
	return b
}

func TestParseIfList2(t *testing.T) {
	var rib []byte
	rib = append(rib, ifinfo2("lo0", 1, 0x8049, 1000, 1000)...)
	rib = append(rib, newaddr()...)
	rib = append(rib, ifinfo2("en0", 4, 0x8863, 123456789, 98765)...)
	rib = append(rib, newaddr()...)
	rib = append(rib, ifinfo2("utun3", 15, 0x8051, 55, 66)...)
	ifs, err := ParseIfList2(rib)
	if err != nil {
		t.Fatal(err)
	}
	if len(ifs) != 3 {
		t.Fatalf("got %d ifaces: %+v", len(ifs), ifs)
	}
	if ifs[1] != (IfCounters{Name: "en0", Index: 4, Flags: 0x8863, IBytes: 123456789, OBytes: 98765}) {
		t.Fatalf("en0 = %+v", ifs[1])
	}
	if ifs[0].Name != "lo0" || ifs[2].Name != "utun3" {
		t.Fatalf("names: %+v", ifs)
	}
	kept := 0
	for _, c := range ifs {
		if KeepIface(c.Name) {
			kept++
		}
	}
	if kept != 1 {
		t.Fatalf("KeepIface kept %d of lo0/en0/utun3, want 1", kept)
	}
	// Truncated input: what was parsed is returned with an error.
	if got, err := ParseIfList2(rib[:len(rib)-10]); err == nil || len(got) != 2 {
		t.Fatalf("truncated: %d ifaces, err %v", len(got), err)
	}
}

func TestKeepIface(t *testing.T) {
	for _, n := range []string{"en0", "en5", "eth0", "wlp2s0", "enp3s0"} {
		if !KeepIface(n) {
			t.Errorf("%s should be kept", n)
		}
	}
	for _, n := range []string{"", "lo", "lo0", "utun0", "awdl0", "llw0", "bridge0", "gif0", "stf0", "ap1", "anpi0", "docker0", "veth1a2b", "virbr0", "ifb0"} {
		if KeepIface(n) {
			t.Errorf("%s should be skipped", n)
		}
	}
}

func TestRate(t *testing.T) {
	if r := rate(1000, 3000, 2*time.Second); r != 1000 {
		t.Fatalf("rate = %d", r)
	}
	if r := rate(3000, 1000, time.Second); r != 0 {
		t.Fatalf("counter reset should give 0, got %d", r)
	}
	if r := rate(0, 10, 0); r != 0 {
		t.Fatalf("zero elapsed should give 0, got %d", r)
	}
}

func TestHistoryRing(t *testing.T) {
	var h History
	if snap := h.Snapshot(); len(snap.CPU) != 0 || snap.CPU == nil {
		t.Fatalf("empty snapshot should be empty non-nil slices: %+v", snap)
	}
	for _, s := range historySeriesOf(h.Snapshot()) {
		if s == nil {
			t.Fatalf("empty snapshot has a nil series: %+v", h.Snapshot())
		}
	}
	for i := 1; i <= 3; i++ {
		h.Append(Live{CPU: LiveCPU{Pct: float64(i), User: 0.5 * float64(i), Sys: 0.25 * float64(i)},
			Memory:  LiveMemory{Pct: 10 * i, Total: 16 << 30, App: uint64(i) << 30, Wired: 2 << 30, Compressed: 1 << 29},
			Network: LiveNetwork{Down: uint64(100 * i), Up: uint64(200 * i)},
			DiskIO:  LiveDiskIO{Read: uint64(300 * i), Write: uint64(400 * i)},
			Battery: &Battery{Pct: 80 + i}})
	}
	snap := h.Snapshot()
	if h.Len() != 3 || len(snap.CPU) != 3 || len(snap.Write) != 3 {
		t.Fatalf("len = %d, snap %+v", h.Len(), snap)
	}
	if snap.CPU[0] != 1 || snap.CPU[2] != 3 || snap.Memory[1] != 20 || snap.Down[2] != 300 || snap.Up[0] != 200 || snap.Read[1] != 600 || snap.Write[2] != 1200 {
		t.Fatalf("order/values wrong: %+v", snap)
	}
	// v0.4 series: CPU user/system as given, the memory parts as a
	// percentage of the total to one decimal, the battery level.
	if snap.CPUUser[1] != 1 || snap.CPUSys[2] != 0.75 {
		t.Fatalf("cpu user/sys: %+v", snap)
	}
	if snap.MemApp[0] != 6.3 || snap.MemApp[2] != 18.8 || snap.MemWired[1] != 12.5 || snap.MemCompressed[0] != 3.1 {
		t.Fatalf("memory parts (6.25→6.3, 18.75→18.8, 12.5, 3.125→3.1): app %v wired %v compressed %v", snap.MemApp, snap.MemWired, snap.MemCompressed)
	}
	if snap.Battery[0] != 81 || snap.Battery[2] != 83 {
		t.Fatalf("battery: %v", snap.Battery)
	}
	// Every one of the twelve series has the same length.
	for i, s := range historySeriesOf(snap) {
		if len(s) != 3 {
			t.Fatalf("series %d has %d points, want 3", i, len(s))
		}
	}
	// No battery and no memory total: 0, not a panic or NaN.
	h.Append(Live{Memory: LiveMemory{App: 5}})
	snap = h.Snapshot()
	if snap.Battery[3] != 0 || snap.MemApp[3] != 0 || snap.MemWired[3] != 0 {
		t.Fatalf("no battery / no total: battery %v app %v wired %v", snap.Battery, snap.MemApp, snap.MemWired)
	}
	if pctOf(1, 3) != 33.3 || pctOf(2, 3) != 66.7 || pctOf(3, 3) != 100 || pctOf(0, 3) != 0 {
		t.Fatalf("pctOf: %v %v %v %v", pctOf(1, 3), pctOf(2, 3), pctOf(3, 3), pctOf(0, 3))
	}

	// Fill well past the capacity: only the last 150 remain, oldest first.
	h.Reset()
	for i := 0; i < 2*HistoryPoints+7; i++ {
		h.Append(Live{CPU: LiveCPU{Pct: float64(i)}})
	}
	snap = h.Snapshot()
	if h.Len() != HistoryPoints || len(snap.CPU) != HistoryPoints {
		t.Fatalf("len = %d", h.Len())
	}
	first := float64(2*HistoryPoints + 7 - HistoryPoints)
	for i, v := range snap.CPU {
		if float64(v) != first+float64(i) {
			t.Fatalf("snap.CPU[%d] = %v, want %v", i, v, first+float64(i))
		}
	}
	// JSON shape matches the spec's history object: the six v0.2 keys first,
	// in their order, then the six v0.4 keys.
	b, _ := json.Marshal(snap)
	keys := []string{`"cpu":[`, `"memory":[`, `"down":[`, `"up":[`, `"read":[`, `"write":[`,
		`"cpuUser":[`, `"cpuSys":[`, `"memApp":[`, `"memWired":[`, `"memCompressed":[`, `"battery":[`}
	pos := -1
	for _, k := range keys {
		at := strings.Index(string(b), k)
		if at < 0 {
			t.Fatalf("json missing %s: %s", k, b[:80])
		}
		if at < pos {
			t.Fatalf("json key %s out of order: %s", k, b[:200])
		}
		pos = at
	}
	var m map[string][]float32
	if err := json.Unmarshal(b, &m); err != nil || len(m) != HistorySeries {
		t.Fatalf("json has %d keys, want %d (%v): %s", len(m), HistorySeries, err, b[:80])
	}
}

// historySeriesOf lists a snapshot's series in ring order.
func historySeriesOf(s HistorySnapshot) [][]float32 {
	return [][]float32{s.CPU, s.CPUUser, s.CPUSys, s.Memory, s.MemApp, s.MemWired, s.MemCompressed, s.Down, s.Up, s.Read, s.Write, s.Battery}
}

func TestHistoryConcurrent(t *testing.T) {
	var h History
	var wg sync.WaitGroup
	for g := 0; g < 4; g++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			for i := 0; i < 500; i++ {
				h.Append(Live{})
			}
		}()
		go func() {
			defer wg.Done()
			for i := 0; i < 500; i++ {
				_ = h.Snapshot()
			}
		}()
	}
	wg.Wait()
	if h.Len() != HistoryPoints {
		t.Fatalf("len = %d", h.Len())
	}
}

func TestLiveJSONTags(t *testing.T) {
	l := Live{Battery: &Battery{}}
	b, err := json.Marshal(l)
	if err != nil {
		t.Fatal(err)
	}
	s := string(b)
	for _, k := range []string{`"at"`, `"cpu":{"pct"`, `"user"`, `"sys"`, `"idle"`, `"cores"`, `"load1"`,
		`"memory":{"total"`, `"used"`, `"app"`, `"wired"`, `"compressed"`, `"free"`, `"pct"`, `"pressure"`, `"swapIn"`, `"swapOut"`,
		`"network":{"down"`, `"up"`, `"totalDown"`, `"totalUp"`, `"ifaces"`,
		`"diskIO":{"read"`, `"write"`, `"disks"`,
		`"battery":{"pct"`, `"charging"`, `"plugged"`, `"timeToEmptyMin"`, `"timeToFullMin"`, `"cycles"`, `"health"`, `"state"`,
		`"processes"`} {
		if !strings.Contains(s, k) {
			t.Errorf("json missing %s", k)
		}
	}
	b, _ = json.Marshal(Live{})
	if !strings.Contains(string(b), `"battery":null`) {
		t.Fatalf("no battery should be null: %s", b)
	}
	b, _ = json.Marshal(Proc{PID: 1, Name: "x", CPU: 1.5, Mem: 2})
	if string(b) != `{"pid":1,"name":"x","cpu":1.5,"mem":2}` {
		t.Fatalf("proc json = %s", b)
	}
}

func TestClampInterval(t *testing.T) {
	if clampInterval(0) != MinLiveInterval || clampInterval(time.Minute) != MaxLiveInterval || clampInterval(3*time.Second) != 3*time.Second {
		t.Fatal("clamp wrong")
	}
}

// processAlive reports whether pid is still running. A zombie counts as
// dead: it was killed, and only its parent's (or init's) reaping is left,
// which a container's init may do late.
func processAlive(pid int) bool {
	st, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		err := syscall.Kill(pid, 0)
		return err == nil || err == syscall.EPERM
	}
	if i := strings.LastIndexByte(string(st), ')'); i >= 0 {
		f := strings.Fields(string(st[i+1:]))
		return len(f) == 0 || (f[0] != "Z" && f[0] != "X")
	}
	return true
}

func TestLineChildStopKillsGroup(t *testing.T) {
	sh, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("no sh")
	}
	lines := make(chan string, 16)
	var pidFile = t.TempDir() + "/pid"
	c := &lineChild{
		path: sh,
		// A grandchild (sleep) in the same group must die with the group.
		args:   []string{"-c", "echo one; echo two; sleep 300 & echo $! > " + pidFile + "; wait"},
		onLine: func(s string) { lines <- s },
	}
	c.Start()
	c.Start() // second Start is a no-op
	for _, want := range []string{"one", "two"} {
		select {
		case got := <-lines:
			if got != want {
				t.Fatalf("line = %q, want %q", got, want)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("no line from child")
		}
	}
	// Wait for the pid file.
	var grand int
	for i := 0; i < 50 && grand == 0; i++ {
		if b, err := os.ReadFile(pidFile); err == nil && len(b) > 1 {
			for _, ch := range strings.TrimSpace(string(b)) {
				grand = grand*10 + int(ch-'0')
			}
		} else {
			time.Sleep(20 * time.Millisecond)
		}
	}
	if grand == 0 || !processAlive(grand) {
		t.Fatalf("grandchild %d not running", grand)
	}
	done := make(chan struct{})
	go func() { c.Stop(); close(done) }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("Stop did not return")
	}
	// The grandchild was killed with the group (give the kernel a moment).
	for i := 0; i < 50 && processAlive(grand); i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if processAlive(grand) {
		_ = syscall.Kill(grand, syscall.SIGKILL)
		t.Fatal("grandchild survived Stop")
	}
	c.Stop() // idempotent
	if c.stop != nil || c.done != nil {
		t.Fatal("state not cleared")
	}
}

func TestLineChildRestarts(t *testing.T) {
	sh, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("no sh")
	}
	var starts, lines atomic.Int32
	c := &lineChild{
		path:         sh,
		args:         []string{"-c", "echo tick"},
		restartAfter: 30 * time.Millisecond,
		onLine:       func(string) { lines.Add(1) },
		onStart:      func() { starts.Add(1) },
	}
	c.Start()
	deadline := time.Now().Add(5 * time.Second)
	for lines.Load() < 3 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	c.Stop()
	if lines.Load() < 3 || starts.Load() < 3 {
		t.Fatalf("lines=%d starts=%d, want ≥3 each", lines.Load(), starts.Load())
	}
}

func TestLineChildBadPath(t *testing.T) {
	c := &lineChild{path: "/nonexistent/binary", restartAfter: 20 * time.Millisecond, onLine: func(string) {}}
	c.Start()
	time.Sleep(60 * time.Millisecond) // a couple of failed starts
	done := make(chan struct{})
	go func() { c.Stop(); close(done) }()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("Stop hung on a child that never started")
	}
}

func TestTopStream(t *testing.T) {
	// Twelve-row blocks: the first is dropped, the second completes on its
	// 12th row without waiting for the next header.
	block := func(user string, rows int) []string {
		out := []string{"Processes: 500 total, 2 running, 498 sleeping, 2000 threads ",
			"2024/05/01 12:00:00", "Load Avg: 1.00, 1.00, 1.00 ",
			"CPU usage: " + user + "% user, 5.00% sys, 85.00% idle ",
			"PhysMem: 15G used (2500M wired, 1200M compressor), 800M unused.",
			"VM: 200T vsize, 4000M framework vsize, 12(0) swapins, 34(0) swapouts.",
			"Disks: 100/1G read, 200/2G written.", "", "PID    COMMAND          %CPU MEM   "}
		for i := 0; i < rows; i++ {
			out = append(out, "100"+string(rune('0'+i%10))+"   proc name "+string(rune('a'+i))+"     1.0  10M ")
		}
		return out
	}
	ts := NewTopStream(12)
	ts.Feed("garbage before the first header")
	var got []TopSample
	feed := func(lines []string) {
		for _, l := range lines {
			if s, ok := ts.Feed(l); ok {
				got = append(got, s)
			}
		}
	}
	feed(block("10.00", 12))
	if len(got) != 0 || ts.Samples() != 1 {
		t.Fatalf("first block should be dropped: got %d, seen %d", len(got), ts.Samples())
	}
	feed(block("20.00", 12))
	if len(got) != 1 || got[0].CPUUser != 20 || len(got[0].Procs) != 12 || got[0].Procs[11].Name != "proc name l" {
		t.Fatalf("second block: %+v", got)
	}
	// A short block (fewer processes than asked) completes at the next header.
	feed(block("30.00", 3))
	if len(got) != 1 {
		t.Fatal("short block must not complete early")
	}
	feed(block("40.00", 12)[:1])
	if len(got) != 2 || got[1].CPUUser != 30 || len(got[1].Procs) != 3 {
		t.Fatalf("short block on next header: %+v", got)
	}
	// Reset: the next block is dropped again (a restarted child starts since boot).
	ts.Reset()
	feed(block("50.00", 12))
	if len(got) != 2 || ts.Samples() != 1 {
		t.Fatalf("after Reset the first block must be dropped: %d samples", len(got))
	}
	feed(block("60.00", 12))
	if len(got) != 3 || got[2].CPUUser != 60 {
		t.Fatalf("after Reset: %+v", got)
	}
}

func TestDiskReadShare(t *testing.T) {
	a := TopSample{HasDisks: true, DiskReadOps: 1000, DiskWriteOps: 1000}
	b := TopSample{HasDisks: true, DiskReadOps: 1300, DiskWriteOps: 1100}
	if s := DiskReadShare(a, b); s != 0.75 {
		t.Fatalf("share = %v", s)
	}
	if DiskReadShare(a, a) != 0.5 || DiskReadShare(TopSample{}, b) != 0.5 || DiskReadShare(b, a) != 0.5 {
		t.Fatal("fallback share should be 0.5")
	}
	// The sampler asks whether the two samples say anything at all: the
	// same sample twice (the loop ticked before top did) must not.
	if s, ok := DiskReadShareOK(a, b); !ok || s != 0.75 {
		t.Fatalf("ok share = %v %v", s, ok)
	}
	for name, pair := range map[string][2]TopSample{"same": {a, a}, "no line": {TopSample{}, b}, "backwards": {b, a}} {
		if _, ok := DiskReadShareOK(pair[0], pair[1]); ok {
			t.Errorf("%s: DiskReadShareOK must be false", name)
		}
	}
}

// vmStatStreamFixture is the start of `vm_stat 2` on an Apple-silicon Mac
// (macOS 14): the page-size line, the header row, the since-boot row and
// two interval rows; wide counts carry vm_stat's K/M suffixes.
const vmStatStreamFixture = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
    free   active   specul inactive throttle    wired  prgable   faults     copy    0fill reactive   purged file-backed anonymous cmprssed cmprssor  dcomprs   comprs  pageins  pageout  swapins swapouts
   22345   545231    12345   432100        0   156789    23456   12345K   123456    9876K    12345   123456      345678    654321   123456    78901   234567   345678   123456    12345     4321     8765
   22000   545300    12345   432200        0   156800    23456     1234       12      567        0        0      345700    654400   123456    78950       12       34        5        0        0        0
   21000   546000    12300   432300        0   157000    23400     2345       34      890        0        0      345800    655000   123500    79000       20       50        7        2       10       20
`

func TestVMStatStream(t *testing.T) {
	var st VMStatStream
	var rows []VMStatRow
	for _, line := range strings.Split(vmStatStreamFixture, "\n") {
		if row, ok := st.Feed(line); ok {
			rows = append(rows, row)
		}
	}
	if st.PageSize != 16384 {
		t.Fatalf("page size = %d", st.PageSize)
	}
	if len(rows) != 3 {
		t.Fatalf("rows = %d, want 3", len(rows))
	}
	first := rows[0]
	if !first.SinceBoot || !first.Complete || first.Free != 22345 || first.Wired != 156789 || first.Anonymous != 654321 || first.Compressor != 78901 || first.SwapIns != 4321 || first.SwapOuts != 8765 {
		t.Errorf("first row: %+v", first)
	}
	if rows[1].SinceBoot || rows[1].Wired != 156800 || rows[1].SwapIns != 0 {
		t.Errorf("second row: %+v", rows[1])
	}
	if rows[2].SinceBoot || rows[2].Anonymous != 655000 || rows[2].Compressor != 79000 || rows[2].SwapIns != 10 || rows[2].SwapOuts != 20 {
		t.Errorf("third row: %+v", rows[2])
	}
	// Activity Monitor's Memory Used from the third row: (wired + anonymous
	// + compressor) × page size, the same formula as VMStat.Used.
	vs := VMStat{PageSize: 16384, Wired: 157000, Anonymous: 655000, Compressor: 79000}
	if got := (rows[2].Wired + rows[2].Anonymous + rows[2].Compressor) * st.PageSize; got != vs.Used() {
		t.Errorf("used from the stream %d != VMStat.Used %d", got, vs.Used())
	}

	// A repeated header does not restart the since-boot logic; a short or
	// odd line is skipped; an old vm_stat without "anonymous" is incomplete.
	st.Feed("    free   active   specul inactive throttle    wired  prgable   faults     copy    0fill reactive   purged file-backed anonymous cmprssed cmprssor  dcomprs   comprs  pageins  pageout  swapins swapouts")
	if row, ok := st.Feed("   21000   546000    12300   432300        0   157000    23400     2345       34      890        0        0      345800    655000   123500    79000       20       50        7        2        1        2"); !ok || row.SinceBoot || row.SwapIns != 1 {
		t.Errorf("after a repeated header: %+v %v", row, ok)
	}
	if _, ok := st.Feed("   21000   546000"); ok {
		t.Error("a short line must not be a row")
	}
	if _, ok := st.Feed(""); ok {
		t.Error("an empty line must not be a row")
	}
	var old VMStatStream
	old.Feed("Mach Virtual Memory Statistics: (page size of 4096 bytes, cache hits 0%)")
	old.Feed("  free active   spec inactive   wire   faults     copy    0fill reactive  pageins  pageout")
	if row, ok := old.Feed("  1000  2000    300     4000   5000   600000    70000   800000      900     1000      200"); !ok || row.Complete || old.PageSize != 4096 {
		t.Errorf("old vm_stat: %+v %v page %d", row, ok, old.PageSize)
	}
	old.Reset()
	if old.PageSize != 0 {
		t.Error("Reset must forget the header")
	}
	for in, want := range map[string]uint64{"123": 123, "12345K": 12345000, "12M": 12000000, "0": 0} {
		if got, err := parseVMStatCount(in); err != nil || got != want {
			t.Errorf("parseVMStatCount(%q) = %d, %v", in, got, err)
		}
	}
	if _, err := parseVMStatCount("free"); err == nil {
		t.Error("a word is not a count")
	}
}

func TestRestartDelay(t *testing.T) {
	base := 5 * time.Second
	for fails, want := range map[int]time.Duration{1: 5 * time.Second, 2: 10 * time.Second, 3: 20 * time.Second, 4: 40 * time.Second, 5: 60 * time.Second, 50: 60 * time.Second} {
		if got := restartDelay(base, fails); got != want {
			t.Errorf("restartDelay(5s, %d) = %s, want %s", fails, got, want)
		}
	}
}

// A line longer than the scanner allows is an error, after which the
// child is killed rather than waited on for as long as it lives.
func TestLineChildKillsOnScanError(t *testing.T) {
	sh, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("no sh")
	}
	c := &lineChild{
		path:   sh,
		args:   []string{"-c", "head -c 2000000 /dev/zero | tr '\\0' a; echo; sleep 300"},
		onLine: func(string) {},
	}
	stop := make(chan struct{})
	done := make(chan error, 1)
	start := time.Now()
	go func() { done <- c.runOnce(stop) }()
	select {
	case err := <-done:
		if err == nil || !strings.Contains(err.Error(), "reading output") {
			t.Fatalf("runOnce error = %v, want a scanner error", err)
		}
		if time.Since(start) > 10*time.Second {
			t.Fatal("runOnce waited on the child instead of killing it")
		}
	case <-time.After(15 * time.Second):
		t.Fatal("runOnce did not return: the child was not killed after the scanner error")
	}
}
