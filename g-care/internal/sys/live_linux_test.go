//go:build !darwin

package sys

import (
	"encoding/json"
	"runtime"
	"strings"
	"testing"
	"time"
)

const procStatA = `cpu  1000 50 500 8000 100 10 20 5 0 0
cpu0 500 25 250 4000 50 5 10 2 0 0
intr 12345 0 1
ctxt 999
btime 1700000000
`

const procStatB = `cpu  1200 60 600 8500 120 15 25 5 0 0
cpu0 600 30 300 4250 60 7 12 2 0 0
`

func TestParseProcStatCPU(t *testing.T) {
	a, err := ParseProcStatCPU(procStatA)
	if err != nil {
		t.Fatal(err)
	}
	if a != (CPUTicks{User: 1000, Nice: 50, System: 500, Idle: 8000, IOWait: 100, IRQ: 10, SoftIRQ: 20, Steal: 5}) {
		t.Fatalf("got %+v", a)
	}
	b, _ := ParseProcStatCPU(procStatB)
	// deltas: user+nice 210, sys+irq+softirq+steal 110, idle+iowait 520, total 840
	user, sys, idle := CPUTicksDelta(a, b)
	if int(user*100) != 2500 || int(sys*100) != 1309 || int(idle*100) != 6190 {
		t.Fatalf("user=%.2f sys=%.2f idle=%.2f", user, sys, idle)
	}
	if u, s, i := CPUTicksDelta(a, a); u != 0 || s != 0 || i != 100 {
		t.Fatalf("no delta: %v %v %v", u, s, i)
	}
	if _, err := ParseProcStatCPU("intr 1\n"); err == nil {
		t.Fatal("want error")
	}
}

func TestParseVMStatCounters(t *testing.T) {
	v := ParseVMStatCounters("nr_free_pages 123\npswpin 42\npswpout 77\nnr_dirty 3\n")
	if v != (VMStatCounters{SwapIn: 42, SwapOut: 77}) {
		t.Fatalf("got %+v", v)
	}
}

const netDevFixture = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 5000000   50000    0    0    0     0          0         0  5000000   50000    0    0    0     0       0          0
  eth0: 123456789 234567    0    0    0     0          0      1234 98765432  123456    0    0    0     0       0          0
docker0:       0       0    0    0    0     0          0         0        0       0    0    0    0     0       0          0
`

func TestParseProcNetDev(t *testing.T) {
	devs := ParseProcNetDev(netDevFixture)
	if len(devs) != 3 {
		t.Fatalf("got %d: %+v", len(devs), devs)
	}
	if devs[1] != (NetDev{Name: "eth0", RxBytes: 123456789, TxBytes: 98765432}) {
		t.Fatalf("eth0 = %+v", devs[1])
	}
	if devs[2].Name != "docker0" || devs[0].Name != "lo" {
		t.Fatalf("names: %+v", devs)
	}
}

const diskstatsFixture = `   7       0 loop0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
 259       0 nvme0n1 100000 2000 8000000 50000 300000 4000 16000000 90000 0 60000 140000 0 0 0 0 0 0
 259       1 nvme0n1p1 100 0 800 10 200 0 1600 20 0 30 30 0 0 0 0 0 0
   8       0 sda 5000 10 400000 100 7000 20 560000 200 0 300 300 0 0 0 0 0 0
   8       1 sda1 4000 10 320000 90 6000 20 480000 180 0 270 270 0 0 0 0 0 0
 253       0 dm-0 1 0 8 0 1 0 8 0 0 0 0 0 0 0 0 0 0
`

func TestParseDiskstats(t *testing.T) {
	all := ParseDiskstats(diskstatsFixture)
	if len(all) != 6 {
		t.Fatalf("got %d", len(all))
	}
	var whole []Diskstat
	for _, d := range all {
		if IsWholeDisk(d.Name) {
			whole = append(whole, d)
		}
	}
	if len(whole) != 2 || whole[0].Name != "nvme0n1" || whole[1].Name != "sda" {
		t.Fatalf("whole = %+v", whole)
	}
	if whole[0].ReadBytes != 8000000*512 || whole[0].WriteBytes != 16000000*512 {
		t.Fatalf("nvme0n1 = %+v", whole[0])
	}
	for _, n := range []string{"sda", "sdb", "sdaa", "vda", "hda", "xvda", "nvme0n1", "nvme1n2", "mmcblk0"} {
		if !IsWholeDisk(n) {
			t.Errorf("%s should be a whole disk", n)
		}
	}
	for _, n := range []string{"sda1", "nvme0n1p1", "mmcblk0p1", "loop0", "dm-0", "md0", "ram0", "sr0", "zram0"} {
		if IsWholeDisk(n) {
			t.Errorf("%s should not be a whole disk", n)
		}
	}
}

func TestParseProcPidStat(t *testing.T) {
	// comm with spaces and a nested ")" — the kernel does not escape them.
	line := "1234 (Web Content (x)) S 1 1234 1234 0 -1 4194560 100 0 0 0 350 150 0 0 20 0 5 0 12345 100000000 2500 18446744073709551615 1 1 0 0 0 0 0 0 0 0 0 0 17 2 0 0 0 0 0 0 0 0 0 0 0 0 0\n"
	ps, err := ParseProcPidStat(line)
	if err != nil {
		t.Fatal(err)
	}
	if ps != (PidStat{Comm: "Web Content (x)", UTime: 350, STime: 150}) {
		t.Fatalf("got %+v", ps)
	}
	if _, err := ParseProcPidStat("1234 bad\n"); err == nil {
		t.Fatal("want error")
	}
	rss, err := ParseStatmRSS("12345 2500 1000 10 0 800 0\n")
	if err != nil || rss != 2500 {
		t.Fatalf("rss = %d, %v", rss, err)
	}
}

func TestBatteryFromSysfs(t *testing.T) {
	files := map[string]string{
		"capacity": "87", "status": "Discharging", "cycle_count": "321",
		"energy_full": "45000000", "energy_full_design": "50000000",
		"energy_now": "39150000", "power_now": "10000000",
	}
	get := func(f string) (string, bool) { v, ok := files[f]; return v, ok }
	b := BatteryFromSysfs(get)
	if b == nil {
		t.Fatal("nil")
	}
	want := Battery{Pct: 87, State: BatteryDischarging, Cycles: 321, Health: 90, TimeToEmptyMin: 234}
	if *b != want {
		t.Fatalf("got %+v, want %+v", *b, want)
	}
	files["status"] = "Charging"
	b = BatteryFromSysfs(get)
	if !b.Charging || !b.Plugged || b.State != BatteryCharging || b.TimeToFullMin != 35 || b.TimeToEmptyMin != 0 {
		t.Fatalf("charging: %+v", *b)
	}
	files["status"] = "Not charging"
	if b = BatteryFromSysfs(get); b.State != BatteryAC || !b.Plugged || b.Charging {
		t.Fatalf("not charging: %+v", *b)
	}
	files["status"] = "Full"
	if b = BatteryFromSysfs(get); b.State != BatteryCharged || !b.Plugged {
		t.Fatalf("full: %+v", *b)
	}
	// charge_* drivers
	charge := map[string]string{"capacity": "50", "status": "Discharging", "charge_full": "4000000", "charge_full_design": "5000000"}
	b = BatteryFromSysfs(func(f string) (string, bool) { v, ok := charge[f]; return v, ok })
	if b.Health != 80 || b.Cycles != 0 {
		t.Fatalf("charge: %+v", *b)
	}
	if BatteryFromSysfs(func(string) (string, bool) { return "", false }) != nil {
		t.Fatal("no capacity should be nil")
	}
}

// fakeProc is a fixture filesystem for linuxLive.
type fakeProc struct {
	files map[string]string
	dirs  map[string][]string
}

func (f *fakeProc) readFile(p string) ([]byte, error) {
	if s, ok := f.files[p]; ok {
		return []byte(s), nil
	}
	return nil, errFake
}

func (f *fakeProc) readDir(p string) ([]string, error) {
	if d, ok := f.dirs[p]; ok {
		return d, nil
	}
	return nil, errFake
}

func newFakeLive(f *fakeProc) *linuxLive {
	return &linuxLive{readFile: f.readFile, readDir: f.readDir, pageSize: 4096, clkTck: 100}
}

func TestLinuxLiveCompute(t *testing.T) {
	f := &fakeProc{
		files: map[string]string{
			"/proc/stat":      procStatA,
			"/proc/vmstat":    "pswpin 10\npswpout 20\n",
			"/proc/net/dev":   netDevFixture,
			"/proc/diskstats": diskstatsFixture,
			"/proc/meminfo":   meminfoFixture,
			"/proc/loadavg":   "0.52 0.58 0.59 1/1024 12345\n",
			"/proc/1/stat":    "1 (systemd) S 0 1 1 0 -1 4194560 0 0 0 0 100 50 0 0 20 0 1 0 1 1000 500 18446744073709551615 0 0 0 0 0 0 0 0 0 0 0 0 17 0 0 0 0 0 0\n",
			"/proc/42/stat":   "42 (busy loop) R 1 42 42 0 -1 4194560 0 0 0 0 1000 0 0 0 20 0 1 0 1 1000 1000 18446744073709551615 0 0 0 0 0 0 0 0 0 0 0 0 17 0 0 0 0 0 0\n",
			"/proc/42/statm":  "5000 1000 100 10 0 500 0\n",
			"/proc/1/statm":   "3000 250 100 10 0 500 0\n",
		},
		dirs: map[string][]string{
			"/proc":                   {"1", "42", "self", "cpuinfo", "7"},
			"/sys/class/power_supply": {"AC", "BAT0"},
		},
	}
	f.files["/sys/class/power_supply/BAT0/capacity"] = "66"
	f.files["/sys/class/power_supply/BAT0/status"] = "Discharging"
	s := newFakeLive(f)
	s.ifAddrs = func() map[string]string { return map[string]string{"eth0": "10.0.2.15", "lo": "127.0.0.1"} }
	prev := s.snapshot()
	if len(prev.procs) != 2 || prev.cpu.User != 1000 || len(prev.net) != 1 || len(prev.disk) != 2 {
		t.Fatalf("snapshot: procs=%d cpu=%+v net=%v disk=%v", len(prev.procs), prev.cpu, prev.net, prev.disk)
	}
	prev.at = prev.at.Add(-2 * time.Second) // pretend two seconds passed

	// Second reading: counters moved.
	f.files["/proc/stat"] = procStatB
	f.files["/proc/vmstat"] = "pswpin 13\npswpout 20\n"
	f.files["/proc/net/dev"] = strings.Replace(strings.Replace(netDevFixture, "123456789", "123458789", 1), "98765432", "98769432", 1)
	f.files["/proc/diskstats"] = strings.Replace(diskstatsFixture, "8000000 50000 300000 4000 16000000", "8002000 50000 300000 4000 16001000", 1)
	f.files["/proc/42/stat"] = strings.Replace(f.files["/proc/42/stat"], " 1000 0 0 0 20", " 1150 10 0 0 20", 1)
	cur := s.snapshot()
	var td, tu uint64
	l := s.compute(prev, cur, &td, &tu)

	if l.CPU.Cores == 0 || l.CPU.Load1 != 0.52 || int(l.CPU.Pct*100) != 3809 || int(l.CPU.Idle*100) != 6190 {
		t.Fatalf("cpu: %+v", l.CPU)
	}
	if l.Memory.Total != 16303360*1024 || l.Memory.Used != (16303360-10485760)*1024 || l.Memory.App != l.Memory.Used || l.Memory.Pct != 36 || l.Memory.Pressure != PressureNormal {
		t.Fatalf("memory: %+v", l.Memory)
	}
	if l.Memory.SwapIn != 3*4096 || l.Memory.SwapOut != 0 || l.Memory.Wired != 0 || l.Memory.Compressed != 0 {
		t.Fatalf("swap: %+v", l.Memory)
	}
	// 2000 bytes down and 4000 up over ~2 s; lo and docker0 are skipped.
	if len(l.Network.Ifaces) != 1 || l.Network.Ifaces[0].Name != "eth0" || l.Network.Down < 950 || l.Network.Down > 1050 || l.Network.Up < 1950 || l.Network.Up > 2050 {
		t.Fatalf("network: %+v", l.Network)
	}
	// v0.5: on Linux the label is the device name; the address comes from ifAddrs.
	if i := l.Network.Ifaces[0]; i.Label != "eth0" || i.Addr != "10.0.2.15" {
		t.Fatalf("eth0 label/addr: %+v", i)
	}
	if l.Network.TotalDown != 2000 || l.Network.TotalUp != 4000 || td != 2000 || tu != 4000 {
		t.Fatalf("totals: %+v", l.Network)
	}
	// nvme0n1: +2000 sectors read, +1000 written over ~2 s; sda unchanged.
	if len(l.DiskIO.Disks) != 2 || l.DiskIO.Disks[0].Name != "nvme0n1" || l.DiskIO.Disks[1].Name != "sda" {
		t.Fatalf("disks: %+v", l.DiskIO)
	}
	if r := l.DiskIO.Disks[0].Read; r < 2000*512/2-5000 || r > 2000*512/2+5000 {
		t.Fatalf("nvme read = %d", r)
	}
	if w := l.DiskIO.Write; w < 1000*512/2-3000 || w > 1000*512/2+3000 {
		t.Fatalf("write = %d", w)
	}
	// Process 42 used 160 ticks in 2 s = 80% of a core; systemd 0%.
	if len(l.Processes) != 2 || l.Processes[0].PID != 42 || l.Processes[0].Name != "busy loop" || l.Processes[0].Mem != 1000*4096 {
		t.Fatalf("processes: %+v", l.Processes)
	}
	if c := l.Processes[0].CPU; c < 78 || c > 82 {
		t.Fatalf("proc cpu = %v", c)
	}
	if l.Processes[1].PID != 1 || l.Processes[1].CPU != 0 || l.Processes[1].Mem != 250*4096 {
		t.Fatalf("systemd: %+v", l.Processes[1])
	}
	b := s.readBattery()
	if b == nil || b.Pct != 66 || b.State != BatteryDischarging {
		t.Fatalf("battery: %+v", b)
	}
	f.dirs["/sys/class/power_supply"] = []string{"AC"}
	if s.readBattery() != nil {
		t.Fatal("no BAT*: want nil")
	}
}

func TestLinuxLiveDegrades(t *testing.T) {
	// Every file missing: compute still returns a sample with zero values.
	s := newFakeLive(&fakeProc{})
	prev := s.snapshot()
	prev.at = prev.at.Add(-time.Second)
	var td, tu uint64
	l := s.compute(prev, s.snapshot(), &td, &tu)
	if l.At.IsZero() || l.CPU.Cores == 0 || l.Memory.Pressure != PressureNormal || l.CPU.Idle != 100 {
		t.Fatalf("degraded sample: %+v", l)
	}
	if len(l.Processes) != 0 || len(l.Network.Ifaces) != 0 || len(l.DiskIO.Disks) != 0 || l.Battery != nil {
		t.Fatalf("should be empty: %+v", l)
	}
}

func TestLinuxLiveStartStop(t *testing.T) {
	before := runtime.NumGoroutine()
	src := NewLiveSource()
	if _, ok := src.Latest(); ok {
		t.Fatal("no sample before Start")
	}
	src.Start(time.Second)
	src.Start(time.Second) // no-op
	deadline := time.Now().Add(4 * time.Second)
	var l Live
	var ok bool
	for !ok && time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
		l, ok = src.Latest()
	}
	if !ok {
		t.Fatal("no sample after 4 s")
	}
	if l.CPU.Cores == 0 || l.Memory.Total == 0 || l.At.IsZero() {
		t.Fatalf("real sample looks empty: %+v", l)
	}
	done := make(chan struct{})
	go func() { src.Stop(); src.Stop(); close(done) }()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("Stop hung")
	}
	// A stopped source can be started again.
	src.Start(time.Second)
	src.Stop()
	for i := 0; i < 50 && runtime.NumGoroutine() > before; i++ {
		time.Sleep(10 * time.Millisecond)
	}
	if n := runtime.NumGoroutine(); n > before {
		t.Fatalf("goroutines: %d before, %d after Stop", before, n)
	}
}

// Review focus 1: Linux has no GPU reading; the sample says so with null,
// never a 0 % GPU.
func TestLiveGPUNullOnLinux(t *testing.T) {
	s := newFakeLive(&fakeProc{})
	prev := s.snapshot()
	prev.at = prev.at.Add(-time.Second)
	var td, tu uint64
	l := s.compute(prev, s.snapshot(), &td, &tu)
	if l.GPU != nil {
		t.Fatalf("compute: GPU %+v, want nil", l.GPU)
	}
	b, err := json.Marshal(l)
	if err != nil || !strings.Contains(string(b), `"gpu":null`) {
		t.Fatalf("JSON: %s %v", b, err)
	}
	// The running source too.
	src := NewLiveSource()
	src.Start(time.Second)
	defer src.Stop()
	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		if l, ok := src.Latest(); ok {
			if l.GPU != nil {
				t.Fatalf("running source: GPU %+v", l.GPU)
			}
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("no sample after 4 s")
}
