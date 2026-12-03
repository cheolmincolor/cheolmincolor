package sys

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func netDisk(name string, total, free uint64) Disk {
	return Disk{Name: name, Path: "/Volumes/" + name, Kind: KindNetwork, Total: total, Free: free, Used: total - free, Source: "nas/" + name}
}

func TestVolumeStoreRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cfg", "volumes.json")
	store, err := OpenVolumeStore(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(store.List()) != 0 {
		t.Fatal("a missing file is not empty")
	}
	t1 := time.Date(2026, 12, 3, 9, 0, 0, 0, time.UTC)
	local := Disk{Name: "Macintosh HD", Path: "/", Kind: KindSystem, Total: 1000, Free: 100, Used: 900}
	out := store.Merge([]Disk{local, netDisk("Share", 4000, 1000)}, t1)
	if len(out) != 2 || !out[0].Connected || !out[0].LastSeen.IsZero() || !out[1].Connected || !out[1].LastSeen.Equal(t1) {
		t.Fatalf("merged: %+v", out)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("volumes.json not saved: %v", err)
	}
	var saved []map[string]any
	if err := json.Unmarshal(raw, &saved); err != nil {
		t.Fatal(err)
	}
	if len(saved) != 1 || saved[0]["name"] != "Share" || saved[0]["path"] != "/Volumes/Share" || saved[0]["source"] != "nas/Share" ||
		saved[0]["total"] != 4000.0 || saved[0]["free"] != 1000.0 || saved[0]["lastSeen"] != t1.Format(time.RFC3339) {
		t.Errorf("saved: %s", raw)
	}
	for _, k := range []string{"name", "path", "source", "total", "free", "lastSeen"} {
		if _, ok := saved[0][k]; !ok {
			t.Errorf("volumes.json lacks %q", k)
		}
	}
	if len(saved[0]) != 6 {
		t.Errorf("volumes.json has extra keys: %s", raw)
	}

	// Unmounted: still listed, disconnected, with the last sizes.
	t2 := t1.Add(time.Hour)
	out = store.Merge([]Disk{local}, t2)
	if len(out) != 2 {
		t.Fatalf("merged without the share: %+v", out)
	}
	d := out[1]
	if d.Connected || d.Kind != KindNetwork || d.Name != "Share" || d.Path != "/Volumes/Share" || d.Source != "nas/Share" || d.Total != 4000 || d.Free != 1000 || d.Used != 3000 || !d.LastSeen.Equal(t1) {
		t.Errorf("disconnected: %+v", d)
	}
	// Mounted again with new sizes: updated and saved.
	out = store.Merge([]Disk{local, netDisk("Share", 4000, 500)}, t2)
	if out[1].Free != 500 || !out[1].Connected || !out[1].LastSeen.Equal(t2) {
		t.Errorf("remounted: %+v", out[1])
	}
	again, err := OpenVolumeStore(path)
	if err != nil {
		t.Fatal(err)
	}
	vols := again.List()
	if len(vols) != 1 || vols[0].Free != 500 || !vols[0].LastSeen.Equal(t2) || vols[0].Name != "Share" {
		t.Errorf("read back: %+v", vols)
	}

	// Forget: gone from the file and the store; unknown is false.
	if again.Forget("/Volumes/Other") {
		t.Error("forgot an unknown volume")
	}
	if !again.Forget("/Volumes/Share") {
		t.Error("could not forget")
	}
	if len(again.List()) != 0 {
		t.Error("still listed after forget")
	}
	raw, _ = os.ReadFile(path)
	if strings.TrimSpace(string(raw)) != "[]" {
		t.Errorf("file after forget: %s", raw)
	}
	if _, err := os.Stat(path + ".tmp"); err == nil {
		t.Error("temporary file left behind")
	}
}

func TestVolumeStoreBrokenFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "volumes.json")
	if err := os.WriteFile(path, []byte("{nope"), 0o644); err != nil {
		t.Fatal(err)
	}
	store, err := OpenVolumeStore(path)
	if err == nil || store == nil || len(store.List()) != 0 {
		t.Fatalf("broken file: %v %v", store, err)
	}
	store.Merge([]Disk{netDisk("S", 10, 5)}, time.Unix(1, 0))
	if again, err := OpenVolumeStore(path); err != nil || len(again.List()) != 1 {
		t.Errorf("not overwritten: %v", err)
	}
}

func TestWithVolumesSampler(t *testing.T) {
	store, _ := OpenVolumeStore(filepath.Join(t.TempDir(), "volumes.json"))
	clock := &fakeClock{t: time.Date(2026, 12, 3, 9, 0, 0, 0, time.UTC)}
	fs := &fakeSampler{samples: []Sample{
		{Disks: []Disk{diskSample(10).Disks[0], netDisk("Share", 1000, 100)}},
		{Disks: []Disk{diskSample(10).Disks[0]}},
	}, err: errFake}
	s := WithVolumes(fs, store, clock.now)
	smp, err := s.Sample()
	if err != errFake {
		t.Error("the inner error must pass through")
	}
	if len(smp.Disks) != 2 || !smp.Disks[0].Connected || !smp.Disks[1].Connected {
		t.Fatalf("first: %+v", smp.Disks)
	}
	smp, _ = s.Sample()
	if len(smp.Disks) != 2 || smp.Disks[1].Connected || smp.Disks[1].Path != "/Volumes/Share" {
		t.Fatalf("second: %+v", smp.Disks)
	}
}

// A disconnected volume never alerts, an alert clears on disconnect,
// and with WatchNetwork off a mounted share is shown but silent.
func TestMonitorNetworkVolumes(t *testing.T) {
	store, _ := OpenVolumeStore(filepath.Join(t.TempDir(), "volumes.json"))
	clock := &fakeClock{t: time.Date(2026, 12, 3, 9, 0, 0, 0, time.UTC)}
	local := diskSample(10).Disks[0]
	fs := &fakeSampler{samples: []Sample{
		{Disks: []Disk{local, netDisk("Share", 1000, 50)}}, // 95%: bad
		{Disks: []Disk{local}},                             // unmounted
		{Disks: []Disk{local}},                             // still unmounted
		{Disks: []Disk{local, netDisk("Share", 1000, 50)}}, // back
	}}
	m := NewMonitor(WithVolumes(fs, store, clock.now), DefaultThresholds, clock.now)
	m.Tick()
	smp, alerts, _ := m.Latest()
	if len(alerts) != 1 || alerts[0].Level != LevelBad || alerts[0].Name != "Share" || alerts[0].Kind != AlertDisk {
		t.Fatalf("mounted share at 95%%: %+v", alerts)
	}
	if lvl, txt := m.Health(); lvl != LevelBad || txt != "Share is 95% full" {
		t.Errorf("health includes the share: %s %q", lvl, txt)
	}
	if len(smp.Disks) != 2 || !smp.Disks[1].Connected {
		t.Errorf("latest: %+v", smp.Disks)
	}
	m.Tick()
	smp, alerts, _ = m.Latest()
	if len(alerts) != 0 {
		t.Fatalf("alert must clear on disconnect: %+v", alerts)
	}
	if len(smp.Disks) != 2 || smp.Disks[1].Connected || smp.Disks[1].Used != 950 {
		t.Errorf("disconnected share still listed with its last sizes: %+v", smp.Disks)
	}
	m.Tick()
	if _, alerts, _ := m.Latest(); len(alerts) != 0 {
		t.Fatalf("a disconnected volume never alerts: %+v", alerts)
	}
	if lvl, _ := m.Health(); lvl != LevelOK {
		t.Errorf("health with a disconnected share: %s", lvl)
	}
	m.Tick()
	if _, alerts, _ := m.Latest(); len(alerts) != 1 || alerts[0].Name != "Share" {
		t.Fatalf("remounted share alerts again: %+v", alerts)
	}

	// WatchNetwork off: shown, no alert; on again: alert.
	th := DefaultThresholds
	th.WatchNetwork = false
	m.SetThresholds(th)
	m.Tick()
	smp, alerts, _ = m.Latest()
	if len(alerts) != 0 || len(smp.Disks) != 2 || !smp.Disks[1].Connected {
		t.Fatalf("watchNetwork off: alerts %+v disks %+v", alerts, smp.Disks)
	}
	m.SetThresholds(DefaultThresholds)
	m.Tick()
	if _, alerts, _ := m.Latest(); len(alerts) != 1 {
		t.Fatalf("watchNetwork on again: %+v", alerts)
	}

	// ForgetDisk drops it from the latest sample and its alert.
	m.ForgetDisk("/Volumes/Share")
	smp, alerts, _ = m.Latest()
	if len(smp.Disks) != 1 || len(alerts) != 0 {
		t.Errorf("after ForgetDisk: %+v %+v", smp.Disks, alerts)
	}
}

// One entry per path: a local disk mounted at a remembered network
// volume's mount point is that path, not a second, disconnected card;
// and a duplicate in volumes.json is read once (the latest seen).
func TestVolumeStoreOnePerPath(t *testing.T) {
	path := filepath.Join(t.TempDir(), "volumes.json")
	store, _ := OpenVolumeStore(path)
	t1 := time.Date(2026, 12, 3, 9, 0, 0, 0, time.UTC)
	store.Merge([]Disk{netDisk("Backup", 1000, 100)}, t1)
	ext := Disk{Name: "Backup", Path: "/Volumes/Backup", Kind: KindExternal, Total: 500, Free: 50, Used: 450}
	out := store.Merge([]Disk{ext}, t1.Add(time.Hour))
	if len(out) != 1 || out[0].Kind != KindExternal || !out[0].Connected || out[0].Total != 500 {
		t.Errorf("a local disk at the remembered path: %+v", out)
	}
	if len(store.List()) != 1 {
		t.Errorf("the remembered volume is kept for when the share is back: %+v", store.List())
	}
	out = store.Merge(nil, t1.Add(2*time.Hour))
	if len(out) != 1 || out[0].Kind != KindNetwork || out[0].Connected || !out[0].LastSeen.Equal(t1) {
		t.Errorf("unmounted again: %+v", out)
	}
	// duplicates in the file
	dup := `[{"name":"S","path":"/Volumes/S","source":"nas/S","total":10,"free":5,"lastSeen":"2026-12-01T00:00:00Z"},
	         {"name":"S","path":"/Volumes/S","source":"nas/S","total":20,"free":2,"lastSeen":"2026-12-02T00:00:00Z"},
	         {"name":"S","path":"/Volumes/S","source":"nas/S","total":30,"free":3,"lastSeen":"2026-11-30T00:00:00Z"},
	         {"name":"T","path":"/Volumes/T","source":"nas/T","total":1,"free":1,"lastSeen":"2026-12-01T00:00:00Z"}]`
	if err := os.WriteFile(path, []byte(dup), 0o644); err != nil {
		t.Fatal(err)
	}
	store, err := OpenVolumeStore(path)
	if err != nil {
		t.Fatal(err)
	}
	vols := store.List()
	if len(vols) != 2 || vols[0].Path != "/Volumes/S" || vols[0].Total != 20 || vols[1].Path != "/Volumes/T" {
		t.Errorf("deduplicated: %+v", vols)
	}
	if out := store.Merge(nil, t1); len(out) != 2 {
		t.Errorf("two cards for one path: %+v", out)
	}
}
