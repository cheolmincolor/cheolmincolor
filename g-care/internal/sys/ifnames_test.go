package sys

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

// networksetupFixture is `networksetup -listallhardwareports` on a Mac
// Studio with a USB Ethernet adapter and an iPhone attached (macOS 15):
// the leading blank line, "N/A" for the bridge and the VLAN trailer are
// as the tool prints them.
const networksetupFixture = `
Hardware Port: Ethernet
Device: en1
Ethernet Address: 3c:a6:f6:12:34:56

Hardware Port: USB 10/100/1000 LAN
Device: en5
Ethernet Address: 00:e0:4c:68:01:a2

Hardware Port: Wi-Fi
Device: en0
Ethernet Address: 3c:a6:f6:ab:cd:ef

Hardware Port: Thunderbolt Bridge
Device: bridge0
Ethernet Address: N/A

Hardware Port: Thunderbolt 1
Device: en2
Ethernet Address: 36:9a:1b:22:33:41

Hardware Port: iPhone USB
Device: en7
Ethernet Address: 8e:2a:b4:10:20:30

VLAN Configurations
===================
`

func TestParseHardwarePorts(t *testing.T) {
	want := map[string]string{
		"en0":     "Wi-Fi",
		"en1":     "Ethernet",
		"en5":     "USB 10/100/1000 LAN",
		"bridge0": "Thunderbolt Bridge",
		"en2":     "Thunderbolt 1",
		"en7":     "iPhone USB",
	}
	if got := ParseHardwarePorts(networksetupFixture); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v\nwant %v", got, want)
	}
	// CRLF line ends and a configured VLAN after the trailer: the VLAN's
	// own "Device" lines must not become ports.
	withVLAN := strings.ReplaceAll(networksetupFixture, "\n", "\r\n") +
		"VLAN User Defined Name: Studio\r\nParent Device: en0\r\nDevice (VLAN) Name: vlan0\r\nTag: 20\r\n"
	if got := ParseHardwarePorts(withVLAN); !reflect.DeepEqual(got, want) {
		t.Fatalf("CRLF + VLAN: got %v", got)
	}
	// A "Device" line with no port before it, or a block cut short, names nothing.
	odd := "Device: en9\n\nHardware Port: Wi-Fi\n\nDevice: en3\nHardware Port: Ethernet\nDevice:\n"
	if got := ParseHardwarePorts(odd); len(got) != 0 {
		t.Fatalf("odd input: %v", got)
	}
	for _, empty := range []string{"", "VLAN Configurations\n===================\n", "networksetup: command not found\n"} {
		if got := ParseHardwarePorts(empty); len(got) != 0 {
			t.Errorf("%q: %v", empty, got)
		}
	}
}

func TestFirstIPv4(t *testing.T) {
	_, v6, _ := net.ParseCIDR("fe80::1c2e:3dff:fe4a:5b6c/64")
	addrs := []net.Addr{
		&net.IPNet{IP: v6.IP, Mask: v6.Mask},
		&net.IPNet{IP: net.ParseIP("192.168.1.23"), Mask: net.CIDRMask(24, 32)},
		&net.IPNet{IP: net.ParseIP("10.0.0.2"), Mask: net.CIDRMask(8, 32)},
	}
	if got := FirstIPv4(addrs); got != "192.168.1.23" {
		t.Errorf("got %q", got)
	}
	if got := FirstIPv4([]net.Addr{&net.IPAddr{IP: net.ParseIP("172.16.0.9")}}); got != "172.16.0.9" {
		t.Errorf("IPAddr: %q", got)
	}
	if got := FirstIPv4(addrs[:1]); got != "" {
		t.Errorf("IPv6 only: %q", got)
	}
	if got := FirstIPv4(nil); got != "" {
		t.Errorf("none: %q", got)
	}
}

// ifaceAddrs reads the real tables: whatever it returns is a kept
// interface with a dotted IPv4 address, and loopback is never listed.
func TestIfaceAddrs(t *testing.T) {
	m := ifaceAddrs()
	for name, a := range m {
		if !KeepIface(name) {
			t.Errorf("%s is filtered out of the traffic and should not be looked up", name)
		}
		if ip := net.ParseIP(a); ip == nil || ip.To4() == nil {
			t.Errorf("%s: %q is not an IPv4 address", name, a)
		}
	}
	if _, ok := m["lo"]; ok {
		t.Error("loopback listed")
	}
	t.Logf("addresses: %v", m)
}

func TestDescribeIfaces(t *testing.T) {
	ifs := []Iface{{Name: "en0", Down: 5}, {Name: "en5"}, {Name: "en9", Label: "stale", Addr: "1.2.3.4"}}
	describeIfaces(ifs, map[string]string{"en0": "Wi-Fi", "en5": "USB 10/100/1000 LAN"}, map[string]string{"en0": "192.168.1.23"})
	want := []Iface{
		{Name: "en0", Label: "Wi-Fi", Addr: "192.168.1.23", Down: 5},
		{Name: "en5", Label: "USB 10/100/1000 LAN"},
		{Name: "en9", Label: "en9"}, // unknown: the device name, no address
	}
	if !reflect.DeepEqual(ifs, want) {
		t.Fatalf("got %+v", ifs)
	}
	// The wire shape /api/live serves.
	b, _ := json.Marshal(ifs[0])
	if string(b) != `{"name":"en0","label":"Wi-Fi","addr":"192.168.1.23","down":5,"up":0}` {
		t.Errorf("json = %s", b)
	}
	b, _ = json.Marshal(Iface{Name: "en7"})
	if string(b) != `{"name":"en7","label":"","addr":"","down":0,"up":0}` {
		t.Errorf("zero json = %s", b) // addr is always present, "" when none
	}
	// No names at all (Linux, or networksetup failed): device names.
	ifs = []Iface{{Name: "eth0"}}
	describeIfaces(ifs, nil, nil)
	if ifs[0].Label != "eth0" || ifs[0].Addr != "" {
		t.Fatalf("no names: %+v", ifs[0])
	}
}

// fakePorts is a networksetup that answers only when told to.
type fakePorts struct {
	mu      sync.Mutex
	calls   int
	release chan struct{}
	out     string
	err     error
}

func (f *fakePorts) run(ctx context.Context) (string, error) {
	f.mu.Lock()
	f.calls++
	rel, out, err := f.release, f.out, f.err
	f.mu.Unlock()
	if rel != nil {
		select {
		case <-rel:
		case <-ctx.Done():
			return "", ctx.Err()
		}
	}
	return out, err
}

func (f *fakePorts) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls
}

// waitIdle waits until no read is running.
func waitIdle(t *testing.T, p *portLabels) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		p.mu.Lock()
		idle := p.cancel == nil
		p.mu.Unlock()
		if idle {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("the read never ended")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestPortLabelsCache(t *testing.T) {
	now := time.Date(2026, 12, 5, 9, 0, 0, 0, time.UTC)
	var clock sync.Mutex
	f := &fakePorts{release: make(chan struct{}), out: networksetupFixture}
	p := newPortLabels(f.run)
	p.now = func() time.Time { clock.Lock(); defer clock.Unlock(); return now }
	advance := func(d time.Duration) { clock.Lock(); now = now.Add(d); clock.Unlock() }

	// A slow command never holds up the caller: nothing yet, one read running.
	start := time.Now()
	if l := p.Labels(); l != nil {
		t.Fatalf("before the first read: %v", l)
	}
	if p.Labels() != nil || p.Labels() != nil {
		t.Fatal("still nothing while the read runs")
	}
	if time.Since(start) > 500*time.Millisecond {
		t.Fatal("Labels waited for the command")
	}
	for i := 0; f.count() == 0 && i < 300; i++ {
		time.Sleep(5 * time.Millisecond) // the read's goroutine starts
	}
	if n := f.count(); n != 1 {
		t.Fatalf("calls while running: %d, want 1", n)
	}
	close(f.release)
	waitIdle(t, p)
	if l := p.Labels(); l["en0"] != "Wi-Fi" || l["en5"] != "USB 10/100/1000 LAN" {
		t.Fatalf("after the read: %v", l)
	}

	// Cached for five minutes, read again after.
	advance(PortLabelsEvery - time.Second)
	p.Labels()
	if n := f.count(); n != 1 {
		t.Fatalf("calls within 5 min: %d", n)
	}
	advance(time.Second)
	f.mu.Lock()
	f.out = "Hardware Port: Ethernet\nDevice: en0\n"
	f.mu.Unlock()
	p.Labels()
	waitIdle(t, p)
	if n, l := f.count(), p.Labels(); n != 2 || l["en0"] != "Ethernet" || len(l) != 1 {
		t.Fatalf("refresh: calls %d labels %v", n, l)
	}

	// A failed read keeps the last good names and waits the full period.
	advance(PortLabelsEvery)
	f.mu.Lock()
	f.err = errors.New("exit status 1")
	f.mu.Unlock()
	p.Labels()
	waitIdle(t, p)
	if l := p.Labels(); l["en0"] != "Ethernet" {
		t.Fatalf("after a failure: %v", l)
	}
	advance(time.Minute)
	p.Labels()
	if n := f.count(); n != 3 {
		t.Fatalf("retried before 5 min: %d calls", n)
	}
}

func TestPortLabelsFirstFailure(t *testing.T) {
	f := &fakePorts{err: errors.New("no such file")}
	p := newPortLabels(f.run)
	p.Labels()
	waitIdle(t, p)
	if l := p.Labels(); len(l) != 0 {
		t.Fatalf("failure: %v", l)
	}
	ifs := []Iface{{Name: "en0"}}
	describeIfaces(ifs, p.Labels(), nil)
	if ifs[0].Label != "en0" {
		t.Fatalf("label after failure: %q", ifs[0].Label)
	}
}

// Stop kills a running read and waits for it; a read cut short is not
// an attempt, so the next Labels starts another at once.
func TestPortLabelsStop(t *testing.T) {
	f := &fakePorts{release: make(chan struct{}), out: networksetupFixture}
	p := newPortLabels(f.run)
	p.Stop() // nothing running: no-op
	p.Labels()
	done := make(chan struct{})
	go func() { p.Stop(); close(done) }()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("Stop hung on a running read")
	}
	p.mu.Lock()
	at, labels := p.at, p.labels
	p.mu.Unlock()
	if !at.IsZero() || labels != nil {
		t.Fatalf("a stopped read counted: at %v labels %v", at, labels)
	}
	close(f.release)
	p.Labels()
	waitIdle(t, p)
	if n, l := f.count(), p.Labels(); n != 2 || l["en0"] != "Wi-Fi" {
		t.Fatalf("after Stop: calls %d labels %v", n, l)
	}
}
