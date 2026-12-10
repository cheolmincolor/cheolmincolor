//go:build !darwin

package sys

import (
	"bufio"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// linuxLive is the Linux twin of the darwin live source, read from /proc
// and /sys so the monitor works while developing and in CI. It cannot
// give wired/compressed memory or memory pressure (left 0 / "normal"),
// an interface's label is its device name, and it reads no GPU (v0.6:
// Live.GPU stays nil, served as null).
type linuxLive struct {
	readFile func(string) ([]byte, error)   // injectable for tests
	readDir  func(string) ([]string, error) // names only
	ifAddrs  func() map[string]string       // interface → first IPv4; nil: none
	pageSize uint64
	clkTck   float64

	mu     sync.Mutex
	stop   chan struct{}
	done   chan struct{}
	latest latestBox
}

func platformLiveSource() LiveSource { return newLinuxLive() }

func newLinuxLive() *linuxLive {
	return &linuxLive{
		readFile: os.ReadFile,
		readDir: func(p string) ([]string, error) {
			ents, err := os.ReadDir(p)
			if err != nil {
				return nil, err
			}
			names := make([]string, 0, len(ents))
			for _, e := range ents {
				names = append(names, e.Name())
			}
			return names, nil
		},
		ifAddrs:  ifaceAddrs,
		pageSize: uint64(os.Getpagesize()),
		clkTck:   100, // USER_HZ is 100 on every Linux Go supports
	}
}

func (s *linuxLive) Start(interval time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stop != nil {
		return
	}
	s.latest.clear()
	s.stop = make(chan struct{})
	s.done = make(chan struct{})
	go s.loop(s.stop, s.done, clampInterval(interval))
}

func (s *linuxLive) Stop() {
	s.mu.Lock()
	stop, done := s.stop, s.done
	s.stop, s.done = nil, nil
	s.mu.Unlock()
	if stop == nil {
		return
	}
	close(stop)
	<-done
}

func (s *linuxLive) Latest() (Live, bool) { return s.latest.get() }

// procSnapshot is everything that needs two readings to become a rate.
type procSnapshot struct {
	at    time.Time
	cpu   CPUTicks
	vm    VMStatCounters
	net   map[string][2]uint64 // iface → rx, tx bytes
	disk  map[string][2]uint64 // disk → read, write bytes
	procs map[int]procTicks
}

type procTicks struct {
	name  string
	ticks uint64
}

func (s *linuxLive) loop(stop, done chan struct{}, interval time.Duration) {
	defer close(done)
	prev := s.snapshot()
	var totalDown, totalUp uint64
	var battery *Battery
	var batteryAt time.Time
	tick := time.NewTicker(interval)
	defer tick.Stop()
	for {
		select {
		case <-stop:
			return
		case <-tick.C:
		}
		cur := s.snapshot()
		l := s.compute(prev, cur, &totalDown, &totalUp)
		if batteryAt.IsZero() || cur.at.Sub(batteryAt) >= 30*time.Second {
			battery = s.readBattery()
			batteryAt = cur.at
		}
		l.Battery = battery
		s.latest.set(l)
		prev = cur
	}
}

// snapshot reads every counter once.
func (s *linuxLive) snapshot() procSnapshot {
	snap := procSnapshot{at: time.Now(), net: map[string][2]uint64{}, disk: map[string][2]uint64{}, procs: map[int]procTicks{}}
	if raw, err := s.readFile("/proc/stat"); err == nil {
		snap.cpu, _ = ParseProcStatCPU(string(raw))
	}
	if raw, err := s.readFile("/proc/vmstat"); err == nil {
		snap.vm = ParseVMStatCounters(string(raw))
	}
	if raw, err := s.readFile("/proc/net/dev"); err == nil {
		for _, d := range ParseProcNetDev(string(raw)) {
			if KeepIface(d.Name) {
				snap.net[d.Name] = [2]uint64{d.RxBytes, d.TxBytes}
			}
		}
	}
	if raw, err := s.readFile("/proc/diskstats"); err == nil {
		for _, d := range ParseDiskstats(string(raw)) {
			if IsWholeDisk(d.Name) {
				snap.disk[d.Name] = [2]uint64{d.ReadBytes, d.WriteBytes}
			}
		}
	}
	if names, err := s.readDir("/proc"); err == nil {
		for _, n := range names {
			pid, err := strconv.Atoi(n)
			if err != nil || pid <= 0 {
				continue
			}
			raw, err := s.readFile("/proc/" + n + "/stat")
			if err != nil {
				continue
			}
			ps, err := ParseProcPidStat(string(raw))
			if err != nil {
				continue
			}
			snap.procs[pid] = procTicks{name: ps.Comm, ticks: ps.UTime + ps.STime}
		}
	}
	return snap
}

// compute turns two snapshots into a Live sample.
func (s *linuxLive) compute(prev, cur procSnapshot, totalDown, totalUp *uint64) Live {
	l := Live{At: cur.at}
	elapsed := cur.at.Sub(prev.at)

	l.CPU.Cores = runtime.NumCPU()
	if raw, err := s.readFile("/proc/loadavg"); err == nil {
		l.CPU.Load1, _, _, _ = ParseLoadavg(string(raw))
	}
	l.CPU.User, l.CPU.Sys, l.CPU.Idle = CPUTicksDelta(prev.cpu, cur.cpu)
	l.CPU.Pct = l.CPU.User + l.CPU.Sys

	l.Memory.Pressure = PressureNormal
	if raw, err := s.readFile("/proc/meminfo"); err == nil {
		if mi, err := ParseMeminfo(string(raw)); err == nil {
			l.Memory.Total = mi.Total
			l.Memory.Free = mi.Available
			if mi.Total >= mi.Available {
				l.Memory.Used = mi.Total - mi.Available
			}
			l.Memory.App = l.Memory.Used
			l.Memory.Pct = Pct(l.Memory.Used, l.Memory.Total)
		}
	}
	// pswpin/pswpout are pages; the sample carries bytes.
	if cur.vm.SwapIn >= prev.vm.SwapIn {
		l.Memory.SwapIn = (cur.vm.SwapIn - prev.vm.SwapIn) * s.pageSize
	}
	if cur.vm.SwapOut >= prev.vm.SwapOut {
		l.Memory.SwapOut = (cur.vm.SwapOut - prev.vm.SwapOut) * s.pageSize
	}

	for name, c := range cur.net {
		p, ok := prev.net[name]
		if !ok {
			continue
		}
		in, out := rate(p[0], c[0], elapsed), rate(p[1], c[1], elapsed)
		l.Network.Ifaces = append(l.Network.Ifaces, Iface{Name: name, Down: in, Up: out})
		l.Network.Down += in
		l.Network.Up += out
		if c[0] >= p[0] {
			*totalDown += c[0] - p[0]
		}
		if c[1] >= p[1] {
			*totalUp += c[1] - p[1]
		}
	}
	sortIfaces(l.Network.Ifaces)
	var addrs map[string]string
	if s.ifAddrs != nil {
		addrs = s.ifAddrs()
	}
	describeIfaces(l.Network.Ifaces, nil, addrs)
	l.Network.TotalDown, l.Network.TotalUp = *totalDown, *totalUp

	for _, name := range sortedKeys(cur.disk) {
		c := cur.disk[name]
		p, ok := prev.disk[name]
		if !ok {
			continue
		}
		dr := DiskRate{Name: name, Read: rate(p[0], c[0], elapsed), Write: rate(p[1], c[1], elapsed)}
		l.DiskIO.Disks = append(l.DiskIO.Disks, dr)
		l.DiskIO.Read += dr.Read
		l.DiskIO.Write += dr.Write
	}

	l.Processes = s.topProcs(prev, cur, elapsed)
	return l
}

// topProcs ranks processes by CPU between the two snapshots and reads the
// resident size of the top MaxProcs.
func (s *linuxLive) topProcs(prev, cur procSnapshot, elapsed time.Duration) []Proc {
	if elapsed <= 0 {
		return nil
	}
	procs := make([]Proc, 0, len(cur.procs))
	for pid, c := range cur.procs {
		p, ok := prev.procs[pid]
		if !ok || c.ticks < p.ticks {
			continue
		}
		cpu := float64(c.ticks-p.ticks) / s.clkTck / elapsed.Seconds() * 100
		procs = append(procs, Proc{PID: pid, Name: c.name, CPU: cpu})
	}
	sort.Slice(procs, func(i, j int) bool {
		if procs[i].CPU != procs[j].CPU {
			return procs[i].CPU > procs[j].CPU
		}
		return procs[i].PID < procs[j].PID
	})
	if len(procs) > MaxProcs {
		procs = procs[:MaxProcs]
	}
	for i := range procs {
		if raw, err := s.readFile("/proc/" + strconv.Itoa(procs[i].PID) + "/statm"); err == nil {
			if rss, err := ParseStatmRSS(string(raw)); err == nil {
				procs[i].Mem = rss * s.pageSize
			}
		}
	}
	return procs
}

// readBattery reads the first /sys/class/power_supply/BAT*; nil without one.
func (s *linuxLive) readBattery() *Battery {
	names, err := s.readDir("/sys/class/power_supply")
	if err != nil {
		return nil
	}
	sort.Strings(names)
	for _, n := range names {
		if !strings.HasPrefix(n, "BAT") {
			continue
		}
		dir := filepath.Join("/sys/class/power_supply", n)
		get := func(f string) (string, bool) {
			raw, err := s.readFile(filepath.Join(dir, f))
			if err != nil {
				return "", false
			}
			return strings.TrimSpace(string(raw)), true
		}
		return BatteryFromSysfs(get)
	}
	return nil
}

// BatteryFromSysfs builds a Battery from a power_supply directory, read
// through get (file name → trimmed content). Nil when capacity is missing.
func BatteryFromSysfs(get func(string) (string, bool)) *Battery {
	capStr, ok := get("capacity")
	if !ok {
		return nil
	}
	pct, err := strconv.Atoi(capStr)
	if err != nil {
		return nil
	}
	b := &Battery{Pct: pct}
	status, _ := get("status")
	switch status {
	case "Charging":
		b.State, b.Charging, b.Plugged = BatteryCharging, true, true
	case "Discharging":
		b.State = BatteryDischarging
	case "Full":
		b.State, b.Plugged = BatteryCharged, true
	case "Not charging":
		b.State, b.Plugged = BatteryAC, true
	default:
		b.State = strings.ToLower(status)
		b.Plugged = status != ""
	}
	if v, ok := get("cycle_count"); ok {
		b.Cycles, _ = strconv.Atoi(v)
	}
	num := func(f string) (float64, bool) {
		v, ok := get(f)
		if !ok {
			return 0, false
		}
		x, err := strconv.ParseFloat(v, 64)
		return x, err == nil
	}
	// Health: energy_* on most laptops, charge_* on the rest.
	for _, pair := range [][2]string{{"energy_full", "energy_full_design"}, {"charge_full", "charge_full_design"}} {
		full, ok1 := num(pair[0])
		design, ok2 := num(pair[1])
		if ok1 && ok2 && design > 0 {
			h := int(full*100/design + 0.5)
			if h > 100 {
				h = 100
			}
			b.Health = h
			break
		}
	}
	// Time estimates from the current draw, when the driver reports it.
	for _, tr := range [][3]string{{"energy_now", "energy_full", "power_now"}, {"charge_now", "charge_full", "current_now"}} {
		now, ok1 := num(tr[0])
		full, ok2 := num(tr[1])
		draw, ok3 := num(tr[2])
		if !ok1 || !ok2 || !ok3 || draw <= 0 {
			continue
		}
		switch b.State {
		case BatteryDischarging:
			b.TimeToEmptyMin = int(now / draw * 60)
		case BatteryCharging:
			if full > now {
				b.TimeToFullMin = int((full - now) / draw * 60)
			}
		}
		break
	}
	return b
}

// --- /proc parsers ---------------------------------------------------------

// CPUTicks is the first line of /proc/stat, in USER_HZ ticks.
type CPUTicks struct {
	User, Nice, System, Idle, IOWait, IRQ, SoftIRQ, Steal uint64
}

// Total is every tick counted.
func (c CPUTicks) Total() uint64 {
	return c.User + c.Nice + c.System + c.Idle + c.IOWait + c.IRQ + c.SoftIRQ + c.Steal
}

// ParseProcStatCPU parses the aggregate "cpu" line of /proc/stat.
func ParseProcStatCPU(text string) (CPUTicks, error) {
	sc := bufio.NewScanner(strings.NewReader(text))
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) < 5 || f[0] != "cpu" {
			continue
		}
		var v [8]uint64
		for i := 0; i < 8 && i+1 < len(f); i++ {
			v[i], _ = strconv.ParseUint(f[i+1], 10, 64)
		}
		return CPUTicks{User: v[0], Nice: v[1], System: v[2], Idle: v[3], IOWait: v[4], IRQ: v[5], SoftIRQ: v[6], Steal: v[7]}, nil
	}
	return CPUTicks{}, errNoCPULine
}

var errNoCPULine = &parseError{"stat: no cpu line"}

type parseError struct{ s string }

func (e *parseError) Error() string { return e.s }

// CPUTicksDelta turns two readings into user/sys/idle percentages. user
// includes nice, sys includes irq/softirq/steal, idle includes iowait.
func CPUTicksDelta(prev, cur CPUTicks) (user, sys, idle float64) {
	total := cur.Total() - prev.Total()
	if cur.Total() < prev.Total() || total == 0 {
		return 0, 0, 100
	}
	pct := func(a, b uint64) float64 {
		if b < a {
			return 0
		}
		return float64(b-a) * 100 / float64(total)
	}
	user = pct(prev.User+prev.Nice, cur.User+cur.Nice)
	sys = pct(prev.System+prev.IRQ+prev.SoftIRQ+prev.Steal, cur.System+cur.IRQ+cur.SoftIRQ+cur.Steal)
	idle = pct(prev.Idle+prev.IOWait, cur.Idle+cur.IOWait)
	return user, sys, idle
}

// VMStatCounters is the swap activity part of /proc/vmstat (pages).
type VMStatCounters struct {
	SwapIn, SwapOut uint64
}

// ParseVMStatCounters parses pswpin/pswpout from /proc/vmstat.
func ParseVMStatCounters(text string) VMStatCounters {
	var v VMStatCounters
	sc := bufio.NewScanner(strings.NewReader(text))
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) != 2 {
			continue
		}
		n, err := strconv.ParseUint(f[1], 10, 64)
		if err != nil {
			continue
		}
		switch f[0] {
		case "pswpin":
			v.SwapIn = n
		case "pswpout":
			v.SwapOut = n
		}
	}
	return v
}

// NetDev is one interface line of /proc/net/dev.
type NetDev struct {
	Name    string
	RxBytes uint64
	TxBytes uint64
}

// ParseProcNetDev parses /proc/net/dev.
func ParseProcNetDev(text string) []NetDev {
	var out []NetDev
	sc := bufio.NewScanner(strings.NewReader(text))
	for sc.Scan() {
		name, rest, ok := strings.Cut(sc.Text(), ":")
		if !ok {
			continue
		}
		f := strings.Fields(rest)
		if len(f) < 9 {
			continue
		}
		rx, err1 := strconv.ParseUint(f[0], 10, 64)
		tx, err2 := strconv.ParseUint(f[8], 10, 64)
		if err1 != nil || err2 != nil {
			continue
		}
		out = append(out, NetDev{Name: strings.TrimSpace(name), RxBytes: rx, TxBytes: tx})
	}
	return out
}

// Diskstat is one device line of /proc/diskstats, sectors already × 512.
type Diskstat struct {
	Name       string
	ReadBytes  uint64
	WriteBytes uint64
}

// ParseDiskstats parses /proc/diskstats (fields: major minor name
// reads merged sectors ms writes merged sectors ms ...).
func ParseDiskstats(text string) []Diskstat {
	var out []Diskstat
	sc := bufio.NewScanner(strings.NewReader(text))
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) < 10 {
			continue
		}
		rs, err1 := strconv.ParseUint(f[5], 10, 64)
		ws, err2 := strconv.ParseUint(f[9], 10, 64)
		if err1 != nil || err2 != nil {
			continue
		}
		out = append(out, Diskstat{Name: f[2], ReadBytes: rs * 512, WriteBytes: ws * 512})
	}
	return out
}

var wholeDiskRe = regexp.MustCompile(`^(?:(?:sd|vd|hd|xvd)[a-z]+|nvme\d+n\d+|mmcblk\d+)$`)

// IsWholeDisk says whether a diskstats name is a physical disk rather
// than a partition, loop, dm or md device.
func IsWholeDisk(name string) bool { return wholeDiskRe.MatchString(name) }

// PidStat is the part of /proc/[pid]/stat the monitor uses.
type PidStat struct {
	Comm  string
	UTime uint64 // ticks
	STime uint64
}

// ParseProcPidStat parses /proc/[pid]/stat. The command name is in
// parentheses and may itself contain spaces and parentheses, so the line
// is split at the last ")".
func ParseProcPidStat(text string) (PidStat, error) {
	open := strings.IndexByte(text, '(')
	close := strings.LastIndexByte(text, ')')
	if open < 0 || close < open {
		return PidStat{}, &parseError{"pid stat: no comm"}
	}
	f := strings.Fields(text[close+1:])
	// f[0] is state (field 3); utime is field 14, stime 15 → f[11], f[12].
	if len(f) < 13 {
		return PidStat{}, &parseError{"pid stat: too short"}
	}
	ut, err1 := strconv.ParseUint(f[11], 10, 64)
	st, err2 := strconv.ParseUint(f[12], 10, 64)
	if err1 != nil || err2 != nil {
		return PidStat{}, &parseError{"pid stat: bad times"}
	}
	return PidStat{Comm: text[open+1 : close], UTime: ut, STime: st}, nil
}

// ParseStatmRSS parses /proc/[pid]/statm and returns resident pages.
func ParseStatmRSS(text string) (uint64, error) {
	f := strings.Fields(text)
	if len(f) < 2 {
		return 0, &parseError{"statm: too short"}
	}
	return strconv.ParseUint(f[1], 10, 64)
}
