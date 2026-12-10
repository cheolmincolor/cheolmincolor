package sys

import (
	"math"
	"strconv"
	"strings"
)

// This file reads GPU usage (v0.6) from `ioreg -r -d 1 -w 0 -c
// IOAccelerator`: every accelerator (Apple Silicon AGX, Intel, AMD) has a
// "PerformanceStatistics" dictionary with "Device Utilization %", the
// figure Activity Monitor's GPU History draws. No sudo, no cgo.

// GPU is one graphics processor's reading. Name and Pct are always set;
// a figure the driver does not publish is nil (served as null), never a
// made-up 0. Memory is in bytes.
type GPU struct {
	Name     string   `json:"name"`
	Cores    int      `json:"cores"` // 0: unknown
	Pct      float64  `json:"pct"`   // device utilisation, 0–100
	Renderer *float64 `json:"renderer"`
	Tiler    *float64 `json:"tiler"`
	MemUsed  *uint64  `json:"memUsed"`
	MemTotal *uint64  `json:"memTotal"`
}

// ioreg property and statistics keys.
const (
	ioregStats        = "PerformanceStatistics"
	ioregDeviceUtil   = "Device Utilization %"
	ioregActivity     = "GPU Activity(%)" // older drivers
	ioregRendererUtil = "Renderer Utilization %"
	ioregTilerUtil    = "Tiler Utilization %"
	ioregInUseMem     = "In use system memory" // Apple Silicon (unified memory)
	ioregVRAMUsed     = "vramUsedBytes"        // AMD
	ioregVRAMTotalMB  = "VRAM,totalMB"
	ioregModel        = "model"
	ioregCoreCount    = "gpu-core-count"
	ioregClass        = "IOClass"
)

// ParseIoregGPU parses `ioreg -r -d 1 -w 0 -c IOAccelerator` into one GPU
// per accelerator block, in ioreg's order. A block whose statistics have
// neither "Device Utilization %" nor "GPU Activity(%)" is dropped; nil
// when no block is left (no GPU, a virtual machine, garbage).
func ParseIoregGPU(text string) []GPU {
	var out []GPU
	var cur *ioregBlock
	flush := func() {
		if cur != nil {
			if g, ok := cur.gpu(); ok {
				out = append(out, g)
			}
		}
		cur = nil
	}
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimRight(line, "\r")
		if rest, ok := strings.CutPrefix(strings.TrimLeft(line, " |"), "+-o "); ok {
			flush()
			cur = &ioregBlock{class: ioregHeaderClass(rest), props: map[string]string{}}
			continue
		}
		if cur == nil {
			continue
		}
		if k, v, ok := ioregProperty(line); ok {
			if _, seen := cur.props[k]; !seen {
				cur.props[k] = v
			}
		}
	}
	flush()
	return out
}

// ioregBlock is one "+-o" entry: the class from its header line and its
// top-level properties as raw text.
type ioregBlock struct {
	class string
	props map[string]string
}

func (b *ioregBlock) gpu() (GPU, bool) {
	stats, ok := parseIoregDict(b.props[ioregStats])
	if !ok {
		return GPU{}, false
	}
	pct, ok := ioregPct(stats[ioregDeviceUtil])
	if !ok {
		if pct, ok = ioregPct(stats[ioregActivity]); !ok {
			return GPU{}, false
		}
	}
	g := GPU{Pct: pct}
	if v, ok := ioregPct(stats[ioregRendererUtil]); ok {
		g.Renderer = &v
	}
	if v, ok := ioregPct(stats[ioregTilerUtil]); ok {
		g.Tiler = &v
	}
	if v, ok := ioregUint(stats[ioregInUseMem]); ok {
		g.MemUsed = &v
	} else if v, ok := ioregUint(stats[ioregVRAMUsed]); ok {
		g.MemUsed = &v
	}
	mb, ok := ioregUint(b.props[ioregVRAMTotalMB])
	if !ok {
		mb, ok = ioregUint(stats[ioregVRAMTotalMB])
	}
	if ok && mb > 0 && mb < 1<<40 {
		total := mb << 20
		g.MemTotal = &total
	}
	if n, ok := ioregUint(b.props[ioregCoreCount]); ok && n < 1<<16 {
		g.Cores = int(n)
	}
	g.Name = ioregString(b.props[ioregModel])
	if g.Name == "" {
		class := ioregString(b.props[ioregClass])
		if class == "" {
			class = b.class
		}
		g.Name = gpuNameForClass(class)
	}
	return g, true
}

// gpuNameForClass names a GPU whose driver has no "model" from its
// accelerator class.
func gpuNameForClass(class string) string {
	switch {
	case strings.HasPrefix(class, "AGX"):
		return "Apple GPU"
	case strings.HasPrefix(class, "Intel"):
		return "Intel Graphics"
	case strings.HasPrefix(class, "AMD"):
		return "AMD Radeon"
	}
	return "GPU"
}

// ioregHeaderClass takes the class from a "+-o" line's remainder
// ("AGXAcceleratorG14G  <class AGXAcceleratorG14G, id 0x…>"), or the
// entry name when there is no "<class" part.
func ioregHeaderClass(rest string) string {
	if _, after, ok := strings.Cut(rest, "<class "); ok {
		name, _, _ := strings.Cut(after, ",")
		name, _, _ = strings.Cut(name, ">")
		return strings.TrimSpace(name)
	}
	fields := strings.Fields(rest)
	if len(fields) == 0 {
		return ""
	}
	return fields[0]
}

// ioregProperty splits a `"key" = value` line.
func ioregProperty(line string) (key, val string, ok bool) {
	line = strings.TrimSpace(line)
	if !strings.HasPrefix(line, `"`) {
		return "", "", false
	}
	end := strings.IndexByte(line[1:], '"')
	if end < 0 {
		return "", "", false
	}
	key = line[1 : 1+end]
	rest, ok := strings.CutPrefix(strings.TrimSpace(line[2+end:]), "=")
	if !ok {
		return "", "", false
	}
	return key, strings.TrimSpace(rest), true
}

// parseIoregDict parses one ioreg dictionary, `{"key"=value,…}`, into
// key → raw value text. Keys are quoted and may hold commas ("VRAM,
// totalMB"); values may be nested dictionaries, arrays, <data> or quoted
// strings. Anything malformed or cut short gives false.
func parseIoregDict(s string) (map[string]string, bool) {
	s = strings.TrimSpace(s)
	if !strings.HasPrefix(s, "{") {
		return nil, false
	}
	out := map[string]string{}
	i := 1
	skip := func() {
		for i < len(s) && (s[i] == ' ' || s[i] == '\t') {
			i++
		}
	}
	skip()
	if i < len(s) && s[i] == '}' {
		return out, strings.TrimSpace(s[i+1:]) == ""
	}
	for {
		skip()
		if i >= len(s) || s[i] != '"' {
			return nil, false
		}
		end := strings.IndexByte(s[i+1:], '"')
		if end < 0 {
			return nil, false
		}
		key := s[i+1 : i+1+end]
		i += end + 2
		skip()
		if i >= len(s) || s[i] != '=' {
			return nil, false
		}
		i++
		start := i
		var closers []byte
		inQuote := false
	value:
		for ; i < len(s); i++ {
			c := s[i]
			if inQuote {
				if c == '"' {
					inQuote = false
				}
				continue
			}
			switch c {
			case '"':
				inQuote = true
			case '{':
				closers = append(closers, '}')
			case '(':
				closers = append(closers, ')')
			case '<':
				closers = append(closers, '>')
			case '}', ')', '>':
				if n := len(closers); n > 0 {
					if closers[n-1] != c {
						return nil, false
					}
					closers = closers[:n-1]
				} else if c == '}' {
					break value // the dictionary's own end
				} else if c == ')' {
					return nil, false
				}
			case ',':
				if len(closers) == 0 {
					break value
				}
			}
		}
		if i >= len(s) {
			return nil, false // cut short
		}
		val := strings.TrimSpace(s[start:i])
		if val == "" {
			return nil, false
		}
		out[key] = val
		if s[i] == '}' {
			return out, strings.TrimSpace(s[i+1:]) == ""
		}
		i++ // ','
	}
}

// ioregPct reads a utilisation figure, clamped to 0–100.
func ioregPct(raw string) (float64, bool) {
	if raw == "" {
		return 0, false
	}
	f, err := strconv.ParseFloat(raw, 64)
	if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
		return 0, false
	}
	return math.Min(100, math.Max(0, f)), true
}

// ioregUint reads a non-negative integer (decimal, or hex with 0x).
func ioregUint(raw string) (uint64, bool) {
	if raw == "" {
		return 0, false
	}
	base := 10
	if h, ok := strings.CutPrefix(raw, "0x"); ok {
		raw, base = h, 16
	}
	v, err := strconv.ParseUint(raw, base, 64)
	return v, err == nil
}

// ioregString reads a quoted string ("Apple M2") or a string kept as
// data (<"Apple M2">); "" for anything else.
func ioregString(raw string) string {
	if strings.HasPrefix(raw, "<") && strings.HasSuffix(raw, ">") {
		raw = raw[1 : len(raw)-1]
	}
	if len(raw) < 2 || raw[0] != '"' || raw[len(raw)-1] != '"' {
		return ""
	}
	return strings.TrimSpace(raw[1 : len(raw)-1])
}
