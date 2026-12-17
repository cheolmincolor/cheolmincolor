'use strict';

// graph.js — the one graph drawer that app.js (Monitor, dashboard) and
// tray.js (popover) share. Loaded as a plain script before them; it puts
// only `drawGraph` and `GCareGraph` on window, so it cannot clash with the
// pages' own top-level names.
//
//   drawGraph(el, {
//     series:  [{ values: [...oldest first], color: 'var(--g1)' | '#hex', stack: bool, label: 'User' }],
//     max:     'auto' | number,     // 'auto' rounds the peak up to a readable scale (niceMax)
//     height:  96,                  // the plot's height in px; the x-axis band (14px) is added below it
//     cap:     150,                 // how many samples fill the width; the latest sits at the right edge
//     xTicks:  ['5 min ago', '2.5 min ago', 'now'],  // optional: the left, middle and right labels
//     yLabel:  '100%',              // optional: the y maximum, top right
//     peak:    'peak 42%',          // optional: a label for the peak, top left (the marker is always drawn)
//     hover:   true,                // vertical line + a tooltip with every series' value at the pointer's sample
//     format:  (v, i) => string,    // how the tooltip words a value of series i
//     ariaLabel: 'CPU usage history',
//   })
//
// The SVG's viewBox is the box's own pixel size, so nothing is stretched:
// text keeps its shape and strokes stay 1.5px. A ResizeObserver redraws
// the last data when the box changes width (a hidden box is 0 wide; it is
// drawn when it appears). Stacked series (stack: true) are drawn as bands
// on top of one another with the fill at .55 alpha; the others as a line
// with a light fill (.28) to the baseline. Colour is only the palette the
// GRAY ZONE exception allows on graphs: the film point colours of the
// 2026-12 rules (the :root tokens --g1 slide cyan, --g2 edge amber, --g3
// negative green); grid #333333, axis text
// #8A8A8A, no data #303030.

(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const COLORS = { g1: '#6FA8C9', g2: '#D8A24E', g3: '#6DB394', ok: '#6DB394', warn: '#D8A24E', bad: '#D2564A', grid: '#333333', axis: '#8A8A8A', empty: '#303030', surface: '#121212' };
  const PAD_T = 5, PAD_B = 1, TICK_H = 14, STROKE = 1.5, FILL_LINE = 0.28, FILL_STACK = 0.55, FALLBACK_W = 300;

  const svgEl = (tag, attrs) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
    return n;
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const nz = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

  // niceMax rounds the peak of the arrays up to 1, 2 or 5 × a power of ten.
  function niceMax(...arrays) {
    let m = 0;
    for (const a of arrays) for (const v of a || []) if (v > m) m = v;
    if (m <= 0) return 1;
    const pow = Math.pow(10, Math.floor(Math.log10(m)));
    const f = m / pow;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
  }

  // build makes the SVG and the tooltip once per box; later draws only
  // rewrite attributes, so the picture never flickers.
  function build(box, opts) {
    box.classList.add('graph');
    const svg = svgEl('svg', { class: 'graph-svg', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    const grid = svgEl('g', { class: 'graph-grid' });
    const mid = svgEl('line', { class: 'graph-mid', stroke: COLORS.grid, 'stroke-width': 1 });
    const base = svgEl('line', { class: 'graph-base', stroke: COLORS.grid, 'stroke-width': 1 });
    const empty = svgEl('line', { class: 'graph-empty', stroke: COLORS.empty, 'stroke-width': 2 });
    grid.append(mid, base, empty);
    const areas = svgEl('g', { class: 'graph-areas' });
    const lines = svgEl('g', { class: 'graph-lines' });
    const peak = svgEl('circle', { class: 'graph-peak', r: 2.5, stroke: COLORS.surface, 'stroke-width': 2 });
    const hoverLine = svgEl('line', { class: 'graph-hover', stroke: '#8A8A8A', 'stroke-width': 1, visibility: 'hidden' });
    // The corner labels sit over the plot: a halo in the graph's background
    // (stroke painted under the fill) keeps them readable where a line or a
    // spike runs through them.
    const HALO = { stroke: COLORS.surface, 'stroke-width': 3, 'stroke-linejoin': 'round', 'paint-order': 'stroke' };
    const yText = svgEl('text', { class: 'graph-ylabel', 'text-anchor': 'end', fill: COLORS.axis, 'font-size': 10, ...HALO });
    const peakText = svgEl('text', { class: 'graph-peaklabel', 'text-anchor': 'start', fill: COLORS.axis, 'font-size': 10, ...HALO });
    const ticks = svgEl('g', { class: 'graph-ticks' });
    const tick = ['start', 'middle', 'end'].map((anchor) => svgEl('text', { class: 'graph-tick', 'text-anchor': anchor, fill: COLORS.axis, 'font-size': 10 }));
    ticks.append(...tick);
    svg.append(grid, areas, lines, peak, hoverLine, yText, peakText, ticks);
    const tip = document.createElement('div');
    tip.className = 'graph-tip';
    tip.hidden = true;
    box.replaceChildren(svg, tip);
    const g = { box, svg, mid, base, empty, areas, lines, peak, hoverLine, yText, peakText, tick, tip, paths: [], W: 0, opts, len: 0, cap: 1, xs: null, values: [] };
    if (typeof ResizeObserver === 'function') {
      g.ro = new ResizeObserver(() => { if (g.opts && box.clientWidth && box.clientWidth !== g.W) drawGraph(box, g.opts); });
      g.ro.observe(box);
    }
    box.addEventListener('pointermove', (e) => hover(g, e));
    box.addEventListener('pointerleave', () => hover(g, null));
    box.addEventListener('pointerdown', (e) => hover(g, e));
    return g;
  }

  // ensurePaths keeps one area + one line path per series.
  function ensurePaths(g, n) {
    while (g.paths.length < n) {
      const area = svgEl('path', { class: 'graph-area', stroke: 'none' });
      const line = svgEl('path', { class: 'graph-line', fill: 'none', 'stroke-width': STROKE, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
      g.areas.append(area); g.lines.append(line);
      g.paths.push({ area, line });
    }
    while (g.paths.length > n) { const p = g.paths.pop(); p.area.remove(); p.line.remove(); }
  }

  function drawGraph(box, opts) {
    const g = box._graph || (box._graph = build(box, opts));
    g.opts = opts;
    const series = opts.series || [];
    const W = box.clientWidth || g.W || FALLBACK_W;
    const plotH = Math.max(12, nz(opts.height) || 44);
    const hasTicks = Array.isArray(opts.xTicks) && opts.xTicks.length > 0;
    const H = plotH + (hasTicks ? TICK_H : 0);
    g.W = W; g.H = H; g.plotH = plotH;
    g.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    g.svg.setAttribute('height', H);
    g.svg.style.height = H + 'px';
    if (opts.ariaLabel) { box.setAttribute('role', 'img'); box.setAttribute('aria-label', opts.ariaLabel); }

    // the data: equal-length series, oldest first, the latest at the right
    const len = series.reduce((m, s) => Math.max(m, (s.values || []).length), 0);
    const cap = Math.max(len, nz(opts.cap) || len, 2);
    const vals = series.map((s) => { const a = s.values || []; const out = new Array(len); for (let i = 0; i < len; i++) out[i] = nz(a[i]); return out; });
    // stacking: each stacked series rides on the stacked ones before it
    const tops = [], bottoms = [];
    let cum = null;
    series.forEach((s, i) => {
      if (s.stack) {
        const lower = cum ? cum.slice() : new Array(len).fill(0);
        cum = lower.map((b, j) => b + vals[i][j]);
        bottoms.push(lower); tops.push(cum);
      } else { bottoms.push(null); tops.push(vals[i]); }
    });
    let max = opts.max === 'auto' || opts.max == null ? niceMax(...tops) : nz(opts.max) || 1;
    if (max <= 0) max = 1;
    const base = plotH - PAD_B - 0.5;
    const x = (i) => (W * (cap - len + i)) / (cap - 1);
    const y = (v) => base - (clamp(v, 0, max) / max) * (base - PAD_T);
    g.len = len; g.cap = cap; g.max = max; g.values = vals; g.tops = tops;
    g.xs = len ? vals[0].map((_, i) => x(i)) : [];

    // grid
    g.mid.setAttribute('x1', 0); g.mid.setAttribute('x2', W); g.mid.setAttribute('y1', y(max / 2)); g.mid.setAttribute('y2', y(max / 2));
    g.base.setAttribute('x1', 0); g.base.setAttribute('x2', W); g.base.setAttribute('y1', base); g.base.setAttribute('y2', base);
    const nothing = len < 2;
    g.empty.setAttribute('visibility', nothing ? 'visible' : 'hidden');
    g.empty.setAttribute('x1', 0); g.empty.setAttribute('x2', W); g.empty.setAttribute('y1', base - 1); g.empty.setAttribute('y2', base - 1);

    ensurePaths(g, series.length);
    series.forEach((s, i) => {
      const p = g.paths[i];
      const color = s.color || COLORS.g1;
      p.line.style.stroke = color;
      p.area.style.fill = color;
      p.area.setAttribute('fill-opacity', s.stack ? FILL_STACK : FILL_LINE);
      if (nothing) { p.line.setAttribute('d', ''); p.area.setAttribute('d', ''); return; }
      const top = tops[i].map((v, j) => `${g.xs[j].toFixed(1)},${y(v).toFixed(1)}`);
      p.line.setAttribute('d', 'M' + top.join(' L'));
      let lower;
      if (bottoms[i]) lower = bottoms[i].map((v, j) => `${g.xs[j].toFixed(1)},${y(v).toFixed(1)}`).reverse().join(' L');
      else lower = `${g.xs[len - 1].toFixed(1)},${base} L${g.xs[0].toFixed(1)},${base}`;
      p.area.setAttribute('d', 'M' + top.join(' L') + ' L' + lower + ' Z');
    });

    // the peak: the highest point of the stack (or of any line), ringed in the surface colour
    let pi = -1, pv = 0, ps = 0;
    if (!nothing) tops.forEach((a, si) => a.forEach((v, j) => { if (v > pv) { pv = v; pi = j; ps = si; } }));
    if (pi >= 0 && pv > 0) {
      g.peak.setAttribute('visibility', 'visible');
      g.peak.setAttribute('cx', g.xs[pi].toFixed(1)); g.peak.setAttribute('cy', y(pv).toFixed(1));
      g.peak.style.fill = series[ps].color || COLORS.g1;
    } else g.peak.setAttribute('visibility', 'hidden');

    // labels
    g.yText.textContent = opts.yLabel || '';
    g.yText.setAttribute('x', W - 4); g.yText.setAttribute('y', 11);
    g.peakText.textContent = opts.peak || '';
    g.peakText.setAttribute('x', 4); g.peakText.setAttribute('y', 11);
    const tx = [4, W / 2, W - 4];
    g.tick.forEach((tEl, i) => {
      tEl.textContent = hasTicks ? (opts.xTicks[i] ?? '') : '';
      tEl.setAttribute('x', tx[i]); tEl.setAttribute('y', H - 3);
    });
    if (!g.tip.hidden) hover(g, g.lastEvent);
    return g;
  }

  // hover snaps a vertical line to the sample under the pointer and lists
  // every series' value there; null hides both.
  function hover(g, e) {
    const opts = g.opts || {};
    if (!e || !opts.hover || g.len < 2) {
      g.hoverLine.setAttribute('visibility', 'hidden');
      g.tip.hidden = true;
      g.lastEvent = null;
      return;
    }
    g.lastEvent = e;
    const r = g.svg.getBoundingClientRect();
    const px = clamp(e.clientX - r.left, 0, g.W);
    let k = Math.round((px / g.W) * (g.cap - 1)) - (g.cap - g.len);
    k = clamp(k, 0, g.len - 1);
    const sx = g.xs[k];
    g.hoverLine.setAttribute('visibility', 'visible');
    g.hoverLine.setAttribute('x1', sx); g.hoverLine.setAttribute('x2', sx);
    g.hoverLine.setAttribute('y1', PAD_T - 2); g.hoverLine.setAttribute('y2', g.plotH - PAD_B);
    const rows = (opts.series || []).map((s, i) => {
      const row = document.createElement('div');
      row.className = 'graph-tip-row';
      const key = document.createElement('i'); key.className = 'legend-dot'; key.style.background = s.color || COLORS.g1;
      const name = document.createElement('span'); name.textContent = s.label || '';
      const val = document.createElement('b'); val.textContent = opts.format ? opts.format(g.values[i][k], i) : String(g.values[i][k]);
      row.append(key, name, val);
      return row;
    });
    g.tip.replaceChildren(...rows);
    g.tip.hidden = false;
    const tw = g.tip.offsetWidth || 80;
    const left = sx + 10 + tw > g.W ? sx - 10 - tw : sx + 10;
    g.tip.style.left = Math.max(0, left) + 'px';
    g.tip.style.top = (opts.yLabel || opts.peak ? 15 : 4) + 'px'; // under the corner labels
  }

  window.drawGraph = drawGraph;
  window.GCareGraph = { draw: drawGraph, niceMax, COLORS };
})();
