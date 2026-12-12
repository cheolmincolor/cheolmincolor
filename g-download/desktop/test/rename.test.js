'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { renamePlan } = require('../rename');

const exe = '/Applications/G-Save.app/Contents/MacOS/G-Download';
const none = () => false;

test('renamePlan: G-Save.app becomes G-Download.app', () => {
  assert.deepStrictEqual(renamePlan(exe, { platform: 'darwin', exists: none }), {
    from: '/Applications/G-Save.app', to: '/Applications/G-Download.app',
  });
});
test('renamePlan: already G-Download.app, other names, other systems → nothing', () => {
  assert.strictEqual(renamePlan('/Applications/G-Download.app/Contents/MacOS/G-Download', { platform: 'darwin', exists: none }), null);
  assert.strictEqual(renamePlan('/Applications/My Copy.app/Contents/MacOS/G-Download', { platform: 'darwin', exists: none }), null);
  assert.strictEqual(renamePlan(exe, { platform: 'linux', exists: none }), null);
});
test('renamePlan: a G-Download.app already there → blocked, nothing overwritten', () => {
  const p = renamePlan(exe, { platform: 'darwin', exists: (f) => f === '/Applications/G-Download.app' });
  assert.ok(p.blocked);
});

test('renamePlan: an earlier failed rename → blocked, no loop', () => {
  const p = renamePlan(exe, { platform: 'darwin', exists: (f) => f === '/mark', failedMark: '/mark' });
  assert.ok(p.blocked);
});

// The real script, with a fake app: a process to wait for, and an "opener"
// that records what it was asked to open.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { renameScript } = require('../rename');

function run(setup) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rename-'));
  const from = path.join(d, 'G-Save.app'), to = path.join(d, 'G-Download.app'), mark = path.join(d, 'mark');
  fs.mkdirSync(path.join(from, 'Contents'), { recursive: true });
  setup && setup({ d, from, to });
  const opener = path.join(d, 'opener.sh');
  fs.writeFileSync(opener, '#!/bin/sh\necho "$1" > "' + path.join(d, 'opened') + '"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(d, 'r.sh'), renameScript);
  const app = spawn('sleep', ['0.5']);            // the app that has to quit first
  const t0 = Date.now();
  spawnSync('/bin/sh', [path.join(d, 'r.sh'), String(app.pid), from, to, mark, opener]);
  return { d, from, to, mark, waited: Date.now() - t0, opened: fs.readFileSync(path.join(d, 'opened'), 'utf8').trim() };
}

test('renameScript: waits for the app, renames, opens G-Download.app', () => {
  const r = run();
  assert.ok(r.waited >= 400, 'did not wait for the app to quit');
  assert.ok(!fs.existsSync(r.from) && fs.existsSync(path.join(r.to, 'Contents')));
  assert.strictEqual(r.opened, r.to);
  assert.ok(!fs.existsSync(r.mark));
});

test('renameScript: G-Download.app already there → nothing moved, mark left, G-Save.app opened', () => {
  const r = run(({ to }) => fs.mkdirSync(to));
  assert.ok(fs.existsSync(path.join(r.from, 'Contents')));
  assert.strictEqual(r.opened, r.from);
  assert.ok(fs.existsSync(r.mark));
});
