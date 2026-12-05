package sys

import (
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
)

// Thresholds says when the monitor raises alerts.
type Thresholds struct {
	DiskWarn     int  `json:"diskWarn"`     // percent used; 0 disables
	DiskBad      int  `json:"diskBad"`      // percent used; 0 disables
	MemoryAlerts bool `json:"memoryAlerts"` // alert on memory pressure warn/critical
	WatchNetwork bool `json:"watchNetwork"` // apply the disk thresholds to mounted network volumes too
}

// DefaultThresholds are the shipped settings.
var DefaultThresholds = Thresholds{DiskWarn: 80, DiskBad: 90, MemoryAlerts: true, WatchNetwork: true}

// Hysteresis is how far below a threshold a reading must fall before the
// alert it raised is cleared, in percentage points.
const Hysteresis = 3

// Alert levels. LevelOff is never an alert's level: it is the dashboard
// level of a network volume that is not connected.
const (
	LevelOK   = "ok"
	LevelWarn = "warn"
	LevelBad  = "bad"
	LevelOff  = "off"
)

// Alert kinds.
const (
	AlertDisk   = "disk"
	AlertMemory = "memory"
)

// Alert is one active condition. A new ID is minted at every crossing, so
// the desktop app can notify exactly once per ID. Text is the English
// wording; Kind, Name, Pct and Apps let a client word it in its own
// language.
type Alert struct {
	ID    string    `json:"id"`
	Level string    `json:"level"` // "warn" | "bad"
	Text  string    `json:"text"`
	Kind  string    `json:"kind"` // "disk" | "memory"
	Name  string    `json:"name"` // the disk's name; "" for memory
	Pct   int       `json:"pct"`  // percent of the disk used; 0 for memory
	Since time.Time `json:"since"`
	// Apps are the apps using the most memory when a memory alert was
	// raised (at most AlertApps, largest first); left out of disk alerts
	// and when no apps could be read.
	Apps []AlertApp `json:"apps,omitempty"`
}

// AlertApp is one app named by a memory alert.
type AlertApp struct {
	Name  string `json:"name"`
	Bytes uint64 `json:"bytes"`
}

// AlertApps is how many apps a memory alert names.
const AlertApps = 3

// AppsProvider returns the apps using the most memory, largest first.
// The monitor calls it only when it raises a memory alert (a new ID),
// never while holding its lock.
type AppsProvider func() []AlertApp

// Monitor keeps the latest Sample and the set of active alerts.
type Monitor struct {
	s   Sampler
	now func() time.Time

	mu      sync.Mutex
	th      Thresholds
	latest  Sample
	lastErr error
	ok      bool
	alerts  map[string]Alert // subject ("disk:/path" or "memory") -> alert
	present map[string]bool  // subjects seen in the latest sample
	seq     int              // alerts issued so far: keeps ids apart within one second
	apps    AppsProvider     // names the apps of a memory alert; nil for none
}

// NewMonitor returns a monitor that samples with s and reads the clock
// through now (time.Now in production, a fake in tests).
func NewMonitor(s Sampler, th Thresholds, now func() time.Time) *Monitor {
	if now == nil {
		now = time.Now
	}
	return &Monitor{s: s, now: now, th: th, alerts: map[string]Alert{}, present: map[string]bool{}}
}

// SetThresholds replaces the thresholds; the next Tick re-evaluates with them.
func (m *Monitor) SetThresholds(th Thresholds) {
	m.mu.Lock()
	m.th = th
	m.mu.Unlock()
}

// SetAppsProvider sets what names the apps of a memory alert. The
// monitor does not list processes itself: the engine hands it the
// memory apps' ranking (internal/memapps), so this package stays free
// of it.
func (m *Monitor) SetAppsProvider(p AppsProvider) {
	m.mu.Lock()
	m.apps = p
	m.mu.Unlock()
}

// Thresholds returns the thresholds in force.
func (m *Monitor) Thresholds() Thresholds {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.th
}

// Tick takes one sample and updates the alerts. The sample is kept even
// when the sampler reports a partial failure; the error is returned for
// the caller to log.
func (m *Monitor) Tick() (Sample, error) {
	smp, err := m.s.Sample()
	if smp.At.IsZero() {
		smp.At = m.now()
	}
	// The apps are listed (a process list: slow) before the lock is
	// taken, and only when this sample raises a memory alert. Ticks
	// do not overlap (Run), so the prediction holds when evaluate runs.
	var apps []AlertApp
	if p := m.memoryAppsProvider(smp.Memory.Pressure); p != nil {
		apps = p()
		if len(apps) > AlertApps {
			apps = apps[:AlertApps]
		}
		apps = append([]AlertApp(nil), apps...)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.latest = smp
	m.lastErr = err
	m.ok = true
	m.evaluate(smp, apps)
	return smp, err
}

// memoryAppsProvider returns the apps provider when a sample at
// pressure would raise a new memory alert (none yet, or a new level),
// nil otherwise.
func (m *Monitor) memoryAppsProvider(pressure string) AppsProvider {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.apps == nil {
		return nil
	}
	level := m.memoryLevel(pressure)
	if level == "" {
		return nil
	}
	if cur, has := m.alerts["memory"]; has && cur.Level == level {
		return nil
	}
	return m.apps
}

// Run ticks immediately and then every interval() until stop is closed.
// interval is read again before each wait so a settings change applies
// without restarting.
func (m *Monitor) Run(stop <-chan struct{}, interval func() time.Duration) {
	for {
		m.Tick()
		d := interval()
		if d < time.Second {
			d = time.Second
		}
		t := time.NewTimer(d)
		select {
		case <-stop:
			t.Stop()
			return
		case <-t.C:
		}
	}
}

// Latest returns the most recent sample and the active alerts, sorted.
// ok is false until the first Tick has run.
func (m *Monitor) Latest() (sample Sample, alerts []Alert, ok bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.latest, m.sortedAlerts(), m.ok
}

// LastErr returns the error of the latest Tick, nil when it was clean.
func (m *Monitor) LastErr() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.lastErr
}

// Health is the one-line summary the dashboard shows:
// the worst active alert, or "ok" with a reassuring text.
func (m *Monitor) Health() (level string, text string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.ok {
		return LevelOK, "Waiting for the first reading"
	}
	alerts := m.sortedAlerts()
	if len(alerts) == 0 {
		return LevelOK, "Everything looks fine"
	}
	a := alerts[0]
	if len(alerts) > 1 {
		return a.Level, fmt.Sprintf("%s (+%d more)", a.Text, len(alerts)-1)
	}
	return a.Level, a.Text
}

// ForgetDisk drops the disk at path from the latest sample and takes
// its alert with it, as when a remembered network volume is forgotten:
// the next Tick decides afresh.
func (m *Monitor) ForgetDisk(path string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	kept := m.latest.Disks[:0:0]
	for _, d := range m.latest.Disks {
		if d.Path != path {
			kept = append(kept, d)
		}
	}
	m.latest.Disks = kept
	delete(m.alerts, "disk:"+path)
}

// evaluate applies the thresholds to smp. Caller holds mu. A network
// volume is judged only while it is mounted and WatchNetwork is on; a
// disconnected one is left out, so an alert it raised clears. apps go
// into a memory alert raised by this sample.
func (m *Monitor) evaluate(smp Sample, apps []AlertApp) {
	for k := range m.present {
		delete(m.present, k)
	}
	for _, d := range smp.Disks {
		if d.Total == 0 {
			continue
		}
		if d.Kind == KindNetwork && (!d.Connected || !m.th.WatchNetwork) {
			continue
		}
		key := "disk:" + d.Path
		m.present[key] = true
		pct := Pct(d.Used, d.Total)
		text := fmt.Sprintf("%s is %d%% full", d.Name, pct)
		m.update(key, m.diskLevel(key, pct), Alert{Text: text, Kind: AlertDisk, Name: d.Name, Pct: pct})
	}
	key := "memory"
	m.present[key] = true
	m.update(key, m.memoryLevel(smp.Memory.Pressure), Alert{Text: memoryText(smp.Memory.Pressure), Kind: AlertMemory, Apps: apps})

	// A disk that was unmounted takes its alert with it.
	for k := range m.alerts {
		if !m.present[k] {
			delete(m.alerts, k)
		}
	}
}

// diskLevel decides the level a disk at pct should have, given the level
// its alert has now (hysteresis: an alert clears only Hysteresis points
// below the threshold that raised it).
func (m *Monitor) diskLevel(key string, pct int) string {
	cur := ""
	if a, ok := m.alerts[key]; ok {
		cur = a.Level
	}
	bad, warn := m.th.DiskBad > 0, m.th.DiskWarn > 0
	switch {
	case bad && pct >= m.th.DiskBad:
		return LevelBad
	case bad && cur == LevelBad && pct > m.th.DiskBad-Hysteresis:
		return LevelBad
	case warn && pct >= m.th.DiskWarn:
		return LevelWarn
	case warn && cur != "" && pct > m.th.DiskWarn-Hysteresis:
		return LevelWarn
	}
	return ""
}

func (m *Monitor) memoryLevel(pressure string) string {
	if !m.th.MemoryAlerts {
		return ""
	}
	switch pressure {
	case PressureWarn:
		return LevelWarn
	case PressureCritical:
		return LevelBad
	}
	return ""
}

func memoryText(pressure string) string {
	if pressure == PressureCritical {
		return "Memory pressure is critical"
	}
	return "Memory pressure is high"
}

// update raises, replaces, refreshes or clears the alert for key so that
// it has level (""=none). a carries the wording (Text, Kind, Name, Pct);
// a change of level mints a new ID. Apps are those of the moment the
// alert was raised: a refresh keeps them.
func (m *Monitor) update(key, level string, a Alert) {
	cur, has := m.alerts[key]
	if level == "" {
		if has {
			delete(m.alerts, key)
		}
		return
	}
	if has && cur.Level == level {
		cur.Text, cur.Kind, cur.Name, cur.Pct = a.Text, a.Kind, a.Name, a.Pct
		m.alerts[key] = cur
		return
	}
	now := m.now()
	m.seq++
	a.ID = fmt.Sprintf("%s:%s:%d:%d", key, level, now.Unix(), m.seq)
	a.Level = level
	a.Since = now
	m.alerts[key] = a
}

// sortedAlerts returns the alerts, bad before warn, then by subject so the
// order is stable between ticks. Caller holds mu.
func (m *Monitor) sortedAlerts() []Alert {
	type kv struct {
		key string
		a   Alert
	}
	list := make([]kv, 0, len(m.alerts))
	for k, a := range m.alerts {
		list = append(list, kv{k, a})
	}
	sort.Slice(list, func(i, j int) bool {
		ri, rj := levelRank(list[i].a.Level), levelRank(list[j].a.Level)
		if ri != rj {
			return ri < rj
		}
		return strings.Compare(list[i].key, list[j].key) < 0
	})
	out := make([]Alert, len(list))
	for i, e := range list {
		out[i] = e.a
	}
	return out
}

func levelRank(level string) int {
	switch level {
	case LevelBad:
		return 0
	case LevelWarn:
		return 1
	}
	return 2
}
