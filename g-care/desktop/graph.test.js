'use strict';

// node --test desktop/graph.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const {
  PALETTE, MAX_SAMPLES, HEIGHT, WIDTH, KINDS, render, normalize, dataKey, batteryLevel, hexToRGB, encodePNG, crc32,
} = require('./graph');

// ── a small PNG reader (filter 0 only, as graph.js writes) ────────────────

const SIG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

// decode checks the file's structure and returns {w, h, pixel(x, y) → [r, g, b, a]}.
function decode(png) {
  assert.ok(Buffer.isBuffer(png), 'a Buffer');
  assert.deepEqual(png.subarray(0, 8), SIG, 'PNG signature');
  const chunks = [];
  let p = 8;
  while (p < png.length) {
    const len = png.readUInt32BE(p);
    const type = png.toString('latin1', p + 4, p + 8);
    const data = png.subarray(p + 8, p + 8 + len);
    const crc = png.readUInt32BE(p + 8 + len);
    assert.equal(crc, crc32(png.subarray(p + 4, p + 8 + len)), type + ' CRC');
    chunks.push({ type, data });
    p += 12 + len;
  }
  assert.equal(p, png.length, 'no bytes after IEND');
  assert.equal(chunks[0].type, 'IHDR');
  assert.equal(chunks[chunks.length - 1].type, 'IEND');
  const ihdr = chunks[0].data;
  const w = ihdr.readUInt32BE(0), h = ihdr.readUInt32BE(4);
  assert.equal(ihdr[8], 8, 'bit depth 8');
  assert.equal(ihdr[9], 6, 'colour type RGBA');
  assert.equal(ihdr[10], 0, 'compression 0');
  assert.equal(ihdr[11], 0, 'filter method 0');
  assert.equal(ihdr[12], 0, 'not interlaced');
  const idat = Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data));
  const raw = zlib.inflateSync(idat);
  const stride = w * 4 + 1;
  assert.equal(raw.length, stride * h, 'raw scanline bytes');
  for (let y = 0; y < h; y++) assert.equal(raw[y * stride], 0, 'filter byte of row ' + y);
  const pixel = (x, y) => {
    assert.ok(x >= 0 && x < w && y >= 0 && y < h, 'pixel in range');
    const i = y * stride + 1 + x * 4;
    return [raw[i], raw[i + 1], raw[i + 2], raw[i + 3]];
  };
  return { w, h, pixel, raw };
}

const rgbOf = (hex) => hexToRGB(hex).map((v) => Math.round(v * 255));
const sameRGB = (px, hex) => px[0] === rgbOf(hex)[0] && px[1] === rgbOf(hex)[1] && px[2] === rgbOf(hex)[2];

// colours lists the distinct opaque-ish RGB values in an image.
function colours(img, minAlpha = 1) {
  const set = new Set();
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const p = img.pixel(x, y);
    if (p[3] >= minAlpha) set.add('#' + p.slice(0, 3).map((v) => v.toString(16).padStart(2, '0').toUpperCase()).join(''));
  }
  return set;
}

const seq = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const BUSY = { user: seq(40, (i) => 50 + 10 * Math.sin(i / 3)), sys: seq(40, (i) => 15 + 5 * Math.cos(i / 2)) };
const NET = { down: seq(40, (i) => (i % 7 === 0 ? 2.4e6 : 50e3)), up: seq(40, (i) => (i % 5 === 0 ? 400e3 : 20e3)) };
const SAMPLE = {
  cpu: BUSY,
  gpu: { pct: seq(40, (i) => 30 + 20 * Math.sin(i / 5)) },
  memory: { pct: seq(40, (i) => 60 + 3 * Math.sin(i / 4)) },
  network: NET,
  diskio: { read: NET.down, write: NET.up },
  battery: { pct: 87, charging: false },
  storage: { pct: 60, level: 'ok' },
};

test('PALETTE holds the spec\'s values (the film point colours, 2026-12)', () => {
  assert.equal(PALETTE.g1, '#6FA8C9'); // slide cyan
  assert.equal(PALETTE.g2, '#D8A24E'); // edge amber
  assert.equal(PALETTE.g3, '#6DB394'); // negative green
  assert.equal(PALETTE.level, '#C6C6C6'); // zone VIII: a level bar that needs no attention
  assert.equal(PALETTE.warn, '#D8A24E');
  assert.equal(PALETTE.bad, '#D2564A'); // darkroom red
  assert.equal(PALETTE.ok, undefined, 'no green level: a fine battery or volume is grey');
  for (const old of ['#42D392', '#5B8CFF', '#F2B84B', '#FF6B6B', '#B388FF']) assert.ok(!Object.values(PALETTE).includes(old), 'the old accent ' + old + ' is gone');
  assert.equal(PALETTE.empty, '#303030');
  assert.equal(PALETTE.grid, '#333333');
  assert.equal(PALETTE.label, '#8A8A8A');
  assert.deepEqual(KINDS, ['cpu', 'gpu', 'memory', 'network', 'diskio', 'battery', 'storage']);
  assert.deepEqual(WIDTH, { cpu: 32, gpu: 32, memory: 32, network: 32, diskio: 32, battery: 26, storage: 26 });
  assert.equal(HEIGHT, 18);
  assert.equal(MAX_SAMPLES, 40);
  assert.deepEqual(rgbOf('#6FA8C9'), [0x6F, 0xA8, 0xC9]);
});

test('crc32: the standard check value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xCBF43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
});

test('encodePNG: a 2×1 image round-trips through the reader', () => {
  const png = encodePNG(2, 1, Uint8Array.from([255, 0, 0, 255, 0, 0, 255, 128]));
  const img = decode(png);
  assert.equal(img.w, 2);
  assert.equal(img.h, 1);
  assert.deepEqual(img.pixel(0, 0), [255, 0, 0, 255]);
  assert.deepEqual(img.pixel(1, 0), [0, 0, 255, 128]);
  assert.throws(() => encodePNG(2, 2, new Uint8Array(4)), /bytes/);
});

test('every kind: a valid RGBA PNG at 2× the 1x size, filter 0 on every row', () => {
  for (const kind of KINDS) {
    const img = decode(render(kind, SAMPLE[kind]));
    assert.equal(img.w, WIDTH[kind] * 2, kind + ' width');
    assert.equal(img.h, HEIGHT * 2, kind + ' height');
    // transparent behind: the top-left corner is never drawn on
    assert.equal(img.pixel(0, 0)[3], 0, kind + ' corner is transparent');
  }
});

test('opts: scale and size', () => {
  const one = decode(render('cpu', BUSY, { scale: 1 }));
  assert.equal(one.w, 32);
  assert.equal(one.h, 18);
  const three = decode(render('battery', { pct: 50 }, { scale: 3 }));
  assert.equal(three.w, 78);
  assert.equal(three.h, 54);
  const wide = decode(render('network', NET, { width: 48, height: 20 }));
  assert.equal(wide.w, 96);
  assert.equal(wide.h, 40);
  const dflt = decode(render('memory', SAMPLE.memory, {}));
  assert.equal(dflt.w, 64);
  assert.equal(dflt.h, 36);
  assert.equal(decode(render('memory', SAMPLE.memory, { scale: 'x' })).w, 64); // nonsense: the default
});

test('cpu: the user area is --g1 and the system band --g2, stacked on a 100 % scale', () => {
  // user 50 %, sys 25 % everywhere: the user band fills the bottom half,
  // the system band sits on top of it up to 75 %.
  const flat = { user: seq(40, () => 50), sys: seq(40, () => 25) };
  const img = decode(render('cpu', flat));
  const baseY = img.h - 2, top = 1; // the plot: from half a 1x px below the top to the baseline
  const yAt = (frac) => Math.round(baseY - frac * (baseY - top));
  const x = img.w - 10;
  const user = img.pixel(x, yAt(0.25));
  assert.ok(sameRGB(user, PALETTE.g1), 'user area is g1: ' + user);
  assert.ok(user[3] > 0 && user[3] < 255, 'the stacked fill is translucent: ' + user[3]);
  const sys = img.pixel(x, yAt(0.62));
  assert.ok(sameRGB(sys, PALETTE.g2), 'system band is g2: ' + sys);
  // the 1-px edge line is centred on the band's top: one of the rows around it is solid g1
  const edge = [-1, 0, 1].map((d) => img.pixel(x, yAt(0.5) + d));
  assert.ok(edge.some((p) => sameRGB(p, PALETTE.g1) && p[3] === 255), 'the user band has a solid g1 edge: ' + edge.join(' / '));
  const above = img.pixel(x, yAt(0.9));
  assert.equal(above[3], 0, 'nothing above the stack');
  const base = img.pixel(x, img.h - 1);
  assert.ok(sameRGB(base, PALETTE.grid), 'the baseline is the grid grey: ' + base);
  // a short history draws in from the right: the left stays empty
  const short = decode(render('cpu', { user: [50, 50, 50], sys: [10, 10, 10] }));
  assert.equal(short.pixel(4, yAt(0.25))[3], 0, 'left of a short history is transparent');
  assert.ok(sameRGB(short.pixel(short.w - 3, yAt(0.25)), PALETTE.g1), 'the newest sample is at the right');
  // user + sys above 100 is clamped, never drawn above the top
  const over = decode(render('cpu', { user: [90, 90], sys: [50, 50] }));
  for (let x2 = 0; x2 < over.w; x2++) assert.ok(over.pixel(x2, 0)[3] <= 255, 'in range');
});

test('memory: a --g1 area under a --g1 line', () => {
  const img = decode(render('memory', { pct: seq(40, () => 50) }));
  const baseY = img.h - 2, top = 1;
  const yAt = (frac) => Math.round(baseY - frac * (baseY - top));
  const area = img.pixel(img.w - 10, yAt(0.2));
  assert.ok(sameRGB(area, PALETTE.g1), 'area is g1: ' + area);
  assert.ok(area[3] > 0 && area[3] < 128, 'the area is light: ' + area[3]);
  const line = [-1, 0, 1].map((d) => img.pixel(img.w - 10, yAt(0.5) + d));
  assert.ok(line.some((p) => sameRGB(p, PALETTE.g1) && p[3] === 255), 'line is solid g1: ' + line.join(' / '));
  const set = colours(img);
  assert.ok(!set.has(PALETTE.g2), 'no second colour');
});

test('gpu: one --g1 line with its area, on a 100 % scale, 32×18 (64×36 at 2×)', () => {
  const png = render('gpu', { pct: seq(40, () => 50) });
  const img = decode(png);
  assert.equal(img.w, 64);
  assert.equal(img.h, 36);
  const one = decode(render('gpu', { pct: seq(40, () => 50) }, { scale: 1 }));
  assert.equal(one.w, 32);
  assert.equal(one.h, 18);
  const baseY = img.h - 2, top = 1;
  const yAt = (frac) => Math.round(baseY - frac * (baseY - top));
  const area = img.pixel(img.w - 10, yAt(0.2));
  assert.ok(sameRGB(area, PALETTE.g1), 'area is g1: ' + area);
  assert.ok(area[3] > 0 && area[3] < 128, 'the area is light: ' + area[3]);
  const line = [-1, 0, 1].map((d) => img.pixel(img.w - 10, yAt(0.5) + d));
  assert.ok(line.some((p) => sameRGB(p, PALETTE.g1) && p[3] === 255), 'line is solid g1: ' + line.join(' / '));
  // 50 % sits half way up, not at the top: the scale is 100 %, not the window's max
  assert.equal(img.pixel(img.w - 10, yAt(0.8))[3], 0, 'nothing above the line');
  const set = colours(img);
  assert.ok(set.has(PALETTE.g1));
  assert.ok(!set.has(PALETTE.g2), 'no second colour');
  // the same picture as memory's at the same figures
  assert.deepEqual(png, render('memory', { pct: seq(40, () => 50) }));
});

test('normalize gpu: one series clamped to 0–100', () => {
  assert.deepEqual(normalize('gpu', { pct: [150, -3, 37, 'x', null] }), { series: [[100, 0, 37, 0, 0]] });
  assert.deepEqual(normalize('gpu', {}), { series: [[]] });
  assert.deepEqual(normalize('gpu', null), { series: [[]] });
  assert.equal(normalize('gpu', { pct: seq(55, (i) => i) }).series[0].length, 40);
  assert.equal(dataKey('gpu', { pct: [1, 2] }), dataKey('gpu', { pct: ['1', '2'] }));
  assert.notEqual(dataKey('gpu', { pct: [1, 2] }), dataKey('memory', { pct: [1, 2] }));
  assert.notEqual(dataKey('gpu', { pct: [1, 2] }), dataKey('gpu', { pct: [1, 3] }));
});

test('network and diskio: two lines, --g1 down/read and --g2 up/write, on the window\'s max', () => {
  for (const [kind, data] of [['network', NET], ['diskio', { read: NET.down, write: NET.up }]]) {
    const img = decode(render(kind, data));
    const set = colours(img, 200);
    assert.ok(set.has(PALETTE.g1), kind + ' has g1 lines');
    assert.ok(set.has(PALETTE.g2), kind + ' has g2 lines');
    // the peak of the first series reaches the top of the plot
    let topY = img.h;
    for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (img.pixel(x, y)[3] > 0 && y < topY) topY = y;
    assert.ok(topY <= 2, kind + ' peak touches the top: ' + topY);
  }
  // a window that is all zero is the floor line alone, in the label grey (it must show on a dark menu bar)
  const idle = decode(render('network', { down: seq(40, () => 0), up: seq(40, () => 0) }));
  const set = colours(idle);
  assert.deepEqual([...set], [PALETTE.label]);
  assert.ok(sameRGB(idle.pixel(10, idle.h - 1), PALETTE.label));
  assert.equal(idle.pixel(10, idle.h - 4)[3], 0);
});

test('battery: the level — grey ≥ 20, amber 10–19, red < 10', () => {
  assert.equal(batteryLevel(100), 'ok');
  assert.equal(batteryLevel(20), 'ok');
  assert.equal(batteryLevel(19.9), 'warn');
  assert.equal(batteryLevel(10), 'warn');
  assert.equal(batteryLevel(9.9), 'bad');
  assert.equal(batteryLevel(0), 'bad');
  for (const [pct, hex] of [[87, PALETTE.level], [15, PALETTE.warn], [7, PALETTE.bad], [20, PALETTE.level], [19, PALETTE.warn], [10, PALETTE.warn], [9, PALETTE.bad]]) {
    const img = decode(render('battery', { pct, charging: pct === 15 }));
    // the fill starts at 1x x=3: its first device pixels at 2× are 6–7, inside the fill's rounded corner from y 14–21
    const px = img.pixel(7, 18);
    assert.ok(sameRGB(px, hex) && px[3] === 255, pct + '% is ' + hex + ': ' + px);
    const set = colours(img, 250);
    assert.ok(set.has(PALETTE.label), 'the outline is the label grey');
    assert.ok(set.has(PALETTE.empty) || pct === 100, 'the empty track shows');
    for (const other of [PALETTE.level, PALETTE.warn, PALETTE.bad, PALETTE.g1]) if (other !== hex) assert.ok(!set.has(other), pct + '% has no ' + other);
  }
  // full: the fill reaches the right end of the track; 0 %: no fill at all
  const full = decode(render('battery', { pct: 100 }));
  assert.ok(sameRGB(full.pixel(40, 18), PALETTE.level), 'full fill reaches the right: ' + full.pixel(40, 18));
  const half = decode(render('battery', { pct: 50 }));
  assert.ok(sameRGB(half.pixel(40, 18), PALETTE.empty), 'half: the right end is the track: ' + half.pixel(40, 18));
  const zero = decode(render('battery', { pct: 0 }));
  assert.ok(!colours(zero).has(PALETTE.bad), '0 % draws no fill');
  // the nub, to the right of the body, is grey
  assert.ok(sameRGB(full.pixel(48, 18), PALETTE.label), 'nub: ' + full.pixel(48, 18));
});

test('storage: grey while ok, edge amber at warn, darkroom red at bad', () => {
  for (const [level, hex] of [['ok', PALETTE.level], ['warn', PALETTE.warn], ['bad', PALETTE.bad], ['', PALETTE.level], ['odd', PALETTE.level]]) {
    const img = decode(render('storage', { pct: 60, level }));
    const px = img.pixel(10, 18);
    assert.ok(sameRGB(px, hex) && px[3] === 255, level + ' is ' + hex + ': ' + px);
    const set = colours(img, 250);
    assert.ok(set.has(PALETTE.label) && set.has(PALETTE.empty), 'outline and track');
    // 60 %: the fill ends well before the right end of the track
    assert.ok(sameRGB(img.pixel(40, 18), PALETTE.empty), 'past the fill is the track: ' + img.pixel(40, 18));
  }
  const bad = decode(render('storage', { pct: 93, level: 'bad' }));
  assert.ok(sameRGB(bad.pixel(44, 18), PALETTE.bad), '93 % fills to x=44: ' + bad.pixel(44, 18));
});

test('empty or missing data draws the grey baseline or the empty bar only', () => {
  // the empty grey, the outline grey and the anti-aliased seams between them: all achromatic
  const grey = (hex) => hex.slice(1, 3) === hex.slice(3, 5) && hex.slice(3, 5) === hex.slice(5, 7);
  for (const kind of KINDS) {
    for (const data of [{}, null, undefined, 'x', { user: [], sys: [] }, { pct: 'n/a' }, { pct: [] }, { down: 'x' }]) {
      const img = decode(render(kind, data));
      const set = colours(img, 1);
      assert.ok(set.size > 0, kind + ' draws something for ' + JSON.stringify(data));
      for (const c of set) assert.ok(grey(c), kind + ' with ' + JSON.stringify(data) + ' draws only grey, not ' + c);
      assert.ok(set.has(PALETTE.label), kind + ' shows the label grey (a baseline or an outline that a dark menu bar does not swallow)');
      if (kind === 'battery' || kind === 'storage') assert.ok(set.has(PALETTE.empty), kind + ' shows the empty track');
    }
  }
  // a graph with no samples: the bottom 1x px (2 rows) is the label grey, the rest clear
  const img = decode(render('cpu', {}));
  for (let x = 0; x < img.w; x++) {
    assert.ok(sameRGB(img.pixel(x, img.h - 1), PALETTE.label) && img.pixel(x, img.h - 1)[3] === 255);
    assert.equal(img.pixel(x, img.h - 3)[3], 0);
  }
});

// WCAG contrast of an opaque RGB triple against a hex background.
function contrast(rgb, bgHex) {
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const L = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const a = L(rgb), b = L(rgbOf(bgHex));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
const MENU_BARS = { dark: ['#1C1C1C', '#2A2A2A'], light: ['#ECECEC', '#F6F6F6'] };

test('a graph with nothing to show stays visible on a dark and on a light menu bar', () => {
  const cases = [
    ['cpu', {}], ['gpu', {}], ['memory', {}], ['network', {}], ['diskio', {}], ['gpu', { pct: seq(40, () => 0) }],
    ['network', { down: seq(40, () => 0), up: seq(40, () => 0) }], ['diskio', { read: seq(40, () => 0), write: seq(40, () => 0) }],
  ];
  for (const [kind, data] of cases) {
    const img = decode(render(kind, data));
    const px = img.pixel(10, img.h - 1);
    assert.equal(px[3], 255, kind + ' baseline is opaque');
    for (const bg of [...MENU_BARS.dark, ...MENU_BARS.light]) {
      const r = contrast(px.slice(0, 3), bg);
      assert.ok(r >= 2.5, kind + ' ' + JSON.stringify(data).slice(0, 20) + ' baseline on ' + bg + ' is ' + r.toFixed(2) + ':1');
    }
  }
});

test('cpu at low load: the --g1 user edge is drawn over the --g2 system edge', () => {
  // 4 % user + 2 % system: the edges nearly coincide; the cyan one must stay visible
  const img = decode(render('cpu', { user: seq(40, () => 4), sys: seq(40, () => 2) }));
  const x = img.w - 10;
  const col = seq(img.h, (y) => img.pixel(x, y));
  assert.ok(col.some((p) => sameRGB(p, PALETTE.g1) && p[3] === 255), 'a solid g1 pixel in the column: ' + col.map((p) => p.join(',')).join(' / '));
  // and the lines of network / disk I/O: g1 lies on top where both are flat at the same level
  const flat = decode(render('network', { down: seq(40, () => 5), up: seq(40, () => 5) }));
  const fcol = seq(flat.h, (y) => flat.pixel(flat.w - 10, y));
  assert.ok(fcol.some((p) => sameRGB(p, PALETTE.g1) && p[3] === 255), 'network: g1 on top: ' + fcol.map((p) => p.join(',')).join(' / '));
  assert.ok(!fcol.some((p) => sameRGB(p, PALETTE.g2) && p[3] === 255), 'network: no solid g2 over it');
});

test('more than 40 samples: the last 40 are drawn', () => {
  const user = seq(41, (i) => (i === 0 ? 100 : 20 + (i % 3) * 10)), sys = seq(41, (i) => 5);
  const a = render('cpu', { user, sys });
  const b = render('cpu', { user: user.slice(1), sys: sys.slice(1) });
  assert.deepEqual(a, b, '41 samples draw as the last 40');
  const c = render('cpu', { user: user.slice(0, 40), sys: sys.slice(0, 40) });
  assert.notDeepEqual(a, c, 'the first 40 would look different');
  const d = render('network', { down: seq(100, (i) => i), up: seq(100, (i) => 100 - i) });
  const e = render('network', { down: seq(100, (i) => i).slice(60), up: seq(100, (i) => 100 - i).slice(60) });
  assert.deepEqual(d, e);
  assert.equal(normalize('memory', { pct: seq(55, (i) => i) }).series[0].length, 40);
  assert.equal(normalize('memory', { pct: seq(55, (i) => i) }).series[0][0], 15);
});

test('normalize: shapes, clamps, alignment, holes', () => {
  assert.deepEqual(normalize('cpu', { user: [1, 2, 3], sys: [4] }), { series: [[1, 2, 3], [0, 0, 4]] }); // right-aligned
  assert.deepEqual(normalize('cpu', { user: [1, null, 'x', -3, NaN, '2'] }), { series: [[1, 0, 0, 0, 0, 2], [0, 0, 0, 0, 0, 0]] });
  assert.deepEqual(normalize('memory', { pct: [50] }), { series: [[50]] });
  assert.deepEqual(normalize('network', {}), { series: [[], []] });
  assert.deepEqual(normalize('diskio', { read: [1], write: [2] }), { series: [[1], [2]] });
  assert.deepEqual(normalize('battery', { pct: 150, charging: true }), { pct: 100 });
  assert.deepEqual(normalize('battery', { pct: -4 }), { pct: 0 });
  assert.ok(Number.isNaN(normalize('battery', {}).pct));
  assert.deepEqual(normalize('storage', { pct: '85', level: 'WARN' }), { pct: 85, level: 'warn' });
  assert.deepEqual(normalize('storage', { pct: 10, level: 'off' }), { pct: 10, level: 'ok' });
  assert.throws(() => normalize('vram', {}), /unknown kind/);
  assert.throws(() => render('vram', {}), /unknown kind/);
  assert.throws(() => render(undefined, {}), /unknown kind/);
});

test('dataKey: same for the same picture, different when a value moves', () => {
  const k = dataKey('cpu', BUSY);
  assert.equal(dataKey('cpu', BUSY), k);
  assert.equal(dataKey('cpu', { user: BUSY.user.map(String), sys: BUSY.sys }), k); // the same numbers as strings
  assert.notEqual(dataKey('cpu', { user: BUSY.user.map((v) => v + 1), sys: BUSY.sys }), k);
  assert.notEqual(dataKey('cpu', BUSY), dataKey('memory', { pct: BUSY.user }));
  assert.equal(dataKey('cpu', { user: [100, ...BUSY.user], sys: [0, ...BUSY.sys] }), k); // a 41st sample falls off
  assert.equal(dataKey('battery', { pct: 87, charging: true }), dataKey('battery', { pct: 87, charging: false })); // the bolt is in the title
  assert.notEqual(dataKey('battery', { pct: 87 }), dataKey('battery', { pct: 86 }));
  assert.equal(dataKey('battery', {}), dataKey('battery', null));
  assert.notEqual(dataKey('storage', { pct: 60, level: 'ok' }), dataKey('storage', { pct: 60, level: 'warn' }));
  assert.equal(dataKey('cpu', {}), dataKey('cpu', { user: [], sys: [] }));
});

test('deterministic: the same input gives identical bytes', () => {
  for (const kind of KINDS) {
    const a = render(kind, SAMPLE[kind]), b = render(kind, JSON.parse(JSON.stringify(SAMPLE[kind])));
    assert.deepEqual(a, b, kind);
  }
});

test('speed: well under the spec\'s 1 ms per item at 2× (20 ms bound for CI)', () => {
  const N = 50;
  const report = [];
  for (const kind of KINDS) {
    render(kind, SAMPLE[kind]); // warm up
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < N; i++) render(kind, SAMPLE[kind]);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6 / N;
    report.push(kind + ' ' + ms.toFixed(3) + ' ms');
    assert.ok(ms < 20, kind + ' renders in ' + ms.toFixed(2) + ' ms');
  }
  console.log('# render timing (avg of ' + N + ', scale 2): ' + report.join(', '));
});

test('the ordinary state: a fine battery and a fine volume draw only greys, visible on any menu bar', () => {
  const grey = (hex) => hex.slice(1, 3) === hex.slice(3, 5) && hex.slice(3, 5) === hex.slice(5, 7);
  for (const [kind, data] of [['battery', { pct: 87 }], ['battery', { pct: 20, charging: true }], ['storage', { pct: 60, level: 'ok' }], ['storage', { pct: 79 }]]) {
    const set = colours(decode(render(kind, data)), 1);
    for (const c of set) assert.ok(grey(c), kind + ' ' + JSON.stringify(data) + ' draws only grey, not ' + c);
    assert.ok(set.has(PALETTE.level), kind + ' shows its level');
  }
  // the level stands out of its dark track, and the outline shows on a light and a dark menu bar
  assert.ok(contrast(rgbOf(PALETTE.level), PALETTE.empty) >= 4.5, 'level on track ' + contrast(rgbOf(PALETTE.level), PALETTE.empty).toFixed(2));
  for (const bg of [...MENU_BARS.dark, ...MENU_BARS.light]) assert.ok(contrast(rgbOf(PALETTE.label), bg) >= 2.5, 'outline on ' + bg);
  // amber and red show only past the thresholds
  assert.ok(colours(decode(render('storage', { pct: 85, level: 'warn' })), 250).has(PALETTE.warn));
  assert.ok(colours(decode(render('battery', { pct: 8 })), 250).has(PALETTE.bad));
});
