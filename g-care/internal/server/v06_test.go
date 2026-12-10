package server

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"gcare/internal/sys"
)

// --- v0.6: GPU usage ----------------------------------------------------------

// getRaw fetches path and returns the status and the body as sent.
func getRaw(t *testing.T, c *client, path string) (int, []byte) {
	t.Helper()
	req, _ := http.NewRequest("GET", c.base+path, nil)
	res, err := c.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	return res.StatusCode, body
}

// /api/live carries the GPU list as the source read it: a figure the
// source did not read (the fixture's renderer) is null, not 0; the
// history's gpu series follows the busiest GPU.
func TestLiveGPU(t *testing.T) {
	s, _, c := setup(t)
	fake := s.live.(*fakeLive)
	fake.set(liveFixture(fixedNow))
	var last time.Time
	s.liveTick(&last)

	code, out := c.do("GET", "/api/live?history=0", nil, nil)
	if code != 200 {
		t.Fatalf("live: %d", code)
	}
	gpus, ok := out["gpu"].([]any)
	if !ok || len(gpus) != 1 {
		t.Fatalf("gpu: %#v", out["gpu"])
	}
	want := map[string]any{"name": "Apple M3 Max", "cores": 40.0, "pct": 37.5, "renderer": nil, "tiler": 12.5,
		"memUsed": 1288490188.0, "memTotal": 8589934592.0}
	if got := gpus[0].(map[string]any); !reflect.DeepEqual(got, want) {
		t.Errorf("gpu[0]: %v\nwant %v", got, want)
	}
	if _, ok := out["history"]; ok {
		t.Error("history=0 sent the history")
	}

	// Two GPUs (an Intel MacBook Pro): both listed in order; the history
	// takes the higher figure.
	two := liveFixture(fixedNow.Add(2 * time.Second))
	two.GPU = []sys.GPU{{Name: "Intel Graphics", Pct: 8}, {Name: "AMD Radeon", Pct: 61, MemUsed: ptr(uint64(1073741824)), MemTotal: ptr(uint64(4294967296))}}
	fake.set(two)
	s.liveTick(&last)
	_, out = c.do("GET", "/api/live", nil, nil)
	gpus = out["gpu"].([]any)
	if len(gpus) != 2 || gpus[0].(map[string]any)["name"] != "Intel Graphics" || gpus[1].(map[string]any)["pct"] != 61.0 {
		t.Fatalf("two GPUs: %v", gpus)
	}
	if g := gpus[0].(map[string]any); g["renderer"] != nil || g["tiler"] != nil || g["memUsed"] != nil || g["memTotal"] != nil || g["cores"] != 0.0 {
		t.Errorf("Intel's unknown figures must be null: %v", g)
	}
	if h := out["history"].(map[string]any)["gpu"].([]any); len(h) != 2 || h[0] != 37.5 || h[1] != 61.0 {
		t.Errorf("history gpu: %v", h)
	}

	// No GPU (Linux, a virtual Mac, ioreg failing): null, and 0 in the
	// history so every series keeps the same length.
	none := liveFixture(fixedNow.Add(4 * time.Second))
	none.GPU = nil
	fake.set(none)
	s.liveTick(&last)
	code, raw := getRaw(t, c, "/api/live")
	if code != 200 || !strings.Contains(string(raw), `"gpu":null`) {
		t.Fatalf("no GPU: %d %s", code, raw)
	}
	_, out = c.do("GET", "/api/live", nil, nil)
	if h := out["history"].(map[string]any)["gpu"].([]any); len(h) != 3 || h[2] != 0.0 {
		t.Errorf("history gpu without one: %v", h)
	}

	// Before the first sample: null too.
	s2, _, c2 := setup(t)
	_ = s2
	if _, raw := getRaw(t, c2, "/api/live?history=0"); !strings.Contains(string(raw), `"gpu":null`) {
		t.Errorf("empty document: %s", raw)
	}
}

// liveSmallLimit is the size budget of /api/live?history=0 for a Mac with
// n GPUs: 2048 bytes (the v0.2 budget, kept for one GPU or none) plus
// gpuEntryBudget for each GPU after the first.
//
// Why the budget grows (v0.6, Review Focus 2): the one-GPU worst case
// already measures about 2011 bytes, and every further GPU adds one entry
// of about 130–170 bytes that cannot be cut: the contract sends every
// figure, an unknown one as null, and the desktop and the Monitor read the
// whole document (processes, interfaces, disks) on every poll. Two GPUs
// (an Intel MacBook Pro) measure about 2115–2140 bytes. The document goes
// over loopback only, so 200 bytes more per poll costs nothing; a fixed
// budget per GPU still fails a regression anywhere else in the document.
const gpuEntryBudget = 192

func liveSmallLimit(gpus int) int {
	if gpus <= 1 {
		return 2048
	}
	return 2048 + (gpus-1)*gpuEntryBudget
}

// The size limits with several GPUs. The full document stays under 16 KB;
// ?history=0 stays within liveSmallLimit (2048 bytes for one GPU, checked
// on the one-GPU fixture by TestLiveHistoryRingAndSize as well).
func TestLiveGPUSizes(t *testing.T) {
	// Each GPU entry as long as a real one gets: the model names ioreg
	// gives, 10-digit memory figures, nulls for what is not read.
	intel := sys.GPU{Name: "Intel(R) UHD Graphics 630", Pct: 8.5}
	amd := func(name string) sys.GPU {
		return sys.GPU{Name: name, Cores: 40, Pct: 61.5, Renderer: ptr(55.5), Tiler: ptr(12.5),
			MemUsed: ptr(uint64(11274289152)), MemTotal: ptr(uint64(17163091968))}
	}
	cases := []struct {
		name    string
		gpus    []sys.GPU
		battery bool
	}{
		{"one GPU", []sys.GPU{amd("Apple M3 Max")}, true},
		{"two GPUs (Intel MacBook Pro)", []sys.GPU{intel, amd("AMD Radeon Pro 5600M")}, true},
		{"four GPUs (Mac Pro, two Duo cards)", []sys.GPU{amd("AMD Radeon Pro W6800X Duo"), amd("AMD Radeon Pro W6800X Duo"),
			amd("AMD Radeon Pro W6800X Duo"), amd("AMD Radeon Pro W6800X Duo")}, false},
	}
	for _, tc := range cases {
		s, _, c := setup(t)
		fake := s.live.(*fakeLive)
		var last time.Time
		for i := 0; i < sys.HistoryPoints; i++ {
			l := liveFixture(fixedNow.Add(time.Duration(i) * 2 * time.Second))
			l.GPU = tc.gpus
			if !tc.battery {
				l.Battery = nil
			}
			fake.set(l)
			s.liveTick(&last)
		}
		_, full := getRaw(t, c, "/api/live")
		_, small := getRaw(t, c, "/api/live?history=0")
		limit := liveSmallLimit(len(tc.gpus))
		t.Logf("%s: full /api/live %d bytes, ?history=0 %d bytes (limit %d)", tc.name, len(full), len(small), limit)
		if len(full) > 16*1024 {
			t.Errorf("%s: full document is %d bytes, want <= 16384", tc.name, len(full))
		}
		if len(small) > limit {
			t.Errorf("%s: ?history=0 is %d bytes, want <= %d", tc.name, len(small), limit)
		}
	}
	if liveSmallLimit(0) != 2048 || liveSmallLimit(1) != 2048 || liveSmallLimit(2) != 2240 {
		t.Errorf("limits %d %d %d", liveSmallLimit(0), liveSmallLimit(1), liveSmallLimit(2))
	}
}

// --- v0.6: the gpu menu bar item ----------------------------------------------

// A fresh engine shows the gpu item, and the items are sent in menu bar
// order.
func TestSettingsGPUDefault(t *testing.T) {
	want := []string{"storage", "cpu", "gpu", "memory", "network", "diskio", "battery"}
	if !reflect.DeepEqual(menuBarItemKeys, want) {
		t.Fatalf("menuBarItemKeys %v, want %v", menuBarItemKeys, want)
	}
	if def := DefaultSettings(); !def.MenuBarItems["gpu"] || len(def.MenuBarItems) != 7 || def.Rev != 1 {
		t.Errorf("defaults: %+v", def)
	}
	_, _, c := setup(t)
	code, raw := getRaw(t, c, "/api/settings")
	if code != 200 {
		t.Fatalf("settings: %d", code)
	}
	var out map[string]json.RawMessage
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	items := string(out["menuBarItems"])
	if items != `{"storage":true,"cpu":true,"gpu":true,"memory":true,"network":true,"diskio":true,"battery":true}` {
		t.Errorf("menuBarItems: %s", items)
	}
	if string(out["rev"]) != "1" {
		t.Errorf("rev: %s", out["rev"])
	}
}

// Review focus 5: a v0.5 file (six items, no gpu) shows gpu on, keeps the
// rest as saved and is not rewritten.
func TestSettingsGPUOldFile(t *testing.T) {
	v05 := `{"rev":1,"diskWarn":80,"diskBad":90,"memoryAlerts":true,"sampleSec":60,"menuBar":"disk","installerDays":30,
	"language":"ko","liveSec":2,"watchNetwork":true,"menuBarGraphs":true,"menuBarText":true,"popoverMode":"all",
	"menuBarItems":{"storage":true,"cpu":false,"memory":true,"network":false,"diskio":true,"battery":false}}`
	cfg := t.TempDir()
	if err := os.WriteFile(filepath.Join(cfg, "settings.json"), []byte(v05), 0o644); err != nil {
		t.Fatal(err)
	}
	s := newServer(cfg, &fakeSampler{}, &fakeLive{}, t.TempDir())
	t.Cleanup(s.CancelRunning)
	st := s.currentSettings()
	want := map[string]bool{"storage": true, "cpu": false, "gpu": true, "memory": true, "network": false, "diskio": true, "battery": false}
	if !reflect.DeepEqual(map[string]bool(st.MenuBarItems), want) || st.Rev != 1 || st.PopoverMode != "all" || st.Language != "ko" {
		t.Errorf("v0.5 file: %+v", st)
	}
	if raw, _ := os.ReadFile(filepath.Join(cfg, "settings.json")); string(raw) != v05 {
		t.Error("a v0.5 file was rewritten on load")
	}
}

// gpu is switched like any other item; a non-boolean is refused.
func TestSettingsGPUSet(t *testing.T) {
	s, _, c := setup(t)
	code, out := c.do("POST", "/api/settings", map[string]any{"menuBarItems": map[string]any{"gpu": false}}, nil)
	if code != 200 {
		t.Fatalf("gpu off: %d %v", code, out)
	}
	items := out["menuBarItems"].(map[string]any)
	if items["gpu"] != false || len(items) != 7 {
		t.Errorf("after gpu off: %v", items)
	}
	for _, k := range []string{"storage", "cpu", "memory", "network", "diskio", "battery"} {
		if items[k] != true {
			t.Errorf("%s changed: %v", k, items)
		}
	}
	if st := s.currentSettings(); st.MenuBarItems["gpu"] || !st.MenuBarItems["cpu"] {
		t.Errorf("in force: %v", st.MenuBarItems)
	}
	raw, _ := os.ReadFile(filepath.Join(s.configDir, "settings.json"))
	var saved struct {
		MenuBarItems map[string]bool `json:"menuBarItems"`
		Rev          int             `json:"rev"`
	}
	if err := json.Unmarshal(raw, &saved); err != nil || saved.MenuBarItems["gpu"] || !saved.MenuBarItems["memory"] || saved.Rev != 1 {
		t.Errorf("saved: %s", raw)
	}
	if !strings.Contains(string(raw), `"storage": true,`) || strings.Index(string(raw), `"gpu"`) > strings.Index(string(raw), `"memory"`) {
		t.Errorf("saved items not in menu bar order: %s", raw)
	}

	for _, bad := range []any{"no", 0, []bool{false}, map[string]bool{"on": true}} {
		code, out := c.do("POST", "/api/settings", map[string]any{"menuBarItems": map[string]any{"gpu": bad}}, nil)
		if code != http.StatusBadRequest {
			t.Errorf("gpu %#v: %d %v, want 400", bad, code, out)
		}
	}
	if st := s.currentSettings(); st.MenuBarItems["gpu"] {
		t.Error("a refused request changed gpu")
	}
	// An unknown item is dropped, not kept.
	if code, out := c.do("POST", "/api/settings", map[string]any{"menuBarItems": map[string]any{"gpu": true, "fan": true}}, nil); code != 200 ||
		out["menuBarItems"].(map[string]any)["gpu"] != true || out["menuBarItems"].(map[string]any)["fan"] != nil {
		t.Errorf("unknown item: %d %v", code, out)
	}
}
