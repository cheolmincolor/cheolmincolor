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
