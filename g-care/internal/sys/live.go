package sys

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"os/exec"
	"sort"
	"sync"
	"syscall"
	"time"
)

// This file holds the live monitor's OS-independent parts: the Live
// sample the /api/live endpoint serves, the LiveSource every platform
// implements, the fixed-size History ring the server keeps, and the
// supervisor for the long-running children (top, iostat) macOS needs.

// Live is one reading of what the machine is doing right now. Bytes and
// bytes per second are integers; a field a source could not fill keeps
// its zero value and the rest of the sample is still valid.
type Live struct {
	At        time.Time   `json:"at"`
	CPU       LiveCPU     `json:"cpu"`
	Memory    LiveMemory  `json:"memory"`
	Network   LiveNetwork `json:"network"`
	DiskIO    LiveDiskIO  `json:"diskIO"`
	Battery   *Battery    `json:"battery"` // nil when the machine has no battery
	GPU       []GPU       `json:"gpu"`     // v0.6; nil (null) when no GPU could be read
	Processes []Proc      `json:"processes"`
}

// LiveCPU is the total CPU usage over the last interval, in percent.
type LiveCPU struct {
	Pct   float64 `json:"pct"` // user + sys
	User  float64 `json:"user"`
	Sys   float64 `json:"sys"`
	Idle  float64 `json:"idle"`
	Cores int     `json:"cores"`
	Load1 float64 `json:"load1"`
}

// LiveMemory is the memory picture in bytes. Used = Wired + App +
// Compressed, as Activity Monitor's "Memory Used" counts it (and as the
// /api/status memory card does). SwapIn/SwapOut are the bytes swapped
// during the last interval, not since boot.
type LiveMemory struct {
	Total      uint64 `json:"total"`
	Used       uint64 `json:"used"`
	App        uint64 `json:"app"`
	Wired      uint64 `json:"wired"`
	Compressed uint64 `json:"compressed"`
	Free       uint64 `json:"free"`
	Pct        int    `json:"pct"`
	Pressure   string `json:"pressure"` // "normal" | "warn" | "critical"
	SwapIn     uint64 `json:"swapIn"`
	SwapOut    uint64 `json:"swapOut"`
}

// LiveNetwork is the traffic over the last interval in bytes per second,
// plus the bytes moved since the sampler started.
type LiveNetwork struct {
	Down      uint64  `json:"down"`
	Up        uint64  `json:"up"`
	TotalDown uint64  `json:"totalDown"`
	TotalUp   uint64  `json:"totalUp"`
	Ifaces    []Iface `json:"ifaces"`
}

// Iface is one network interface's rate in bytes per second. Label is
// its friendly name (v0.5: "Wi-Fi", "Thunderbolt Bridge" on a Mac; the
// device name when there is none) and Addr its first IPv4 address, ""
// when it has none.
type Iface struct {
	Name  string `json:"name"`
	Label string `json:"label"`
	Addr  string `json:"addr"`
	Down  uint64 `json:"down"`
	Up    uint64 `json:"up"`
}

// LiveDiskIO is disk throughput over the last interval in bytes per second.
type LiveDiskIO struct {
	Read  uint64     `json:"read"`
	Write uint64     `json:"write"`
	Disks []DiskRate `json:"disks"`
}

// DiskRate is one physical disk's throughput in bytes per second.
type DiskRate struct {
	Name  string `json:"name"`
	Read  uint64 `json:"read"`
	Write uint64 `json:"write"`
}

// Battery is the state of the built-in battery. Times are minutes and 0
// when unknown or not applicable; Health is the current maximum capacity
// as a percentage of the design capacity (0 when unknown).
type Battery struct {
	Pct            int    `json:"pct"`
	Charging       bool   `json:"charging"`
	Plugged        bool   `json:"plugged"`
	TimeToEmptyMin int    `json:"timeToEmptyMin"`
	TimeToFullMin  int    `json:"timeToFullMin"`
	Cycles         int    `json:"cycles"`
	Health         int    `json:"health"`
	State          string `json:"state"` // "discharging" | "charging" | "charged" | "ac" | "finishing"
}

// Battery states, as pmset words them.
const (
	BatteryDischarging = "discharging"
	BatteryCharging    = "charging"
	BatteryCharged     = "charged"
	BatteryAC          = "ac"        // "AC attached; not charging"
	BatteryFinishing   = "finishing" // "finishing charge"
)

// Proc is one of the top processes by CPU. CPU is percent of one core
// (100 = one core busy), Mem is resident bytes.
type Proc struct {
	PID  int     `json:"pid"`
	Name string  `json:"name"`
	CPU  float64 `json:"cpu"`
	Mem  uint64  `json:"mem"`
}

// MaxProcs is how many processes a Live sample lists.
const MaxProcs = 12

// LiveSource produces Live samples in the background. Start begins
// sampling every interval; Latest returns the most recent complete
// sample, or false until the first one exists; Stop ends sampling and
// kills every child the source started, then returns. A stopped source
// may be started again.
type LiveSource interface {
	Start(interval time.Duration)
	Stop()
	Latest() (Live, bool)
}

// NewLiveSource returns the live source for the platform this binary
// runs on.
func NewLiveSource() LiveSource { return platformLiveSource() }

// LiveInterval bounds for Start: the settings key liveSec is 1–10 s.
const (
	MinLiveInterval     = time.Second
	MaxLiveInterval     = 10 * time.Second
	DefaultLiveInterval = 2 * time.Second
)

// clampInterval keeps a requested interval inside the supported range.
func clampInterval(d time.Duration) time.Duration {
	if d < MinLiveInterval {
		return MinLiveInterval
	}
	if d > MaxLiveInterval {
		return MaxLiveInterval
	}
	return d
}

// latestBox is the thread-safe "most recent sample" both platforms share.
type latestBox struct {
	mu   sync.Mutex
	live Live
	ok   bool
}

func (b *latestBox) set(l Live) {
	b.mu.Lock()
	b.live, b.ok = l, true
	b.mu.Unlock()
}

func (b *latestBox) get() (Live, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.live, b.ok
}

func (b *latestBox) clear() {
	b.mu.Lock()
	b.live, b.ok = Live{}, false
	b.mu.Unlock()
}

// HistoryPoints is how many samples History keeps per series: 150 points
// at the default 2-s interval are the last five minutes.
const HistoryPoints = 150

// HistorySeries is the number of series History keeps.
const HistorySeries = 13

// Series indexes into the History ring, in the order HistorySnapshot
// lists them.
const (
	seriesCPU = iota
	seriesCPUUser
	seriesCPUSys
	seriesMemory
	seriesMemApp
	seriesMemWired
	seriesMemCompressed
	seriesDown
	seriesUp
	seriesRead
	seriesWrite
	seriesBattery
	seriesGPU
)

// History is a fixed-size ring of the last HistoryPoints samples of
// thirteen series: CPU % (total, user, system), memory % (used, app,
// wired, compressed — the last three as a percentage of the total, one
// decimal), network down/up and disk read/write (bytes/s), the battery
// level in percent (0 on a machine without one) and the GPU utilisation
// in percent (the busiest GPU's; 0 without one). It is safe for concurrent use:
// the sampler loop appends while the HTTP handler snapshots.
type History struct {
	mu    sync.Mutex
	ring  [HistorySeries][HistoryPoints]float32
	next  int // index the next Append writes
	count int // points stored, ≤ HistoryPoints
}

// HistorySnapshot is the history in the shape /api/live serves, every
// series oldest first and all the same length. The first six keys are
// the v0.2 ones, unchanged; v0.4 added the next six and v0.6 gpu.
type HistorySnapshot struct {
	CPU           []float32 `json:"cpu"`
	Memory        []float32 `json:"memory"`
	Down          []float32 `json:"down"`
	Up            []float32 `json:"up"`
	Read          []float32 `json:"read"`
	Write         []float32 `json:"write"`
	CPUUser       []float32 `json:"cpuUser"`
	CPUSys        []float32 `json:"cpuSys"`
	MemApp        []float32 `json:"memApp"`
	MemWired      []float32 `json:"memWired"`
	MemCompressed []float32 `json:"memCompressed"`
	Battery       []float32 `json:"battery"`
	GPU           []float32 `json:"gpu"`
}

// Append records one sample's thirteen values.
func (h *History) Append(l Live) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.ring[seriesCPU][h.next] = float32(l.CPU.Pct)
	h.ring[seriesCPUUser][h.next] = float32(l.CPU.User)
	h.ring[seriesCPUSys][h.next] = float32(l.CPU.Sys)
	h.ring[seriesMemory][h.next] = float32(l.Memory.Pct)
	h.ring[seriesMemApp][h.next] = pctOf(l.Memory.App, l.Memory.Total)
	h.ring[seriesMemWired][h.next] = pctOf(l.Memory.Wired, l.Memory.Total)
	h.ring[seriesMemCompressed][h.next] = pctOf(l.Memory.Compressed, l.Memory.Total)
	h.ring[seriesDown][h.next] = float32(l.Network.Down)
	h.ring[seriesUp][h.next] = float32(l.Network.Up)
	h.ring[seriesRead][h.next] = float32(l.DiskIO.Read)
	h.ring[seriesWrite][h.next] = float32(l.DiskIO.Write)
	var bat float32
	if l.Battery != nil {
		bat = float32(l.Battery.Pct)
	}
	h.ring[seriesBattery][h.next] = bat
	h.ring[seriesGPU][h.next] = float32(maxGPUPct(l.GPU))
	h.next = (h.next + 1) % HistoryPoints
	if h.count < HistoryPoints {
		h.count++
	}
}

// maxGPUPct is the busiest GPU's utilisation, 0 without a GPU (a Mac with
// an integrated and a discrete GPU is as busy as the busier of the two).
func maxGPUPct(gpus []GPU) float64 {
	m := 0.0
	for _, g := range gpus {
		m = math.Max(m, g.Pct)
	}
	return m
}

// pctOf is part as a percentage of total, rounded to one decimal; 0 when
// the total is unknown.
func pctOf(part, total uint64) float32 {
	if total == 0 {
		return 0
	}
	return float32(math.Round(float64(part)/float64(total)*1000) / 10)
}

// Len is the number of points stored so far.
func (h *History) Len() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.count
}

// Snapshot copies every series out, oldest point first.
func (h *History) Snapshot() HistorySnapshot {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out [HistorySeries][]float32
	start := (h.next - h.count + HistoryPoints) % HistoryPoints
	for s := range out {
		out[s] = make([]float32, h.count)
		for i := 0; i < h.count; i++ {
			out[s][i] = h.ring[s][(start+i)%HistoryPoints]
		}
	}
	return HistorySnapshot{
		CPU: out[seriesCPU], Memory: out[seriesMemory],
		Down: out[seriesDown], Up: out[seriesUp], Read: out[seriesRead], Write: out[seriesWrite],
		CPUUser: out[seriesCPUUser], CPUSys: out[seriesCPUSys],
		MemApp: out[seriesMemApp], MemWired: out[seriesMemWired], MemCompressed: out[seriesMemCompressed],
		Battery: out[seriesBattery], GPU: out[seriesGPU],
	}
}

// Reset forgets every point (used when the interval changes, since the
// time axis would otherwise mix two scales).
func (h *History) Reset() {
	h.mu.Lock()
	h.next, h.count = 0, 0
	h.mu.Unlock()
}

// rate turns a counter delta over an elapsed time into units per second.
// A counter that went backwards (reset, reboot of a device) counts as 0.
func rate(prev, cur uint64, elapsed time.Duration) uint64 {
	if cur < prev || elapsed <= 0 {
		return 0
	}
	return uint64(float64(cur-prev) / elapsed.Seconds())
}

// childRestartDelay is how long after a long-running child exits it is
// started again the first time; a child that keeps dying is retried less
// often, up to childRestartMaxFactor times that (5 s → 60 s).
const (
	childRestartDelay     = 5 * time.Second
	childRestartMaxFactor = 12
	childRestartLogEvery  = 12 // after the first failure, log every nth
)

// lineChild supervises one long-running command whose stdout is read
// line by line. The child runs in its own process group with stdin on
// /dev/null; Stop kills the whole group and waits for the reader to
// finish, so nothing is left behind. When the child exits on its own it
// is started again after restartAfter, doubling up to 12× that while it
// keeps failing (a missing binary or an unsupported flag must not fill
// the log: the first failure is logged, then every 12th).
type lineChild struct {
	path         string
	args         []string
	restartAfter time.Duration
	onLine       func(string)
	onStart      func() // called before each (re)start, so a parser can forget partial state

	mu   sync.Mutex
	stop chan struct{}
	done chan struct{}
}

// restartDelay is the wait before the next start after `fails`
// consecutive short runs (fails ≥ 1): base, 2×, 4× … capped at
// childRestartMaxFactor × base.
func restartDelay(base time.Duration, fails int) time.Duration {
	d := base
	for i := 1; i < fails && d < base*childRestartMaxFactor; i++ {
		d *= 2
	}
	if d > base*childRestartMaxFactor {
		d = base * childRestartMaxFactor
	}
	return d
}

// Start begins supervising. It returns at once.
func (c *lineChild) Start() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.stop != nil {
		return
	}
	if c.restartAfter <= 0 {
		c.restartAfter = childRestartDelay
	}
	c.stop = make(chan struct{})
	c.done = make(chan struct{})
	go c.run(c.stop, c.done)
}

// Stop kills the child and waits for the supervisor goroutine to end.
func (c *lineChild) Stop() {
	c.mu.Lock()
	stop, done := c.stop, c.done
	c.stop, c.done = nil, nil
	c.mu.Unlock()
	if stop == nil {
		return
	}
	close(stop)
	<-done
}

func (c *lineChild) run(stop, done chan struct{}) {
	defer close(done)
	fails := 0 // consecutive runs that ended quickly
	for {
		select {
		case <-stop:
			return
		default:
		}
		if c.onStart != nil {
			c.onStart()
		}
		started := time.Now()
		err := c.runOnce(stop)
		select {
		case <-stop:
			return // killed on purpose
		default:
		}
		// A run that lasted as long as the longest back-off was doing its
		// job: its exit is news again and the back-off starts over.
		if time.Since(started) >= c.restartAfter*childRestartMaxFactor {
			fails = 0
		}
		fails++
		delay := restartDelay(c.restartAfter, fails)
		if fails == 1 || fails%childRestartLogEvery == 0 {
			if err != nil {
				log.Printf("live: %s: %v; restarting in %s (exit %d)", c.path, err, delay, fails)
			} else {
				log.Printf("live: %s exited; restarting in %s (exit %d)", c.path, delay, fails)
			}
		}
		select {
		case <-stop:
			return
		case <-time.After(delay):
		}
	}
}

// runOnce starts the child, feeds its lines to onLine and returns when it
// has exited, whether on its own or because stop was closed.
func (c *lineChild) runOnce(stop chan struct{}) error {
	cmd := exec.Command(c.path, c.args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Stdin = nil // /dev/null: the child must never wait on us
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	exited := make(chan struct{})
	go func() {
		select {
		case <-stop:
			killGroup(cmd)
		case <-exited:
		}
	}()
	sc := bufio.NewScanner(out)
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	for sc.Scan() {
		c.onLine(sc.Text())
	}
	// The scanner stops on EOF (the child is gone or going) or on an
	// error such as a line over 1 MB. After an error the child is still
	// running and would otherwise be waited on for as long as it lives, its
	// last reading frozen: kill it so the restart path takes over.
	scanErr := sc.Err()
	if scanErr != nil {
		killGroup(cmd)
	}
	err = cmd.Wait()
	close(exited)
	if scanErr != nil {
		return fmt.Errorf("reading output: %w", scanErr)
	}
	return err
}

// sortIfaces orders interfaces by name so the JSON is stable between polls.
func sortIfaces(ifs []Iface) {
	sort.Slice(ifs, func(i, j int) bool { return ifs[i].Name < ifs[j].Name })
}

// sortedKeys returns a map's keys in order.
func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// killGroup kills the child's process group (and the child itself, in
// case Setpgid did not take). Errors are ignored: the process may already
// be gone.
func killGroup(cmd *exec.Cmd) {
	if cmd.Process == nil {
		return
	}
	_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	_ = cmd.Process.Kill()
}

// probeLive starts the platform source, waits two intervals and prints
// the sample as JSON, for `gcare-engine -probe`.
func probeLive(w io.Writer) error {
	const interval = time.Second
	src := NewLiveSource()
	src.Start(interval)
	defer src.Stop()
	time.Sleep(2*interval + 300*time.Millisecond)
	l, ok := src.Latest()
	for i := 0; !ok && i < 20; i++ { // give a slow child a little longer
		time.Sleep(100 * time.Millisecond)
		l, ok = src.Latest()
	}
	if !ok {
		return fmt.Errorf("live: no sample after %s", 2*interval)
	}
	b, err := json.MarshalIndent(l, "", "  ")
	if err != nil {
		return err
	}
	fmt.Fprintf(w, "live sample (interval %s, after 2 intervals):\n%s\n", interval, b)
	return nil
}
