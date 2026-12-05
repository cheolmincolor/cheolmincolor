package sys

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

var errFake = errors.New("fake failure")

// fakeSampler returns the next queued sample on each call.
type fakeSampler struct {
	samples []Sample
	err     error
	i       int
}

func (f *fakeSampler) Sample() (Sample, error) {
	s := f.samples[f.i]
	if f.i < len(f.samples)-1 {
		f.i++
	}
	return s, f.err
}

// fakeClock advances one minute per call.
type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time {
	c.t = c.t.Add(time.Minute)
	return c.t
}

func diskSample(pct int) Sample {
	return Sample{
		Disks:  []Disk{{Name: "Macintosh HD", Path: "/", Kind: KindSystem, Total: 1000, Used: uint64(pct) * 10, Free: 1000 - uint64(pct)*10}},
		Memory: Memory{Total: 100, Used: 50, Free: 50, Pressure: PressureNormal},
	}
}

func TestMonitorDiskHysteresis(t *testing.T) {
	seq := []int{79, 81, 89, 91, 88, 76}
	var samples []Sample
	for _, p := range seq {
		samples = append(samples, diskSample(p))
	}
	fs := &fakeSampler{samples: samples}
	clock := &fakeClock{t: time.Date(2026, 11, 30, 9, 0, 0, 0, time.UTC)}
	m := NewMonitor(fs, DefaultThresholds, clock.now)

	if _, _, ok := m.Latest(); ok {
		t.Fatal("ok before first tick")
	}
	if lvl, txt := m.Health(); lvl != LevelOK || txt == "" {
		t.Fatalf("health before tick: %s %q", lvl, txt)
	}

	ids := map[string]bool{}
	type step struct {
		level string // "" = no alert
		id    string
	}
	var got []step
	for range seq {
		if _, err := m.Tick(); err != nil {
			t.Fatal(err)
		}
		smp, alerts, ok := m.Latest()
		if !ok || smp.At.IsZero() {
			t.Fatal("Latest not ok after tick")
		}
		if len(alerts) > 1 {
			t.Fatalf("more than one alert for one disk: %+v", alerts)
		}
		var s step
		if len(alerts) == 1 {
			s = step{alerts[0].Level, alerts[0].ID}
			ids[alerts[0].ID] = true
		}
		got = append(got, s)
	}
	// 79 none, 81 warn(A), 89 warn(A), 91 bad(B), 88 bad(B) (hysteresis), 76 none.
	wantLevels := []string{"", LevelWarn, LevelWarn, LevelBad, LevelBad, ""}
	for i, w := range wantLevels {
		if got[i].level != w {
			t.Fatalf("step %d (%d%%): level %q, want %q; all: %+v", i, seq[i], got[i].level, w, got)
		}
	}
	if len(ids) != 2 {
		t.Fatalf("minted %d alert IDs, want exactly 2: %v", len(ids), ids)
	}
	if got[1].id != got[2].id {
		t.Fatalf("warn alert ID changed while still warn: %q vs %q", got[1].id, got[2].id)
	}
	if got[3].id != got[4].id {
		t.Fatalf("bad alert ID changed during hysteresis: %q vs %q", got[3].id, got[4].id)
	}
	if !strings.HasPrefix(got[1].id, "disk:/:warn:") || !strings.HasPrefix(got[3].id, "disk:/:bad:") {
		t.Fatalf("unexpected ID format: %q %q", got[1].id, got[3].id)
	}
	if lvl, txt := m.Health(); lvl != LevelOK || txt != "Everything looks fine" {
		t.Fatalf("health at end: %s %q", lvl, txt)
	}
}

func TestMonitorHealthTextAndSince(t *testing.T) {
	fs := &fakeSampler{samples: []Sample{diskSample(91)}}
	clock := &fakeClock{t: time.Date(2026, 11, 30, 9, 0, 0, 0, time.UTC)}
	m := NewMonitor(fs, DefaultThresholds, clock.now)
	m.Tick()
	lvl, txt := m.Health()
	if lvl != LevelBad || txt != "Macintosh HD is 91% full" {
		t.Fatalf("health: %s %q", lvl, txt)
	}
	_, alerts, _ := m.Latest()
	if alerts[0].Since.IsZero() || alerts[0].Since.After(clock.t) {
		t.Fatalf("Since not from the injected clock: %v", alerts[0].Since)
	}
	if a := alerts[0]; a.Kind != AlertDisk || a.Name != "Macintosh HD" || a.Pct != 91 {
		t.Fatalf("structured fields: %+v", a)
	}
}

func TestMonitorTextRefreshKeepsID(t *testing.T) {
	fs := &fakeSampler{samples: []Sample{diskSample(91), diskSample(93)}}
	m := NewMonitor(fs, DefaultThresholds, (&fakeClock{t: time.Unix(1_000_000, 0)}).now)
	m.Tick()
	_, a1, _ := m.Latest()
	m.Tick()
	_, a2, _ := m.Latest()
	if a1[0].ID != a2[0].ID || a2[0].Text != "Macintosh HD is 93% full" || a2[0].Pct != 93 || a2[0].Kind != AlertDisk {
		t.Fatalf("%+v -> %+v", a1, a2)
	}
}

func TestMonitorMemoryPressure(t *testing.T) {
	mem := func(p string) Sample {
		s := diskSample(10)
		s.Memory.Pressure = p
		return s
	}
	fs := &fakeSampler{samples: []Sample{
		mem(PressureNormal), mem(PressureWarn), mem(PressureWarn), mem(PressureCritical), mem(PressureNormal),
	}}
	clock := &fakeClock{t: time.Unix(1_700_000_000, 0)}
	m := NewMonitor(fs, DefaultThresholds, clock.now)

	m.Tick()
	if _, alerts, _ := m.Latest(); len(alerts) != 0 {
		t.Fatalf("normal pressure raised %+v", alerts)
	}
	m.Tick()
	_, alerts, _ := m.Latest()
	if len(alerts) != 1 || alerts[0].Level != LevelWarn || !strings.HasPrefix(alerts[0].ID, "memory:warn:") {
		t.Fatalf("warn: %+v", alerts)
	}
	if a := alerts[0]; a.Kind != AlertMemory || a.Name != "" || a.Pct != 0 || a.Text != "Memory pressure is high" {
		t.Fatalf("memory alert fields: %+v", a)
	}
	warnID := alerts[0].ID
	m.Tick()
	if _, alerts, _ := m.Latest(); alerts[0].ID != warnID {
		t.Fatalf("ID changed while pressure stayed warn")
	}
	m.Tick()
	_, alerts, _ = m.Latest()
	if len(alerts) != 1 || alerts[0].Level != LevelBad || alerts[0].ID == warnID || alerts[0].Text != "Memory pressure is critical" {
		t.Fatalf("critical: %+v", alerts)
	}
	if lvl, txt := m.Health(); lvl != LevelBad || txt != "Memory pressure is critical" {
		t.Fatalf("health: %s %q", lvl, txt)
	}
	m.Tick()
	if _, alerts, _ := m.Latest(); len(alerts) != 0 {
		t.Fatalf("normal pressure should clear: %+v", alerts)
	}

	// With memory alerts off, pressure is ignored.
	fs2 := &fakeSampler{samples: []Sample{mem(PressureCritical)}}
	m2 := NewMonitor(fs2, Thresholds{DiskWarn: 80, DiskBad: 90, MemoryAlerts: false}, clock.now)
	m2.Tick()
	if _, alerts, _ := m2.Latest(); len(alerts) != 0 {
		t.Fatalf("memory alerts off but got %+v", alerts)
	}
}

func TestMonitorSetThresholds(t *testing.T) {
	fs := &fakeSampler{samples: []Sample{diskSample(85)}}
	clock := &fakeClock{t: time.Unix(1_700_000_000, 0)}
	m := NewMonitor(fs, DefaultThresholds, clock.now)
	m.Tick()
	_, alerts, _ := m.Latest()
	if len(alerts) != 1 || alerts[0].Level != LevelWarn {
		t.Fatalf("want warn at 85%%: %+v", alerts)
	}
	warnID := alerts[0].ID

	// Lowering the bad threshold escalates on the next tick with a new ID.
	m.SetThresholds(Thresholds{DiskWarn: 70, DiskBad: 85, MemoryAlerts: true})
	if m.Thresholds().DiskBad != 85 {
		t.Fatal("thresholds not stored")
	}
	_, alerts, _ = m.Latest()
	if alerts[0].ID != warnID {
		t.Fatal("SetThresholds must not re-evaluate before the next tick")
	}
	m.Tick()
	_, alerts, _ = m.Latest()
	if len(alerts) != 1 || alerts[0].Level != LevelBad || alerts[0].ID == warnID {
		t.Fatalf("want escalation to bad: %+v", alerts)
	}

	// Raising both thresholds well above the reading clears it.
	m.SetThresholds(Thresholds{DiskWarn: 95, DiskBad: 98, MemoryAlerts: true})
	m.Tick()
	if _, alerts, _ := m.Latest(); len(alerts) != 0 {
		t.Fatalf("want cleared: %+v", alerts)
	}
}

func TestMonitorSortedAndUnmount(t *testing.T) {
	two := Sample{Disks: []Disk{
		{Name: "Macintosh HD", Path: "/", Total: 1000, Used: 850},
		{Name: "Backup", Path: "/Volumes/Backup", Total: 1000, Used: 950},
	}, Memory: Memory{Pressure: PressureWarn}}
	one := Sample{Disks: two.Disks[:1], Memory: Memory{Pressure: PressureNormal}}
	fs := &fakeSampler{samples: []Sample{two, one}}
	m := NewMonitor(fs, DefaultThresholds, (&fakeClock{t: time.Unix(1_700_000_000, 0)}).now)
	m.Tick()
	_, alerts, _ := m.Latest()
	if len(alerts) != 3 {
		t.Fatalf("want 3 alerts: %+v", alerts)
	}
	if alerts[0].Level != LevelBad || alerts[1].Text != "Macintosh HD is 85% full" || alerts[2].Text != "Memory pressure is high" {
		t.Fatalf("order: %+v", alerts)
	}
	if lvl, txt := m.Health(); lvl != LevelBad || txt != "Backup is 95% full (+2 more)" {
		t.Fatalf("health: %s %q", lvl, txt)
	}
	m.Tick()
	_, alerts, _ = m.Latest()
	if len(alerts) != 1 || alerts[0].Text != "Macintosh HD is 85% full" {
		t.Fatalf("unmounted disk's alert should go: %+v", alerts)
	}
}

func TestMonitorPartialSampleKept(t *testing.T) {
	fs := &fakeSampler{samples: []Sample{diskSample(95)}, err: errFake}
	m := NewMonitor(fs, DefaultThresholds, nil)
	smp, err := m.Tick()
	if !errors.Is(err, errFake) || !errors.Is(m.LastErr(), errFake) {
		t.Fatal("sampler error must be passed through")
	}
	if len(smp.Disks) != 1 {
		t.Fatal("partial sample dropped")
	}
	if _, alerts, ok := m.Latest(); !ok || len(alerts) != 1 {
		t.Fatalf("partial sample should still be evaluated: %v %+v", ok, alerts)
	}
}

func TestMonitorRun(t *testing.T) {
	fs := &fakeSampler{samples: []Sample{diskSample(10)}}
	m := NewMonitor(fs, DefaultThresholds, nil)
	stop := make(chan struct{})
	done := make(chan struct{})
	calls := 0
	go func() {
		m.Run(stop, func() time.Duration { calls++; return time.Hour })
		close(done)
	}()
	deadline := time.After(5 * time.Second)
	for {
		if _, _, ok := m.Latest(); ok {
			break
		}
		select {
		case <-deadline:
			t.Fatal("Run never ticked")
		case <-time.After(5 * time.Millisecond):
		}
	}
	close(stop)
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("Run did not stop")
	}
	if calls != 1 {
		t.Fatalf("interval read %d times, want 1", calls)
	}
}

func TestMonitorMemoryAlertNamesApps(t *testing.T) {
	mem := func(p string) Sample {
		s := diskSample(95) // a disk alert too: it must not carry apps
		s.Memory.Pressure = p
		return s
	}
	fs := &fakeSampler{samples: []Sample{
		mem(PressureNormal), mem(PressureWarn), mem(PressureWarn), mem(PressureCritical), mem(PressureNormal), mem(PressureWarn),
	}}
	clock := &fakeClock{t: time.Date(2026, 12, 5, 9, 0, 0, 0, time.UTC)}
	m := NewMonitor(fs, DefaultThresholds, clock.now)
	calls := 0
	ranking := [][]AlertApp{
		{{"Google Chrome", 3 << 30}, {"Slack", 1 << 30}, {"Figma", 900 << 20}, {"Safari", 800 << 20}},
		{{"Xcode", 5 << 30}, {"Google Chrome", 3 << 30}},
		{{"Figma", 2 << 30}},
	}
	m.SetAppsProvider(func() []AlertApp {
		calls++
		if m.mu.TryLock() { // never called under the monitor's lock
			m.mu.Unlock()
		} else {
			t.Error("provider called with the lock held")
		}
		return ranking[calls-1]
	})
	memAlert := func() (Alert, bool) {
		_, alerts, _ := m.Latest()
		for _, a := range alerts {
			if a.Kind == AlertMemory {
				return a, true
			}
			if a.Apps != nil {
				t.Errorf("a disk alert carries apps: %+v", a)
			}
		}
		return Alert{}, false
	}

	m.Tick() // normal
	if _, ok := memAlert(); ok || calls != 0 {
		t.Fatalf("normal: alert %v, provider calls %d", ok, calls)
	}
	m.Tick() // warn: raised, top 3 of the ranking
	a, ok := memAlert()
	if !ok || calls != 1 || len(a.Apps) != 3 || a.Apps[0].Name != "Google Chrome" || a.Apps[2] != (AlertApp{"Figma", 900 << 20}) {
		t.Fatalf("warn: %v %+v calls %d", ok, a, calls)
	}
	firstID := a.ID
	m.Tick() // warn again: same alert, same apps, provider not asked
	if a, _ = memAlert(); a.ID != firstID || calls != 1 || len(a.Apps) != 3 {
		t.Fatalf("refresh: %+v calls %d", a, calls)
	}
	m.Tick() // critical: a new alert names the apps of now
	if a, _ = memAlert(); a.ID == firstID || calls != 2 || len(a.Apps) != 2 || a.Apps[0].Name != "Xcode" {
		t.Fatalf("critical: %+v calls %d", a, calls)
	}
	m.Tick() // normal: cleared
	if _, ok := memAlert(); ok || calls != 2 {
		t.Fatalf("cleared: %v calls %d", ok, calls)
	}
	m.Tick() // warn again
	if a, _ = memAlert(); calls != 3 || len(a.Apps) != 1 {
		t.Fatalf("raised again: %+v calls %d", a, calls)
	}
	raw, _ := json.Marshal(a)
	if !strings.Contains(string(raw), `"apps":[{"name":"Figma","bytes":2147483648}]`) {
		t.Errorf("json: %s", raw)
	}

	// Memory alerts off: the provider is never asked.
	m.SetThresholds(Thresholds{DiskWarn: 80, DiskBad: 90})
	fs2 := &fakeSampler{samples: []Sample{mem(PressureCritical)}}
	m2 := NewMonitor(fs2, Thresholds{DiskWarn: 80, DiskBad: 90}, clock.now)
	m2.SetAppsProvider(func() []AlertApp { t.Error("asked with memory alerts off"); return nil })
	m2.Tick()
	// No provider: the alert has no apps and its JSON leaves them out.
	m3 := NewMonitor(&fakeSampler{samples: []Sample{mem(PressureWarn)}}, DefaultThresholds, clock.now)
	m3.Tick()
	_, alerts, _ := m3.Latest()
	for _, a := range alerts {
		raw, _ := json.Marshal(a)
		if strings.Contains(string(raw), `"apps"`) {
			t.Errorf("apps without a provider: %s", raw)
		}
	}
}
