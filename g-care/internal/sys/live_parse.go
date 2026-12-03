package sys

import (
	"bufio"
	"encoding/binary"
	"errors"
	"math"
	"strconv"
	"strings"
)

// This file holds the pure parsers behind the live monitor: the text of
// macOS `top -l`, `iostat`, `pmset -g batt` and `ioreg -rn
// AppleSmartBattery`, and the bytes of the NET_RT_IFLIST2 routing
// table. They have no OS dependency so they are tested on Linux with
// fixtures of real Mac output.

// TopSample is what one block of `top -l 0 -s N -n 12 -o cpu -stats
// pid,command,cpu,mem` says. Sizes are bytes; Swap* are the totals since
// boot and Swap*Now the parenthesised counts for this sample.
type TopSample struct {
	CPUUser, CPUSys, CPUIdle float64
	HasCPU                   bool

	MemUsed, MemWired, MemCompressor, MemUnused uint64
	HasMem                                      bool

	SwapIns, SwapOuts       uint64
	SwapInsNow, SwapOutsNow uint64
	HasVM                   bool

	DiskReadOps, DiskWriteOps     uint64 // cumulative operation counts
	DiskReadBytes, DiskWriteBytes uint64 // cumulative, coarse (top rounds to its unit)
	HasDisks                      bool

	Procs []Proc
}

// topProcHeader starts the process table that -stats pid,command,cpu,mem prints.
const topProcHeader = "PID"

// ParseTopSample parses one sample block of top. Lines it does not
// understand are skipped; it returns an error only when nothing at all was
// recognised.
func ParseTopSample(text string) (TopSample, error) {
	var s TopSample
	inProcs := false
	found := false
	sc := bufio.NewScanner(strings.NewReader(text))
	for sc.Scan() {
		line := strings.TrimRight(sc.Text(), " \t\r")
		if line == "" {
			continue
		}
		if inProcs {
			if p, ok := parseTopProcRow(line); ok {
				s.Procs = append(s.Procs, p)
				found = true
			}
			continue
		}
		trim := strings.TrimSpace(line)
		switch {
		case strings.HasPrefix(trim, "CPU usage:"):
			if parseTopCPU(strings.TrimPrefix(trim, "CPU usage:"), &s) {
				found = true
			}
		case strings.HasPrefix(trim, "PhysMem:"):
			if parseTopPhysMem(strings.TrimPrefix(trim, "PhysMem:"), &s) {
				found = true
			}
		case strings.HasPrefix(trim, "VM:"):
			if parseTopVM(strings.TrimPrefix(trim, "VM:"), &s) {
				found = true
			}
		case strings.HasPrefix(trim, "Disks:"):
			if parseTopDisks(strings.TrimPrefix(trim, "Disks:"), &s) {
				found = true
			}
		case strings.HasPrefix(trim, topProcHeader) && strings.Contains(trim, "COMMAND"):
			inProcs = true
		}
	}
	if !found {
		return s, errors.New("top: nothing recognised")
	}
	return s, nil
}

// parseTopCPU parses " 3.12% user, 6.25% sys, 90.62% idle".
func parseTopCPU(rest string, s *TopSample) bool {
	n := 0
	for _, part := range strings.Split(rest, ",") {
		f := strings.Fields(part)
		if len(f) != 2 {
			continue
		}
		v, err := strconv.ParseFloat(strings.TrimSuffix(f[0], "%"), 64)
		if err != nil {
			continue
		}
		switch f[1] {
		case "user":
			s.CPUUser = v
		case "sys":
			s.CPUSys = v
		case "idle":
			s.CPUIdle = v
		default:
			continue
		}
		n++
	}
	s.HasCPU = n > 0
	return s.HasCPU
}

// parseTopPhysMem parses " 15G used (2500M wired, 1200M compressor), 800M unused."
// Older systems omit the compressor part.
func parseTopPhysMem(rest string, s *TopSample) bool {
	rest = strings.TrimSuffix(strings.TrimSpace(rest), ".")
	// Pull the parenthesised part out first so commas inside it do not
	// split the outer list.
	if open := strings.Index(rest, "("); open >= 0 {
		if close := strings.Index(rest[open:], ")"); close >= 0 {
			inner := rest[open+1 : open+close]
			rest = rest[:open] + rest[open+close+1:]
			for _, part := range strings.Split(inner, ",") {
				f := strings.Fields(part)
				if len(f) != 2 {
					continue
				}
				v, err := ParseTopSize(f[0])
				if err != nil {
					continue
				}
				switch f[1] {
				case "wired":
					s.MemWired = v
				case "compressor":
					s.MemCompressor = v
				}
			}
		}
	}
	n := 0
	for _, part := range strings.Split(rest, ",") {
		f := strings.Fields(part)
		if len(f) != 2 {
			continue
		}
		v, err := ParseTopSize(f[0])
		if err != nil {
			continue
		}
		switch f[1] {
		case "used":
			s.MemUsed = v
		case "unused":
			s.MemUnused = v
		default:
			continue
		}
		n++
	}
	s.HasMem = n > 0
	return s.HasMem
}

// parseTopVM parses " 200T vsize, 4000M framework vsize, 12(0) swapins, 34(0) swapouts."
func parseTopVM(rest string, s *TopSample) bool {
	rest = strings.TrimSuffix(strings.TrimSpace(rest), ".")
	n := 0
	for _, part := range strings.Split(rest, ",") {
		f := strings.Fields(part)
		if len(f) != 2 {
			continue
		}
		total, now, ok := parseTotalNow(f[0])
		if !ok {
			continue
		}
		switch f[1] {
		case "swapins":
			s.SwapIns, s.SwapInsNow = total, now
		case "swapouts":
			s.SwapOuts, s.SwapOutsNow = total, now
		default:
			continue
		}
		n++
	}
	s.HasVM = n > 0
	return s.HasVM
}

// parseTotalNow parses "12(0)" or "12" into total and the parenthesised count.
func parseTotalNow(s string) (total, now uint64, ok bool) {
	head, tail, has := strings.Cut(s, "(")
	t, err := strconv.ParseUint(head, 10, 64)
	if err != nil {
		return 0, 0, false
	}
	if has {
		n, err := strconv.ParseUint(strings.TrimSuffix(tail, ")"), 10, 64)
		if err != nil {
			return 0, 0, false
		}
		now = n
	}
	return t, now, true
}

// parseTopDisks parses " 2563829/61G read, 1859016/50G written."
func parseTopDisks(rest string, s *TopSample) bool {
	rest = strings.TrimSuffix(strings.TrimSpace(rest), ".")
	n := 0
	for _, part := range strings.Split(rest, ",") {
		f := strings.Fields(part)
		if len(f) != 2 {
			continue
		}
		opsStr, sizeStr, ok := strings.Cut(f[0], "/")
		if !ok {
			continue
		}
		ops, err := strconv.ParseUint(opsStr, 10, 64)
		if err != nil {
			continue
		}
		size, _ := ParseTopSize(sizeStr) // coarse; 0 if odd
		switch f[1] {
		case "read":
			s.DiskReadOps, s.DiskReadBytes = ops, size
		case "written":
			s.DiskWriteOps, s.DiskWriteBytes = ops, size
		default:
			continue
		}
		n++
	}
	s.HasDisks = n > 0
	return s.HasDisks
}

// parseTopProcRow parses a row of the process table. COMMAND may contain
// spaces, so the row is read from both ends: PID first, then MEM and
// %CPU last, and everything between is the name.
//
//	1234   Google Chrome He 12.3 500M+
func parseTopProcRow(line string) (Proc, bool) {
	f := strings.Fields(line)
	if len(f) < 4 {
		return Proc{}, false
	}
	pid, err := strconv.Atoi(f[0])
	if err != nil {
		return Proc{}, false
	}
	mem, err := ParseTopSize(f[len(f)-1])
	if err != nil {
		return Proc{}, false
	}
	cpu, err := strconv.ParseFloat(f[len(f)-2], 64)
	if err != nil {
		return Proc{}, false
	}
	return Proc{PID: pid, Name: strings.Join(f[1:len(f)-2], " "), CPU: cpu, Mem: mem}, true
}

// ParseTopSize parses top's sizes: "15G", "2500M", "800K", "512B", "0B",
// with the "+"/"-" change marker top appends in the process table.
func ParseTopSize(s string) (uint64, error) {
	s = strings.TrimRight(strings.TrimSpace(s), "+-")
	if s == "" {
		return 0, errors.New("size: empty")
	}
	mult := uint64(1)
	switch s[len(s)-1] {
	case 'B':
		s = s[:len(s)-1]
	case 'K':
		mult, s = 1<<10, s[:len(s)-1]
	case 'M':
		mult, s = 1<<20, s[:len(s)-1]
	case 'G':
		mult, s = 1<<30, s[:len(s)-1]
	case 'T':
		mult, s = 1<<40, s[:len(s)-1]
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil || v < 0 {
		return 0, errors.New("size: bad number " + strconv.Quote(s))
	}
	return uint64(math.Round(v * float64(mult))), nil
}

// IostatRow is one data line of `iostat -d -w N`: per-disk throughput in
// bytes per second (read + write together; iostat does not split them).
type IostatRow struct {
	Disks []string // from the latest name header, in column order
	Bps   []uint64 // bytes per second per disk, same order
}

// IostatState tracks the name header across the stream, since iostat
// repeats its two header lines every screenful.
type IostatState struct {
	Disks []string
}

// ParseIostatLine feeds one line. It returns a row when the line was a
// data row with a known header; header lines update the state and return
// false. The columns per disk are KB/t, tps and MB/s.
//
//	           disk0               disk4
//	 KB/t  tps  MB/s     KB/t  tps  MB/s
//	22.14   33  0.72    12.00    1  0.01
func (st *IostatState) ParseIostatLine(line string) (IostatRow, bool) {
	f := strings.Fields(line)
	if len(f) == 0 {
		return IostatRow{}, false
	}
	if strings.HasPrefix(f[0], "disk") {
		st.Disks = append([]string(nil), f...)
		return IostatRow{}, false
	}
	if f[0] == "KB/t" {
		return IostatRow{}, false
	}
	if len(st.Disks) == 0 || len(f) < 3*len(st.Disks) {
		return IostatRow{}, false
	}
	row := IostatRow{Disks: st.Disks, Bps: make([]uint64, len(st.Disks))}
	for i := range st.Disks {
		mbps, err := strconv.ParseFloat(f[3*i+2], 64)
		if err != nil {
			return IostatRow{}, false
		}
		row.Bps[i] = uint64(math.Round(mbps * 1024 * 1024))
	}
	return row, true
}

// ParseIostat parses a whole capture (for tests and the probe), returning
// every data row in order.
func ParseIostat(text string) []IostatRow {
	var st IostatState
	var rows []IostatRow
	sc := bufio.NewScanner(strings.NewReader(text))
	for sc.Scan() {
		if row, ok := st.ParseIostatLine(sc.Text()); ok {
			rows = append(rows, row)
		}
	}
	return rows
}

// ParsePmsetBatt parses `pmset -g batt`. It returns nil when the machine
// has no battery (no "InternalBattery" line). Cycles and Health are not
// in pmset's output; ParseIoregBattery fills them.
//
//	Now drawing from 'Battery Power'
//	 -InternalBattery-0 (id=1234567)	87%; discharging; 3:45 remaining present: true
func ParsePmsetBatt(text string) *Battery {
	var b *Battery
	onAC := false
	sc := bufio.NewScanner(strings.NewReader(text))
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if strings.HasPrefix(line, "Now drawing from") {
			onAC = strings.Contains(line, "AC Power")
			continue
		}
		if !strings.Contains(line, "InternalBattery") {
			continue
		}
		// Everything after the tab (or the ") ") is the state list.
		rest := line
		if i := strings.Index(rest, "\t"); i >= 0 {
			rest = rest[i+1:]
		} else if i := strings.Index(rest, ")"); i >= 0 {
			rest = rest[i+1:]
		}
		if i := strings.Index(rest, " present:"); i >= 0 {
			rest = rest[:i]
		}
		parts := strings.Split(rest, ";")
		if len(parts) < 2 {
			continue
		}
		pct, err := strconv.Atoi(strings.TrimSuffix(strings.TrimSpace(parts[0]), "%"))
		if err != nil {
			continue
		}
		b = &Battery{Pct: pct}
		state := strings.TrimSpace(parts[1])
		switch {
		case state == "discharging":
			b.State = BatteryDischarging
		case state == "charging":
			b.State = BatteryCharging
			b.Charging = true
		case state == "charged":
			b.State = BatteryCharged
		case strings.HasPrefix(state, "finishing"):
			b.State = BatteryFinishing
			b.Charging = true
		case strings.HasPrefix(state, "AC attached"):
			b.State = BatteryAC
		default:
			b.State = strings.ToLower(state)
		}
		b.Plugged = onAC || b.State != BatteryDischarging
		// "3:45 remaining" | "(no estimate) remaining" | "0:00 remaining"
		for _, p := range parts[2:] {
			p = strings.TrimSpace(p)
			if !strings.HasSuffix(p, "remaining") {
				continue
			}
			t := strings.TrimSpace(strings.TrimSuffix(p, "remaining"))
			if strings.HasPrefix(t, "(") {
				break // no estimate yet
			}
			hh, mm, ok := strings.Cut(t, ":")
			if !ok {
				break
			}
			h, err1 := strconv.Atoi(hh)
			m, err2 := strconv.Atoi(mm)
			if err1 != nil || err2 != nil {
				break
			}
			mins := h*60 + m
			if b.Charging {
				b.TimeToFullMin = mins
			} else if b.State == BatteryDischarging {
				b.TimeToEmptyMin = mins
			}
		}
		break // one battery is all a Mac has
	}
	return b
}

// IoregBattery is what `ioreg -rn AppleSmartBattery` says about the
// battery's wear. Capacities are in the unit the firmware reports (mAh);
// on Apple silicon MaxCapacity is a percentage and AppleRawMaxCapacity
// the real figure, so Health prefers the raw value.
type IoregBattery struct {
	CycleCount          int
	DesignCapacity      int
	MaxCapacity         int
	AppleRawMaxCapacity int
}

// Health is the current maximum capacity in percent of the design
// capacity, capped at 100; 0 when either figure is missing.
func (b IoregBattery) Health() int {
	if b.DesignCapacity <= 0 {
		return 0
	}
	cur := b.AppleRawMaxCapacity
	if cur <= 0 {
		cur = b.MaxCapacity
	}
	if cur <= 0 {
		return 0
	}
	h := int(math.Round(float64(cur) * 100 / float64(b.DesignCapacity)))
	if h > 100 {
		h = 100
	}
	return h
}

// ParseIoregBattery parses the key = value lines of `ioreg -rn
// AppleSmartBattery`. It returns an error when no battery entry was
// found.
//
//	"CycleCount" = 123
//	"DesignCapacity" = 5000
//	"AppleRawMaxCapacity" = 4500
func ParseIoregBattery(text string) (IoregBattery, error) {
	var b IoregBattery
	found := false
	sc := bufio.NewScanner(strings.NewReader(text))
	for sc.Scan() {
		key, val, ok := strings.Cut(sc.Text(), "=")
		if !ok {
			continue
		}
		key = strings.Trim(strings.TrimSpace(key), `"`)
		n, err := strconv.Atoi(strings.TrimSpace(val))
		if err != nil {
			continue
		}
		switch key {
		case "CycleCount":
			b.CycleCount = n
		case "DesignCapacity":
			b.DesignCapacity = n
		case "MaxCapacity":
			b.MaxCapacity = n
		case "AppleRawMaxCapacity":
			b.AppleRawMaxCapacity = n
		default:
			continue
		}
		found = true
	}
	if !found {
		return b, errors.New("ioreg: no AppleSmartBattery figures")
	}
	return b, nil
}

// IfCounters is one interface's cumulative byte counters from the kernel.
type IfCounters struct {
	Name   string
	Index  int
	Flags  uint32
	IBytes uint64
	OBytes uint64
}

// Offsets inside struct if_msghdr2 / if_data64 on every 64-bit Mac
// (<net/if.h>, <net/if_var.h>), the layout golang.org/x/net/route also
// assumes (sizeofIfMsghdr2Darwin15 = 0xa0).
const (
	rtmIfinfo2        = 0x12 // RTM_IFINFO2
	rtaIFP            = 0x10 // RTA_IFP: a sockaddr_dl with the name follows
	ifm2Len           = 0xa0 // sizeof(struct if_msghdr2)
	ifm2OffAddrs      = 4
	ifm2OffFlags      = 8
	ifm2OffIndex      = 12
	ifm2OffData       = 32 // struct if_data64 ifm_data
	ifData64OffIBytes = 64 // u_int64_t ifi_ibytes
	ifData64OffOBytes = 72 // u_int64_t ifi_obytes
	sdlOffNlen        = 5
	sdlOffData        = 8
)

// ParseIfList2 walks the bytes of sysctl NET_RT_IFLIST2 (as
// route.FetchRIB returns them) and pulls each interface's name and
// byte counters out of its RTM_IFINFO2 message. Other message types
// (addresses) are skipped.
func ParseIfList2(b []byte) ([]IfCounters, error) {
	var out []IfCounters
	le := binary.LittleEndian
	for len(b) >= 4 {
		msglen := int(le.Uint16(b[0:2]))
		if msglen < 4 || msglen > len(b) {
			return out, errors.New("iflist2: bad message length")
		}
		msg := b[:msglen]
		b = b[msglen:]
		if msg[3] != rtmIfinfo2 || msglen < ifm2Len {
			continue
		}
		c := IfCounters{
			Index:  int(le.Uint16(msg[ifm2OffIndex : ifm2OffIndex+2])),
			Flags:  le.Uint32(msg[ifm2OffFlags : ifm2OffFlags+4]),
			IBytes: le.Uint64(msg[ifm2OffData+ifData64OffIBytes : ifm2OffData+ifData64OffIBytes+8]),
			OBytes: le.Uint64(msg[ifm2OffData+ifData64OffOBytes : ifm2OffData+ifData64OffOBytes+8]),
		}
		if le.Uint32(msg[ifm2OffAddrs:ifm2OffAddrs+4])&rtaIFP != 0 && len(msg) > ifm2Len+sdlOffData {
			sdl := msg[ifm2Len:]
			nlen := int(sdl[sdlOffNlen])
			if nlen != 0xff && len(sdl) >= sdlOffData+nlen {
				c.Name = string(sdl[sdlOffData : sdlOffData+nlen])
			}
		}
		if c.Name == "" {
			continue
		}
		out = append(out, c)
	}
	return out, nil
}

// KeepIface says whether an interface counts towards network traffic:
// not loopback, VPN tunnels, AirDrop/Sidecar links or bridges, whose
// bytes are already counted on the physical interface they ride on.
func KeepIface(name string) bool {
	if name == "" || name == "lo" {
		return false
	}
	for _, p := range []string{"lo0", "utun", "awdl", "llw", "bridge", "gif", "stf", "ap", "anpi", "docker", "veth", "virbr", "ifb"} {
		if strings.HasPrefix(name, p) {
			return false
		}
	}
	return true
}

// TopStream assembles the lines of a running `top -l 0` into samples. A
// sample starts at "Processes:" and is complete once maxProcs rows of the
// process table have arrived, or when the next header arrives (fewer
// processes than requested). The first sample after Reset is top's
// since-boot average and is dropped.
type TopStream struct {
	maxProcs int
	block    []string
	inProcs  bool
	rows     int
	seen     int
}

// NewTopStream returns a stream expecting maxProcs process rows per sample.
func NewTopStream(maxProcs int) *TopStream { return &TopStream{maxProcs: maxProcs} }

// Reset forgets the partial block and the discard state: call it when the
// child is (re)started.
func (t *TopStream) Reset() { t.block, t.inProcs, t.rows, t.seen = nil, false, 0, 0 }

// Feed takes one line and returns a sample when one has just completed.
func (t *TopStream) Feed(line string) (TopSample, bool) {
	if strings.HasPrefix(line, "Processes:") {
		s, ok := TopSample{}, false
		if len(t.block) > 0 {
			s, ok = t.flush()
		}
		t.block = append(t.block[:0], line)
		t.inProcs, t.rows = false, 0
		return s, ok
	}
	if t.block == nil {
		return TopSample{}, false // output before the first header
	}
	t.block = append(t.block, line)
	if !t.inProcs {
		trim := strings.TrimSpace(line)
		t.inProcs = strings.HasPrefix(trim, topProcHeader) && strings.Contains(trim, "COMMAND")
		return TopSample{}, false
	}
	if _, ok := parseTopProcRow(line); ok {
		t.rows++
		if t.rows >= t.maxProcs {
			return t.flush()
		}
	}
	return TopSample{}, false
}

// Samples reports how many complete samples Feed has seen since Reset,
// counting the dropped first one.
func (t *TopStream) Samples() int { return t.seen }

func (t *TopStream) flush() (TopSample, bool) {
	block := t.block
	t.block, t.inProcs, t.rows = nil, false, 0
	t.seen++
	if t.seen == 1 {
		return TopSample{}, false // since-boot averages
	}
	s, err := ParseTopSample(strings.Join(block, "\n") + "\n")
	if err != nil {
		return TopSample{}, false
	}
	return s, true
}

// DiskReadShare estimates what fraction of disk throughput was reads
// between two top samples, from the cumulative operation counts of their
// "Disks:" lines (iostat gives exact bytes but no read/write split). It is
// 0.5 when either sample lacks the line or nothing happened; the sampler
// uses DiskReadShareOK to keep the last known share in that case instead.
func DiskReadShare(prev, cur TopSample) float64 {
	if share, ok := DiskReadShareOK(prev, cur); ok {
		return share
	}
	return 0.5
}

// DiskReadShareOK is DiskReadShare with a second result that is false when
// the two samples say nothing about the split: one lacks the "Disks:"
// line, a counter went backwards, or no operation happened between them
// (which is also what two looks at the *same* sample give).
func DiskReadShareOK(prev, cur TopSample) (float64, bool) {
	if !prev.HasDisks || !cur.HasDisks || cur.DiskReadOps < prev.DiskReadOps || cur.DiskWriteOps < prev.DiskWriteOps {
		return 0, false
	}
	r := cur.DiskReadOps - prev.DiskReadOps
	w := cur.DiskWriteOps - prev.DiskWriteOps
	if r+w == 0 {
		return 0, false
	}
	return float64(r) / float64(r+w), true
}

// VMStatRow is one data row of a running `vm_stat N`: the page counts as
// they stand now (free, wired, anonymous, compressor) and the swap events
// of the last interval. The first row after the stream starts carries the
// events since boot instead, so SinceBoot marks it. Complete says the row
// had every column the memory picture needs (an unexpectedly old vm_stat
// lacks "anonymous").
type VMStatRow struct {
	Free, Wired, Anonymous, Compressor uint64 // pages, now
	SwapIns, SwapOuts                  uint64 // pages, this interval (since boot on the first row)
	SinceBoot                          bool
	Complete                           bool
}

// VMStatStream assembles the lines of `vm_stat N`, whose output is the
// "Mach Virtual Memory Statistics: (page size of 16384 bytes)" line, a
// header row of column names (repeated now and then), and one data row per
// interval. Columns are found by name, so their order does not matter;
// counts over seven digits come as "12345K" / "12M" (thousands, millions).
//
//	Mach Virtual Memory Statistics: (page size of 16384 bytes)
//	    free   active   specul inactive throttle    wired  prgable   faults     copy    0fill reactive   purged file-backed anonymous cmprssed cmprssor  dcomprs   comprs  pageins  pageout  swapins swapouts
//	   22345   545231    12345   432100        0   156789    23456 12345678   123456  9876543    12345   123456      345678    654321   123456    78901   234567   345678   123456    12345        0        0
type VMStatStream struct {
	PageSize uint64 // from the first line; 0 until it has been seen
	cols     map[string]int
	rows     int
}

// Reset forgets the header and the row count: call it when the child is
// (re)started, since its first row is since boot again.
func (st *VMStatStream) Reset() { *st = VMStatStream{} }

// Feed takes one line and returns a row when the line was a data row with
// a known header.
func (st *VMStatStream) Feed(line string) (VMStatRow, bool) {
	trim := strings.TrimSpace(line)
	if trim == "" {
		return VMStatRow{}, false
	}
	if strings.HasPrefix(trim, vmStatHeader) {
		rest := strings.TrimPrefix(trim, vmStatHeader)
		if i := strings.IndexAny(rest, " )"); i >= 0 {
			rest = rest[:i]
		}
		if n, err := strconv.ParseUint(rest, 10, 64); err == nil {
			st.PageSize = n
		}
		return VMStatRow{}, false
	}
	f := strings.Fields(trim)
	if _, err := parseVMStatCount(f[0]); err != nil {
		// A header row: remember where each column is.
		st.cols = make(map[string]int, len(f))
		for i, name := range f {
			st.cols[name] = i
		}
		return VMStatRow{}, false
	}
	if len(st.cols) == 0 || len(f) < len(st.cols) {
		return VMStatRow{}, false
	}
	get := func(name string) (uint64, bool) {
		i, ok := st.cols[name]
		if !ok || i >= len(f) {
			return 0, false
		}
		v, err := parseVMStatCount(f[i])
		return v, err == nil
	}
	var row VMStatRow
	var ok [4]bool
	row.Free, ok[0] = get("free")
	row.Wired, ok[1] = get("wired")
	row.Anonymous, ok[2] = get("anonymous")
	row.Compressor, ok[3] = get("cmprssor")
	row.SwapIns, _ = get("swapins")
	row.SwapOuts, _ = get("swapouts")
	row.Complete = ok[0] && ok[1] && ok[2] && ok[3]
	st.rows++
	row.SinceBoot = st.rows == 1
	return row, true
}

// parseVMStatCount parses a vm_stat figure: digits, or digits with the K
// (thousands) or M (millions) suffix vm_stat uses when a count is too wide
// for its column.
func parseVMStatCount(s string) (uint64, error) {
	mult := uint64(1)
	switch {
	case strings.HasSuffix(s, "K"):
		mult, s = 1000, s[:len(s)-1]
	case strings.HasSuffix(s, "M"):
		mult, s = 1000000, s[:len(s)-1]
	}
	n, err := strconv.ParseUint(s, 10, 64)
	if err != nil {
		return 0, err
	}
	return n * mult, nil
}
