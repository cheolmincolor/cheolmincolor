package server

import (
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

// --- v0.5: per-item popovers ------------------------------------------------

func TestSettingsPopoverMode(t *testing.T) {
	s, _, c := setup(t)
	_, out := c.do("GET", "/api/settings", nil, nil)
	if out["popoverMode"] != "item" || out["rev"] != 1.0 {
		t.Errorf("defaults: popoverMode %v rev %v", out["popoverMode"], out["rev"])
	}
	if DefaultSettings().PopoverMode != "item" {
		t.Error("DefaultSettings: popoverMode is not item")
	}

	// "all" and back; what the request leaves out keeps its value.
	code, out := c.do("POST", "/api/settings", map[string]any{"popoverMode": "all"}, nil)
	if code != 200 || out["popoverMode"] != "all" || out["menuBarGraphs"] != true || out["liveSec"] != 2.0 {
		t.Fatalf("all: %d %v", code, out)
	}
	if st := s.currentSettings(); st.PopoverMode != "all" {
		t.Errorf("in force: %q", st.PopoverMode)
	}
	if code, out := c.do("POST", "/api/settings", map[string]any{"menuBarText": false}, nil); code != 200 || out["popoverMode"] != "all" {
		t.Errorf("another key changed popoverMode: %d %v", code, out)
	}

	// Anything else is refused and changes nothing.
	for _, bad := range []any{"ALL", "Item", "", "none", "storage", 1, true, []string{"all"}} {
		code, out := c.do("POST", "/api/settings", map[string]any{"popoverMode": bad}, nil)
		if code != http.StatusBadRequest {
			t.Errorf("popoverMode %#v: %d %v, want 400", bad, code, out)
		}
	}
	if st := s.currentSettings(); st.PopoverMode != "all" {
		t.Errorf("a refused request changed it: %q", st.PopoverMode)
	}

	// Saved, and read back by a new engine.
	raw, _ := os.ReadFile(filepath.Join(s.configDir, "settings.json"))
	if !strings.Contains(string(raw), `"popoverMode": "all"`) {
		t.Errorf("saved file: %s", raw)
	}
	again := newServer(s.configDir, &fakeSampler{}, &fakeLive{}, s.home)
	t.Cleanup(again.CancelRunning)
	if st := again.currentSettings(); st.PopoverMode != "all" || st.MenuBarText {
		t.Errorf("read back: %+v", st)
	}
	if code, out := c.do("POST", "/api/settings", map[string]any{"popoverMode": "item"}, nil); code != 200 || out["popoverMode"] != "item" {
		t.Errorf("back to item: %d %v", code, out)
	}
}

// A file from v0.4 or earlier has no popoverMode: it reads as "item", needs
// no revision bump and is not rewritten. A value this version does not
// know reads as "item" too, keeping every other setting.
func TestSettingsPopoverModeOldFiles(t *testing.T) {
	v04 := `{"rev":1,"diskWarn":80,"diskBad":90,"memoryAlerts":true,"sampleSec":60,"menuBar":"disk","installerDays":30,
	"language":"ko","liveSec":3,"watchNetwork":true,"menuBarGraphs":false,"menuBarText":true,
	"menuBarItems":{"storage":true,"cpu":true,"memory":true,"network":true,"diskio":true,"battery":true}}`
	cfg := t.TempDir()
	if err := os.WriteFile(filepath.Join(cfg, "settings.json"), []byte(v04), 0o644); err != nil {
		t.Fatal(err)
	}
	s := newServer(cfg, &fakeSampler{}, &fakeLive{}, t.TempDir())
	t.Cleanup(s.CancelRunning)
	st := s.currentSettings()
	if st.PopoverMode != "item" || st.Rev != 1 || st.Language != "ko" || st.LiveSec != 3 || st.MenuBarGraphs || st.DiskWarn != 80 {
		t.Errorf("v0.4 file: %+v", st)
	}
	if raw, _ := os.ReadFile(filepath.Join(cfg, "settings.json")); string(raw) != v04 {
		t.Error("a v0.4 file was rewritten on load")
	}

	for name, mode := range map[string]string{"unknown": `"popoverMode":"tabs",`, "empty": `"popoverMode":"",`, "wrong type": `"popoverMode":3,`} {
		cfg := t.TempDir()
		file := strings.Replace(v04, `"language":"ko",`, `"language":"ko",`+mode, 1)
		if err := os.WriteFile(filepath.Join(cfg, "settings.json"), []byte(file), 0o644); err != nil {
			t.Fatal(err)
		}
		s := newServer(cfg, &fakeSampler{}, &fakeLive{}, t.TempDir())
		t.Cleanup(s.CancelRunning)
		st := s.currentSettings()
		switch name {
		case "wrong type":
			// A file that does not parse is the defaults, as for any key.
			if !reflect.DeepEqual(st, DefaultSettings()) {
				t.Errorf("%s: %+v", name, st)
			}
		default:
			if st.PopoverMode != "item" || st.Language != "ko" || st.LiveSec != 3 || st.DiskWarn != 80 {
				t.Errorf("%s: %+v", name, st)
			}
		}
	}
}

// /api/live carries each interface's friendly name and IPv4 address.
func TestLiveIfaceLabelAddr(t *testing.T) {
	s, _, c := setup(t)
	s.live.(*fakeLive).set(liveFixture(time.Now()))
	code, out := c.do("GET", "/api/live?history=0", nil, nil)
	if code != 200 {
		t.Fatalf("live: %d", code)
	}
	ifs := out["network"].(map[string]any)["ifaces"].([]any)
	want := []map[string]any{
		{"name": "en0", "label": "Wi-Fi", "addr": "192.168.123.234", "down": 1234567890.0, "up": 987654321.0},
		{"name": "en1", "label": "Ethernet", "addr": "172.16.100.200", "down": 0.0, "up": 0.0},
		{"name": "en5", "label": "USB 10/100/1000 LAN", "addr": "169.254.123.45", "down": 1.0, "up": 2.0},
		{"name": "en7", "label": "iPhone USB", "addr": "", "down": 3.0, "up": 4.0},
	}
	if len(ifs) != len(want) {
		t.Fatalf("ifaces: %v", ifs)
	}
	for i, w := range want {
		if got := ifs[i].(map[string]any); !reflect.DeepEqual(got, w) {
			t.Errorf("iface %d: %v, want %v", i, got, w)
		}
	}
}
