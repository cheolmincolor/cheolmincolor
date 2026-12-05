package sys

import (
	"bufio"
	"context"
	"log"
	"net"
	"strings"
	"sync"
	"time"
)

// This file names the network interfaces for the v0.5 network popover:
// the friendly name macOS shows ("Wi-Fi", "Thunderbolt Bridge") from
// `networksetup -listallhardwareports`, and the first IPv4 address from
// Go's net package. Neither makes a request off the machine.

// PortLabelsEvery is how often the friendly names are read again: the
// hardware ports change only when an adapter is plugged in or set up.
const PortLabelsEvery = 5 * time.Minute

// portLabelsTimeout bounds one run of networksetup.
const portLabelsTimeout = 15 * time.Second

// ParseHardwarePorts parses `networksetup -listallhardwareports` into
// device → hardware port name ("en0" → "Wi-Fi"). Each port is a block of
// "Hardware Port: <name>", "Device: <dev>" and "Ethernet Address: …";
// the "VLAN Configurations" trailer and anything after it are ignored.
func ParseHardwarePorts(text string) map[string]string {
	out := map[string]string{}
	port := ""
	sc := bufio.NewScanner(strings.NewReader(text))
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if strings.HasPrefix(line, "VLAN Configurations") {
			break
		}
		key, val, ok := strings.Cut(line, ":")
		if !ok {
			if line == "" {
				port = "" // a blank line ends the block
			}
			continue
		}
		val = strings.TrimSpace(val)
		switch strings.TrimSpace(key) {
		case "Hardware Port":
			port = val
		case "Device":
			if port != "" && val != "" {
				out[val] = port
			}
			port = ""
		}
	}
	return out
}

// FirstIPv4 is the first IPv4 address in addrs, "" when there is none.
func FirstIPv4(addrs []net.Addr) string {
	for _, a := range addrs {
		var ip net.IP
		switch v := a.(type) {
		case *net.IPNet:
			ip = v.IP
		case *net.IPAddr:
			ip = v.IP
		}
		if ip4 := ip.To4(); ip4 != nil {
			return ip4.String()
		}
	}
	return ""
}

// ifaceAddrs maps every interface that has an IPv4 address to its first
// one. It reads the kernel's tables (no request leaves the machine); on
// error the map is empty and every Addr stays "".
func ifaceAddrs() map[string]string {
	out := map[string]string{}
	ifs, err := net.Interfaces()
	if err != nil {
		return out
	}
	for _, ifi := range ifs {
		if !KeepIface(ifi.Name) {
			continue // never shown: spare the per-interface lookup
		}
		addrs, err := ifi.Addrs()
		if err != nil {
			continue
		}
		if a := FirstIPv4(addrs); a != "" {
			out[ifi.Name] = a
		}
	}
	return out
}

// describeIfaces fills each interface's Label (from labels, else the
// device name) and Addr (from addrs, else "").
func describeIfaces(ifs []Iface, labels, addrs map[string]string) {
	for i := range ifs {
		ifs[i].Label = ifs[i].Name
		if l := labels[ifs[i].Name]; l != "" {
			ifs[i].Label = l
		}
		ifs[i].Addr = addrs[ifs[i].Name]
	}
}

// portLabels caches the friendly interface names. Labels never waits for
// the command: when the names are due (none yet, or the last read is
// PortLabelsEvery old) it starts a read in the background and returns
// what it has, so a slow networksetup never delays a sampling tick. A
// failed read keeps the names from the last good one (none at first:
// the device names stand in); a read cut short by Stop does not count,
// so the next Start tries again at once.
type portLabels struct {
	run   func(ctx context.Context) (string, error) // the command's output
	every time.Duration
	now   func() time.Time

	mu      sync.Mutex
	labels  map[string]string // replaced, never changed in place
	at      time.Time         // when the last read ended; zero: never
	cancel  context.CancelFunc
	done    chan struct{} // closed when the running read ends
	failLog bool          // the first failure has been logged
}

func newPortLabels(run func(ctx context.Context) (string, error)) *portLabels {
	return &portLabels{run: run, every: PortLabelsEvery, now: time.Now}
}

// Labels returns device → friendly name (possibly nil), starting a
// background read when one is due and none is running.
func (p *portLabels) Labels() map[string]string {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.cancel == nil && (p.at.IsZero() || p.now().Sub(p.at) >= p.every) {
		ctx, cancel := context.WithTimeout(context.Background(), portLabelsTimeout)
		p.cancel, p.done = cancel, make(chan struct{})
		go p.read(ctx, cancel, p.done)
	}
	return p.labels
}

func (p *portLabels) read(ctx context.Context, cancel context.CancelFunc, done chan struct{}) {
	text, err := p.run(ctx)
	stopped := err != nil && ctx.Err() == context.Canceled
	cancel()
	p.mu.Lock()
	defer p.mu.Unlock()
	defer close(done)
	p.cancel, p.done = nil, nil
	if stopped {
		return // Stop cut it short: not an attempt
	}
	p.at = p.now()
	if err != nil {
		if !p.failLog {
			log.Printf("live: networksetup: %v; interfaces keep their device names", err)
			p.failLog = true
		}
		return
	}
	p.labels = ParseHardwarePorts(text)
}

// Stop ends a running read (killing the command) and waits for it.
func (p *portLabels) Stop() {
	p.mu.Lock()
	cancel, done := p.cancel, p.done
	p.mu.Unlock()
	if cancel == nil {
		return
	}
	cancel()
	<-done
}
