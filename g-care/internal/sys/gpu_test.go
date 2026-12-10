package sys

import (
	"fmt"
	"math"
	"reflect"
	"strings"
	"testing"
)

// The fixtures are `ioreg -r -d 1 -w 0 -c IOAccelerator` as macOS 14–15
// prints it: one "+-o" line per accelerator, its properties one per line
// (-w 0 never wraps), nested dictionaries and arrays on the same line.
// Properties that do not matter are kept as the tool prints them, so the
// parser meets the same noise it will meet on a Mac.

// appleM2 is a MacBook Air (M2, 10-core GPU).
const appleM2 = `+-o AGXAcceleratorG14G  <class AGXAcceleratorG14G, id 0x1000003c5, registered, matched, active, busy 0 (0 ms), retain 82>
    {
      "IOGLBundleName" = "AppleMetalOpenGLRenderer"
      "IOClass" = "AGXAcceleratorG14G"
      "AGXParameterBufferMaxSizeEverMemless" = 0
      "IOProviderClass" = "AppleARMIODevice"
      "IOMatchedAtBoot" = Yes
      "model" = "Apple M2"
      "gpu-core-count" = 10
      "AGXTraceCodeVersion" = "2.25.0"
      "SchedulerState" = {"Active"=0,"ContextSwitches"=4217536,"Device Utilization %"=99}
      "PerformanceStatistics" = {"In use system memory"=380190720,"In use system memory (driver)"=0,"Alloc system memory"=2348351488,"Tiler Utilization %"=12,"recoveryCount"=0,"lastRecoveryTime"=0,"Renderer Utilization %"=35,"TiledSceneBytes"=1048576,"Device Utilization %"=37,"SplitSceneCount"=0,"Allocated PB Size"=1179648}
      "IONameMatched" = "gpu,t8112"
      "GPUConfigurationVariable" = {"gpu_gen"=14,"num_cores"=10,"num_frags"=10,"num_gps"=4,"usc_gen"=2}
      "MetalPluginName" = "AGXMetalG14G"
      "IOReportLegend" = ({"IOReportGroupName"="GPU Stats","IOReportChannels"=((5764607523034234880,"Device Utilization %, Renderer, Tiler")),"IOReportChannelInfo"={"IOReportChannelUnit"=0}})
      "CFBundleIdentifier" = "com.apple.AGXG14G"
      "IOGeneralInterest" = "IOCommand is not serializable"
    }

`

// intelOnlyDevice is a MacBook Pro (16-inch, 2019)'s Intel UHD 630: no
// model, no core count, and only the device-wide utilisation.
const intelOnlyDevice = `+-o IntelAccelerator  <class IntelAccelerator, id 0x10000040a, registered, matched, active, busy 0 (0 ms), retain 2120>
    {
      "IOClass" = "IntelAccelerator"
      "IOProviderClass" = "IOPCIDevice"
      "IOMatchCategory" = "IOAccelerator"
      "IOPCIMatch" = "0x3e9b8086 0x3e9a8086"
      "MetalPluginClassName" = "MTLIGAccelDevice"
      "PerformanceStatistics" = {"Device Utilization %"=8,"hardwareWaitTime"=0,"finishGLWaitTime"=0,"freeToAllocGPUAddressWaitTime"=0,"surfaceCount"=171,"textureCount"=3}
      "IOVARendererID" = 16918528
      "CFBundleIdentifier" = "com.apple.driver.AppleIntelKBLGraphics"
    }

`

// amdVRAM is the same Mac's AMD Radeon Pro 5500M.
const amdVRAM = `+-o AMDRadeonX6000_AMDNavi14GraphicsAccelerator  <class AMDRadeonX6000_AMDNavi14GraphicsAccelerator, id 0x100000529, registered, matched, active, busy 0 (0 ms), retain 52>
    {
      "IOClass" = "AMDRadeonX6000_AMDNavi14GraphicsAccelerator"
      "IOProviderClass" = "IOPCIDevice"
      "ATY,fb_size" = 2147483648
      "VRAM,totalMB" = 4096
      "PerformanceStatistics" = {"GPU Core Utilization"=610000000,"Device Utilization %"=61,"vramFreeBytes"=3221225472,"vramUsedBytes"=1073741824,"GPU Activity(%)"=60,"hardwareWaitTime"=0}
      "MetalPluginName" = "AMDMTLBronzeDriver"
      "CFBundleIdentifier" = "com.apple.kext.AMDRadeonX6000"
    }

`

func f64(v float64) *float64 { return &v }
func u64(v uint64) *uint64   { return &v }

func TestParseIoregGPUAppleSilicon(t *testing.T) {
	want := []GPU{{Name: "Apple M2", Cores: 10, Pct: 37, Renderer: f64(35), Tiler: f64(12), MemUsed: u64(380190720)}}
	if got := ParseIoregGPU(appleM2); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %s\nwant %s", gpuString(got), gpuString(want))
	}
}

// Review focus 4: a block that only has the device figure leaves renderer,
// tiler and memory unknown (nil, served as null), never 0.
func TestParseIoregGPUIntelOnlyDevice(t *testing.T) {
	want := []GPU{{Name: "Intel Graphics", Pct: 8}}
	if got := ParseIoregGPU(intelOnlyDevice); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %s", gpuString(got))
	}
}

func TestParseIoregGPUAMDVRAM(t *testing.T) {
	want := []GPU{{Name: "AMD Radeon", Pct: 61, MemUsed: u64(1073741824), MemTotal: u64(4096 << 20)}}
	if got := ParseIoregGPU(amdVRAM); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %s", gpuString(got))
	}
}

// Review focus 2: an Intel MacBook Pro lists the iGPU and the dGPU, in
// ioreg's order.
func TestParseIoregGPUTwoGPUs(t *testing.T) {
	got := ParseIoregGPU(intelOnlyDevice + amdVRAM)
	if len(got) != 2 || got[0].Name != "Intel Graphics" || got[0].Pct != 8 || got[1].Name != "AMD Radeon" || got[1].Pct != 61 {
		t.Fatalf("twoGPUs: %s", gpuString(got))
	}
	// CRLF line ends parse the same.
	if crlf := ParseIoregGPU(strings.ReplaceAll(intelOnlyDevice+amdVRAM, "\n", "\r\n")); !reflect.DeepEqual(crlf, got) {
		t.Fatalf("CRLF: %s", gpuString(crlf))
	}
}

// Older drivers have only "GPU Activity(%)"; Device Utilization wins
// when both are there (amdVRAM: 61, not 60).
func TestParseIoregGPUActivityFallback(t *testing.T) {
	text := strings.Replace(amdVRAM, `"Device Utilization %"=61,`, "", 1)
	got := ParseIoregGPU(text)
	if len(got) != 1 || got[0].Pct != 60 || got[0].Name != "AMD Radeon" {
		t.Fatalf("GPU Activity fallback: %s", gpuString(got))
	}
}

func TestParseIoregGPUNames(t *testing.T) {
	cases := map[string]string{
		"AGXAcceleratorG13X":             "Apple GPU",
		"IntelAccelerator":               "Intel Graphics",
		"AMDRadeonX5000_AMDGraphicsAccl": "AMD Radeon",
		"IONVGraphicsAccelerator":        "GPU",
	}
	for class, want := range cases {
		text := "+-o " + class + "  <class " + class + ", id 0x1, registered>\n    {\n" +
			`      "IOClass" = "` + class + `"` + "\n" +
			`      "PerformanceStatistics" = {"Device Utilization %"=5}` + "\n    }\n"
		if got := ParseIoregGPU(text); len(got) != 1 || got[0].Name != want {
			t.Errorf("%s: %s, want %q", class, gpuString(got), want)
		}
	}
	// No IOClass property: the class on the "+-o" line names it.
	text := "+-o AGXAcceleratorG15X  <class AGXAcceleratorG15X, id 0x1>\n    {\n" +
		`      "PerformanceStatistics" = {"Device Utilization %"=5}` + "\n    }\n"
	if got := ParseIoregGPU(text); len(got) != 1 || got[0].Name != "Apple GPU" {
		t.Errorf("class from the header: %s", gpuString(got))
	}
	// A model given as data (<"…">) and an empty one.
	m := strings.Replace(appleM2, `"model" = "Apple M2"`, `"model" = <"Apple M2 Pro">`, 1)
	if got := ParseIoregGPU(m); len(got) != 1 || got[0].Name != "Apple M2 Pro" {
		t.Errorf("model as data: %s", gpuString(got))
	}
	m = strings.Replace(appleM2, `"model" = "Apple M2"`, `"model" = ""`, 1)
	if got := ParseIoregGPU(m); len(got) != 1 || got[0].Name != "Apple GPU" {
		t.Errorf("empty model: %s", gpuString(got))
	}
}

// Utilisation figures outside 0–100 are clamped.
func TestParseIoregGPUClamp(t *testing.T) {
	text := strings.NewReplacer(`"Device Utilization %"=37`, `"Device Utilization %"=140`,
		`"Renderer Utilization %"=35`, `"Renderer Utilization %"=-4`).Replace(appleM2)
	got := ParseIoregGPU(text)
	if len(got) != 1 || got[0].Pct != 100 || got[0].Renderer == nil || *got[0].Renderer != 0 {
		t.Fatalf("clamp: %s", gpuString(got))
	}
}

// A block without a utilisation figure is dropped (the others stay);
// nothing usable gives nil.
func TestParseIoregGPUDropsAndJunk(t *testing.T) {
	noUtil := strings.Replace(intelOnlyDevice, `"Device Utilization %"=8,`, "", 1)
	if got := ParseIoregGPU(noUtil); got != nil {
		t.Errorf("block without utilisation: %s", gpuString(got))
	}
	if got := ParseIoregGPU(noUtil + appleM2); len(got) != 1 || got[0].Name != "Apple M2" {
		t.Errorf("one usable block of two: %s", gpuString(got))
	}
	// The SchedulerState dictionary also has a "Device Utilization %": only
	// PerformanceStatistics counts.
	noStats := strings.Replace(appleM2, `"PerformanceStatistics"`, `"PerformanceStatisticsOld"`, 1)
	if got := ParseIoregGPU(noStats); got != nil {
		t.Errorf("SchedulerState taken for the statistics: %s", gpuString(got))
	}
	// Output cut off in the middle of the statistics line.
	cut := appleM2[:strings.Index(appleM2, `"Device Utilization %"=37`)+len(`"Device Utilization %"=3`)]
	if got := ParseIoregGPU(cut); got != nil {
		t.Errorf("truncated: %s", gpuString(got))
	}
	cut = appleM2[:strings.Index(appleM2, `"PerformanceStatistics"`)]
	if got := ParseIoregGPU(cut); got != nil {
		t.Errorf("truncated before the statistics: %s", gpuString(got))
	}
	for _, junk := range []string{
		"",
		"\n\n",
		"ioreg: command not found\n",
		`"PerformanceStatistics" = {"Device Utilization %"=37}` + "\n", // no "+-o" block
		"+-o AGXAcceleratorG14G\n" + `      "PerformanceStatistics" = {"Device Utilization %"=abc}` + "\n",
		"+-o AGXAcceleratorG14G\n" + `      "PerformanceStatistics" = {"Device Utilization %"=}` + "\n",
		"+-o AGXAcceleratorG14G\n" + `      "PerformanceStatistics" = {"Device Utilization %"` + "\n",
		"+-o AGXAcceleratorG14G\n" + `      "PerformanceStatistics" = {"Device Utilization %=37}` + "\n",
		"\x00\xff+-o \x01{{{{}}}}=====\"\"\"\n",
	} {
		if got := ParseIoregGPU(junk); got != nil {
			t.Errorf("%q: %s", junk, gpuString(got))
		}
	}
}

// Keys with a comma inside the quotes ("VRAM,totalMB") and nested values
// do not throw the dictionary parser off.
func TestParseIoregDict(t *testing.T) {
	got, ok := parseIoregDict(`{"a"=1,"VRAM,totalMB"=4096,"n"={"x"=1,"y"=(1,2)},"s"="p,q}","d"=<0a0b>,"b"=Yes}`)
	if !ok {
		t.Fatal("not parsed")
	}
	want := map[string]string{"a": "1", "VRAM,totalMB": "4096", "n": `{"x"=1,"y"=(1,2)}`, "s": `"p,q}"`, "d": "<0a0b>", "b": "Yes"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v", got)
	}
	for _, bad := range []string{"", "{", `{"a"=1`, `{"a"`, `{a=1}`, `{"a"=1,}x`, `{"a"=(1,2}`} {
		if got, ok := parseIoregDict(bad); ok {
			t.Errorf("%q: parsed as %v", bad, got)
		}
	}
	if got, ok := parseIoregDict("{}"); !ok || len(got) != 0 {
		t.Errorf("{}: %v %v", got, ok)
	}
}

func gpuString(gs []GPU) string {
	if gs == nil {
		return "nil"
	}
	var b strings.Builder
	for _, g := range gs {
		fmt.Fprintf(&b, "{%q cores=%d pct=%v renderer=%s tiler=%s memUsed=%s memTotal=%s} ",
			g.Name, g.Cores, g.Pct, ptrString(g.Renderer), ptrString(g.Tiler), ptrString(g.MemUsed), ptrString(g.MemTotal))
	}
	return b.String()
}

func ptrString[T any](p *T) string {
	if p == nil {
		return "nil"
	}
	return fmt.Sprint(*p)
}

// Whatever ioreg prints, the parser does not panic and every GPU it
// returns has a name and a utilisation inside 0–100.
func FuzzParseIoregGPU(f *testing.F) {
	for _, seed := range []string{appleM2, intelOnlyDevice, amdVRAM, intelOnlyDevice + amdVRAM, "", "+-o X\n\"PerformanceStatistics\" = {\"Device Utilization %\"=1}\n"} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, text string) {
		for _, g := range ParseIoregGPU(text) {
			if g.Name == "" || g.Pct < 0 || g.Pct > 100 || math.IsNaN(g.Pct) {
				t.Fatalf("bad GPU %s from %q", gpuString([]GPU{g}), text)
			}
			for _, p := range []*float64{g.Renderer, g.Tiler} {
				if p != nil && (*p < 0 || *p > 100 || math.IsNaN(*p)) {
					t.Fatalf("bad figure %s from %q", gpuString([]GPU{g}), text)
				}
			}
		}
	})
}
