'use strict';

// node --test desktop/launch.test.js
// launch.js needs Electron, so its zone is read from the source.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('the launch screen: G-Care is zone X, the 11th cell', () => {
  const src = fs.readFileSync(path.join(__dirname, 'launch.js'), 'utf8');
  assert.match(src, /const ZONE = 10;/);
  const splash = fs.readFileSync(path.join(__dirname, 'splash.js'), 'utf8');
  const roman = JSON.parse(splash.match(/const ROMAN = (\[.*?\]);/)[1].replace(/'/g, '"'));
  assert.equal(roman.length, 11);
  assert.equal(roman[10], 'X');
  // the own cell is outlined and numbered, zone 0 always has its outline
  const html = fs.readFileSync(path.join(__dirname, 'splash.html'), 'utf8');
  assert.match(html, /\.wedge i\.own \{ border-color: #E8E8E8 !important; \}/);
  assert.match(html, /\.wedge i\.z0 \{ border-color: #2A2A2A; \}/);
});

// A tiny stand-in for the page, enough for splash.js to run its render().
function fakePage() {
  const els = {};
  const el = (id) => {
    const classes = new Set();
    return {
      id, textContent: '', children: [], style: { setProperty() {} },
      classList: {
        add: (c) => classes.add(c),
        toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); },
        contains: (c) => classes.has(c),
      },
      append(child) { this.children.push(child); },
      getAttribute: () => null,
    };
  };
  for (const id of ['wedge', 'zones', 'app-name', 'version', 'icon', 'status', 'end0', 'endX']) els[id] = el(id);
  const document = {
    getElementById: (id) => els[id],
    createElement: () => el(''),
    body: el('body'),
    fonts: { load: () => new Promise(() => {}) },
  };
  const window = { addEventListener() {} };
  return { els, document, window };
}

function renderZone(zone) {
  const { els, document, window } = fakePage();
  const vm = require('node:vm');
  const src = fs.readFileSync(path.join(__dirname, 'splash.js'), 'utf8');
  vm.runInNewContext(src, { document, window, Promise });
  window.renderSplash({ zone, done: 3, status: 'x' });
  const numerals = els.zones.children.map((z) => z.textContent);
  return { numerals, hide0: els.end0.classList.contains('dup'), hideX: els.endX.classList.contains('dup') };
}

test('the launch screen: zone X shows "X" once, above its cell (2026-12-17)', () => {
  const x = renderZone(10);
  assert.equal(x.numerals[10], 'X');
  assert.equal(x.numerals.filter(Boolean).length, 1);
  assert.equal(x.hideX, true, 'the "X" under the wedge is hidden');
  assert.equal(x.hide0, false, 'the "0" under the wedge stays');
  const zero = renderZone(0);
  assert.equal(zero.hide0, true);
  assert.equal(zero.hideX, false);
  const mid = renderZone(3); // G-Copy: both end labels stay
  assert.equal(mid.numerals[3], 'III');
  assert.equal(mid.hide0, false);
  assert.equal(mid.hideX, false);
  const html = fs.readFileSync(path.join(__dirname, 'splash.html'), 'utf8');
  assert.match(html, /\.foot \.dup \{ visibility: hidden; \}/);
  assert.match(html, /<span id="end0">0<\/span><span id="status"><\/span><span id="endX">X<\/span>/);
});

test('row wedges (8px) have no own-zone outline; 14px and 28px wedges keep it (2026-12-17)', () => {
  const web = path.join(__dirname, '..', 'internal', 'server', 'web');
  const main = fs.readFileSync(path.join(web, 'style.css'), 'utf8');
  assert.match(main, /\.wedge:not\(\.slim\) > i:last-child \{ outline-color: #E8E8E8; \}/);
  assert.doesNotMatch(main, /^\.wedge > i:last-child \{ outline-color: #E8E8E8; \}/m);
  const tray = fs.readFileSync(path.join(web, 'tray.css'), 'utf8');
  assert.match(tray, /^\.wedge i:nth-child\(11\) \{ --z: var\(--z10\); \}$/m);
  assert.match(tray, /^\.wedge\.n i:nth-child\(11\) \{ border-color: #E8E8E8; \}$/m);
});
