'use strict';

// The words of the desktop shell, in English and Korean.
//
// Everything the shell itself says — menu items, the menu bar tooltip,
// notifications, dialogs — comes from here. The engine's pages (app.js,
// tray.js) carry their own dictionary; the launch screen stays English (a
// GRAY ZONE-wide rule). This module needs no Electron so it can be tested
// with plain node (strings.test.js).

const LANGUAGES = ['system', 'en', 'ko'];

const STR = {
  en: {
    // notifications
    backgroundNote: 'G-Care keeps running in the menu bar.',
    alertDisk: '{name} is {pct}% full',
    alertNas: "NAS '{name}' is {pct}% full",
    alertMemoryWarning: 'Memory pressure is high',
    alertMemoryCritical: 'Memory pressure is critical',
    // v0.5: the memory alert names the apps using the most memory
    alertMemoryWarningApps: 'Memory pressure is high · {apps}',
    alertMemoryCriticalApps: 'Memory pressure is critical · {apps}',

    // menu bar icon
    menuOpen: 'Open G-Care',
    menuScan: 'Scan Now',
    menuQuit: 'Quit G-Care',
    tipStarting: 'G-Care — starting',
    tipDisk: 'Disk {v}',
    tipNas: "NAS '{name}' {v}",
    tipMemory: 'Memory {v}',
    pressureNormal: 'normal',
    pressureWarning: 'warning',
    pressureCritical: 'critical',

    // menu bar items of the live monitor (tooltips; the titles are figures only)
    tipNoLive: 'no live reading',
    tipCpu: 'CPU {pct} · user {user} · sys {sys}',
    tipMemoryLive: 'Memory {pct} · app {app} · wired {wired} · compressed {compressed}',
    tipNetwork: 'Network · download {down} · upload {up}',
    tipDiskIO: 'Disk I/O · read {read} · write {write}',
    tipBattery: 'Battery {pct}',
    tipBatteryNone: 'Battery · none',
    tipBatteryCharging: 'charging',
    tipBatteryPlugged: 'on power',
    tipBatteryRemaining: 'remaining {t}',
    tipBatteryToFull: 'full in {t}',
    tipBatteryCycles: '{n} cycles',
    tipBatteryHealth: 'health {pct}',
    tipGpu: 'GPU {pct}',
    tipGpuNone: 'GPU · none',
    tipGpuRenderer: 'renderer {pct}',
    tipGpuTiler: 'tiler {pct}',
    timeHM: '{h} h {m} m',
    timeM: '{m} m',

    // application menu
    menuCheckUpdates: 'Check for Updates…',
    menuAutoUpdates: 'Check for Updates Automatically',
    menuHelp: 'Help',

    // dialogs
    stopCleanKeep: 'Keep Cleaning',
    stopCleanQuit: 'Quit Anyway',
    stopCleanMessage: 'A cleanup is in progress. Quit anyway?',
    stopCleanDetail: 'Quitting now stops the cleanup. Items already moved to the Trash stay there; the rest is left as it was.',
    engineStopped: 'The engine stopped unexpectedly (code {code}).\nPlease open G-Care again. Items already moved to the Trash stay there.',
    couldNotStart: 'G-Care could not start',
    engineNoAnswer: 'The engine did not respond. Open G-Care again.',
    engineCannotStart: 'The engine could not be started: {detail}',
    engineExitedEarly: 'The engine stopped while starting (code {code}). Open G-Care again.',
    interfaceNotLoaded: 'The G-Care window could not be loaded. Open G-Care again.',
    upToDate: 'G-Care is up to date',
    upToDateDetail: 'Version {version} is the latest.',
    updateCheckFailed: 'Could not check for updates',
    updateUnreachable: 'The update server could not be reached. Check the internet connection, then try again.',

    // answers to the page
    updatesUnavailable: 'Updates are not available in this build.',
    waitForClean: 'Wait until the cleanup has finished.',
  },
  ko: {
    backgroundNote: 'G-Care는 메뉴 막대에서 계속 실행됩니다.',
    alertDisk: '{name} {pct}% 사용 중',
    alertNas: "NAS '{name}' {pct}% 사용 중",
    alertMemoryWarning: '메모리 압박이 높습니다',
    alertMemoryCritical: '메모리 압박이 위험 수준입니다',
    alertMemoryWarningApps: '메모리 압박 주의 · {apps}',
    alertMemoryCriticalApps: '메모리 압박 위험 · {apps}',

    menuOpen: 'G-Care 열기',
    menuScan: '지금 스캔',
    menuQuit: 'G-Care 종료',
    tipStarting: 'G-Care — 시작 중',
    tipDisk: '디스크 {v} 사용 중',
    tipNas: "NAS '{name}' {v} 사용 중",
    tipMemory: '메모리 {v}',
    pressureNormal: '정상',
    pressureWarning: '주의',
    pressureCritical: '위험',

    tipNoLive: '실시간 측정값 없음',
    tipCpu: 'CPU 사용률 {pct} · 사용자 {user} · 시스템 {sys}',
    tipMemoryLive: '메모리 {pct} · 앱 메모리 {app} · 와이어드 {wired} · 압축됨 {compressed}',
    tipNetwork: '네트워크 · 다운로드 {down} · 업로드 {up}',
    tipDiskIO: '디스크 I/O · 읽기 {read} · 쓰기 {write}',
    tipBattery: '배터리 {pct}',
    tipBatteryNone: '배터리 · 없음',
    tipBatteryCharging: '충전 중',
    tipBatteryPlugged: '전원 연결됨',
    tipBatteryRemaining: '남은 시간 {t}',
    tipBatteryToFull: '완충까지 {t}',
    tipBatteryCycles: '사이클 {n}회',
    tipBatteryHealth: '건강 {pct}',
    tipGpu: 'GPU 사용률 {pct}',
    tipGpuNone: 'GPU · 없음',
    tipGpuRenderer: '렌더러 {pct}',
    tipGpuTiler: '타일러 {pct}',
    timeHM: '{h}시간 {m}분',
    timeM: '{m}분',

    menuCheckUpdates: '업데이트 확인…',
    menuAutoUpdates: '자동으로 업데이트 확인',
    menuHelp: '도움말',

    stopCleanKeep: '계속 정리',
    stopCleanQuit: '그래도 종료',
    stopCleanMessage: '정리가 진행 중입니다. 그래도 종료하시겠습니까?',
    stopCleanDetail: '지금 종료하면 정리가 중단됩니다. 이미 휴지통으로 이동한 항목은 그대로 남고, 나머지는 원래 상태로 유지됩니다.',
    engineStopped: '엔진이 예기치 않게 중지되었습니다 (코드 {code}).\nG-Care를 다시 실행하십시오. 이미 휴지통으로 이동한 항목은 그대로 남아 있습니다.',
    couldNotStart: 'G-Care를 시작할 수 없습니다',
    engineNoAnswer: '엔진이 응답하지 않습니다. G-Care를 다시 실행하십시오.',
    engineCannotStart: '엔진을 시작할 수 없습니다: {detail}',
    engineExitedEarly: '엔진이 시작 중에 중지되었습니다 (코드 {code}). G-Care를 다시 실행하십시오.',
    interfaceNotLoaded: 'G-Care 창을 불러올 수 없습니다. G-Care를 다시 실행하십시오.',
    upToDate: 'G-Care가 최신 버전입니다',
    upToDateDetail: '최신 버전은 {version}입니다.',
    updateCheckFailed: '업데이트를 확인할 수 없습니다',
    updateUnreachable: '업데이트 서버에 연결할 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도하십시오.',

    updatesUnavailable: '이 빌드에서는 업데이트를 사용할 수 없습니다.',
    waitForClean: '정리가 끝날 때까지 기다리십시오.',
  },
};

// resolveLanguage turns the Language setting ("system" | "en" | "ko") and
// the system locale (app.getLocale(), e.g. "ko-KR") into "en" or "ko".
// Anything unknown or missing counts as "system".
function resolveLanguage(setting, locale) {
  const s = typeof setting === 'string' ? setting.toLowerCase() : '';
  if (s === 'ko' || s === 'en') return s;
  return /^ko/i.test(String(locale || '')) ? 'ko' : 'en';
}

// tr looks a key up in the given language, filling {name}-style
// placeholders from vars. A key missing in Korean falls back to English; a
// key missing altogether comes back as the key itself, so a typo is
// visible rather than blank.
function tr(lang, key, vars) {
  const dict = STR[lang] || STR.en;
  let s = dict[key];
  if (typeof s !== 'string') s = STR.en[key];
  if (typeof s !== 'string') return String(key);
  if (vars && typeof vars === 'object') {
    s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars && vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
  }
  return s;
}

// ── volumes (/api/status.disks) ────────────────────────────────────────────
//
// A disk entry is {name, path, kind, total, free, used, pct, level} and,
// for a network volume (kind "network", the v0.3 spec), `connected`: false
// while its mount is gone (the figures are then the last ones seen). An
// entry without `connected` counts as connected (a local disk, an older
// engine).

function isNetworkDisk(d) {
  return !!d && typeof d === 'object' && d.kind === 'network';
}
function isConnectedDisk(d) {
  return !!d && typeof d === 'object' && d.connected !== false;
}

// fullestDisk picks the volume with the highest percent used among the
// ones that are there now: local disks, and network volumes while they
// are connected. A network volume whose mount is gone (connected: false)
// is left out, so a stale figure never becomes the menu bar's. Returns
// null when no entry has a usable percent.
function fullestDisk(disks) {
  if (!Array.isArray(disks)) return null;
  let worst = null, worstPct = NaN;
  for (const d of disks) {
    if (!d || typeof d !== 'object' || !isConnectedDisk(d)) continue;
    const p = num(d.pct);
    if (!Number.isFinite(p) || p <= worstPct) continue;
    worst = d; worstPct = p;
  }
  return worst;
}

// diskLevel is the level of a volume at pct used by the engine's disk
// thresholds (the diskWarn / diskBad settings: "bad" at or above diskBad,
// "warn" at or above diskWarn, else "ok"), for the storage bar's colour in
// the menu bar. Without usable thresholds (an older engine, a failed
// settings read) the engine's own level for the entry stands, and failing
// that the shipped thresholds (80 / 90). No usable percent → "".
function diskLevel(pct, settings, engineLevel) {
  const p = num(pct);
  if (!Number.isFinite(p)) return '';
  let warn = num(field(settings, 'diskWarn')), bad = num(field(settings, 'diskBad'));
  if (!(Number.isFinite(warn) && Number.isFinite(bad) && warn > 0 && bad > warn)) {
    const l = String(engineLevel || '').toLowerCase();
    if (l === 'ok' || l === 'warn' || l === 'bad') return l;
    warn = 80; bad = 90;
  }
  return p >= bad ? 'bad' : p >= warn ? 'warn' : 'ok';
}

// alertDiskKind says what kind of volume a disk alert is about: the
// alert's own `diskKind` when the engine sends one, else the kind of the
// status's disk entry of that name (when exactly one kind matches), else
// "" (a local disk is the default, as before v0.3).
function alertDiskKind(a, disks) {
  if (typeof a.diskKind === 'string' && a.diskKind) return a.diskKind;
  if (!Array.isArray(disks)) return '';
  const kinds = new Set();
  for (const d of disks) if (d && typeof d === 'object' && d.name === a.name && typeof d.kind === 'string') kinds.add(d.kind);
  return kinds.size === 1 ? [...kinds][0] : '';
}

// alertText words one engine alert ({kind, name, pct, level, text}) in
// the given language. The engine's alert levels are "warn" and "bad"
// (sys.LevelWarn / sys.LevelBad); "critical" is taken as "bad" too. Without
// the structured fields (an older engine) the engine's English text is
// used as it is. A disk alert about a network volume — the alert's
// `diskKind` is "network", or `disks` (the status's list) says the disk of
// that name is one — is worded as a NAS; any other disk as before.
function alertText(lang, a, disks) {
  if (!a || typeof a !== 'object') return '';
  const pct = Number(a.pct);
  if (a.kind === 'disk' && typeof a.name === 'string' && a.name && Number.isFinite(pct)) {
    const key = alertDiskKind(a, disks) === 'network' ? 'alertNas' : 'alertDisk';
    return tr(lang, key, { name: a.name, pct: Math.round(pct) });
  }
  if (a.kind === 'memory') {
    const lvl = String(a.level).toLowerCase();
    const bad = lvl === 'bad' || lvl === 'critical';
    const apps = memoryAppsText(a.apps);
    if (apps) return tr(lang, bad ? 'alertMemoryCriticalApps' : 'alertMemoryWarningApps', { apps });
    return tr(lang, bad ? 'alertMemoryCritical' : 'alertMemoryWarning');
  }
  return String(a.text || '');
}

// fmtMemGB words an app's memory the way the v0.5 spec (and Activity
// Monitor) does: binary units, one decimal — 3435973837 → "3.2 GB",
// 966367642 → "0.9 GB"; under 0.1 GB in whole MB ("85 MB"). Not a
// non-negative number → "".
function fmtMemGB(v) {
  const n = num(v);
  if (!Number.isFinite(n) || n < 0) return '';
  const gb = n / 1073741824;
  if (gb >= 0.095) return gb.toFixed(1) + ' GB';
  return Math.round(n / 1048576) + ' MB';
}

// memoryAppsText lists the apps a memory alert names (the engine's
// `apps`: [{name, bytes}], the top three when the alert fired) as
// "Google Chrome 3.2 GB, Slack 1.1 GB, Figma 0.9 GB": at most three,
// entries without a name left out, a missing size left off. Nothing
// usable (an older engine, a disk alert) → "".
const ALERT_APPS = 3;
function memoryAppsText(apps) {
  if (!Array.isArray(apps)) return '';
  const out = [];
  for (const x of apps) {
    if (out.length >= ALERT_APPS) break;
    if (!x || typeof x !== 'object' || typeof x.name !== 'string') continue;
    const name = x.name.replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!name) continue;
    const size = fmtMemGB(x.bytes);
    out.push(size ? name + ' ' + size : name);
  }
  return out.join(', ');
}

// pressureText words a memory pressure level as the engine reports it
// ("normal" | "warn" | "critical", see sys.Pressure; "warning" is taken
// too); any other word is shown as it came.
function pressureText(lang, word) {
  const w = String(word || '').toLowerCase();
  if (w === 'normal') return tr(lang, 'pressureNormal');
  if (w === 'warn' || w === 'warning') return tr(lang, 'pressureWarning');
  if (w === 'critical') return tr(lang, 'pressureCritical');
  return w;
}

// ── live monitor: menu bar titles and tooltips ─────────────────────────────
//
// The engine's GET /api/live?history=0 (see the v0.2 spec) feeds one menu
// bar item per enabled entry of the menuBarItems setting. The formatting
// lives here, without Electron, so strings.test.js can check it. Every
// function takes whatever it is given: a missing document or field shows
// as "—" (an older engine has no /api/live at all) and never throws.

// The items in the order they stand in the menu bar. gpu (v0.6) shows
// only while the engine reads a GPU (enabledMenuBarItems).
const MENU_BAR_ITEMS = ['storage', 'cpu', 'gpu', 'memory', 'network', 'diskio', 'battery'];

const DASH = '—';
const num = (v) => { if (v === null || v === undefined || v === '') return NaN; const n = Number(v); return Number.isFinite(n) ? n : NaN; };
const field = (o, k) => (o && typeof o === 'object' ? o[k] : undefined);

// fmtRate words a bytes-per-second figure (or any byte count) with a
// one-letter unit for the menu bar: 0 → "0", 512 → "512", 80e3 → "80K",
// 1.2e6 → "1.2M", 3.45e9 → "3.5G" (base 1000, as the engine's pages do).
function fmtRate(v) {
  let n = num(v);
  if (!Number.isFinite(n) || n < 0) return DASH;
  if (n < 1) return '0';
  if (n < 1000) return String(Math.round(n));
  const units = ['K', 'M', 'G', 'T', 'P'];
  let i = -1;
  do { n /= 1000; i++; } while (n >= 1000 && i < units.length - 1);
  const s = n >= 10 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, '');
  return s + units[i];
}

// fmtSize is fmtRate with the B: "4.2GB", "80KB", "512B" (tooltips);
// fmtSpeed adds the per second: "1.2MB/s". A missing figure stays "—".
function fmtSize(v) {
  const s = fmtRate(v);
  return s === DASH ? DASH : s + 'B';
}
function fmtSpeed(v) {
  const s = fmtRate(v);
  return s === DASH ? DASH : s + 'B/s';
}

// fmtPct rounds a percentage: 23.4 → "23%"; anything else → "—".
function fmtPct(v) {
  const n = num(v);
  return Number.isFinite(n) ? Math.round(n) + '%' : DASH;
}

// fmtMinutes words a span of minutes in the given language: 95 → "1 h 35 m".
function fmtMinutes(lang, v) {
  const n = num(v);
  if (!Number.isFinite(n) || n < 0) return DASH;
  const m = Math.round(n);
  return m >= 60 ? tr(lang, 'timeHM', { h: Math.floor(m / 60), m: m % 60 }) : tr(lang, 'timeM', { m });
}

// batteryTitle: "87%", "⚡87%" while charging; no battery → "—".
function batteryTitle(b) {
  const p = fmtPct(field(b, 'pct'));
  if (p === DASH) return DASH;
  return (field(b, 'charging') === true ? '⚡' : '') + p;
}

// gpuList is the live document's gpu entries that are objects: the
// engine sends "gpu": null when it reads no GPU (Linux, a virtual Mac,
// ioreg failing) and an older engine has no key at all; both give [].
function gpuList(live) {
  const g = live && typeof live === 'object' ? live.gpu : undefined;
  return Array.isArray(g) ? g.filter((x) => x && typeof x === 'object') : [];
}

// hasGpu: the live document carries at least one GPU.
function hasGpu(live) {
  return gpuList(live).length > 0;
}

// liveGpuPct is the highest pct among the GPUs (an Intel MacBook Pro has
// two), clamped to 0–100; NaN without one.
function liveGpuPct(live) {
  let best = NaN;
  for (const x of gpuList(live)) {
    const n = num(x.pct);
    if (Number.isFinite(n) && !(n <= best)) best = n;
  }
  return Number.isFinite(best) ? Math.max(0, Math.min(100, best)) : NaN;
}

// gpuName is an engine-given GPU name made safe for a tooltip.
function gpuName(x) {
  return typeof x.name === 'string' ? x.name.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
}

// liveTitle is the text next to the icon for one item of the live
// document: cpu "23%", gpu "37%" (the busiest GPU), memory "63%", network "↓1.2M ↑80K", diskio
// "R 2.1M W 0", battery "87%". The storage item is worded by the shell from
// /api/status (its v0.1 logic) and is not handled here.
function liveTitle(item, live) {
  const doc = live && typeof live === 'object' ? live : null;
  switch (item) {
    case 'cpu': return fmtPct(field(doc && doc.cpu, 'pct'));
    case 'gpu': return fmtPct(liveGpuPct(doc));
    case 'memory': return fmtPct(field(doc && doc.memory, 'pct'));
    case 'network': {
      const n = doc && doc.network;
      return '↓' + fmtRate(field(n, 'down')) + ' ↑' + fmtRate(field(n, 'up'));
    }
    case 'diskio': {
      const d = doc && doc.diskIO;
      return 'R ' + fmtRate(field(d, 'read')) + ' W ' + fmtRate(field(d, 'write'));
    }
    case 'battery': return batteryTitle(doc && doc.battery);
    default: return DASH;
  }
}

// liveTooltip words one item's tooltip in the given language, e.g.
// "CPU 23% · user 10% · sys 13%". Without a live document it says so.
// gpu: "GPU 37% · Apple M2 · renderer 35% · tiler 12%" for one GPU (a
// figure the engine could not read is null and left out, never "0%"),
// "GPU 70% · Intel Graphics 20% · AMD Radeon 70%" for several.
function liveTooltip(lang, item, live) {
  const doc = live && typeof live === 'object' ? live : null;
  if (!doc) return tr(lang, 'tipNoLive');
  switch (item) {
    case 'cpu': {
      const c = doc.cpu;
      return tr(lang, 'tipCpu', { pct: fmtPct(field(c, 'pct')), user: fmtPct(field(c, 'user')), sys: fmtPct(field(c, 'sys')) });
    }
    case 'gpu': {
      const list = gpuList(doc);
      const p = fmtPct(liveGpuPct(doc));
      if (!list.length || p === DASH) return tr(lang, 'tipGpuNone');
      const parts = [tr(lang, 'tipGpu', { pct: p })];
      if (list.length === 1) {
        const g = list[0];
        const name = gpuName(g);
        if (name) parts.push(name);
        const rend = fmtPct(g.renderer), tiler = fmtPct(g.tiler);
        if (rend !== DASH) parts.push(tr(lang, 'tipGpuRenderer', { pct: rend }));
        if (tiler !== DASH) parts.push(tr(lang, 'tipGpuTiler', { pct: tiler }));
      } else {
        for (const g of list) {
          const gp = fmtPct(g.pct);
          parts.push([gpuName(g) || 'GPU', gp === DASH ? '' : gp].filter(Boolean).join(' '));
        }
      }
      return parts.join(' · ');
    }
    case 'memory': {
      const m = doc.memory;
      return tr(lang, 'tipMemoryLive', {
        pct: fmtPct(field(m, 'pct')), app: fmtSize(field(m, 'app')), wired: fmtSize(field(m, 'wired')), compressed: fmtSize(field(m, 'compressed')),
      });
    }
    case 'network': {
      const n = doc.network;
      return tr(lang, 'tipNetwork', { down: fmtSpeed(field(n, 'down')), up: fmtSpeed(field(n, 'up')) });
    }
    case 'diskio': {
      const d = doc.diskIO;
      return tr(lang, 'tipDiskIO', { read: fmtSpeed(field(d, 'read')), write: fmtSpeed(field(d, 'write')) });
    }
    case 'battery': {
      const b = doc.battery;
      if (!b || typeof b !== 'object') return tr(lang, 'tipBatteryNone');
      const parts = [tr(lang, 'tipBattery', { pct: fmtPct(b.pct) })];
      if (b.charging === true) {
        parts.push(tr(lang, 'tipBatteryCharging'));
        const f = fmtMinutes(lang, b.timeToFullMin);
        if (f !== DASH) parts.push(tr(lang, 'tipBatteryToFull', { t: f }));
      } else if (b.plugged === true) {
        parts.push(tr(lang, 'tipBatteryPlugged'));
      } else {
        const e = fmtMinutes(lang, b.timeToEmptyMin);
        if (e !== DASH) parts.push(tr(lang, 'tipBatteryRemaining', { t: e }));
      }
      const cycles = num(b.cycles);
      if (Number.isFinite(cycles) && cycles >= 0) parts.push(tr(lang, 'tipBatteryCycles', { n: Math.round(cycles) }));
      const health = fmtPct(b.health);
      if (health !== DASH) parts.push(tr(lang, 'tipBatteryHealth', { pct: health }));
      return parts.join(' · ');
    }
    default: return tr(lang, 'tipNoLive');
  }
}

// menuBarItemsOn reads the menuBarItems setting into the ordered list of
// items switched on. Without the setting (an older engine) it is the v0.1
// menu bar: the storage item alone.
function menuBarItemsOn(settings) {
  const m = settings && typeof settings === 'object' ? settings.menuBarItems : undefined;
  if (!m || typeof m !== 'object') return ['storage'];
  return MENU_BAR_ITEMS.filter((k) => m[k] === true);
}

// enabledMenuBarItems is the list of items to show: those switched on,
// less gpu unless `live` (the latest live document) carries a GPU — no
// reading yet, "gpu": null (no GPU on this Mac, Linux) or an engine older
// than v0.6 (no gpu key) all hide it, as the spec says, rather than show
// an item stuck at "—". When gpu is the only item switched on, hiding it
// would leave the app with no menu bar item at all (no way to its popover
// or menu), so storage — the item before v0.3, always readable — stands in
// until a GPU is read. Every item switched off stays no item (v0.5).
function enabledMenuBarItems(settings, live) {
  const on = menuBarItemsOn(settings);
  if (hasGpu(live)) return on;
  const items = on.filter((k) => k !== 'gpu');
  return items.length || !on.length ? items : ['storage'];
}

// liveSeconds clamps the liveSec setting to 1–10 s (default 2).
function liveSeconds(settings) {
  const n = num(settings && typeof settings === 'object' ? settings.liveSec : undefined);
  if (!Number.isFinite(n) || n <= 0) return 2;
  return Math.min(10, Math.max(1, Math.round(n)));
}

module.exports = {
  STR, LANGUAGES, MENU_BAR_ITEMS, resolveLanguage, tr, alertText, fmtMemGB, memoryAppsText, pressureText, isNetworkDisk, isConnectedDisk, fullestDisk, diskLevel,
  fmtRate, fmtSize, fmtSpeed, fmtPct, fmtMinutes, batteryTitle, liveTitle, liveTooltip, enabledMenuBarItems, liveSeconds,
  menuBarItemsOn, hasGpu, liveGpuPct,
};
