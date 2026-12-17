'use strict';

// The menu bar mini graphs (the v0.4 spec, "메뉴 막대 미니 그래프").
//
// render(kind, data, opts) draws one menu bar item's graph — the CPU's
// stacked user/system areas, the GPU and memory areas, the two network or disk I/O
// lines, the battery or storage bar — into an RGBA buffer and encodes it
// as a PNG, which main.js hands to tray.setImage through
// nativeImage.createFromBuffer(png, { scaleFactor: 2 }). The image is 1x
// 32×18 px (26×18 for the two bars), drawn at 2x, transparent behind, and
// in colour (not a template image): the graphs are the user's approved
// exception to the GRAY ZONE grey-only rule, so only the graph marks take
// the film point colours (2026-12, "surround and edge") and everything else
// stays grey. The battery and storage level bars are grey (zone VIII) while
// all is well and take edge amber or darkroom red only at the warn and bad
// levels: in the ordinary state the menu bar shows no status colour.
//
// Nothing here needs Electron, so node --test graph.test.js checks it.
// The rasteriser is a few hundred lines on purpose: every shape is drawn
// as vertical spans per sub-column (4 per device pixel), with the exact
// overlap of each span and each pixel row as its coverage, which gives
// anti-aliased areas and lines in one pass and renders in well under a
// millisecond. The PNG is written by hand (zlib's deflate does the only
// hard part), with a local CRC-32.

const zlib = require('node:zlib');

// The film point colours as graph series (web/style.css and tray.css have
// the same values as :root tokens).
const PALETTE = Object.freeze({
  g1: '#6FA8C9',    // series 1, slide cyan: CPU user, GPU, network down, disk read, memory
  g2: '#D8A24E',    // series 2, edge amber: CPU system, network up, disk write
  g3: '#6DB394',    // series 3, negative green: memory compressed (the popover and Monitor use it; not drawn here)
  level: '#C6C6C6', // a battery ≥ 20 and a storage bar below the warn threshold: neutral (zone VIII)
  warn: '#D8A24E',  // edge amber: battery 10–19, storage at the warn threshold
  bad: '#D2564A',   // darkroom red: battery < 10, storage at the bad threshold
  empty: '#303030', // no data: the empty bar's track
  grid: '#333333',  // the baseline under a graph that has something to show
  label: '#8A8A8A', // the bar outlines, and the baseline of a graph with nothing to show (the greys the design rules allow)
});

// MAX_SAMPLES is how many live samples a graph shows: 40 (≈ 80 s at the
// default 2-s interval). More are cut to the last 40.
const MAX_SAMPLES = 40;

// Sizes at 1x, in CSS px: the menu bar is 22 pt high, the image 18.
const HEIGHT = 18;
const WIDTH = Object.freeze({ cpu: 32, gpu: 32, memory: 32, network: 32, diskio: 32, battery: 26, storage: 26 });
const KINDS = Object.freeze(Object.keys(WIDTH));

const STACK_ALPHA = 0.55; // the stacked CPU bands
const FILL_ALPHA = 0.28;  // the area under a line
const SUB = 4;            // sub-columns per device pixel (horizontal anti-aliasing)

// ── colours ──────────────────────────────────────────────────────────────

// hexToRGB turns '#6FA8C9' into [r, g, b] in 0–1.
function hexToRGB(hex) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const RGB = {};
for (const k of Object.keys(PALETTE)) RGB[k] = hexToRGB(PALETTE[k]);

// ── canvas ───────────────────────────────────────────────────────────────

// Canvas is a straight-alpha RGBA float buffer, transparent to begin with.
// fillShape is the one drawing primitive: a shape is a function of a
// sub-column's x (device px, float) that returns the vertical spans the
// shape covers there as a flat array [y0, y1, y0', y1', ...] (or null),
// and each pixel row's coverage is the exact overlap of those spans with
// the row, averaged over the SUB sub-columns. The colour is composited
// over what is there with alpha × coverage ("over" in straight alpha).
class Canvas {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.px = new Float32Array(w * h * 4);
    this.cov = new Float32Array(h); // one column's coverage, reused
  }

  blend(i, rgb, a) {
    const p = this.px;
    const da = p[i + 3];
    const oa = a + da * (1 - a);
    if (oa <= 0) return;
    const k = da * (1 - a);
    p[i] = (rgb[0] * a + p[i] * k) / oa;
    p[i + 1] = (rgb[1] * a + p[i + 1] * k) / oa;
    p[i + 2] = (rgb[2] * a + p[i + 2] * k) / oa;
    p[i + 3] = oa;
  }

  fillShape(xa, xb, shape, rgb, alpha) {
    const { w, h, cov } = this;
    const x0 = Math.max(0, Math.floor(xa)), x1 = Math.min(w, Math.ceil(xb));
    for (let px = x0; px < x1; px++) {
      cov.fill(0);
      let any = false;
      for (let s = 0; s < SUB; s++) {
        const xc = px + (s + 0.5) / SUB;
        if (xc < xa || xc >= xb) continue;
        const spans = shape(xc);
        if (!spans) continue;
        for (let j = 0; j + 1 < spans.length; j += 2) {
          let y0 = spans[j], y1 = spans[j + 1];
          if (y0 > y1) { const t = y0; y0 = y1; y1 = t; }
          y0 = Math.max(0, y0);
          y1 = Math.min(h, y1);
          if (!(y1 > y0)) continue;
          any = true;
          const r0 = Math.floor(y0), r1 = Math.min(h - 1, Math.ceil(y1) - 1);
          for (let r = r0; r <= r1; r++) {
            const o = Math.min(y1, r + 1) - Math.max(y0, r);
            if (o > 0) cov[r] += o / SUB;
          }
        }
      }
      if (!any) continue;
      for (let r = 0; r < h; r++) {
        const c = cov[r];
        if (c > 0) this.blend((r * w + px) * 4, rgb, alpha * (c > 1 ? 1 : c));
      }
    }
  }

  // fillRect is a plain axis-aligned rectangle (device px).
  fillRect(x0, y0, x1, y1, rgb, alpha) {
    const span = [y0, y1];
    this.fillShape(x0, x1, () => span, rgb, alpha);
  }

  // toBytes quantises to 8-bit straight RGBA, as PNG colour type 6 wants.
  toBytes() {
    const p = this.px;
    const out = new Uint8Array(p.length);
    for (let i = 0; i < p.length; i++) {
      const v = Math.round(p[i] * 255);
      out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    return out;
  }
}

// ── shapes ───────────────────────────────────────────────────────────────

// rrect returns the shape of a rounded rectangle [x0,y0]–[x1,y1] with
// corner radius r (device px): one span per sub-column, shorter in the
// corners.
function rrect(x0, y0, x1, y1, r) {
  r = Math.max(0, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2));
  return (xc) => {
    if (xc < x0 || xc > x1) return null;
    let dx = 0;
    if (xc < x0 + r) dx = x0 + r - xc;
    else if (xc > x1 - r) dx = xc - (x1 - r);
    if (dx <= 0) return [y0, y1];
    if (dx >= r) return null;
    const dy = Math.sqrt(r * r - dx * dx);
    return [y0 + r - dy, y1 - r + dy];
  };
}

// ring is the outline of a rounded rectangle, t thick, drawn inside its
// bounds: the outer shape minus the inner one.
function ring(x0, y0, x1, y1, r, t) {
  const outer = rrect(x0, y0, x1, y1, r);
  const inner = rrect(x0 + t, y0 + t, x1 - t, y1 - t, Math.max(0, r - t));
  return (xc) => {
    const o = outer(xc);
    if (!o) return null;
    const i = inner(xc);
    if (!i) return o;
    return [o[0], i[0], i[1], o[1]];
  };
}

// curve is a piecewise-linear series: points at xs (equally spaced, step
// apart) with y values ys (device px). at(xc) interpolates (NaN outside
// the points); slope(xc) is the segment's dy/dx there.
function curve(xs, ys, step) {
  const n = xs.length;
  const seg = (xc) => {
    if (n < 2 || xc < xs[0] || xc > xs[n - 1]) return -1;
    let i = Math.floor((xc - xs[0]) / step);
    if (i >= n - 1) i = n - 2;
    if (i < 0) i = 0;
    return i;
  };
  return {
    at(xc) {
      const i = seg(xc);
      if (i < 0) return NaN;
      const f = (xc - xs[i]) / step;
      return ys[i] + (ys[i + 1] - ys[i]) * f;
    },
    slope(xc) {
      const i = seg(xc);
      return i < 0 ? 0 : (ys[i + 1] - ys[i]) / step;
    },
  };
}

// band is the area between two curves (or a curve and a flat y).
function band(top, bottom) {
  const topAt = typeof top === 'number' ? () => top : (xc) => top.at(xc);
  const botAt = typeof bottom === 'number' ? () => bottom : (xc) => bottom.at(xc);
  return (xc) => {
    const a = topAt(xc), b = botAt(xc);
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    return [a, b];
  };
}

// stroke is a line of thickness t along a curve: at each sub-column the
// vertical extent of a line that thick is t·√(1+m²), so steep segments
// stay as heavy as flat ones.
function stroke(c, t, maxExtent) {
  return (xc) => {
    const y = c.at(xc);
    if (Number.isNaN(y)) return null;
    const m = c.slope(xc);
    let hv = t * Math.sqrt(1 + m * m);
    if (hv > maxExtent) hv = maxExtent;
    return [y - hv / 2, y + hv / 2];
  };
}

// ── data ─────────────────────────────────────────────────────────────────

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };

// series keeps the last MAX_SAMPLES finite, non-negative numbers of a list
// (anything else counts as 0, so a hole never breaks the graph).
function series(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (let i = Math.max(0, v.length - MAX_SAMPLES); i < v.length; i++) {
    const n = num(v[i]);
    out.push(n > 0 ? n : 0);
  }
  return out;
}

// align pads the shorter series with zeros at the front so every series
// ends at the same (newest) sample.
function align(list) {
  const n = Math.max(...list.map((a) => a.length));
  return list.map((a) => (a.length === n ? a : new Array(n - a.length).fill(0).concat(a)));
}

// pctSeries is series() clamped to 100 as well: a percentage graph.
function pctSeries(v) {
  return series(v).map((n) => (n > 100 ? 100 : n));
}

function pctOf(v) {
  const n = num(v);
  return Number.isNaN(n) ? NaN : Math.max(0, Math.min(100, n));
}

const LEVELS = ['ok', 'warn', 'bad'];
function levelOf(v) {
  const l = String(v || '').toLowerCase();
  return LEVELS.includes(l) ? l : 'ok';
}

// normalize turns the data main.js hands over into what render draws:
// cpu {user:[], sys:[]} → {series:[user, sys]}; gpu {pct:[]} (the
// busiest GPU's pct per sample) → {series:[pct]}, clamped to 0–100;
// memory {pct:[]} → {series:[pct]}; network {down:[], up:[]} and diskio {read:[], write:[]}
// → {series:[a, b]}; battery {pct, charging} → {pct}; storage {pct, level}
// → {pct, level}. Series are cut to the last MAX_SAMPLES. An unknown kind
// throws.
function normalize(kind, data) {
  const d = data && typeof data === 'object' ? data : {};
  switch (kind) {
    case 'cpu': return { series: align([series(d.user), series(d.sys)]) };
    case 'gpu': return { series: [pctSeries(d.pct)] };
    case 'memory': return { series: [series(d.pct)] };
    case 'network': return { series: align([series(d.down), series(d.up)]) };
    case 'diskio': return { series: align([series(d.read), series(d.write)]) };
    case 'battery': return { pct: pctOf(d.pct) };
    case 'storage': return { pct: pctOf(d.pct), level: levelOf(d.level) };
    default: throw new Error('graph: unknown kind ' + String(kind));
  }
}

// dataKey is a cheap string that changes exactly when the image would:
// main.js compares it with the last one and skips the render (and the
// menu bar update) on a tick whose values did not move. The battery's
// charging flag is not in it: the bolt is in the title, not the image.
function dataKey(kind, data) {
  const n = normalize(kind, data);
  if (n.series) return kind + ':' + n.series.map((a) => a.join(',')).join('|');
  return kind + ':' + (Number.isNaN(n.pct) ? '' : n.pct) + (n.level ? ':' + n.level : '');
}

// ── the graphs ───────────────────────────────────────────────────────────

// Geometry shared by the four history graphs: the bottom 1x px is the
// baseline; the plot runs from half a px below the top edge down to it.
// Samples are a fixed step apart with the newest at the right edge, so a
// short history grows in from the right as iStat's does.
function plotGeometry(W, H, s) {
  const baseY = H - s;
  const top = 0.5 * s;
  const xr = W - 0.5 * s, xl = 0.5 * s;
  const step = (xr - xl) / (MAX_SAMPLES - 1);
  return { baseY, top, xr, step, yOf: (frac) => baseY - frac * (baseY - top) };
}

// curveOf builds the curve of one series of fractions (0–1). A single
// sample gets a flat stub one step long so it shows as a short line.
function curveOf(fracs, geo) {
  const n = fracs.length;
  const xs = [], ys = [];
  if (n === 1) { xs.push(geo.xr - geo.step); ys.push(geo.yOf(fracs[0])); }
  for (let i = 0; i < n; i++) { xs.push(geo.xr - (n - 1 - i) * geo.step); ys.push(geo.yOf(fracs[i])); }
  return curve(xs, ys, geo.step);
}

function drawBaseline(c, geo, rgb) {
  c.fillRect(0, geo.baseY, c.w, c.h, rgb, 1);
}

// drawCPU: user (g1) stacked under system (g2) on a 100 % scale, each band
// with a 1-px edge line in its colour so the bands read on any menu bar.
// The user edge is drawn last, over the system edge: at low load the two
// edges lie almost on top of each other, and the g1 cyan reads on a light
// menu bar better than the g2 amber alone (about 2.2:1 against 1.9:1 on #ECECEC).
function drawCPU(c, geo, s, [user, sys]) {
  const u = user.map((v) => Math.min(100, v) / 100);
  const t = user.map((v, i) => Math.min(100, v + sys[i]) / 100);
  const cu = curveOf(u, geo), ct = curveOf(t, geo);
  c.fillShape(0, c.w, band(cu, geo.baseY), RGB.g1, STACK_ALPHA);
  c.fillShape(0, c.w, band(ct, cu), RGB.g2, STACK_ALPHA);
  c.fillShape(0, c.w, stroke(ct, s, c.h), RGB.g2, 1);
  c.fillShape(0, c.w, stroke(cu, s, c.h), RGB.g1, 1);
}

// drawLines: one or two series on the window's own scale (the maximum
// over every value shown), each an area at FILL_ALPHA under a 1-px line;
// the lines last to first, so the g1 line lies on top where they meet (it
// reads a little better on a light menu bar than the g2 amber). For memory and
// the GPU the scale is 100 % and the one line is g1.
function drawLines(c, geo, s, list, colours, max) {
  const curves = list.map((a) => curveOf(a.map((v) => Math.min(1, v / max)), geo));
  curves.forEach((cv, i) => c.fillShape(0, c.w, band(cv, geo.baseY), colours[i], FILL_ALPHA));
  for (let i = curves.length - 1; i >= 0; i--) c.fillShape(0, c.w, stroke(curves[i], s, c.h), colours[i], 1);
}

// drawSeries: a graph with nothing to show — no samples yet (right after
// launch, a failed poll) or a window that is all zero (an idle network,
// disk or GPU) — is its baseline alone, in the label grey: #8A8A8A reads on a
// light and on a dark menu bar (about 2.9:1 and 4.9:1), where the #303030
// / #333333 of the app's own graphs would vanish on a dark one (≈1.3:1) and
// leave the item a blank gap. Under a graph that shows something the
// baseline is the quiet grid grey.
function drawSeries(c, kind, list, s) {
  const geo = plotGeometry(c.w, c.h, s);
  const n = Math.max(0, ...list.map((a) => a.length));
  const pctScale = kind === 'memory' || kind === 'gpu';
  const peak = Math.max(0, ...list.map((a) => Math.max(0, ...a)));
  const max = pctScale ? 100 : peak;
  if (n === 0 || !(peak > 0)) { drawBaseline(c, geo, RGB.label); return; }
  drawBaseline(c, geo, RGB.grid);
  if (kind === 'cpu') drawCPU(c, geo, s, list);
  else drawLines(c, geo, s, list, pctScale ? [RGB.g1] : [RGB.g1, RGB.g2], max);
}

// batteryLevel is the level of a battery at pct: ok ≥ 20, warn 10–19, bad < 10.
function batteryLevel(pct) {
  return pct >= 20 ? 'ok' : pct >= 10 ? 'warn' : 'bad';
}

// drawBattery: a battery outline (label grey, so it shows on a light or a
// dark menu bar) with its nub, an empty-grey track inside and the level:
// the light level grey while ok (it stands out of the dark track on either
// menu bar), edge amber or darkroom red when low. No percent → the empty battery.
function drawBattery(c, s, pct) {
  const x0 = 1 * s, x1 = 23 * s, y0 = 4.5 * s, y1 = 13.5 * s;
  c.fillShape(x0, x1, ring(x0, y0, x1, y1, 2 * s, s), RGB.label, 1);
  c.fillShape(x1, 25 * s, rrect(x1, 7.25 * s, 25 * s, 10.75 * s, 0.75 * s), RGB.label, 1);
  const tx0 = x0 + s, tx1 = x1 - s, ty0 = y0 + s, ty1 = y1 - s;
  c.fillShape(tx0, tx1, rrect(tx0, ty0, tx1, ty1, s), RGB.empty, 1);
  if (Number.isNaN(pct)) return;
  const fx0 = tx0 + s, fy0 = ty0 + s, fy1 = ty1 - s;
  const full = tx1 - s - fx0;
  const wdt = pct > 0 ? Math.max(s, full * pct / 100) : 0;
  const level = batteryLevel(pct);
  if (wdt > 0) c.fillShape(fx0, fx0 + wdt, rrect(fx0, fy0, fx0 + wdt, fy1, s), level === 'ok' ? RGB.level : RGB[level], 1);
}

// drawStorage: the fullest volume as a horizontal bar — the level grey
// while ok, edge amber or darkroom red past the engine's thresholds (the
// caller decides the level). No percent → the empty track.
function drawStorage(c, s, pct, level) {
  const x0 = 1 * s, x1 = 25 * s, y0 = 6 * s, y1 = 12 * s;
  c.fillShape(x0, x1, ring(x0, y0, x1, y1, 1.5 * s, s), RGB.label, 1);
  const tx0 = x0 + s, tx1 = x1 - s, ty0 = y0 + s, ty1 = y1 - s;
  c.fillShape(tx0, tx1, rrect(tx0, ty0, tx1, ty1, 0.5 * s), RGB.empty, 1);
  if (Number.isNaN(pct)) return;
  const full = tx1 - tx0;
  const wdt = pct > 0 ? Math.max(s, full * pct / 100) : 0;
  const colour = level === 'ok' ? RGB.level : RGB[level];
  if (wdt > 0) c.fillShape(tx0, tx0 + wdt, rrect(tx0, ty0, tx0 + wdt, ty1, 0.5 * s), colour, 1);
}

// render draws one item's graph and returns it as a PNG (RGBA, 8-bit,
// non-interlaced). opts: scale (device px per CSS px, default 2), width
// and height (CSS px; the defaults are the spec's 32/26 × 18).
function render(kind, data, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const norm = normalize(kind, data);
  const scale = num(o.scale) > 0 ? num(o.scale) : 2;
  const width = num(o.width) > 0 ? num(o.width) : WIDTH[kind];
  const height = num(o.height) > 0 ? num(o.height) : HEIGHT;
  const W = Math.max(1, Math.round(width * scale)), H = Math.max(1, Math.round(height * scale));
  const c = new Canvas(W, H);
  // The bars are laid out for a 26-px-wide image; a different width
  // scales their geometry with it.
  const bs = scale * (width / WIDTH[kind]);
  if (kind === 'battery') drawBattery(c, bs, norm.pct);
  else if (kind === 'storage') drawStorage(c, bs, norm.pct, norm.level);
  else drawSeries(c, kind, norm.series, scale);
  return encodePNG(W, H, c.toBytes());
}

// ── PNG ──────────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

// crc32 is the PNG (ISO 3309 / zlib) CRC-32 of a byte buffer.
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'latin1');
  data.copy ? data.copy(out, 8) : out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

// encodePNG writes w×h straight-alpha RGBA bytes as a PNG: colour type 6,
// bit depth 8, filter type 0 on every scanline, one deflated IDAT.
function encodePNG(w, h, rgba) {
  if (rgba.length !== w * h * 4) throw new Error('encodePNG: ' + rgba.length + ' bytes for ' + w + '×' + h);
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // colour type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter method
  ihdr[12] = 0; // not interlaced
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

module.exports = {
  PALETTE, MAX_SAMPLES, HEIGHT, WIDTH, KINDS, STACK_ALPHA, FILL_ALPHA,
  render, normalize, dataKey, batteryLevel, hexToRGB, encodePNG, crc32,
};
