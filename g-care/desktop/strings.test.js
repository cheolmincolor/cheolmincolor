'use strict';

// node --test desktop/strings.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  STR, LANGUAGES, MENU_BAR_ITEMS, resolveLanguage, tr, alertText, fmtMemGB, memoryAppsText, pressureText, isNetworkDisk, isConnectedDisk, fullestDisk, diskLevel,
  fmtRate, fmtSize, fmtSpeed, fmtPct, fmtMinutes, batteryTitle, liveTitle, liveTooltip, enabledMenuBarItems, liveSeconds,
  menuBarItemsOn, hasGpu, liveGpuPct,
} = require('./strings');

test('both dictionaries hold the same keys and no empty text', () => {
  const en = Object.keys(STR.en).sort(), ko = Object.keys(STR.ko).sort();
  assert.deepEqual(ko, en);
  for (const k of en) {
    assert.ok(STR.en[k].length > 0, 'en ' + k);
    assert.ok(STR.ko[k].length > 0, 'ko ' + k);
    assert.notEqual(STR.en[k], STR.ko[k], 'ko ' + k + ' is a translation');
    const ph = (s) => (s.match(/\{\w+\}/g) || []).sort();
    assert.deepEqual(ph(STR.ko[k]), ph(STR.en[k]), 'placeholders of ' + k + ' agree');
  }
  assert.deepEqual(LANGUAGES, ['system', 'en', 'ko']);
});

test('resolveLanguage: setting wins, system follows the locale', () => {
  assert.equal(resolveLanguage('ko', 'en-US'), 'ko');
  assert.equal(resolveLanguage('en', 'ko-KR'), 'en');
  assert.equal(resolveLanguage('system', 'ko-KR'), 'ko');
  assert.equal(resolveLanguage('system', 'ko'), 'ko');
  assert.equal(resolveLanguage('system', 'en-US'), 'en');
  assert.equal(resolveLanguage('system', 'ja-JP'), 'en');
  assert.equal(resolveLanguage(undefined, 'ko-KR'), 'ko'); // older engine: no setting
  assert.equal(resolveLanguage('', 'fr'), 'en');
  assert.equal(resolveLanguage('xx', 'ko-KR'), 'ko');       // unknown value counts as system
  assert.equal(resolveLanguage('KO', ''), 'ko');
  assert.equal(resolveLanguage('system', undefined), 'en');
});

test('tr: lookup, placeholders, fallbacks', () => {
  assert.equal(tr('en', 'menuOpen'), 'Open G-Care');
  assert.equal(tr('ko', 'menuOpen'), 'G-Care 열기');
  assert.equal(tr('ko', 'menuScan'), '지금 스캔');
  assert.equal(tr('ko', 'menuQuit'), 'G-Care 종료');
  assert.equal(tr('en', 'alertDisk', { name: 'Macintosh HD', pct: 91 }), 'Macintosh HD is 91% full');
  assert.equal(tr('ko', 'alertDisk', { name: 'Macintosh HD', pct: 91 }), 'Macintosh HD 91% 사용 중');
  assert.equal(tr('ko', 'engineStopped', { code: 2 }).includes('(코드 2)'), true);
  assert.equal(tr('en', 'upToDateDetail', { version: '0.1.0' }), 'Version 0.1.0 is the latest.');
  assert.equal(tr('ko', 'upToDateDetail', { version: '0.1.0' }), '최신 버전은 0.1.0입니다.');
  assert.equal(tr('en', 'tipDisk', {}), 'Disk {v}');          // a missing var is left visible
  assert.equal(tr('fr', 'menuHelp'), 'Help');                  // unknown language: English
  assert.equal(tr('ko', 'noSuchKey'), 'noSuchKey');            // unknown key: the key
});

test('alertText: structured alerts in both languages, old text as fallback', () => {
  // the engine's shape: level is "warn" | "bad" (sys.LevelWarn / sys.LevelBad)
  const disk = { id: 'a1', level: 'bad', kind: 'disk', name: 'Macintosh HD', pct: 91, text: 'Macintosh HD is 91% full' };
  assert.equal(alertText('en', disk), 'Macintosh HD is 91% full');
  assert.equal(alertText('ko', disk), 'Macintosh HD 91% 사용 중');
  assert.equal(alertText('ko', { ...disk, pct: 90.6 }), 'Macintosh HD 91% 사용 중');
  const warn = { id: 'm1', level: 'warn', kind: 'memory', name: '', pct: 0, text: 'Memory pressure is high' };
  assert.equal(alertText('en', warn), 'Memory pressure is high');
  assert.equal(alertText('ko', warn), '메모리 압박이 높습니다');
  const bad = { ...warn, level: 'bad', text: 'Memory pressure is critical' };
  assert.equal(alertText('en', bad), 'Memory pressure is critical');
  assert.equal(alertText('ko', bad), '메모리 압박이 위험 수준입니다');
  assert.equal(alertText('ko', { ...bad, level: 'critical' }), '메모리 압박이 위험 수준입니다'); // taken as bad too
  // an older engine: no kind/name/pct
  assert.equal(alertText('ko', { id: 'x', level: 'bad', text: 'Macintosh HD is 91% full' }), 'Macintosh HD is 91% full');
  assert.equal(alertText('ko', { id: 'x', kind: 'disk', text: 'Data is 95% full' }), 'Data is 95% full'); // kind without name/pct
  assert.equal(alertText('ko', null), '');
});

// The v0.3 status's disks: a local disk, a connected NAS and one whose mount is gone.
const DISKS = [
  { name: 'Macintosh HD', path: '/', kind: 'system', total: 1e12, free: 90e9, used: 910e9, pct: 91, level: 'bad' },
  { name: 'media', path: '/Volumes/media', kind: 'network', source: 'nas/media', total: 8e12, free: 720e9, used: 7.28e12, pct: 91, level: 'bad', connected: true },
  { name: 'backup', path: '/Volumes/backup', kind: 'network', source: 'nas/backup', total: 4e12, free: 100e9, used: 3.9e12, pct: 97, level: 'off', connected: false },
];

test('alertText: a full network volume is called a NAS, a local disk as before', () => {
  const nas = { id: 'n1', level: 'bad', kind: 'disk', name: 'media', pct: 91, text: 'media is 91% full' };
  // the engine says which kind of volume the alert is about
  assert.equal(alertText('en', { ...nas, diskKind: 'network' }), "NAS 'media' is 91% full");
  assert.equal(alertText('ko', { ...nas, diskKind: 'network' }), "NAS 'media' 91% 사용 중");
  assert.equal(alertText('ko', { ...nas, diskKind: 'network', pct: 90.6 }), "NAS 'media' 91% 사용 중");
  // or the status's disks list does
  assert.equal(alertText('en', nas, DISKS), "NAS 'media' is 91% full");
  assert.equal(alertText('ko', nas, DISKS), "NAS 'media' 91% 사용 중");
  // a local disk keeps the v0.1 wording, with or without the list
  const local = { id: 'a1', level: 'bad', kind: 'disk', name: 'Macintosh HD', pct: 91, text: 'Macintosh HD is 91% full' };
  assert.equal(alertText('en', local, DISKS), 'Macintosh HD is 91% full');
  assert.equal(alertText('ko', local, DISKS), 'Macintosh HD 91% 사용 중');
  assert.equal(alertText('en', { ...local, diskKind: 'system' }, DISKS), 'Macintosh HD is 91% full');
  assert.equal(alertText('en', nas), 'media is 91% full');                 // no list, no diskKind: local wording
  assert.equal(alertText('en', nas, []), 'media is 91% full');
  assert.equal(alertText('en', nas, 'disks'), 'media is 91% full');        // not a list
  assert.equal(alertText('en', { ...nas, name: 'other' }, DISKS), 'other is 91% full'); // not in the list
  // the same name as a local disk and a NAS: ambiguous, so the local wording
  assert.equal(alertText('en', { ...nas, name: 'Data' }, [{ name: 'Data', kind: 'system' }, { name: 'Data', kind: 'network' }]), 'Data is 91% full');
  // diskKind wins over the list
  assert.equal(alertText('en', { ...local, diskKind: 'network' }, DISKS), "NAS 'Macintosh HD' is 91% full");
  // the memory alerts do not care
  assert.equal(alertText('ko', { id: 'm1', level: 'warn', kind: 'memory' }, DISKS), '메모리 압박이 높습니다');
});

test('tipNas names the volume in both languages', () => {
  assert.equal(tr('en', 'tipNas', { name: 'media', v: '91%' }), "NAS 'media' 91%");
  assert.equal(tr('ko', 'tipNas', { name: 'media', v: '91%' }), "NAS 'media' 91% 사용 중");
  assert.equal(tr('en', 'tipDisk', { v: '91%' }), 'Disk 91%'); // the local wording is unchanged
  assert.equal(tr('ko', 'tipDisk', { v: '91%' }), '디스크 91% 사용 중'); // the same predicate as tipNas
});

test('fullestDisk: connected network volumes count, disconnected ones do not', () => {
  assert.equal(fullestDisk(DISKS).name, 'Macintosh HD');                    // 91 = 91: the first wins; 97 is disconnected
  assert.equal(fullestDisk([DISKS[1], DISKS[0]]).name, 'media');
  assert.equal(fullestDisk([DISKS[0], { ...DISKS[1], pct: 95 }]).name, 'media');      // a fuller connected NAS
  assert.equal(fullestDisk([DISKS[0], { ...DISKS[2], connected: true }]).name, 'backup'); // back on: it counts
  assert.equal(fullestDisk([DISKS[2]]), null);                               // only a disconnected NAS: nothing
  assert.equal(fullestDisk([{ name: 'x', kind: 'network', pct: 50 }]).name, 'x');      // no connected field: connected
  assert.equal(fullestDisk([{ name: 'local', kind: 'system', pct: 10, connected: false }]), null); // the field is honoured for any kind
  assert.equal(fullestDisk([{ name: 'a', pct: 'x' }, { name: 'b', pct: '42' }]).name, 'b');       // a figure as a string
  assert.equal(fullestDisk([{ name: 'a' }]), null);
  assert.equal(fullestDisk([]), null);
  assert.equal(fullestDisk(null), null);
  assert.equal(fullestDisk(undefined), null);
  assert.equal(fullestDisk('disks'), null);
  assert.equal(fullestDisk([null, 3, 'x', { name: 'ok', pct: 1 }]).name, 'ok');
  assert.equal(isNetworkDisk(DISKS[1]), true);
  assert.equal(isNetworkDisk(DISKS[0]), false);
  assert.equal(isNetworkDisk(null), false);
  assert.equal(isConnectedDisk(DISKS[1]), true);
  assert.equal(isConnectedDisk(DISKS[0]), true);
  assert.equal(isConnectedDisk(DISKS[2]), false);
  assert.equal(isConnectedDisk(undefined), false);
});

test('diskLevel: the engine\'s thresholds, its own level as the fallback', () => {
  const st = { diskWarn: 80, diskBad: 90 };
  assert.equal(diskLevel(60, st), 'ok');
  assert.equal(diskLevel(79.9, st), 'ok');
  assert.equal(diskLevel(80, st), 'warn');
  assert.equal(diskLevel(89, st), 'warn');
  assert.equal(diskLevel(90, st), 'bad');
  assert.equal(diskLevel(100, st), 'bad');
  assert.equal(diskLevel('85', st), 'warn');                        // a figure as a string
  assert.equal(diskLevel(85, { diskWarn: 70, diskBad: 85 }), 'bad'); // the user's own thresholds
  assert.equal(diskLevel(85, { diskWarn: 70, diskBad: 85 }, 'ok'), 'bad'); // the settings win over the entry's level
  // no usable thresholds: the engine's level for the entry
  assert.equal(diskLevel(85, {}, 'warn'), 'warn');
  assert.equal(diskLevel(85, undefined, 'BAD'), 'bad');
  assert.equal(diskLevel(85, { diskWarn: 'x', diskBad: 90 }, 'ok'), 'ok');
  assert.equal(diskLevel(85, { diskWarn: 90, diskBad: 80 }, 'ok'), 'ok'); // nonsense thresholds
  // neither: the shipped 80 / 90
  assert.equal(diskLevel(85, {}), 'warn');
  assert.equal(diskLevel(95, {}, 'off'), 'bad');
  assert.equal(diskLevel(10, null, ''), 'ok');
  // no percent at all
  assert.equal(diskLevel(undefined, st), '');
  assert.equal(diskLevel('x', st, 'bad'), '');
});

test('pressureText: the engine\'s words (normal | warn | critical)', () => {
  assert.equal(pressureText('en', 'normal'), 'normal');
  assert.equal(pressureText('ko', 'normal'), '정상');
  assert.equal(pressureText('en', 'warn'), 'warning');
  assert.equal(pressureText('ko', 'warn'), '주의');
  assert.equal(pressureText('ko', 'WARNING'), '주의');
  assert.equal(pressureText('ko', 'critical'), '위험');
  assert.equal(pressureText('ko', ''), '');
  assert.equal(pressureText('ko', 'odd'), 'odd');
});

// ── live monitor (menu bar items) ──────────────────────────────────────────

const LIVE = {
  at: 1764720000, interval: 2,
  cpu: { pct: 23.4, user: 10.2, sys: 13.2, idle: 76.6, cores: 10, load1: 2.1 },
  memory: { total: 34359738368, used: 21e9, app: 12.3e9, wired: 4.2e9, compressed: 1.5e9, free: 13e9, pct: 63, pressure: 'normal', swapIn: 0, swapOut: 0 },
  network: { down: 1.2e6, up: 80e3, totalDown: 5e9, totalUp: 1e9, ifaces: [{ name: 'en0', down: 1.2e6, up: 80e3 }] },
  diskIO: { read: 2.1e6, write: 0, disks: [{ name: 'disk0', read: 2.1e6, write: 0 }] },
  battery: { pct: 87, charging: false, plugged: false, timeToEmptyMin: 95, timeToFullMin: -1, cycles: 312, health: 91, state: 'discharging' },
  processes: [{ pid: 1, name: 'kernel_task', cpu: 5, mem: 1e9 }],
};

// v0.6: the engine's gpu list (sys.GPU): null when no GPU can be read.
const M2 = { name: 'Apple M2', cores: 10, pct: 37.2, renderer: 35, tiler: 12, memUsed: 380190720, memTotal: null };
const LIVE_GPU = { ...LIVE, gpu: [M2] };
const LIVE_TWO_GPUS = {
  ...LIVE,
  gpu: [
    { name: 'Intel Graphics', cores: 0, pct: 20, renderer: null, tiler: null, memUsed: null, memTotal: null },
    { name: 'AMD Radeon', cores: 0, pct: 70.4, renderer: null, tiler: null, memUsed: 1073741824, memTotal: 4294967296 },
  ],
};

test('fmtRate: one-letter units, base 1000, never throws', () => {
  assert.equal(fmtRate(0), '0');
  assert.equal(fmtRate(0.4), '0');
  assert.equal(fmtRate(512), '512');
  assert.equal(fmtRate(999), '999');
  assert.equal(fmtRate(1000), '1K');
  assert.equal(fmtRate(80e3), '80K');
  assert.equal(fmtRate(1.2e6), '1.2M');
  assert.equal(fmtRate(2.1e6), '2.1M');
  assert.equal(fmtRate(9.96e6), '10M');
  assert.equal(fmtRate(123.4e6), '123M');
  assert.equal(fmtRate(3.45e9), '3.5G');
  assert.equal(fmtRate(2e12), '2T');
  assert.equal(fmtRate('80000'), '80K');       // a number as a string
  assert.equal(fmtRate(-5), '—');
  assert.equal(fmtRate(undefined), '—');
  assert.equal(fmtRate(null), '—');
  assert.equal(fmtRate('x'), '—');
  assert.equal(fmtRate(NaN), '—');
  assert.equal(fmtSize(4.2e9), '4.2GB');
  assert.equal(fmtSize(0), '0B');
  assert.equal(fmtSize(undefined), '—');
  assert.equal(fmtSpeed(1.2e6), '1.2MB/s');
  assert.equal(fmtSpeed(0), '0B/s');
  assert.equal(fmtSpeed(null), '—');
});

test('fmtPct and fmtMinutes', () => {
  assert.equal(fmtPct(23.4), '23%');
  assert.equal(fmtPct(0), '0%');
  assert.equal(fmtPct('63'), '63%');
  assert.equal(fmtPct(undefined), '—');
  assert.equal(fmtPct('abc'), '—');
  assert.equal(fmtMinutes('en', 95), '1 h 35 m');
  assert.equal(fmtMinutes('ko', 95), '1시간 35분');
  assert.equal(fmtMinutes('en', 12), '12 m');
  assert.equal(fmtMinutes('ko', 12), '12분');
  assert.equal(fmtMinutes('en', -1), '—');      // pmset: not yet known
  assert.equal(fmtMinutes('en', undefined), '—');
});

test('batteryTitle: percent, ⚡ while charging, — without a battery', () => {
  assert.equal(batteryTitle({ pct: 87, charging: false }), '87%');
  assert.equal(batteryTitle({ pct: 87, charging: true }), '⚡87%');
  assert.equal(batteryTitle({ pct: 99.6, charging: true, plugged: true }), '⚡100%');
  assert.equal(batteryTitle({ pct: 50, plugged: true }), '50%');     // plugged but not charging: no bolt
  assert.equal(batteryTitle(null), '—');                              // no battery
  assert.equal(batteryTitle(undefined), '—');
  assert.equal(batteryTitle({}), '—');
  assert.equal(batteryTitle({ charging: true }), '—');               // no percent: no bolt alone
});

test('liveTitle: the text next to each icon, per the spec', () => {
  assert.equal(liveTitle('cpu', LIVE), '23%');
  assert.equal(liveTitle('memory', LIVE), '63%');
  assert.equal(liveTitle('network', LIVE), '↓1.2M ↑80K');
  assert.equal(liveTitle('diskio', LIVE), 'R 2.1M W 0');
  assert.equal(liveTitle('battery', LIVE), '87%');
  assert.equal(liveTitle('battery', { ...LIVE, battery: { ...LIVE.battery, charging: true } }), '⚡87%');
  assert.equal(liveTitle('battery', { ...LIVE, battery: null }), '—');
  // older engine or a source that died: nothing throws, "—" shows
  assert.equal(liveTitle('cpu', null), '—');
  assert.equal(liveTitle('cpu', undefined), '—');
  assert.equal(liveTitle('cpu', {}), '—');
  assert.equal(liveTitle('memory', { memory: {} }), '—');
  assert.equal(liveTitle('network', {}), '↓— ↑—');
  assert.equal(liveTitle('network', { network: { down: 500 } }), '↓500 ↑—');
  assert.equal(liveTitle('diskio', { diskIO: null }), 'R — W —');
  assert.equal(liveTitle('storage', LIVE), '—');  // storage is worded by the shell from /api/status
  assert.equal(liveTitle('bogus', LIVE), '—');
  assert.equal(liveTitle('cpu', 'not an object'), '—');
});

test('liveTooltip: both languages, and without a live document', () => {
  assert.equal(liveTooltip('en', 'cpu', LIVE), 'CPU 23% · user 10% · sys 13%');
  assert.equal(liveTooltip('ko', 'cpu', LIVE), 'CPU 사용률 23% · 사용자 10% · 시스템 13%');
  assert.equal(liveTooltip('en', 'memory', LIVE), 'Memory 63% · app 12GB · wired 4.2GB · compressed 1.5GB');
  assert.equal(liveTooltip('ko', 'memory', LIVE), '메모리 63% · 앱 메모리 12GB · 와이어드 4.2GB · 압축됨 1.5GB');
  assert.equal(liveTooltip('en', 'network', LIVE), 'Network · download 1.2MB/s · upload 80KB/s');
  assert.equal(liveTooltip('ko', 'network', LIVE), '네트워크 · 다운로드 1.2MB/s · 업로드 80KB/s');
  assert.equal(liveTooltip('en', 'diskio', LIVE), 'Disk I/O · read 2.1MB/s · write 0B/s');
  assert.equal(liveTooltip('ko', 'diskio', LIVE), '디스크 I/O · 읽기 2.1MB/s · 쓰기 0B/s');
  assert.equal(liveTooltip('en', 'battery', LIVE), 'Battery 87% · remaining 1 h 35 m · 312 cycles · health 91%');
  assert.equal(liveTooltip('ko', 'battery', LIVE), '배터리 87% · 남은 시간 1시간 35분 · 사이클 312회 · 건강 91%');
  const charging = { ...LIVE, battery: { pct: 40, charging: true, plugged: true, timeToEmptyMin: -1, timeToFullMin: 70, cycles: 10, health: 100 } };
  assert.equal(liveTooltip('en', 'battery', charging), 'Battery 40% · charging · full in 1 h 10 m · 10 cycles · health 100%');
  assert.equal(liveTooltip('ko', 'battery', charging), '배터리 40% · 충전 중 · 완충까지 1시간 10분 · 사이클 10회 · 건강 100%');
  const plugged = { ...LIVE, battery: { pct: 100, charging: false, plugged: true } };
  assert.equal(liveTooltip('en', 'battery', plugged), 'Battery 100% · on power');
  assert.equal(liveTooltip('ko', 'battery', plugged), '배터리 100% · 전원 연결됨');
  assert.equal(liveTooltip('en', 'battery', { ...LIVE, battery: null }), 'Battery · none');
  assert.equal(liveTooltip('ko', 'battery', { ...LIVE, battery: null }), '배터리 · 없음');
  // no live document (older engine, or the request failed)
  assert.equal(liveTooltip('en', 'cpu', null), 'no live reading');
  assert.equal(liveTooltip('ko', 'cpu', null), '실시간 측정값 없음');
  assert.equal(liveTooltip('ko', 'network', undefined), '실시간 측정값 없음');
  // fields missing inside a document
  assert.equal(liveTooltip('en', 'cpu', {}), 'CPU — · user — · sys —');
  assert.equal(liveTooltip('en', 'diskio', { diskIO: { read: 'x' } }), 'Disk I/O · read — · write —');
  assert.equal(liveTooltip('en', 'bogus', LIVE), 'no live reading');
});

test('enabledMenuBarItems: the spec order; storage alone without the setting', () => {
  assert.deepEqual(MENU_BAR_ITEMS, ['storage', 'cpu', 'gpu', 'memory', 'network', 'diskio', 'battery']);
  assert.deepEqual(enabledMenuBarItems({}), ['storage']);                       // older engine
  assert.deepEqual(enabledMenuBarItems(undefined), ['storage']);
  assert.deepEqual(enabledMenuBarItems({ menuBarItems: 'cpu' }), ['storage']);  // not an object
  assert.deepEqual(enabledMenuBarItems({ menuBarItems: { storage: true } }), ['storage']);
  assert.deepEqual(enabledMenuBarItems({ menuBarItems: { battery: true, cpu: true, storage: false, network: true } }), ['cpu', 'network', 'battery']);
  assert.deepEqual(enabledMenuBarItems({ menuBarItems: { storage: true, cpu: true, memory: true, network: true, diskio: true, battery: true } }), MENU_BAR_ITEMS.filter((k) => k !== 'gpu'));
  const ALL = { menuBarItems: { storage: true, cpu: true, gpu: true, memory: true, network: true, diskio: true, battery: true } };
  assert.deepEqual(enabledMenuBarItems(ALL, LIVE_GPU), MENU_BAR_ITEMS);
  assert.deepEqual(menuBarItemsOn(ALL), MENU_BAR_ITEMS); // the setting alone, whatever the readings say
  assert.deepEqual(menuBarItemsOn({}), ['storage']);
  assert.deepEqual(enabledMenuBarItems({ menuBarItems: {} }), []);              // all off: no item at all
  assert.deepEqual(enabledMenuBarItems({ menuBarItems: { cpu: 'yes', memory: 1 } }), []); // only true counts
});

// ── v0.6: the gpu item ─────────────────────────────────────────────────────

const GPU_ON = { menuBarItems: { storage: true, cpu: true, gpu: true, memory: true } };

test('enabledMenuBarItems hides gpu without a reading', () => {
  for (const live of [undefined, null, { gpu: null }, { gpu: [] }, { gpu: 'Apple M2' }, { gpu: [null] }, { gpu: [3] }, 'live']) {
    assert.deepEqual(enabledMenuBarItems(GPU_ON, live), ['storage', 'cpu', 'memory'], JSON.stringify(live));
  }
  assert.deepEqual(enabledMenuBarItems(GPU_ON, { ...LIVE, gpu: null }), ['storage', 'cpu', 'memory']);
});

// Review fix: GPU the only item switched on and no GPU read (a virtual
// Mac, ioreg failing): the storage item stands in rather than leave the
// menu bar with nothing of the app's; all off stays nothing.
test('enabledMenuBarItems keeps an item when gpu alone is on and has no reading', () => {
  const ONLY_GPU = { menuBarItems: { storage: false, cpu: false, gpu: true, memory: false, network: false, diskio: false, battery: false } };
  for (const live of [undefined, null, {}, { gpu: null }, { gpu: [] }, LIVE]) {
    assert.deepEqual(enabledMenuBarItems(ONLY_GPU, live), ['storage'], JSON.stringify(live));
  }
  assert.deepEqual(enabledMenuBarItems(ONLY_GPU, LIVE_GPU), ['gpu']);
  assert.deepEqual(enabledMenuBarItems({ menuBarItems: { gpu: false } }, { gpu: null }), []);
  assert.deepEqual(enabledMenuBarItems({ menuBarItems: { gpu: true, battery: true } }, { gpu: null }), ['battery']);
});

test('enabledMenuBarItems hides gpu for an old engine', () => {
  assert.deepEqual(enabledMenuBarItems(GPU_ON, {}), ['storage', 'cpu', 'memory']);
  assert.deepEqual(enabledMenuBarItems(GPU_ON, LIVE), ['storage', 'cpu', 'memory']); // a v0.5 document: no gpu key
  assert.deepEqual(enabledMenuBarItems({}, LIVE_GPU), ['storage']);                  // a v0.1 engine: no setting at all
});

test('enabledMenuBarItems shows gpu after cpu once a reading has a GPU', () => {
  assert.deepEqual(enabledMenuBarItems(GPU_ON, { gpu: [{ pct: 5 }] }), ['storage', 'cpu', 'gpu', 'memory']);
  assert.deepEqual(enabledMenuBarItems(GPU_ON, LIVE_GPU), ['storage', 'cpu', 'gpu', 'memory']);
  assert.deepEqual(enabledMenuBarItems(GPU_ON, LIVE_TWO_GPUS), ['storage', 'cpu', 'gpu', 'memory']);
  assert.deepEqual(enabledMenuBarItems({ menuBarItems: { gpu: true } }, LIVE_GPU), ['gpu']);
  // switched off in Settings: hidden whatever the readings say
  assert.deepEqual(enabledMenuBarItems({ menuBarItems: { ...GPU_ON.menuBarItems, gpu: false } }, LIVE_GPU), ['storage', 'cpu', 'memory']);
  assert.deepEqual(enabledMenuBarItems({ menuBarItems: { ...GPU_ON.menuBarItems, gpu: 'yes' } }, LIVE_GPU), ['storage', 'cpu', 'memory']);
});

test('hasGpu and liveGpuPct: the highest pct among the GPUs', () => {
  assert.equal(hasGpu(LIVE_GPU), true);
  assert.equal(hasGpu(LIVE_TWO_GPUS), true);
  for (const v of [undefined, null, {}, LIVE, { gpu: null }, { gpu: [] }, { gpu: [null, 'x'] }]) assert.equal(hasGpu(v), false, JSON.stringify(v));
  assert.equal(liveGpuPct(LIVE_GPU), 37.2);
  assert.equal(liveGpuPct(LIVE_TWO_GPUS), 70.4);
  assert.equal(liveGpuPct({ gpu: [{ pct: 'x' }, { pct: 8 }, null] }), 8);
  assert.equal(liveGpuPct({ gpu: [{ pct: 150 }] }), 100);  // clamped
  assert.equal(liveGpuPct({ gpu: [{ pct: -3 }] }), 0);
  assert.ok(Number.isNaN(liveGpuPct({ gpu: [{ name: 'GPU' }] })));
  assert.ok(Number.isNaN(liveGpuPct({ gpu: null })));
  assert.ok(Number.isNaN(liveGpuPct(null)));
});

test('liveTitle gpu: the higher pct, "37%"; — without a GPU', () => {
  assert.equal(liveTitle('gpu', LIVE_GPU), '37%');
  assert.equal(liveTitle('gpu', LIVE_TWO_GPUS), '70%');
  assert.equal(liveTitle('gpu', { ...LIVE, gpu: null }), '—');
  assert.equal(liveTitle('gpu', LIVE), '—');
  assert.equal(liveTitle('gpu', null), '—');
});

test('liveTooltip gpu: both languages; null lines left out, never 0%', () => {
  assert.equal(liveTooltip('en', 'gpu', LIVE_GPU), 'GPU 37% · Apple M2 · renderer 35% · tiler 12%');
  assert.equal(liveTooltip('ko', 'gpu', LIVE_GPU), 'GPU 사용률 37% · Apple M2 · 렌더러 35% · 타일러 12%');
  assert.equal(liveTooltip('en', 'gpu', LIVE_TWO_GPUS), 'GPU 70% · Intel Graphics 20% · AMD Radeon 70%');
  assert.equal(liveTooltip('ko', 'gpu', LIVE_TWO_GPUS), 'GPU 사용률 70% · Intel Graphics 20% · AMD Radeon 70%');
  const intel = { ...LIVE, gpu: [{ name: 'Intel Graphics', cores: 0, pct: 8, renderer: null, tiler: null, memUsed: null, memTotal: null }] };
  assert.equal(liveTooltip('en', 'gpu', intel), 'GPU 8% · Intel Graphics');
  assert.equal(liveTooltip('en', 'gpu', { ...LIVE, gpu: [{ name: '  Apple\n M2 ', pct: 5 }] }), 'GPU 5% · Apple M2');
  assert.equal(liveTooltip('en', 'gpu', { ...LIVE, gpu: null }), 'GPU · none');
  assert.equal(liveTooltip('ko', 'gpu', { ...LIVE, gpu: null }), 'GPU · 없음');
  assert.equal(liveTooltip('ko', 'gpu', LIVE), 'GPU · 없음'); // an old engine
  assert.equal(liveTooltip('en', 'gpu', null), 'no live reading');
});

test('liveSeconds: 1–10, default 2', () => {
  assert.equal(liveSeconds({ liveSec: 2 }), 2);
  assert.equal(liveSeconds({ liveSec: 1 }), 1);
  assert.equal(liveSeconds({ liveSec: 10 }), 10);
  assert.equal(liveSeconds({ liveSec: 0 }), 2);
  assert.equal(liveSeconds({ liveSec: 0.4 }), 1);
  assert.equal(liveSeconds({ liveSec: 60 }), 10);
  assert.equal(liveSeconds({ liveSec: '5' }), 5);
  assert.equal(liveSeconds({}), 2);
  assert.equal(liveSeconds(undefined), 2);
  assert.equal(liveSeconds({ liveSec: 'x' }), 2);
});

// ── v0.5: the memory alert names the apps using the most memory ───────────

// The engine's alert as /api/status serves it (fixture run of the v0.5 gate).
const MEM_ALERT = {
  id: 'memory:warn:1796474529:2', level: 'warn', text: 'Memory pressure is high', kind: 'memory', name: '', pct: 0, since: '2026-12-05T12:42:09.76Z',
  apps: [{ name: 'Google Chrome', bytes: 3435973837 }, { name: 'Slack', bytes: 1181116006 }, { name: 'Figma', bytes: 966367642 }],
};

test('fmtMemGB: binary units, one decimal, as the spec writes it', () => {
  assert.equal(fmtMemGB(3435973837), '3.2 GB');
  assert.equal(fmtMemGB(2254857830), '2.1 GB');
  assert.equal(fmtMemGB(1181116006), '1.1 GB');
  assert.equal(fmtMemGB(966367642), '0.9 GB');
  assert.equal(fmtMemGB(161061274), '0.2 GB'); // 0.150000…: rounds up
  assert.equal(fmtMemGB(107374182), '0.1 GB');
  assert.equal(fmtMemGB(89128960), '85 MB');
  assert.equal(fmtMemGB(0), '0 MB');
  assert.equal(fmtMemGB('1181116006'), '1.1 GB');
  assert.equal(fmtMemGB(-1), '');
  assert.equal(fmtMemGB(undefined), '');
  assert.equal(fmtMemGB('x'), '');
});

test('memoryAppsText: at most three, names cleaned, junk skipped', () => {
  assert.equal(memoryAppsText(MEM_ALERT.apps), 'Google Chrome 3.2 GB, Slack 1.1 GB, Figma 0.9 GB');
  assert.equal(memoryAppsText([...MEM_ALERT.apps, { name: 'Xcode', bytes: 2e9 }]), 'Google Chrome 3.2 GB, Slack 1.1 GB, Figma 0.9 GB');
  assert.equal(memoryAppsText([{ name: 'Slack', bytes: 1181116006 }]), 'Slack 1.1 GB');
  assert.equal(memoryAppsText([{ name: '  Legacy\n Scanner ', bytes: 161061274 }]), 'Legacy Scanner 0.2 GB');
  assert.equal(memoryAppsText([{ name: 'NoSize' }, { name: '', bytes: 5 }, null, 3, { bytes: 9 }, { name: 'B', bytes: 1073741824 }]), 'NoSize, B 1.0 GB');
  assert.equal(memoryAppsText([{ name: 'x'.repeat(200), bytes: 1073741824 }]).length, 60 + ' 1.0 GB'.length);
  assert.equal(memoryAppsText([]), '');
  assert.equal(memoryAppsText(undefined), '');
  assert.equal(memoryAppsText('Chrome'), '');
});

test('alertText: a memory alert with apps names them, per the spec wording', () => {
  assert.equal(alertText('en', MEM_ALERT), 'Memory pressure is high · Google Chrome 3.2 GB, Slack 1.1 GB, Figma 0.9 GB');
  assert.equal(alertText('ko', MEM_ALERT), '메모리 압박 주의 · Google Chrome 3.2 GB, Slack 1.1 GB, Figma 0.9 GB');
  const bad = { ...MEM_ALERT, level: 'bad', text: 'Memory pressure is critical' };
  assert.equal(alertText('en', bad), 'Memory pressure is critical · Google Chrome 3.2 GB, Slack 1.1 GB, Figma 0.9 GB');
  assert.equal(alertText('ko', bad), '메모리 압박 위험 · Google Chrome 3.2 GB, Slack 1.1 GB, Figma 0.9 GB');
  assert.equal(alertText('ko', { ...bad, level: 'critical' }), '메모리 압박 위험 · Google Chrome 3.2 GB, Slack 1.1 GB, Figma 0.9 GB');
  // without apps (an older engine, or none could be read): the v0.4 wording
  assert.equal(alertText('en', { ...MEM_ALERT, apps: undefined }), 'Memory pressure is high');
  assert.equal(alertText('ko', { ...MEM_ALERT, apps: [] }), '메모리 압박이 높습니다');
  assert.equal(alertText('ko', { ...bad, apps: [{ name: '' }] }), '메모리 압박이 위험 수준입니다');
  // a name that looks like a placeholder stays as it is
  assert.equal(alertText('en', { ...MEM_ALERT, apps: [{ name: '{apps}', bytes: 1073741824 }] }), 'Memory pressure is high · {apps} 1.0 GB');
  // a disk alert never carries apps
  assert.equal(alertText('en', { kind: 'disk', level: 'bad', name: 'Macintosh HD', pct: 91, apps: MEM_ALERT.apps }), 'Macintosh HD is 91% full');
});

test('main.js: the Automation settings bridge opens one fixed URL, for trusted pages only', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, 'preload.js'), 'utf8');
  const m = main.match(/ipcMain\.handle\('open-automation-settings', async \((\w+)\) => \{([\s\S]*?)\n\}\);/);
  assert.ok(m, 'the handler exists and takes the event only');
  assert.equal(m[1], 'event');
  assert.match(m[2], /if \(!trusted\(event\) \|\| process\.platform !== 'darwin'\) return false;/);
  assert.match(m[2], /shell\.openExternal\(AUTOMATION_SETTINGS_URL\)/);
  assert.match(main, /const AUTOMATION_SETTINGS_URL = 'x-apple\.systempreferences:com\.apple\.preference\.security\?Privacy_Automation';/);
  assert.match(preload, /openAutomationSettings: \(\) => ipcRenderer\.invoke\('open-automation-settings'\)/);
});

test('main.js: every menu bar list passes the live reading (the gpu item follows it)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
  const calls = main.match(/strings\.enabledMenuBarItems\([^)]*\)/g) || [];
  assert.ok(calls.length >= 2, calls.join(' '));
  for (const c of calls) assert.match(c, /^strings\.enabledMenuBarItems\(settings, \w+\)$/, c);
  // a live poll checks the row against its reading before it writes the items
  const poll = main.match(/async function pollLive\(\) \{([\s\S]*?)\n\}/);
  assert.ok(poll, 'pollLive');
  assert.match(poll[1], /syncTrays\(\);[^\n]*\n\s*updateTrays\(\);/);
  assert.match(main, /const liveRings = \{[^}]*\bgpu: \[\]/);
  assert.match(main, /case 'gpu': return \{ pct: liveRings\.gpu \};/);
});

// readPNG decodes an 8-bit RGBA PNG (any filter, not interlaced) into
// {w, h, px}: enough to check the menu bar template icons.
function readPNG(buf) {
  const zlib = require('node:zlib');
  assert.equal(buf.toString('latin1', 1, 4), 'PNG');
  let p = 8, w = 0, h = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8), data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      assert.deepEqual([data[8], data[9], data[12]], [8, 6, 0], '8-bit RGBA, not interlaced');
    } else if (type === 'IDAT') idat.push(data);
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * 4, px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= 4 ? px[y * stride + x - 4] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = x >= 4 && y ? px[(y - 1) * stride + x - 4] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[y * stride + x] = (v + pred) & 255;
    }
  }
  return { w, h, px };
}

test('every menu bar item has its template icon: 18×18 and @2x 36×36, black and alpha only', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const item of MENU_BAR_ITEMS) {
    for (const [suffix, size] of [['', 18], ['@2x', 36]]) {
      const file = path.join(__dirname, 'assets', 'tray-' + item + 'Template' + suffix + '.png');
      const img = readPNG(fs.readFileSync(file));
      assert.deepEqual([img.w, img.h], [size, size], file);
      let ink = 0;
      for (let i = 0; i < img.px.length; i += 4) {
        if (img.px[i + 3] === 0) continue;
        ink++;
        assert.deepEqual([...img.px.subarray(i, i + 3)], [0, 0, 0], file + ' is black where drawn');
      }
      assert.ok(ink > size, file + ' has a drawing');
      assert.equal(img.px[3], 0, file + ': the corner is clear');
    }
  }
});
