//go:build darwin

package sys

import (
	"context"
	"log"
	"os/exec"
	"strconv"
	"sync"
	"syscall"
	"time"

	"golang.org/x/net/route"
	"golang.org/x/sys/unix"
)

// darwinLive reads a Mac without cgo or sudo: one long-running `top` for
// CPU and the process table (and the disk read/write split); one
// long-running `vm_stat` for memory and swap, the same figures the
// /api/status memory card takes from vm_stat, so both agree; one
// long-running `iostat` for disk throughput; the routing table
// (NET_RT_IFLIST2) for network bytes; `pmset`/`ioreg` every 30 s for
// the battery; `networksetup -listallhardwareports` every 5 minutes,
// in the background, for the interfaces' friendly names; and (v0.6)
// `ioreg -c IOAccelerator` every tick for GPU usage, which rests a minute
// after a failure. Each source fails on its own: a dead child is
// restarted after 5 s and the others carry on.
type darwinLive struct {
	mu       sync.Mutex
	interval time.Duration
	stop     chan struct{}
	done     chan struct{}
	top      *lineChild
	vmstat   *lineChild
	iostat   *lineChild

	// hooks so tests on a Mac could stub them
	fetchRIB func() ([]byte, error)
	runCmd   func(path string, args ...string) ([]byte, error)
	ifAddrs  func() map[string]string // interface → first IPv4

	ports *portLabels // friendly interface names, read off the sampling path
	gpu   *gpuReader  // GPU usage, read on the sampling path (bounded by gpuTimeout)

	latest latestBox

	// state fed by the children (guarded by st). The children and the
	// sampling loop tick on their own clocks, so each reading carries a
	// sequence number: the loop tells a fresh sample from one it has
	// already used (a rate or a delta must never be taken twice from the
	// same reading).
	st        sync.Mutex
	topStream *TopStream
	topSample TopSample
	topOK     bool
	topSeq    int
	vmStream  VMStatStream
	vmRow     VMStatRow
	vmOK      bool
	iostatSt  IostatState
	iostatN   int // data rows seen since the child started; the first is since-boot
	diskBps   map[string]uint64
	diskOK    bool
	diskSeq   int
}

func platformLiveSource() LiveSource {
	return &darwinLive{
		topStream: NewTopStream(MaxProcs),
		fetchRIB: func() ([]byte, error) {
			return route.FetchRIB(syscall.AF_UNSPEC, route.RIBType(syscall.NET_RT_IFLIST2), 0)
		},
		runCmd: func(path string, args ...string) ([]byte, error) {
			return exec.Command(path, args...).Output()
		},
		ifAddrs: ifaceAddrs,
		ports:   newPortLabels(runNetworksetup),
		gpu:     newGPUReader(runIoregGPU),
	}
}

// runIoregGPU lists the graphics accelerators with their performance
// statistics. The context's end (gpuTimeout, Stop) kills it.
func runIoregGPU(ctx context.Context) (string, error) {
	cmd := exec.CommandContext(ctx, "/usr/sbin/ioreg", "-r", "-d", "1", "-w", "0", "-c", "IOAccelerator")
	cmd.WaitDelay = time.Second // do not wait on a pipe a stray grandchild holds
	out, err := cmd.Output()
	return string(out), err
}

// runNetworksetup lists the hardware ports ("Hardware Port: Wi-Fi /
// Device: en0"). The context's end kills it.
func runNetworksetup(ctx context.Context) (string, error) {
	cmd := exec.CommandContext(ctx, "/usr/sbin/networksetup", "-listallhardwareports")
	cmd.WaitDelay = time.Second // do not wait on a pipe a stray grandchild holds
	out, err := cmd.Output()
	return string(out), err
}

// Start launches the children and the sampling loop.
func (d *darwinLive) Start(interval time.Duration) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.stop != nil {
		return
	}
	interval = clampInterval(interval)
	d.interval = interval
	d.latest.clear()
	d.st.Lock()
	d.topOK, d.vmOK, d.diskOK = false, false, false // nothing from a previous run is current
	d.st.Unlock()
	secs := strconv.Itoa(int(interval / time.Second))

	// -F skips the shared-library statistics (a pass over every mapping
	// each sample, which nothing here reads); -R, the default, keeps top
	// from walking every memory region too.
	d.top = &lineChild{
		path:    "/usr/bin/top",
		args:    []string{"-l", "0", "-s", secs, "-n", strconv.Itoa(MaxProcs), "-o", "cpu", "-F", "-stats", "pid,command,cpu,mem"},
		onLine:  d.topLine,
		onStart: d.topReset,
	}
	d.vmstat = &lineChild{
		path:    "/usr/bin/vm_stat",
		args:    []string{secs},
		onLine:  d.vmLine,
		onStart: d.vmReset,
	}
	d.iostat = &lineChild{
		path:    "/usr/sbin/iostat",
		args:    []string{"-d", "-n", "8", "-w", secs},
		onLine:  d.iostatLine,
		onStart: d.iostatReset,
	}
	d.top.Start()
	d.vmstat.Start()
	d.iostat.Start()
	d.ports.Labels() // start reading the names now, so the first sample has them
	d.gpu.Start()

	d.stop = make(chan struct{})
	d.done = make(chan struct{})
	go d.loop(d.stop, d.done, interval)
}

// Stop kills top, vm_stat, iostat and a running networksetup or ioreg,
// ends the loop and waits for all of it.
func (d *darwinLive) Stop() {
	d.mu.Lock()
	stop, done, top, vmstat, iostat := d.stop, d.done, d.top, d.vmstat, d.iostat
	d.stop, d.done, d.top, d.vmstat, d.iostat = nil, nil, nil, nil, nil
	d.mu.Unlock()
	if stop == nil {
		return
	}
	close(stop)
	d.gpu.Stop() // before waiting for the loop: it may be waiting on ioreg
	<-done
	top.Stop()
	vmstat.Stop()
	iostat.Stop()
	d.ports.Stop()
}

func (d *darwinLive) Latest() (Live, bool) { return d.latest.get() }

// --- top stream -----------------------------------------------------------

func (d *darwinLive) topReset() {
	d.st.Lock()
	d.topStream.Reset()
	d.st.Unlock()
}

// topLine feeds the stream; a completed sample (never the first, which is
// top's since-boot average) becomes the latest top reading.
func (d *darwinLive) topLine(line string) {
	d.st.Lock()
	defer d.st.Unlock()
	if s, ok := d.topStream.Feed(line); ok {
		d.topSample, d.topOK = s, true
		d.topSeq++
	}
}

// --- vm_stat stream -------------------------------------------------------

func (d *darwinLive) vmReset() {
	d.st.Lock()
	d.vmStream.Reset()
	d.st.Unlock()
}

// vmLine feeds the stream; every data row (the first one too: its page
// counts are current, only its swap figures are since boot) becomes the
// latest memory reading.
func (d *darwinLive) vmLine(line string) {
	d.st.Lock()
	defer d.st.Unlock()
	if row, ok := d.vmStream.Feed(line); ok {
		d.vmRow, d.vmOK = row, true
	}
}

// --- iostat stream --------------------------------------------------------

func (d *darwinLive) iostatReset() {
	d.st.Lock()
	d.iostatSt, d.iostatN = IostatState{}, 0
	d.st.Unlock()
}

func (d *darwinLive) iostatLine(line string) {
	d.st.Lock()
	defer d.st.Unlock()
	row, ok := d.iostatSt.ParseIostatLine(line)
	if !ok {
		return
	}
	d.iostatN++
	if d.iostatN == 1 {
		return // averages since boot
	}
	m := make(map[string]uint64, len(row.Disks))
	for i, name := range row.Disks {
		m[name] = row.Bps[i]
	}
	d.diskBps, d.diskOK = m, true
	d.diskSeq++
}

// --- sampling loop --------------------------------------------------------

type netCounters struct {
	at    time.Time
	bytes map[string][2]uint64 // name → in, out
}

func (d *darwinLive) loop(stop, done chan struct{}, interval time.Duration) {
	defer close(done)
	const batteryRefresh = 30 * time.Second
	var (
		totalDown, totalUp uint64
		battery            *Battery
		batteryAt          time.Time
		lastNet            LiveNetwork // served again when the counters could not be read
		prevTop            TopSample   // the last *distinct* top sample
		prevTopOK          bool
		seenTopSeq         int
		readShare          = 0.5 // reads' share of disk throughput, from the last two distinct top samples
		lastDisk           LiveDiskIO
		seenDiskSeq        int
	)
	memTotal, _ := unix.SysctlUint64("hw.memsize")
	pageSize, _ := unix.SysctlUint64("hw.pagesize")
	cores, _ := unix.SysctlUint32("hw.ncpu")
	prevNet, _ := d.readNet()
	tick := time.NewTicker(interval)
	defer tick.Stop()
	for {
		select {
		case <-stop:
			return
		case <-tick.C:
		}
		now := time.Now()
		l := Live{At: now}

		// CPU, processes, disk op counts from top; memory and swap from
		// vm_stat; throughput from iostat.
		d.st.Lock()
		top, topOK, topSeq := d.topSample, d.topOK, d.topSeq
		vm, vmOK, vmPageSize := d.vmRow, d.vmOK, d.vmStream.PageSize
		disks, diskOK, diskSeq := d.diskBps, d.diskOK, d.diskSeq
		d.st.Unlock()

		l.CPU.Cores = int(cores)
		if raw, err := unix.SysctlRaw("vm.loadavg"); err == nil {
			l.CPU.Load1, _, _, _ = ParseLoadavgRaw(raw)
		}
		if topOK && top.HasCPU {
			l.CPU.User, l.CPU.Sys, l.CPU.Idle = top.CPUUser, top.CPUSys, top.CPUIdle
			l.CPU.Pct = top.CPUUser + top.CPUSys
		}

		l.Memory.Total = memTotal
		l.Memory.Pressure = PressureNormal
		if p, err := darwinPressure(); err == nil {
			l.Memory.Pressure = p
		}
		ps := pageSize
		if ps == 0 {
			ps = vmPageSize
		}
		switch {
		case vmOK && vm.Complete && ps > 0:
			// Activity Monitor's "Memory Used" = wired + app (anonymous) +
			// compressor, as sampler_darwin computes it from the same tool.
			l.Memory.Wired, l.Memory.App, l.Memory.Compressed = vm.Wired*ps, vm.Anonymous*ps, vm.Compressor*ps
			l.Memory.Used = l.Memory.Wired + l.Memory.App + l.Memory.Compressed
			l.Memory.Free = vm.Free * ps
			if l.Memory.Total >= l.Memory.Used {
				l.Memory.Free = l.Memory.Total - l.Memory.Used
			}
			l.Memory.Pct = Pct(l.Memory.Used, l.Memory.Total)
			if !vm.SinceBoot {
				l.Memory.SwapIn, l.Memory.SwapOut = vm.SwapIns*ps, vm.SwapOuts*ps
			}
		case topOK && top.HasMem:
			// vm_stat is not running (yet): top's PhysMem line, whose "used"
			// also counts the file cache, is the approximate fallback.
			l.Memory.Used, l.Memory.Wired, l.Memory.Compressed = top.MemUsed, top.MemWired, top.MemCompressor
			if l.Memory.Used >= l.Memory.Wired+l.Memory.Compressed {
				l.Memory.App = l.Memory.Used - l.Memory.Wired - l.Memory.Compressed
			}
			l.Memory.Free = top.MemUnused
			if l.Memory.Total >= l.Memory.Used {
				l.Memory.Free = l.Memory.Total - l.Memory.Used
			}
			l.Memory.Pct = Pct(l.Memory.Used, l.Memory.Total)
			if top.HasVM {
				l.Memory.SwapIn, l.Memory.SwapOut = top.SwapInsNow*ps, top.SwapOutsNow*ps
			}
		}
		if topOK {
			l.Processes = top.Procs
		}

		// Network: delta of the kernel's counters over the measured elapsed
		// time. When the table could not be read this tick, the last rates
		// are served again and the previous counters kept, so the next tick
		// still has something to take a delta from.
		if cur, ok := d.readNet(); ok {
			elapsed := cur.at.Sub(prevNet.at)
			for name, c := range cur.bytes {
				p, ok := prevNet.bytes[name]
				if !ok {
					continue // new interface: no rate yet
				}
				in := rate(p[0], c[0], elapsed)
				out := rate(p[1], c[1], elapsed)
				l.Network.Ifaces = append(l.Network.Ifaces, Iface{Name: name, Down: in, Up: out})
				l.Network.Down += in
				l.Network.Up += out
				if c[0] >= p[0] {
					totalDown += c[0] - p[0]
				}
				if c[1] >= p[1] {
					totalUp += c[1] - p[1]
				}
			}
			sortIfaces(l.Network.Ifaces)
			describeIfaces(l.Network.Ifaces, d.ports.Labels(), d.ifAddrs())
			l.Network.TotalDown, l.Network.TotalUp = totalDown, totalUp
			prevNet = cur
			lastNet = l.Network
		} else {
			l.Network = lastNet
		}

		// Disk: iostat gives exact per-disk throughput but not the
		// read/write split; top's cumulative operation counts give the
		// split ratio. top, iostat and this loop tick on their own clocks,
		// so the ratio is taken only from two distinct top samples (the
		// same sample twice says nothing and would read as 50/50) and the
		// rates are rebuilt only from a new iostat row (the last ones are
		// served again until it comes).
		if topOK && topSeq != seenTopSeq {
			if prevTopOK {
				if share, ok := DiskReadShareOK(prevTop, top); ok {
					readShare = share
				}
			}
			prevTop, prevTopOK, seenTopSeq = top, true, topSeq
		}
		if diskOK && diskSeq != seenDiskSeq {
			seenDiskSeq = diskSeq
			var io LiveDiskIO
			for _, name := range sortedKeys(disks) {
				bps := disks[name]
				rd := uint64(float64(bps) * readShare)
				dr := DiskRate{Name: name, Read: rd, Write: bps - rd}
				io.Disks = append(io.Disks, dr)
				io.Read += dr.Read
				io.Write += dr.Write
			}
			lastDisk = io
		}
		if diskOK {
			l.DiskIO = lastDisk
		}

		// Battery every 30 s.
		if batteryAt.IsZero() || now.Sub(batteryAt) >= batteryRefresh {
			battery = d.readBattery()
			batteryAt = now
		}
		l.Battery = battery

		// GPU every tick: ioreg -c IOAccelerator takes a few tens of
		// milliseconds; nil (null) while it fails or lists no GPU.
		l.GPU = d.gpu.Read(now)

		// Stop may have landed while this tick waited on ioreg: the read
		// came back empty because of it, not because the GPU went away,
		// so the sample is not published (the server would serve it as
		// the stand-in until the restarted source has one).
		select {
		case <-stop:
			return
		default:
		}
		d.latest.set(l)
	}
}

// readNet reads the kernel's per-interface byte counters, keeping the
// interfaces that carry real traffic. The second result is false when the
// table could not be read at all (the counters are then empty).
func (d *darwinLive) readNet() (netCounters, bool) {
	out := netCounters{at: time.Now(), bytes: map[string][2]uint64{}}
	b, err := d.fetchRIB()
	if err != nil {
		return out, false
	}
	ifs, err := ParseIfList2(b)
	if err != nil && len(ifs) == 0 {
		return out, false
	}
	for _, c := range ifs {
		if !KeepIface(c.Name) {
			continue
		}
		out.bytes[c.Name] = [2]uint64{c.IBytes, c.OBytes}
	}
	return out, true
}

// readBattery runs pmset and ioreg; nil when the Mac has no battery.
func (d *darwinLive) readBattery() *Battery {
	raw, err := d.runCmd("/usr/bin/pmset", "-g", "batt")
	if err != nil {
		log.Printf("live: pmset: %v", err)
		return nil
	}
	b := ParsePmsetBatt(string(raw))
	if b == nil {
		return nil
	}
	if raw, err := d.runCmd("/usr/sbin/ioreg", "-rn", "AppleSmartBattery"); err == nil {
		if ib, err := ParseIoregBattery(string(raw)); err == nil {
			b.Cycles = ib.CycleCount
			b.Health = ib.Health()
		}
	}
	return b
}
