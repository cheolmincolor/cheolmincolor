'use strict';

// node --test desktop/popover-state.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const ps = require('./popover-state');
const { MENU_BAR_ITEMS } = require('./strings');

const open = (item, anchor) => ({ open: true, item, anchor, hiddenAt: 0 });
const hidden = (item, anchor, hiddenAt = 0) => ({ open: false, item, anchor, hiddenAt });
const click = (anchor, mode = 'item', now = 10000) => ({ type: 'click', anchor, mode, now });

test('the items agree with the menu bar and the IPC values', () => {
  assert.deepEqual(ps.MENU_ITEMS, MENU_BAR_ITEMS);
  assert.deepEqual(ps.MENU_ITEMS, ['storage', 'cpu', 'gpu', 'memory', 'network', 'diskio', 'battery']);
  assert.deepEqual(ps.POPOVER_ITEMS, ['storage', 'cpu', 'gpu', 'memory', 'network', 'diskio', 'battery', 'all']);
  assert.equal(ps.pageQuery('gpu'), '?item=gpu');
  for (const v of ps.POPOVER_ITEMS) assert.ok(ps.isPopoverItem(v), v);
  for (const v of [undefined, null, '', 'ALL', 'cpu ', 'disk', 'tray', 1, {}, ['cpu'], '__proto__', 'toString']) {
    assert.equal(ps.isPopoverItem(v), false, String(v));
    assert.equal(ps.isMenuItem(v), false, String(v));
  }
  assert.equal(ps.isMenuItem('all'), false);
});

test('modeOf: "all" only when set so; item otherwise', () => {
  assert.equal(ps.modeOf({ popoverMode: 'all' }), 'all');
  assert.equal(ps.modeOf({ popoverMode: 'item' }), 'item');
  assert.equal(ps.modeOf({}), 'item');            // an older engine
  assert.equal(ps.modeOf(null), 'item');
  assert.equal(ps.modeOf({ popoverMode: 'ALL' }), 'item');
  assert.equal(ps.modeOf({ popoverMode: true }), 'item');
});

test('item mode: a click on a closed popover opens that item under it', () => {
  assert.deepEqual(ps.next(ps.initial(), click('memory')), { action: 'open', item: 'memory', anchor: 'memory' });
  assert.deepEqual(ps.next(hidden('cpu', 'cpu', 1000), click('network')), { action: 'open', item: 'network', anchor: 'network' });
});

test('item mode: the same item again closes', () => {
  assert.deepEqual(ps.next(open('cpu', 'cpu'), click('cpu')), { action: 'close', item: 'cpu', anchor: 'cpu' });
});

test('item mode: another item while open switches content and place', () => {
  assert.deepEqual(ps.next(open('cpu', 'cpu'), click('network')), { action: 'switch', item: 'network', anchor: 'network' });
  assert.deepEqual(ps.next(open('network', 'network'), click('battery')), { action: 'switch', item: 'battery', anchor: 'battery' });
});

test('the click that hid it (blur first) does not reopen it; another item does open', () => {
  const s = hidden('cpu', 'cpu', 10000);
  assert.equal(ps.next(s, click('cpu', 'item', 10100)).action, 'close');
  assert.equal(ps.next(s, click('cpu', 'item', 10299)).action, 'close');
  assert.deepEqual(ps.next(s, click('cpu', 'item', 10300)), { action: 'open', item: 'cpu', anchor: 'cpu' });
  // focus went to the menu bar for a click on another item: it opens there
  assert.deepEqual(ps.next(s, click('memory', 'item', 10050)), { action: 'open', item: 'memory', anchor: 'memory' });
  // a clock that went back is not a recent hide
  assert.equal(ps.next(s, click('cpu', 'item', 9000)).action, 'open');
});

test('all mode: any item opens the one full popover; same toggles, another moves (v0.4)', () => {
  assert.deepEqual(ps.next(ps.initial(), click('cpu', 'all')), { action: 'open', item: 'all', anchor: 'cpu' });
  assert.deepEqual(ps.next(open('all', 'cpu'), click('cpu', 'all')), { action: 'close', item: 'all', anchor: 'cpu' });
  assert.deepEqual(ps.next(open('all', 'cpu'), click('storage', 'all')), { action: 'switch', item: 'all', anchor: 'storage' });
  assert.equal(ps.next(hidden('all', 'storage', 10000), click('storage', 'all', 10100)).action, 'close');
  assert.deepEqual(ps.next(hidden('all', 'storage', 10000), click('storage', 'all', 20000)), { action: 'open', item: 'all', anchor: 'storage' });
});

test('a mode change takes effect on the next open', () => {
  // the page showed memory; the user picked "all": the next click opens all
  assert.deepEqual(ps.next(hidden('memory', 'memory'), click('memory', 'all')), { action: 'open', item: 'all', anchor: 'memory' });
  assert.deepEqual(ps.next(hidden('all', 'cpu'), click('cpu', 'item')), { action: 'open', item: 'cpu', anchor: 'cpu' });
});

test('blur closes', () => {
  assert.deepEqual(ps.next(open('diskio', 'diskio'), { type: 'blur' }), { action: 'close', item: 'diskio', anchor: 'diskio' });
  assert.equal(ps.next(open('all', 'cpu'), { type: 'blur' }).action, 'close');
  assert.equal(ps.next(ps.initial(), { type: 'blur' }).action, 'close');
});

test('settings change item -> all while open: the full popover in place; and back', () => {
  assert.deepEqual(ps.next(open('memory', 'memory'), { type: 'mode', mode: 'all' }), { action: 'switch', item: 'all', anchor: 'memory' });
  assert.deepEqual(ps.next(open('all', 'network'), { type: 'mode', mode: 'item' }), { action: 'switch', item: 'network', anchor: 'network' });
  // unchanged mode: the same content, placed again (harmless)
  assert.deepEqual(ps.next(open('cpu', 'cpu'), { type: 'mode', mode: 'item' }), { action: 'switch', item: 'cpu', anchor: 'cpu' });
  // hidden: nothing to do now
  assert.equal(ps.next(hidden('memory', 'memory'), { type: 'mode', mode: 'all' }).action, 'close');
});

test('the menu bar made again: placed again, or closed when its item is gone', () => {
  assert.deepEqual(ps.next(open('cpu', 'cpu'), { type: 'items', items: ['storage', 'cpu'] }), { action: 'switch', item: 'cpu', anchor: 'cpu' });
  assert.equal(ps.next(open('cpu', 'cpu'), { type: 'items', items: ['storage', 'memory'] }).action, 'close');
  assert.deepEqual(ps.next(open('all', 'cpu'), { type: 'items', items: ['memory', 'storage'] }), { action: 'switch', item: 'all', anchor: 'storage' });
  assert.deepEqual(ps.next(open('all', 'cpu'), { type: 'items', items: ['memory', 'battery'] }), { action: 'switch', item: 'all', anchor: 'memory' });
  assert.equal(ps.next(open('all', 'cpu'), { type: 'items', items: [] }).action, 'close');
  assert.equal(ps.next(hidden('cpu', 'cpu'), { type: 'items', items: ['cpu'] }).action, 'close');
});

test('anything unknown closes and never opens', () => {
  for (const ev of [null, undefined, {}, { type: 'click' }, { type: 'click', anchor: 'all' }, { type: 'click', anchor: 'bogus' }, { type: 'nope' }]) {
    assert.equal(ps.next(ps.initial(), ev).action, 'close', JSON.stringify(ev));
    assert.equal(ps.next(open('cpu', 'cpu'), ev).action, 'close', JSON.stringify(ev));
  }
  assert.equal(ps.next(undefined, click('cpu')).action, 'open');
});

test('clampHeight: 260–680, whole pixels, null for non-numbers', () => {
  assert.equal(ps.POPOVER_MIN_H, 260);
  assert.equal(ps.POPOVER_MAX_H, 680);
  assert.equal(ps.clampHeight(100), 260);
  assert.equal(ps.clampHeight(259.4), 260);
  assert.equal(ps.clampHeight(260), 260);
  assert.equal(ps.clampHeight(411.6), 412);
  assert.equal(ps.clampHeight('500'), 500);
  assert.equal(ps.clampHeight(680), 680);
  assert.equal(ps.clampHeight(9999), 680);
  assert.equal(ps.clampHeight(-5), 260);
  for (const v of [NaN, Infinity, -Infinity, 'x', undefined, null, '', true, {}]) assert.equal(ps.clampHeight(v), null, String(v));
  assert.ok(ps.POPOVER_START_H >= ps.POPOVER_MIN_H && ps.POPOVER_START_H <= ps.POPOVER_MAX_H);
});

test('place: under the clicked item, inside the work area', () => {
  const wa = { x: 0, y: 25, width: 1440, height: 875 };
  // under an item in the middle of a top bar
  assert.deepEqual(ps.place({ x: 1000, y: 0, width: 40, height: 24 }, wa, 320, 400), { x: 860, y: 28, width: 320, height: 400 });
  // two items: the window moves with the item clicked
  const a = ps.place({ x: 900, y: 0, width: 40, height: 24 }, wa, 320, 300);
  const b = ps.place({ x: 1100, y: 0, width: 60, height: 24 }, wa, 320, 300);
  assert.equal(b.x - a.x, (1130 - 920));
  // near the right edge: kept on screen
  assert.equal(ps.place({ x: 1420, y: 0, width: 20, height: 24 }, wa, 320, 400).x, 1120);
  // near the left edge
  assert.equal(ps.place({ x: 5, y: 0, width: 20, height: 24 }, wa, 320, 400).x, 0);
  // a bar at the bottom: above the item
  const bottomWa = { x: 0, y: 0, width: 1440, height: 860 };
  assert.deepEqual(ps.place({ x: 1000, y: 870, width: 40, height: 30 }, bottomWa, 320, 400), { x: 860, y: 460, width: 320, height: 400 });
  // no bounds from the bar: the top right corner
  assert.deepEqual(ps.place({ x: 0, y: 0, width: 0, height: 0 }, wa, 320, 400), { x: 1112, y: 33, width: 320, height: 400 });
  // taller than the work area allows: kept at its top
  assert.equal(ps.place({ x: 1000, y: 0, width: 40, height: 24 }, { x: 0, y: 25, width: 1440, height: 500 }, 320, 680).y, 25);
  // a second display to the right
  assert.equal(ps.place({ x: 2000, y: 0, width: 40, height: 24 }, { x: 1440, y: 25, width: 1920, height: 1055 }, 320, 400).x, 1860);
});

test('pageQuery: ?item=<id> for the 6 ids; "all" (and anything else) has none', () => {
  for (const id of ps.MENU_ITEMS) assert.equal(ps.pageQuery(id), '?item=' + id);
  assert.equal(ps.pageQuery('all'), '');
  assert.equal(ps.pageQuery('x&y=1'), '');
  assert.equal(ps.pageQuery(undefined), '');
  assert.equal(ps.pageQuery('__proto__'), '');
});

test('heightReport: only the page\'s answer for the item it was told counts', () => {
  assert.equal(ps.heightReport('network', 'network'), 'answer');
  assert.equal(ps.heightReport('all', 'all'), 'answer');
  // the page still showed cpu when it measured: a report of the item before
  assert.equal(ps.heightReport('cpu', 'network'), 'stale');
  assert.equal(ps.heightReport('all', 'memory'), 'stale');
  assert.equal(ps.heightReport('memory', 'all'), 'stale');
  for (const v of [undefined, null, '', 'ALL', 'bogus', 3, {}]) assert.equal(ps.heightReport(v, 'cpu'), 'unnamed', String(v));
});

// preload.js with a stand-in for Electron: what the popover's page may be
// told ('tray-item': the 7 ids only; 'tray-visible': a boolean only) and
// what its height report carries (the mode it measured, or null).
function loadPreload(pathname) {
  const Module = require('node:module');
  const on = {}, sent = [];
  let exposed = null;
  const fake = {
    contextBridge: { exposeInMainWorld: (name, api) => { exposed = api; } },
    ipcRenderer: { on: (ch, fn) => { on[ch] = fn; }, send: (...a) => sent.push(a), invoke: async () => {} },
  };
  const realLoad = Module._load;
  const hadLocation = Object.prototype.hasOwnProperty.call(globalThis, 'location');
  const oldLocation = globalThis.location;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : realLoad.call(this, req, ...rest); };
  Object.defineProperty(globalThis, 'location', { value: { pathname }, configurable: true, writable: true });
  try {
    const file = require.resolve('./preload');
    delete require.cache[file];
    require(file);
  } finally {
    Module._load = realLoad;
    if (hadLocation) Object.defineProperty(globalThis, 'location', { value: oldLocation, configurable: true, writable: true });
    else delete globalThis.location;
  }
  return { api: exposed, on, sent };
}

test('preload: tray-item carries only the 7 menu bar ids (never "all")', () => {
  const { api, on } = loadPreload('/tray.html');
  assert.ok(ps.MENU_ITEMS.includes('gpu'));
  const got = [];
  api.onTrayItem((v) => got.push(v));
  for (const v of [...ps.MENU_ITEMS, 'all', 'ALL', '', null, 3, {}, ['cpu'], '__proto__']) on['tray-item']({}, v);
  assert.deepEqual(got, ps.MENU_ITEMS);
});

test('preload: tray-visible carries a boolean only', () => {
  const { api, on } = loadPreload('/tray.html');
  const got = [];
  api.onTrayVisible((v) => got.push(v));
  for (const v of [true, false, 'true', 1, 0, null, undefined, {}]) on['tray-visible']({}, v);
  assert.deepEqual(got, [true, false]);
});

test('preload: the height report names the mode measured, or null', () => {
  const { api, sent } = loadPreload('/tray.html');
  api.trayHeight(412, 'network');
  api.trayHeight('300', 'all');
  api.trayHeight(500, 'bogus');
  api.trayHeight(500);
  assert.deepEqual(sent, [['tray-height', 412, 'network'], ['tray-height', 300, 'all'], ['tray-height', 500, null], ['tray-height', 500, null]]);
});

test('preload: only the popover page gets the popover messages', () => {
  const { api } = loadPreload('/');
  assert.equal(api.onTrayItem, undefined);
  assert.equal(api.onTrayVisible, undefined);
  assert.equal(typeof api.trayHeight, 'function');
});

test('v0.6: the gpu item comes and goes with its reading', () => {
  // an item popover under gpu: gpu gone from the menu bar (the engine lost its GPU reading) → it closes
  assert.deepEqual(ps.next(open('gpu', 'gpu'), { type: 'items', items: ['storage', 'cpu', 'memory'] }), { action: 'close', item: 'gpu', anchor: 'gpu' });
  // the full popover under gpu moves under storage
  assert.deepEqual(ps.next(open('all', 'gpu'), { type: 'items', items: ['storage', 'cpu', 'memory'] }), { action: 'switch', item: 'all', anchor: 'storage' });
  // gpu appearing moves the row: a popover under cpu stays under cpu
  assert.deepEqual(ps.next(open('cpu', 'cpu'), { type: 'items', items: ['storage', 'cpu', 'gpu', 'memory'] }), { action: 'switch', item: 'cpu', anchor: 'cpu' });
  // a click on gpu opens its popover; in "all" mode the full one
  assert.deepEqual(ps.next(ps.initial(), click('gpu')), { action: 'open', item: 'gpu', anchor: 'gpu' });
  assert.deepEqual(ps.next(ps.initial(), click('gpu', 'all')), { action: 'open', item: 'all', anchor: 'gpu' });
});
