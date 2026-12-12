'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { renamePlan } = require('../rename');

const exe = '/Applications/G-Save.app/Contents/MacOS/G-Download';
const none = () => false;

test('renamePlan: G-Save.app becomes G-Download.app', () => {
  assert.deepStrictEqual(renamePlan(exe, { platform: 'darwin', exists: none }), {
    from: '/Applications/G-Save.app', to: '/Applications/G-Download.app',
    exec: '/Applications/G-Download.app/Contents/MacOS/G-Download',
  });
});
test('renamePlan: already G-Download.app, other names, other systems → nothing', () => {
  assert.strictEqual(renamePlan('/Applications/G-Download.app/Contents/MacOS/G-Download', { platform: 'darwin', exists: none }), null);
  assert.strictEqual(renamePlan('/Applications/My Copy.app/Contents/MacOS/G-Download', { platform: 'darwin', exists: none }), null);
  assert.strictEqual(renamePlan(exe, { platform: 'linux', exists: none }), null);
});
test('renamePlan: a G-Download.app already there → blocked, nothing overwritten', () => {
  const p = renamePlan(exe, { platform: 'darwin', exists: (f) => f === '/Applications/G-Download.app' });
  assert.strictEqual(p.blocked, true);
});
