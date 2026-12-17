'use strict';

// The menu bar popover (v0.4: iStat-style sections with colour graphs,
// drawn by graph.js). It stays loaded while hidden, so it polls only while
// it is on screen (the shell's 'tray-visible'; see onScreen) and reads the
// status and the settings (for the language) again each time it is shown. The live figures and the graphs come from
// /api/live with its history, once per liveSec.
//
// v0.5 item popovers: the page shows one mode — a menu bar item's own
// details (storage | cpu | gpu | memory | network | diskio | battery; gpu
// since v0.6) or "all",
// the v0.4 popover as it was. The first mode comes in the address
// (tray.html?item=<id>; none, or anything else, is "all"); the shell then
// switches between the items without a reload (window.gcareNative.onTrayItem,
// one of the 7 ids), and to "all" by loading tray.html again. Each mode
// reads only what it shows: the live modes /api/live every liveSec (memory
// also /api/memory/apps), storage /api/status every 5 s, all as before.

const $ = (id) => document.getElementById(id);

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

// ── language ────────────────────────────────────────────────────────────

const STRINGS = {
  en: {
    'waiting': 'Waiting…',
    'allFine': 'All fine',
    'health.waiting': 'Waiting for the first reading',
    'health.more': '+{n} more',
    'alert.disk': '{name} is {pct}% full',
    'alert.memWarn': 'Memory pressure is high',
    'alert.memBad': 'Memory pressure is critical',
    'cpu': 'CPU usage',
    'cpuLoad': 'CPU load',
    'memory': 'Memory',
    'network': 'Network',
    'diskio': 'Disk I/O',
    'battery': 'Battery',
    'timeLeft': '{t} remaining',
    'timeToFull': '{t} to full',
    'ofTotal': '{used} of {total}',
    'ofTotalShort': '{used} / {total}',
    'free': '{n} free',
    'nas': 'NAS',
    'notConnected': 'Not connected',
    'lastSeen': 'last seen {ago}',
    'ago.s': '{n} s ago',
    'ago.min': '{n} min ago',
    'ago.h': '{n} h ago',
    'ago.d': '{n} d ago',
    'uptime': 'Uptime',
    'lastClean': 'Last cleanup',
    'noneYet': 'None yet',
    'nothingCleaned': 'nothing cleaned up',
    'scanNow': 'Scan Now',
    'open': 'Open G-Care',
    'quit': 'Quit',
    'expired': 'Session expired',
    'uptime.dh': '{d} d {h} h',
    'uptime.hm': '{h} h {m} m',
    'uptime.m': '{m} m',
    'n.cores': { one: '{n} core', other: '{n} cores' },
    'load.tip': 'Load {load} on {cores}',
    'storage': 'Storage',
    'procs': 'Top processes',
    'procs.scale': 'Each wedge is CPU against the busiest process listed',
    'legend.user': 'User',
    'legend.sys': 'System',
    'legend.app': 'App',
    'legend.wired': 'Wired',
    'legend.compressed': 'Compressed',
    'legend.down': 'Download',
    'legend.up': 'Upload',
    'legend.read': 'Read',
    'legend.write': 'Write',
    'legend.level': 'Level',
    'memApps': 'Apps using the most memory',
    'mem.about': '~{bytes}',
    'mem.quit': 'Quit',
    'mem.quitAria': 'Quit {name}',
    'mem.confirm': 'Confirm',
    'mem.confirmAria': 'Press again to quit {name}',
    'mem.reason.system': 'System app',
    'mem.reason.self': 'G-Care',
    'mem.reason.noid': 'No bundle ID',
    'mem.reason.unsupported': 'macOS only',
    'mem.quitting': "Quitting '{name}'…",
    'mem.freed': "'{name}' quit, freed about {bytes}",
    'mem.freedNone': "'{name}' quit",
    'mem.stillRunning': "'{name}' is still running — check the app’s save dialog",
    'mem.denied': 'Automation permission is needed',
    'mem.deniedHow': 'Allow G-Care in System Settings › Privacy & Security › Automation.',
    'mem.openSettings': 'Open Settings',
    'mem.failed': "'{name}' could not be quit: {error}",
    'mem.notListed': 'The app is no longer in the list.',
    'mem.busy': 'Another app is being quit.',
    'mem.otherCopy': "Another copy of '{name}' is running. Quit it from the app itself.",
    'mem.cannot': 'This app cannot be quit: {reason}',
    'mem.unknownError': 'Unknown error',
    // v0.5 item popovers
    'item.storage': 'Storage',
    'item.cpu': 'CPU',
    'item.memory': 'Memory',
    'item.network': 'Network',
    'item.diskio': 'Disk I/O',
    'item.battery': 'Battery',
    'legend.idle': 'Idle',
    'legend.avail': 'Available',
    'axis.ago': '{n} min ago',
    'axis.mid': '{n} min ago',
    'axis.now': 'now',
    'pressure.normal': 'Pressure normal',
    'pressure.warn': 'Pressure high',
    'pressure.critical': 'Pressure critical',
    'mem.none': 'No apps to show',
    'mem.waiting': 'Reading the apps…',
    'net.ifaces': 'Interfaces',
    'tbl.name': 'Name',
    'net.noAddr': 'No IPv4',
    'net.none': 'No interfaces in use',
    'io.disks': 'Disks',
    'io.none': 'No disks',
    'bat.state': 'State',
    'bat.left': 'Time remaining',
    'bat.toFull': 'Time to full',
    'bat.cycles': 'Cycles',
    'bat.health': 'Health',
    'bat.none': 'No battery',
    // the battery's state, on its own
    'batState.charging': 'Charging',
    'batState.discharging': 'On battery',
    'batState.charged': 'Charged',
    'batState.ac': 'On power',
    'batState.finishing': 'Finishing charge',
    'alerts': 'Alerts',
    'alerts.none': 'No alerts',
    // v0.6 GPU
    'item.gpu': 'GPU',
    'gpu.title': 'GPU',
    'gpu.renderer': 'Renderer',
    'gpu.tiler': 'Tiler',
    'gpu.memory': 'GPU memory',
    'gpu.cores': { one: '{n} core', other: '{n} cores' },
    'gpu.none': 'No GPU readings',
    'gpu.each': 'Each GPU',
    'gpu.count': '{n} GPUs',
    // 2026-12 readouts, words beside the tally dots
    'rd.load': 'Load',
    'rd.load1': 'Load, 1 min',
    'rd.load5': '5 min',
    'rd.load15': '15 min',
    'rd.swapInOut': 'Swap in / out',
    'rd.swapIn': 'Swap in',
    'rd.swapOut': 'Swap out',
    'rd.sessionDown': 'Downloaded this session',
    'rd.sessionUp': 'Uploaded this session',
    'rd.cleanedAt': 'When',
    'tbl.nameAddr': 'Name and IPv4 address',
    'bat.low': 'Battery low',
    'bat.veryLow': 'Battery very low',
    'bat.remaining': 'Remaining',
    'disk.low': 'Running low',
    'disk.full': 'Almost full',
    'disk.of': 'of {total}',
    'flag.memWarn': 'Pressure high',
    'flag.memBad': 'Pressure critical',
  },
  ko: {
    'waiting': '대기 중…',
    'allFine': '모두 정상',
    'health.waiting': '첫 측정을 기다리는 중',
    'health.more': '외 {n}개',
    'alert.disk': '{name} {pct}% 사용 중',
    'alert.memWarn': '메모리 압박 주의',
    'alert.memBad': '메모리 압박 위험',
    'cpu': 'CPU 사용률',
    'cpuLoad': 'CPU 부하',
    'memory': '메모리',
    'network': '네트워크',
    'diskio': '디스크 I/O',
    'battery': '배터리',
    'timeLeft': '남은 시간 {t}',
    'timeToFull': '완충까지 {t}',
    'ofTotal': '{total} 중 {used}',
    'ofTotalShort': '{used} / {total}',
    'free': '{n} 남음',
    'nas': 'NAS',
    'notConnected': '연결 안 됨',
    'lastSeen': '마지막 확인 {ago}',
    'ago.s': '{n}초 전',
    'ago.min': '{n}분 전',
    'ago.h': '{n}시간 전',
    'ago.d': '{n}일 전',
    'uptime': '가동 시간',
    'lastClean': '마지막 정리',
    'noneYet': '아직 없음',
    'nothingCleaned': '정리한 항목 없음',
    'scanNow': '지금 스캔',
    'open': 'G-Care 열기',
    'quit': '종료',
    'expired': '세션 만료',
    'uptime.dh': '{d}일 {h}시간',
    'uptime.hm': '{h}시간 {m}분',
    'uptime.m': '{m}분',
    'n.cores': '{n}개 코어',
    'load.tip': '부하 {load}, {cores}',
    'storage': '저장 공간',
    'procs': '상위 프로세스',
    'procs.scale': '웨지는 목록에서 가장 바쁜 프로세스 대비 CPU입니다',
    'legend.user': '사용자',
    'legend.sys': '시스템',
    'legend.app': '앱',
    'legend.wired': '와이어드',
    'legend.compressed': '압축됨',
    'legend.down': '다운로드',
    'legend.up': '업로드',
    'legend.read': '읽기',
    'legend.write': '쓰기',
    'legend.level': '수준',
    'memApps': '메모리를 많이 쓰는 앱',
    'mem.about': '약 {bytes}',
    'mem.quit': '종료',
    'mem.quitAria': '{name} 종료',
    'mem.confirm': '확인',
    'mem.confirmAria': '한 번 더 누르면 {name} 앱을 종료합니다',
    'mem.reason.system': '시스템 앱',
    'mem.reason.self': 'G-Care',
    'mem.reason.noid': '번들 ID 없음',
    'mem.reason.unsupported': 'macOS에서만 가능',
    'mem.quitting': "'{name}' 종료 중…",
    'mem.freed': "'{name}' 종료됨, 약 {bytes} 확보",
    'mem.freedNone': "'{name}' 종료됨",
    'mem.stillRunning': "'{name}' 아직 실행 중 — 앱의 저장 확인 창을 확인하십시오",
    'mem.denied': '자동화 권한이 필요합니다',
    'mem.deniedHow': '시스템 설정 › 개인정보 보호 및 보안 › 자동화에서 G-Care를 허용해야 합니다.',
    'mem.openSettings': '설정 열기',
    'mem.failed': "'{name}' 종료 실패: {error}",
    'mem.notListed': '앱이 목록에 없습니다.',
    'mem.busy': '다른 앱을 종료하는 중입니다.',
    'mem.otherCopy': "'{name}' 앱이 두 개 이상 실행 중입니다. 앱에서 직접 종료해야 합니다.",
    'mem.cannot': '이 앱은 종료할 수 없습니다: {reason}',
    'mem.unknownError': '알 수 없는 오류',
    // v0.5 항목별 팝오버
    'item.storage': '저장 공간',
    'item.cpu': 'CPU',
    'item.memory': '메모리',
    'item.network': '네트워크',
    'item.diskio': '디스크 I/O',
    'item.battery': '배터리',
    'legend.idle': '유휴',
    'legend.avail': '사용 가능',
    'axis.ago': '{n}분 전',
    'axis.mid': '{n}분 전',
    'axis.now': '지금',
    'pressure.normal': '압박 정상',
    'pressure.warn': '압박 주의',
    'pressure.critical': '압박 위험',
    'mem.none': '표시할 앱 없음',
    'mem.waiting': '앱 목록을 읽는 중…',
    'net.ifaces': '인터페이스',
    'tbl.name': '이름',
    'net.noAddr': 'IPv4 없음',
    'net.none': '사용 중인 인터페이스 없음',
    'io.disks': '디스크',
    'io.none': '디스크 없음',
    'bat.state': '상태',
    'bat.left': '남은 시간',
    'bat.toFull': '완충까지',
    'bat.cycles': '사이클',
    'bat.health': '건강',
    'bat.none': '배터리 없음',
    'batState.charging': '충전 중',
    'batState.discharging': '배터리 사용 중',
    'batState.charged': '충전 완료',
    'batState.ac': '전원 연결됨',
    'batState.finishing': '충전 마무리 중',
    'alerts': '알림',
    'alerts.none': '알림 없음',
    // v0.6 GPU
    'item.gpu': 'GPU',
    'gpu.title': 'GPU',
    'gpu.renderer': '렌더러',
    'gpu.tiler': '타일러',
    'gpu.memory': 'GPU 메모리',
    'gpu.cores': '{n}개 코어',
    'gpu.none': 'GPU 정보 없음',
    'gpu.each': 'GPU별',
    'gpu.count': 'GPU {n}개',
    // 2026-12 계측표, 탤리 점 옆의 글자
    'rd.load': '부하',
    'rd.load1': '부하 1분',
    'rd.load5': '5분',
    'rd.load15': '15분',
    'rd.swapInOut': '스왑 인 / 아웃',
    'rd.swapIn': '스왑 인',
    'rd.swapOut': '스왑 아웃',
    'rd.sessionDown': '이번 세션 다운로드',
    'rd.sessionUp': '이번 세션 업로드',
    'rd.cleanedAt': '정리한 때',
    'tbl.nameAddr': '이름과 IPv4 주소',
    'bat.low': '배터리 부족',
    'bat.veryLow': '배터리 거의 없음',
    'bat.remaining': '남은 시간',
    'disk.low': '공간 부족',
    'disk.full': '거의 가득 참',
    'disk.of': '전체 {total}',
    'flag.memWarn': '압박 주의',
    'flag.memBad': '압박 위험',
  },
};

let LANG = 'en';
const resolveLang = (setting) => setting === 'ko' || setting === 'en' ? setting : (String(navigator.language || '').toLowerCase().startsWith('ko') ? 'ko' : 'en');
const fill = (s, vars) => vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;
function t(key, vars) {
  let s = STRINGS[LANG][key] ?? STRINGS.en[key] ?? key;
  if (typeof s !== 'string') s = s.other;
  return fill(s, vars);
}
function plural(n, key) {
  const k = key.includes('.') ? key : 'n.' + key; // 'cores' → n.cores; a full key ('gpu.cores') as it is
  const v = STRINGS[LANG][k] ?? STRINGS.en[k];
  return fill(typeof v === 'string' ? v : (n === 1 ? v.one : v.other), { n: num(n) });
}

let nf, df;
function applyLanguage(setting) {
  LANG = resolveLang(setting);
  document.documentElement.lang = LANG;
  const loc = LANG === 'ko' ? 'ko-KR' : 'en-US';
  nf = new Intl.NumberFormat(loc);
  df = new Intl.DateTimeFormat(loc, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
}
applyLanguage(document.documentElement.dataset.language || 'system'); // the engine's hint on <html>, until the settings are read
const num = (n) => nf.format(n || 0);

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1000) return n + ' B';
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let i = -1;
  do { n /= 1000; i++; } while (n >= 1000 && i < units.length - 1);
  return n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2) + ' ' + units[i];
}

const fmtRate = (n) => fmtBytes(n) + '/s';

// An app's memory as the Monitor writes it (binary units, one decimal):
// 3435973837 → "3.2 GB"; under 0.1 GB in whole MB.
function fmtMem(n) {
  n = Number(n) || 0;
  const gb = n / 1073741824;
  if (gb >= 0.095) return gb.toFixed(1) + ' GB';
  return Math.max(0, Math.round(n / 1048576)) + ' MB';
}
function fmtMin(min) {
  min = Math.max(0, Math.round(min));
  return min >= 60 ? t('uptime.hm', { h: Math.floor(min / 60), m: min % 60 }) : t('uptime.m', { m: min });
}

// "12 s ago", "3 d ago": when a network volume was last seen mounted
function fmtAgo(iso) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return t('ago.s', { n: s });
  if (s < 3600) return t('ago.min', { n: Math.floor(s / 60) });
  if (s < 86400) return t('ago.h', { n: Math.floor(s / 3600) });
  return t('ago.d', { n: Math.floor(s / 86400) });
}

function fmtUptime(sec) {
  sec = Math.max(0, Math.round(sec));
  const d = Math.floor(sec / 86400), hh = Math.floor((sec % 86400) / 3600), mm = Math.floor((sec % 3600) / 60);
  if (d > 0) return t('uptime.dh', { d, h: hh });
  if (hh > 0) return t('uptime.hm', { h: hh, m: mm });
  return t('uptime.m', { m: mm });
}

const native = window.gcareNative || null;
if (native) document.body.classList.add('native');

let MODE = 'all'; // what the popover shows (v0.5): 'all' or one menu bar item, set by setMode

// A tally dot (8px): hollow grey for waiting and for "fine, nothing to
// tell"; edge amber and darkroom red only for a warning and a failure;
// slide cyan for something in progress; negative green for a result
// worth telling (an app just quit). Always beside the words.
const levelTone = (level) => level === 'bad' || level === 'warn' ? level : '';
function dot(tone) {
  const el = h('i', { class: 'dot', 'aria-hidden': 'true' });
  if (tone) el.dataset.tone = tone;
  return el;
}
function setDot(el, tone) { if (tone) el.dataset.tone = tone; else delete el.dataset.tone; }

// The zone wedge (GRAY ZONE "surround and edge"): 11 equal cells, zone 0
// to X, in place of a bar. pct fills them from the left, each in its own
// zone grey (tray.css); the cell in progress is filled by its fraction.
const WEDGE_CELLS = 11;
function wedge(size) {
  const el = h('span', { class: 'wedge' + (size ? ' ' + size : ''), 'aria-hidden': 'true' });
  fillWedge(el, 0);
  return el;
}
function fillWedge(el, pct) {
  while (el.children.length < WEDGE_CELLS) el.append(document.createElement('i'));
  const x = Math.max(0, Math.min(100, Number(pct) || 0)) / 100 * WEDGE_CELLS;
  const sig = x.toFixed(3);
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  [...el.children].forEach((c, i) => {
    const f = Math.max(0, Math.min(1, x - i));
    c.classList.toggle('on', f >= 1);
    c.style.setProperty('--f', (f * 100).toFixed(1) + '%');
  });
}

// alertText words an alert from its kind, name and percentage; the
// engine's English text is the fallback.
function alertText(a) {
  if (a.kind === 'disk') return t('alert.disk', { name: a.name, pct: a.pct });
  if (a.kind === 'memory') return t(a.level === 'bad' ? 'alert.memBad' : 'alert.memWarn');
  return a.text || '';
}

// diskRows is the storage list (the "all" popover's and the storage
// popover's): one row per volume, NAS included — a tally dot, the name, an
// 8px zone wedge of its use, the %. The dot is hollow while the volume is
// fine; edge amber at the warning level and darkroom red at the critical
// one (the thresholds are the engine's settings), with the words beside
// it; the wedge itself stays grey. A volume not mounted now is dimmed and
// says so. compact ("all"): one line unless there is something to say;
// the storage popover: the wedge on its own line and what is free under it.
function diskRows(list, compact) {
  const disks = (list || []).map((d) => {
    const net = d.kind === 'network', off = net && d.connected === false;
    const lvl = off ? '' : levelTone(d.level);
    const free = t('free', { n: fmtBytes(d.free) });
    const figures = t('ofTotal', { used: fmtBytes(d.used), total: fmtBytes(d.total) }) + '\n' + free;
    const state = off ? t('notConnected') : lvl === 'bad' ? t('disk.full') : lvl === 'warn' ? t('disk.low') : '';
    const sub = off ? [h('span', { class: 'd-state' }, state), h('span', {}, t('lastSeen', { ago: d.lastSeen ? fmtAgo(d.lastSeen) : '—' }))]
      : compact ? (state ? [h('span', { class: 'd-state' }, state), h('span', {}, free)] : null)
        : [state ? h('span', { class: 'd-state' }, state) : null, h('span', {}, free), h('span', {}, t('disk.of', { total: fmtBytes(d.total) }))];
    const w = wedge();
    fillWedge(w, d.pct);
    return h('li', { 'data-level': d.level, class: off ? 'off' : null, title: (d.source ? d.path + '\n' + d.source : d.path) + '\n' + figures },
      dot(lvl),
      h('span', { class: 'd-name' }, h('span', {}, d.name), net ? h('span', { class: 'd-tag' }, t('nas')) : null),
      w,
      h('span', { class: 'd-pct' }, d.pct + '%'),
      sub ? h('span', { class: 'd-sub' }, ...sub) : null);
  });
  return disks.length ? disks : [h('li', { class: 't-empty' }, t('health.waiting'))];
}

// healthText is the status's health line: "All fine", the first alert
// ("+2 more"), or "Waiting…" before the first reading.
function healthText(st) {
  const first = !st.disks || !st.disks.length;
  const health = st.health || {};
  let htext = health.kind ? alertText(health) : health.text || '';
  if (health.kind && health.more > 0) htext += ' (' + t('health.more', { n: health.more }) + ')';
  return first ? t('waiting') : health.level === 'ok' ? t('allFine') : htext;
}

function render(st) {
  const first = !st.disks || !st.disks.length;
  const health = st.health || {};
  $('t-health').dataset.level = first ? 'wait' : health.level || 'ok';
  setDot($('t-health-dot'), first ? '' : levelTone(health.level));
  let htext = health.kind ? alertText(health) : health.text || '';
  if (health.kind && health.more > 0) htext += ' (' + t('health.more', { n: health.more }) + ')';
  $('t-health-text').textContent = first ? t('waiting') : health.level === 'ok' ? t('allFine') : htext;
  $('t-health-text').title = (st.alerts || []).map(alertText).join('\n') || htext; // every alert, in the tooltip

  const c = st.cpu || {}, m = st.memory || {};
  if (!liveDoc) { // no live sample yet: the load-based figures from /api/status
    $('t-cpu-h').textContent = t(c.usage ? 'cpu' : 'cpuLoad');
    $('t-cpu').textContent = first ? '—' : c.pct + '%';
    setLoadRow(first ? null : c);
    $('t-mem').textContent = first ? '—' : m.pct + '%';
  }
  if (!liveDoc) {
    setPressureFlag(first ? '' : m.pressure);
    if (first) $('t-mem-of').textContent = ''; else setMemOf(m.used, m.total);
  }

  $('t-disks').replaceChildren(...diskRows(st.disks, true));

  $('t-uptime').textContent = first ? '—' : fmtUptime(st.uptimeSec);
  const lc = st.lastClean;
  // the size only: the half-width cell has no room for the date, which is
  // in the tooltip and the Storage popover's readout
  $('t-last').textContent = lc ? fmtBytes(lc.bytes) : t('noneYet');
  $('t-last').title = lc ? fmtBytes(lc.bytes) + '\n' + df.format(new Date(lc.at)) : t('nothingCleaned');
  renderMemApps();
  reportHeight();
}

// reportHeight tells the shell how tall the content is (header + the
// body's content + footer), so the window can grow to it: with the four
// graphs, the volumes and the process list the body no longer fits in
// 420 px. The shell clamps it to 260–680 (POPOVER_MIN_H / POPOVER_MAX_H;
// v0.5: an item popover can be shorter than the v0.4 one).
// The body is measured by its children, not by its scrollHeight: the body
// fills the window (flex: 1), so its scrollHeight is never less than the
// window's height, and the window could grow but never shrink again (the
// battery section hidden, a NAS unmounted, fewer processes).
let reportedH = 0;
function contentHeight(el) {
  const cs = getComputedStyle(el);
  let hh = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
  for (const kid of el.children) {
    if (kid.hidden || getComputedStyle(kid).display === 'none') continue;
    const k = getComputedStyle(kid);
    hh += kid.getBoundingClientRect().height + (parseFloat(k.marginTop) || 0) + (parseFloat(k.marginBottom) || 0);
  }
  return hh;
}
// force: report even an unchanged height (after a change of item the
// shell waits for the page's next report before it shows the window).
// The report names the mode it measured (an item, or 'all'), so the shell
// can tell the answer to its 'tray-item' from a report of the item before.
function reportHeight(force) {
  if (!native || !native.trayHeight) return;
  const all = MODE === 'all';
  const hh = Math.ceil(contentHeight($(all ? 't-body' : 'i-body')) + $(all ? 't-head' : 'i-head').offsetHeight + document.querySelector('.t-foot').offsetHeight);
  if (hh > 0 && (force === true || hh !== reportedH)) { reportedH = hh; native.trayHeight(hh, MODE); }
}

// ── live usage: /api/live (with its history) every liveSec while on screen ─
//
// Each poll brings the latest sample and the engine's 150-point history
// for every series, so the graphs need no ring of their own and show the
// same five minutes as the Monitor the moment the popover opens. The poll
// follows the engine's interval (the liveSec setting, 1–10 s, read with the
// settings in poll() and from the live document itself). A full document
// is about 2–13 KB (the process list and 12 × 150 numbers), once per
// interval, only while the popover is on screen.

const LIVE_POINTS = 150, GH = 56;
// the graph series: the film point colours (the user's exception: graphs keep colour)
const G = { g1: 'var(--g1)', g2: 'var(--g2)', g3: 'var(--g3)' };
let liveDoc = null, liveTimer = 0;
let liveMs = 2000;
const liveSeconds = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(10, Math.max(1, Math.round(n))) : 2; };
const pct1 = (v) => (Number(v) || 0).toFixed(1) + '%';
const pct0 = (v) => (Number(v) || 0).toFixed(0) + '%';

const setText = (id, s) => { const el = $(id); if (el.textContent !== s) el.textContent = s; };

// setMemOf writes the memory figures beside the percentage: "13.6 GB of
// 17.2 GB", or, when the half-width column is too narrow for that (ko
// under pressure), the short "13.6 / 17.2 GB"; the full text stays in the
// tooltip.
function setMemOf(used, total, el = $('t-mem-of')) {
  const u = fmtBytes(used), tt = fmtBytes(total);
  const full = t('ofTotal', { used: u, total: tt });
  el.title = full;
  if (el.textContent !== full) el.textContent = full;
  if (el.scrollWidth > el.clientWidth) {
    const [un, uu] = u.split(' '), tu = tt.split(' ')[1];
    el.textContent = t('ofTotalShort', { used: uu === tu ? un : u, total: tt });
  }
}
const BAT_STATES = ['charging', 'discharging', 'charged', 'ac', 'finishing'];

// the "all" popover's load row: "Load 0.63" (the cores in its tooltip)
function setLoadRow(c) {
  setText('t-cpu-sub', c ? (c.load1 ?? 0).toFixed(2) : '—');
  $('t-cpu-load').title = c ? t('load.tip', { load: (c.load1 ?? 0).toFixed(2), cores: plural(c.cores, 'cores') }) : '';
}
// memory pressure on the memory label's row: nothing while normal, a tally
// dot (edge amber, darkroom red) and its words when raised
function setPressureFlag(p) {
  const raised = p === 'warn' || p === 'critical';
  $('t-mem-flag').hidden = !raised;
  if (!raised) return;
  setDot($('t-mem-flag').querySelector('.dot'), p === 'critical' ? 'bad' : 'warn');
  setText('t-mem-flag-text', t(p === 'critical' ? 'flag.memBad' : 'flag.memWarn'));
  $('t-mem-flag').title = t(p === 'critical' ? 'pressure.critical' : 'pressure.warn');
}
// a battery's level: ok ≥ 20, warn 10–19, bad < 10
const batteryLevel = (pct) => pct >= 20 ? 'ok' : pct >= 10 ? 'warn' : 'bad';

// cpuSeries / memSeries: stacked when the engine sent the parts (v0.4),
// else the total alone (an older engine's six-key history).
function cpuSeries(hist) {
  if (hist.cpuUser && hist.cpuSys) return [{ values: hist.cpuUser, color: G.g1, stack: true, label: t('legend.user') }, { values: hist.cpuSys, color: G.g2, stack: true, label: t('legend.sys') }];
  return [{ values: hist.cpu || [], color: G.g1, label: t('cpu') }];
}
function memSeries(hist) {
  if (hist.memApp && hist.memWired && hist.memCompressed) return [{ values: hist.memApp, color: G.g1, stack: true, label: t('legend.app') }, { values: hist.memWired, color: G.g2, stack: true, label: t('legend.wired') }, { values: hist.memCompressed, color: G.g3, stack: true, label: t('legend.compressed') }];
  return [{ values: hist.memory || [], color: G.g1, label: t('memory') }];
}

// v0.6 GPU. The live document's gpu is null when the engine reads no GPU
// (Linux, a virtual Mac, ioreg failing; an engine before v0.6 has no key
// at all), else one entry per GPU: name, cores (0: unknown), pct, and
// renderer, tiler, memUsed, memTotal, each null when it was not read. What
// was not read is left out of the page, never shown as 0.
const gpuList = (doc) => doc && Array.isArray(doc.gpu) ? doc.gpu.filter((g) => g && typeof g === 'object' && Number.isFinite(Number(g.pct))) : [];
const gpuPct = (g) => Math.max(0, Math.min(100, Number(g.pct) || 0));
const known = (v) => v != null && Number.isFinite(Number(v));
// "10 cores"; '' when the engine has no core count
const gpuCores = (g) => Number(g.cores) > 0 ? plural(Number(g.cores), 'gpu.cores') : '';
// "1.2 / 8.0 GB" when the total is known (one unit when both have the
// same), else "1.2 GB"; '' when unknown
function gpuMem(g) {
  if (!known(g.memUsed)) return '';
  const u = fmtMem(g.memUsed);
  if (!known(g.memTotal) || !(Number(g.memTotal) > 0)) return u;
  const tt = fmtMem(g.memTotal), [un, uu] = u.split(' ');
  return t('ofTotalShort', { used: uu === tt.split(' ')[1] ? un : u, total: tt });
}
// the figures the engine read, as [label, value] pairs
function gpuFacts(g) {
  const out = [];
  if (known(g.renderer)) out.push([t('gpu.renderer'), pct0(Math.max(0, Math.min(100, g.renderer)))]);
  if (known(g.tiler)) out.push([t('gpu.tiler'), pct0(Math.max(0, Math.min(100, g.tiler)))]);
  const mem = gpuMem(g);
  if (mem) out.push([t('gpu.memory'), mem]);
  return out;
}
const gpuSeries = (hist) => [{ values: Array.isArray(hist.gpu) ? hist.gpu : [], color: G.g1, label: t('gpu.title') }];

// the "all" popover's GPU line: the busiest GPU's figure and the history;
// the details (one GPU: name, renderer, tiler, memory; two or more: each
// name with its %) in its tooltip, the GPU popover has them in full.
function renderGpuRow(list, hist) {
  const sec = $('t-gpu');
  sec.hidden = !list.length;
  if (!list.length) return;
  setText('t-gpu-pct', pct0(Math.max(...list.map(gpuPct))));
  drawGraph($('t-graph-gpu'), { series: gpuSeries(hist), max: 100, height: 12, cap: LIVE_POINTS, hover: false, ariaLabel: t('gpu.title') });
  const tip = list.length > 1
    ? list.map((g) => g.name + ' ' + pct0(gpuPct(g))).join('\n')
    : [[list[0].name, gpuCores(list[0])].filter(Boolean).join(', '), ...gpuFacts(list[0]).map(([k, v]) => k + ' ' + v)].join('\n');
  if (sec.title !== tip) sec.title = tip;
}

function renderLive() {
  const doc = liveDoc;
  if (!doc || !doc.cpu || !doc.cpu.cores) return; // the engine has no sample yet
  const hist = doc.history || {};
  const c = doc.cpu, m = doc.memory || {}, n = doc.network || {}, d = doc.diskIO || {};

  // CPU: user + system stacked on a 100 % scale, the load under it
  setText('t-cpu-h', t('cpu'));
  setText('t-cpu', pct0(c.pct));
  setText('t-cpu-user', pct1(c.user)); setText('t-cpu-sys', pct1(c.sys));
  setLoadRow(c);
  drawGraph($('t-graph-cpu'), { series: cpuSeries(hist), max: 100, height: GH, cap: LIVE_POINTS, hover: true, format: pct1, ariaLabel: t('cpu') });

  // GPU (v0.6), only when the engine reads one
  renderGpuRow(gpuList(doc), hist);

  // Memory: the split as a bar and as stacked history (percent of the total)
  setText('t-mem', m.pct + '%');
  setPressureFlag(m.pressure);
  const total = m.total || 1;
  const segs = $('t-mem-stack').querySelectorAll('.seg');
  [m.app, m.wired, m.compressed].forEach((v, i) => { const w = v ? Math.max(0, Math.min(100, (v / total) * 100)).toFixed(2) + '%' : '0%'; if (segs[i].style.width !== w) segs[i].style.width = w; });
  setText('t-mem-app', fmtBytes(m.app)); setText('t-mem-wired', fmtBytes(m.wired)); setText('t-mem-comp', fmtBytes(m.compressed));
  setMemOf(m.used, m.total);
  setText('t-mem-sub', swapPair(m.swapIn, m.swapOut));
  drawGraph($('t-graph-mem'), { series: memSeries(hist), max: 100, height: GH, cap: LIVE_POINTS, hover: true, format: pct1, ariaLabel: t('memory') });

  // Network and disk I/O: two lines each, the scale from the window's peak
  setText('t-net-down', fmtRate(n.down)); setText('t-net-up', fmtRate(n.up));
  drawGraph($('t-graph-net'), { series: [{ values: hist.down || [], color: G.g1, label: t('legend.down') }, { values: hist.up || [], color: G.g2, label: t('legend.up') }], max: 'auto', height: GH, cap: LIVE_POINTS, hover: true, format: fmtRate, ariaLabel: t('network') });
  setText('t-net-sub', (n.ifaces || []).filter((i) => i.down || i.up).map((i) => i.name).join(', ') || ((n.ifaces || [])[0] || {}).name || '');
  setText('t-io-read', fmtRate(d.read)); setText('t-io-write', fmtRate(d.write));
  drawGraph($('t-graph-io'), { series: [{ values: hist.read || [], color: G.g1, label: t('legend.read') }, { values: hist.write || [], color: G.g2, label: t('legend.write') }], max: 'auto', height: GH, cap: LIVE_POINTS, hover: true, format: fmtRate, ariaLabel: t('diskio') });
  setText('t-io-sub', (d.disks || []).filter((x) => x.read || x.write).map((x) => x.name).join(', ') || ((d.disks || [])[0] || {}).name || '');

  // Battery, when there is one: the level as a zone wedge; when it is low
  // a tally dot and "Battery low" in place of the label. Then the time left
  // (or to full; the state when there is neither), the cycles and the
  // health, each a label and its value; the state is in the row's tooltip.
  const b = doc.battery;
  $('t-battery').hidden = !b;
  if (b) {
    setText('t-bat-pct', b.pct + '%');
    const level = batteryLevel(b.pct);
    $('t-battery').dataset.level = level;
    setDot($('t-bat-label').querySelector('.dot'), levelTone(level));
    setText('t-bat-h', t(level === 'bad' ? 'bat.veryLow' : level === 'warn' ? 'bat.low' : 'battery'));
    fillWedge($('t-bat-wedge'), b.pct);
    const stateKey = BAT_STATES.includes(b.state) ? b.state : b.charging ? 'charging' : b.plugged ? 'ac' : 'discharging';
    const draining = b.state === 'discharging' || (!b.charging && !b.plugged);
    const mins = draining ? b.timeToEmptyMin : b.charging ? b.timeToFullMin : 0;
    setText('t-bat-k1', mins > 0 ? t(draining ? 'bat.remaining' : 'bat.toFull') : t('bat.state'));
    setText('t-bat-v1', mins > 0 ? fmtMin(mins) : t('batState.' + stateKey));
    $('t-bat-facts').title = t('batState.' + stateKey);
    $('t-bat-cyc').hidden = !(b.cycles > 0); setText('t-bat-v2', num(b.cycles));
    $('t-bat-hl').hidden = !(b.health > 0); setText('t-bat-v3', b.health + '%');
  }

  // Top five processes: name, a zone wedge of its CPU, %
  procRows($('t-procs'), (doc.processes || []).slice(0, 5));
  reportHeight();
}

// Polling follows the mode (v0.5): what each mode reads, and how often.
// A change of mode, or the popover coming on screen, starts the polls
// afresh (startPolls): every timer is stopped and `gen` moves on, so a
// request still on its way for the mode before is dropped when it comes
// back, and no timer the new mode does not need is left running.
//   all      /api/status + /api/settings every 5 s, /api/live every liveSec,
//            /api/memory/apps with the status under memory pressure (v0.4)
//   storage  /api/status + /api/settings every 5 s
//   cpu      /api/live every liveSec; /api/status every 15 s for the 5 and
//            15 minute load (the live sample has only the 1 minute one)
//   gpu      /api/live every liveSec (v0.6)
//   memory   /api/live and /api/memory/apps every liveSec
//   network, diskio, battery   /api/live every liveSec
// The settings (language, liveSec) are read at each start in every mode.
let gen = 0;
const liveNeeded = () => MODE !== 'storage';
const statusEvery = () => MODE === 'all' || MODE === 'storage' ? 5000 : MODE === 'cpu' ? 15000 : 0;

function rerender() {
  if (MODE === 'all') { if (last) render(last); renderLive(); }
  else renderItem();
}

async function pollLive() {
  clearTimeout(liveTimer);
  const g = gen;
  if (!liveNeeded()) return;
  if (onScreen()) {
    try {
      const [res] = await Promise.all([
        fetch('/api/live', { credentials: 'same-origin' }),
        MODE === 'memory' ? loadMemApps() : null,
      ]);
      if (g !== gen) return; // the mode changed meanwhile: its own polls run now
      if (res.ok) {
        const doc = await res.json();
        if (g !== gen) return;
        if (doc.interval) liveMs = liveSeconds(doc.interval) * 1000;
        liveDoc = doc;
        if (MODE === 'all') renderLive(); else renderItem();
      } else if (res.status === 401 && MODE !== 'all') {
        // the session is gone (the engine started again): say so rather
        // than keep the last figures as if they were live. network, memory,
        // diskio and battery read nothing else that would say it; "all"
        // says it in its health line from /api/status (poll).
        setBig('—'); setNote(t('expired'));
      }
    } catch { /* the engine is away; try again next time */ }
  }
  if (g === gen) liveTimer = setTimeout(pollLive, liveMs);
}

let last = null;   // the last status, rendered again when the language changes
let timer = 0;
async function poll() {
  clearTimeout(timer);
  const g = gen, every = statusEvery();
  if (onScreen()) {
    try {
      const [res, set] = await Promise.all([
        every ? fetch('/api/status', { credentials: 'same-origin' }) : null,
        fetch('/api/settings', { credentials: 'same-origin' }).catch(() => null),
      ]);
      if (g !== gen) return;
      if (set && set.ok) {
        const s = await set.json().catch(() => ({}));
        liveMs = liveSeconds(s.liveSec) * 1000;
        if (resolveLang(s.language) !== LANG) { applyLanguage(s.language); rerender(); }
      }
      if (res && res.ok) {
        last = await res.json();
        if (MODE === 'all') { if (memPressure()) await loadMemApps(); else memDoc = null; }
        if (g !== gen) return;
        if (MODE === 'all') render(last); else renderItem();
      } else if (res && res.status === 401) {
        if (MODE === 'all') $('t-health-text').textContent = t('expired'); else setNote(t('expired'));
      }
    } catch { /* the engine is away; try again next time */ }
  }
  if (every && g === gen) timer = setTimeout(poll, every);
}

function startPolls() {
  gen++;
  clearTimeout(timer); clearTimeout(liveTimer);
  poll();
  pollLive();
}
// put away: no polls at all (the timers stopped, a request on its way
// dropped), and a finished quit's line and a pending "Confirm" go
function stopPolls() {
  gen++;
  clearTimeout(timer); clearTimeout(liveTimer);
  resetConfirm();
  if (!quitWaiting()) { memShown = null; renderMemApps(); }
}

// On screen or not: the desktop shell says so ('tray-visible', when it
// shows and hides the window). Its popover keeps rendering while hidden
// (backgroundThrottling off, so a change of item is drawn before the
// window shows), and so the page's visibilityState stays 'visible' there:
// without the shell's word the polls would run for as long as G-Care does.
// In a browser tab, the Page Visibility API and focus say it as before.
const shellSaysShown = !!native && typeof native.onTrayVisible === 'function';
let trayShown = true; // until the shell says otherwise (it is about to show a page it just loaded)
const onScreen = () => document.visibilityState === 'visible' && trayShown;
if (shellSaysShown) {
  native.onTrayVisible((shown) => {
    if (shown === trayShown) return;
    trayShown = shown;
    if (shown) startPolls(); else stopPolls();
  });
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { if (trayShown) startPolls(); return; }
  stopPolls();
});
window.addEventListener('focus', () => { if (!shellSaysShown) startPolls(); });

// ── memory apps (v0.5) ──────────────────────────────────────────────────
//
// Under memory pressure — the engine says warn or critical, or 80 % or
// more is used — the popover lists the three apps using the most memory
// (GET /api/memory/apps, read with the status every 5 s and only then).
// Each has a small Quit that must be pressed twice: the first press turns
// it into "Confirm" for 3 s. The second asks the engine to quit that app
// (POST /api/memory/quit {path}: a graceful quit, as ⌘Q); the popover
// follows it every second and shows the outcome as one status line.
// The memory item's popover (v0.5) lists five, always, whatever the
// pressure, read with the live sample every liveSec; the same two presses.

const MEM_REASONS = ['system', 'self', 'noid', 'unsupported'];
const CONFIRM_MS = 3000;
let memDoc = null;        // the last /api/memory/apps (null: not under pressure, in the "all" popover)
let memJob = null;        // a quit that waits
let memOwner = false;     // this popover started it (and puts it away when it ends)
let memShown = null;      // a finished quit whose line is on view, or {status:'error', text}
let memJobTimer = 0;
let confirmPath = '', confirmTimer = 0;
const quitWaiting = () => !!memJob && memJob.status === 'waiting';

function memPressure() {
  const ms = (last && last.memory) || {}, ml = (liveDoc && liveDoc.memory) || {};
  const p = (x) => x === 'warn' || x === 'critical';
  return p(ms.pressure) || p(ml.pressure) || Number(ms.pct) >= 80 || Number(ml.pct) >= 80;
}

async function memApi(path, body) {
  const opt = body === undefined ? { credentials: 'same-origin' } : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const res = await fetch(path, opt);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || String(res.status)), { status: res.status, data });
  return data;
}

async function loadMemApps() {
  try { memDoc = await memApi('/api/memory/apps'); } catch { /* keep the last list */ }
  if (!memJob) { // a quit the main window started is shown here too
    try { const q = await memApi('/api/memory/quit'); if (q.status === 'waiting') followQuit(q, false); } catch { /* the engine is away */ }
  }
}

function resetConfirm() {
  clearTimeout(confirmTimer);
  if (!confirmPath) return;
  confirmPath = '';
  renderMemApps();
}

// pressQuit: the first press arms the button ("Confirm" for 3 s), the
// second within that time starts the quit of that row's app.
function pressQuit(a) {
  if (!a || !a.quittable || quitWaiting()) return;
  if (confirmPath !== a.path) {
    clearTimeout(confirmTimer);
    confirmPath = a.path;
    confirmTimer = setTimeout(resetConfirm, CONFIRM_MS);
    renderMemApps();
    return;
  }
  clearTimeout(confirmTimer);
  confirmPath = '';
  startQuit(a);
}

async function startQuit(a) {
  memShown = null;
  try {
    followQuit(await memApi('/api/memory/quit', { path: a.path }), true);
  } catch (e) {
    const d = e.data || {};
    let text = e.message;
    if (e.status === 400) text = t('mem.notListed');
    else if (e.status === 403 && d.reason) text = t('mem.cannot', { reason: memReason(d.reason) });
    else if (e.status === 409 && /another app/i.test(d.error || '')) text = t('mem.busy');
    else if (e.status === 409 && /another copy/i.test(d.error || '')) text = t('mem.otherCopy', { name: a.name });
    memShown = { status: 'error', text };
    await loadMemApps();
    renderMemApps();
    reportHeight();
  }
}

function followQuit(st, owner) {
  memJob = st;
  memOwner = owner;
  memShown = null;
  clearTimeout(memJobTimer);
  if (st.status !== 'waiting') { finishQuit(); return; }
  memJobTimer = setTimeout(pollQuit, 1000);
  renderMemApps();
  reportHeight();
}

async function pollQuit() {
  clearTimeout(memJobTimer);
  let st;
  try { st = await memApi('/api/memory/quit'); } catch { memJobTimer = setTimeout(pollQuit, 2000); return; }
  if (st.status === 'waiting') { memJob = st; renderMemApps(); memJobTimer = setTimeout(pollQuit, 1000); return; }
  if (st.status === 'idle') { memJob = null; await loadMemApps(); renderMemApps(); reportHeight(); return; } // put away by the window that started it
  memJob = st;
  finishQuit();
}

async function finishQuit() {
  memShown = memJob;
  memJob = null;
  if (memOwner) memApi('/api/memory/quit/dismiss', {}).catch(() => {});
  memOwner = false;
  await loadMemApps(); // the app has left the list
  renderMemApps();
  reportHeight();
}

const memReason = (r) => MEM_REASONS.includes(r) ? t('mem.reason.' + r) : String(r || '');

function quitLine(st) {
  const name = st.name || '';
  switch (st.status) {
    case 'error': return { tone: 'warn', text: st.text };
    case 'waiting': return { tone: 'sel', text: t('mem.quitting', { name }) }; // in progress: slide cyan
    case 'quit': { // a result worth telling: negative green
      const b = Number(st.freedSystem) > 0 ? st.freedSystem : st.freedApp;
      return { tone: 'ok', text: Number(b) > 0 ? t('mem.freed', { name, bytes: fmtMem(b) }) : t('mem.freedNone', { name }) };
    }
    case 'still-running': return { tone: 'warn', text: t('mem.stillRunning', { name }) };
    case 'denied': return { tone: 'warn', text: t('mem.denied'), denied: true };
    default: return { tone: 'bad', text: t('mem.failed', { name, error: st.error || t('mem.unknownError') }) };
  }
}

// memView is where the list goes: the "all" popover's section (three
// rows, only under pressure) or the memory popover's (five, always).
function memView() {
  const m = MODE === 'memory' ? 'm' : 't';
  return { sec: $(m + '-memapps'), list: $(m + '-mapps'), mq: $(m + '-mq'), dot: $(m + '-mq-dot'), text: $(m + '-mq-text'), settings: $(m + '-mq-settings'), always: m === 'm', max: m === 'm' ? 5 : 3 };
}

// renderMemApps shows or hides the section and writes its rows (rebuilt:
// a few short rows, only when what they say changed, so a press is never
// lost to a rebuild) and the status line. While the "all" popover shows
// it, the process list makes way (body.mem-tight) so it stays within 680.
function renderMemApps() {
  const v = memView();
  const apps = memDoc && (v.always || memPressure()) ? (memDoc.apps || []).slice(0, v.max) : [];
  const line = memJob || memShown;
  if (!v.always) {
    const on = apps.length > 0 || !!line;
    v.sec.hidden = !on;
    document.body.classList.toggle('mem-tight', on);
    if (!on) { v.list.rowsKey = ''; return; }
  }
  const busy = quitWaiting();
  const key = JSON.stringify([MODE, LANG, busy, confirmPath, !!memDoc, apps.map((a) => [a.path, a.name, fmtMem(a.bytes), a.quittable, a.reason])]);
  if (v.list.rowsKey !== key) {
    v.list.rowsKey = key;
    const rows = apps.map((a) => {
      const armed = confirmPath === a.path;
      const act = a.quittable
        ? h('button', { class: 'btn mini' + (armed ? ' confirm' : ''), type: 'button', disabled: busy, 'aria-label': t(armed ? 'mem.confirmAria' : 'mem.quitAria', { name: a.name }), onclick: () => pressQuit(a) }, t(armed ? 'mem.confirm' : 'mem.quit'))
        : h('span', { class: 'm-reason', title: memReason(a.reason) }, memReason(a.reason));
      return h('li', { class: a.quittable ? null : 'blocked' }, h('span', { class: 'm-name', title: a.name }, a.name), h('span', { class: 'm-size' }, t('mem.about', { bytes: fmtMem(a.bytes) })), act);
    });
    if (v.always && !rows.length) rows.push(h('li', { class: 't-empty' }, t(memDoc ? 'mem.none' : 'mem.waiting')));
    v.list.replaceChildren(...rows);
    // keep the keyboard focus on an armed button across the rebuild
    if (confirmPath) { const b = v.list.querySelector('.btn.confirm'); if (b) b.focus(); }
  }
  const mq = v.mq;
  mq.hidden = !line;
  if (line) {
    const q = quitLine(line);
    mq.dataset.tone = q.tone;
    setDot(v.dot, q.tone);
    const canOpen = !!q.denied && !!native && typeof native.openAutomationSettings === 'function';
    const text = q.denied && !canOpen ? q.text + ' ' + t('mem.deniedHow') : q.text;
    v.text.textContent = text;
    v.text.title = line.error ? text + '\n' + line.error : text;
    v.settings.hidden = !canOpen;
  }
}

// ── the item popovers (v0.5) ────────────────────────────────────────────
//
// One menu bar item's details: the head (the item's icon and name, a short
// note, its current figure in large type) and that item's block of the
// body. Each block has an 80px graph over the engine's 150 points with
// the "5 min ago", "2.5 min ago" and "now" ticks. They render from the last
// documents at once on a change of mode, then on each poll.

const ITEM_MODES = ['storage', 'cpu', 'gpu', 'memory', 'network', 'diskio', 'battery'];
const ITEM_ICONS = { storage: 'disk', cpu: 'cpu', gpu: 'gpu', memory: 'memory', network: 'net', diskio: 'gauge', battery: 'battery' };
const modeOf = (v) => ITEM_MODES.includes(v) ? v : 'all';
const IGH = 80;

const fmtMinutes = (min) => String(+min.toFixed(2));
function xTicks() {
  const span = LIVE_POINTS * (liveMs / 1000) / 60;
  return [t('axis.ago', { n: fmtMinutes(span) }), t('axis.mid', { n: fmtMinutes(span / 2) }), t('axis.now')];
}
const liveReady = () => !!(liveDoc && liveDoc.cpu && liveDoc.cpu.cores);

// swap in and out as one value: "0 B / 0 B"
const swapPair = (a, b) => fmtBytes(a) + ' / ' + fmtBytes(b);
// splitUnit("2.48 KB/s") → ["2.48", "KB/s"]: the number large, the unit small
const splitUnit = (s) => { const i = String(s).lastIndexOf(' '); return i > 0 ? [s.slice(0, i), s.slice(i + 1)] : [String(s), '']; };

// the head's large figure (40px/300): plain text, text with a small note, or two rates
function setBig(text, small) {
  const el = $('i-big');
  const sig = text + '\u0000' + (small || '');
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  el.replaceChildren(...[h('span', {}, text), small ? h('small', { title: small }, small) : null].filter(Boolean));
}
function setBigRates(a, av, b, bv) {
  const el = $('i-big');
  const sig = [a, av, b, bv].join('\u0000');
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  const rate = (arrow, v) => { const [n, u] = splitUnit(v); return h('span', { class: 'i-rate', title: v }, h('span', { class: 'arrow', 'aria-hidden': 'true' }, arrow), h('b', {}, n), u ? h('small', {}, u) : null); };
  el.replaceChildren(rate(a, av), rate(b, bv));
}
// setNote writes the item popover's note at the title's right; with a tone
// ('' for the hollow circle, warn, bad) a tally dot goes before the words.
function setNote(s, tone) {
  const el = $('i-note');
  const sig = (tone === undefined ? '-' : tone) + '\u0000' + s;
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  el.title = s;
  el.dataset.tone = tone || '';
  if (tone === undefined || !s) { el.textContent = s; return; }
  el.replaceChildren(dot(tone), h('span', {}, s));
}

// procRows writes the top processes by CPU: name, an 8px zone wedge of
// its CPU against the busiest process listed (as the Monitor's table, and
// as both did before the wedges: the busiest fills 0 → X, so the rows
// compare at a glance; a process's own CPU can pass 100 % on several
// cores), % (the "all" popover lists five, cpu eight).
function procRows(rows, procs) {
  const maxCpu = procs.reduce((mx, p) => Math.max(mx, Number(p.cpu) || 0), 0);
  while (rows.children.length < procs.length) rows.append(h('li', {}, h('span', { class: 'p-name' }), wedge(), h('span', { class: 'p-cpu' })));
  while (rows.children.length > procs.length) rows.lastChild.remove();
  procs.forEach((p, i) => {
    const li = rows.children[i];
    const nameEl = li.firstChild;
    if (nameEl.textContent !== p.name) { nameEl.textContent = p.name || ''; nameEl.title = p.name || ''; }
    fillWedge(li.children[1], maxCpu > 0 ? (Number(p.cpu) || 0) / maxCpu * 100 : 0);
    const cpuEl = li.lastChild, s = pct1(p.cpu);
    if (cpuEl.textContent !== s) cpuEl.textContent = s;
  });
}

// tableRows rebuilds a small table's rows (interfaces, disks) when what
// they say changed.
function tableRows(el, rows, key) {
  if (el.rowsKey === key) return;
  el.rowsKey = key;
  el.replaceChildren(...rows());
}

function renderCpuItem() {
  const ok = liveReady(), c = ok ? liveDoc.cpu : {}, hist = (ok && liveDoc.history) || {};
  // the cores as the headline's small text (as the GPU popover's): the
  // load readout below keeps its three cells on one row in both languages
  setBig(ok ? pct0(c.pct) : '—', ok && c.cores ? plural(c.cores, 'cores') : '');
  setNote('');
  setText('c-user', ok ? pct1(c.user) : '—');
  setText('c-sys', ok ? pct1(c.sys) : '—');
  setText('c-idle', ok ? pct1(c.idle) : '—');
  drawGraph($('c-graph'), { series: cpuSeries(hist), max: 100, height: IGH, cap: LIVE_POINTS, xTicks: xTicks(), yLabel: '100%', hover: true, format: pct1, ariaLabel: t('cpu') });
  // the load (1, 5 and 15 minutes; the live sample has only the first, the
  // status the other two) as a readout
  const sc = (last && last.cpu) || {};
  const l2 = (v) => (Number(v) || 0).toFixed(2);
  const both = sc.load5 != null && sc.load15 != null;
  $('c-load').hidden = !ok;
  setText('c-l1-h', t(both ? 'rd.load1' : 'rd.load'));
  setText('c-l1', l2(c.load1));
  $('c-l5-f').hidden = !both; $('c-l15-f').hidden = !both;
  if (both) { setText('c-l5', l2(sc.load5)); setText('c-l15', l2(sc.load15)); }
  procRows($('c-procs'), ok ? (liveDoc.processes || []).slice(0, 8) : []);
}

// gpu (v0.6): the busiest GPU's figure in the head with its cores, its name
// as the note ("2 GPUs" with two or more), renderer, tiler and memory as
// readouts as far as the engine read them, the history; with two or more
// GPUs a row each. With no
// GPU the one message "No GPU readings" (no figure, no graph); '—' only
// while the first reading is awaited.
function renderGpuItem() {
  const ok = liveReady(), list = ok ? gpuList(liveDoc) : [], hist = (ok && liveDoc.history) || {};
  const none = ok && !list.length, multi = list.length > 1;
  $('g-sec').hidden = none;
  $('g-none').hidden = !none;
  $('g-list-sec').hidden = !multi;
  $('i-big').hidden = none;
  if (!list.length) {
    setBig('—'); setNote('');
    for (const id of ['g-renderer', 'g-tiler', 'g-mem']) { setText(id, '—'); $(id + '-f').hidden = false; }
    $('g-facts').hidden = none;
    if (!none) drawGraph($('g-graph'), { series: gpuSeries(hist), max: 100, height: IGH, cap: LIVE_POINTS, xTicks: xTicks(), yLabel: '100%', hover: true, format: pct1, ariaLabel: t('gpu.title') });
    return;
  }
  setBig(pct0(Math.max(...list.map(gpuPct))), multi ? '' : gpuCores(list[0]));
  setNote(multi ? t('gpu.count', { n: list.length }) : String(list[0].name || ''));
  if (multi) $('i-note').title = list.map((x) => x.name).join('\n');
  // one GPU: its figures in the three columns, each only when it was read
  const g = list[0];
  const cells = multi ? [] : [['g-renderer', known(g.renderer) ? pct0(Math.max(0, Math.min(100, g.renderer))) : ''], ['g-tiler', known(g.tiler) ? pct0(Math.max(0, Math.min(100, g.tiler))) : ''], ['g-mem', gpuMem(g)]];
  for (const [id, v] of cells) { $(id + '-f').hidden = !v; if (v) setText(id, v); }
  $('g-facts').hidden = multi || !cells.some(([, v]) => v);
  drawGraph($('g-graph'), { series: gpuSeries(hist), max: 100, height: IGH, cap: LIVE_POINTS, xTicks: xTicks(), yLabel: '100%', hover: true, format: pct1, ariaLabel: t('gpu.title') });
  if (!multi) return;
  // each GPU: its name over its figures (each a label and its value, set
  // apart by space), a zone wedge of its %, the %
  const view = list.map((x) => ({ name: x.name, pct: gpuPct(x), facts: gpuFacts(x) }));
  tableRows($('g-list'), () => view.map((x) => {
    const w = wedge();
    fillWedge(w, x.pct);
    return h('li', { title: [x.name, ...x.facts.map(([k, v]) => k + ' ' + v)].join('\n') },
      h('span', { class: 'g-name' }, h('b', {}, x.name), x.facts.length ? h('span', { class: 'g-figs' }, ...x.facts.map(([k, v]) => h('span', {}, h('i', {}, k), v))) : null),
      w,
      h('span', { class: 'g-pct' }, pct0(x.pct)));
  }), JSON.stringify([LANG, view]));
}

function renderMemoryItem() {
  const ok = liveReady(), m = ok ? liveDoc.memory || {} : {}, hist = (ok && liveDoc.history) || {};
  if (ok) {
    setBig(m.pct + '%', t('ofTotal', { used: fmtBytes(m.used), total: fmtBytes(m.total) }));
    setMemOf(m.used, m.total, $('i-big').querySelector('small')); // the short form when the long one does not fit
  } else setBig('—');
  // the pressure: a tally dot (hollow while normal, edge amber, darkroom
  // red) and the same words as the window's Monitor and the "all" popover
  const pr = m.pressure === 'critical' || m.pressure === 'warn' ? m.pressure : 'normal';
  setNote(ok ? t('pressure.' + pr) : '', pr === 'critical' ? 'bad' : pr === 'warn' ? 'warn' : '');
  const total = m.total || 1;
  const segs = $('m-stack').querySelectorAll('.seg');
  [m.app, m.wired, m.compressed].forEach((v, i) => { const w = v ? Math.max(0, Math.min(100, (v / total) * 100)).toFixed(2) + '%' : '0%'; if (segs[i].style.width !== w) segs[i].style.width = w; });
  const avail = m.free != null ? m.free : Math.max(0, (m.total || 0) - (m.used || 0));
  setText('m-app', ok ? fmtBytes(m.app) : '—'); setText('m-wired', ok ? fmtBytes(m.wired) : '—');
  setText('m-comp', ok ? fmtBytes(m.compressed) : '—'); setText('m-avail', ok ? fmtBytes(avail) : '—');
  drawGraph($('m-graph'), { series: memSeries(hist), max: 100, height: IGH, cap: LIVE_POINTS, xTicks: xTicks(), yLabel: '100%', hover: true, format: pct1, ariaLabel: t('memory') });
  $('m-swap').hidden = !ok;
  setText('m-swap-in', ok ? fmtBytes(m.swapIn) : '—'); setText('m-swap-out', ok ? fmtBytes(m.swapOut) : '—');
  renderMemApps();
}

function renderNetworkItem() {
  const ok = liveReady(), n = ok ? liveDoc.network || {} : {}, hist = (ok && liveDoc.history) || {};
  const ifs = n.ifaces || [];
  if (ok) setBigRates('↓', fmtRate(n.down), '↑', fmtRate(n.up)); else setBig('—');
  const busy = ifs.filter((i) => i.down || i.up);
  setNote((busy.length ? busy : ifs.slice(0, 1)).map((i) => i.label || i.name).join(', '));
  const mx = GCareGraph.niceMax(hist.down, hist.up);
  drawGraph($('n-graph'), { series: [{ values: hist.down || [], color: G.g1, label: t('legend.down') }, { values: hist.up || [], color: G.g2, label: t('legend.up') }], max: mx, height: IGH, cap: LIVE_POINTS, xTicks: xTicks(), yLabel: fmtRate(mx), hover: true, format: fmtRate, ariaLabel: t('network') });
  $('n-total').hidden = !ok;
  setText('n-total-down', ok ? fmtBytes(n.totalDown) : '—'); setText('n-total-up', ok ? fmtBytes(n.totalUp) : '—');
  // one row per interface: its friendly name over its device name and IPv4
  // address ("en12   192.168.1.23", set apart by space), then ↓ and ↑. The friendly name has the
  // whole first line (a USB LAN adapter's port name is long, and its device
  // name can be en12 or higher); the device name is left out of the second
  // line when it is the friendly name too (no other name: Linux).
  const view = ifs.map((i) => ({ label: i.label || i.name, name: i.name, addr: i.addr || '', down: fmtRate(i.down), up: fmtRate(i.up), idle: !i.down && !i.up }));
  tableRows($('n-ifaces'), () => view.length ? view.map((i) => h('div', { class: 'i-tr' + (i.idle ? ' idle' : ''), role: 'row', title: [i.label, i.name, i.addr].filter((x, k, a) => x && a.indexOf(x) === k).join('\n') },
    h('span', { class: 'n-name', role: 'cell' },
      h('b', { class: 'n-label' }, i.label),
      h('span', { class: 'n-addr' }, i.label !== i.name ? h('span', { class: 'n-dev' }, i.name) : null, h('span', { class: i.addr ? null : 'none' }, i.addr || t('net.noAddr')))),
    h('span', { class: 'r', role: 'cell' }, i.down),
    h('span', { class: 'r', role: 'cell' }, i.up))) : [h('div', { class: 'i-tr t-empty' }, t(ok ? 'net.none' : 'health.waiting'))], JSON.stringify([LANG, ok, view]));
}

function renderDiskioItem() {
  const ok = liveReady(), d = ok ? liveDoc.diskIO || {} : {}, hist = (ok && liveDoc.history) || {};
  const disks = d.disks || [];
  if (ok) setBigRates('R', fmtRate(d.read), 'W', fmtRate(d.write)); else setBig('—');
  const busy = disks.filter((x) => x.read || x.write);
  setNote((busy.length ? busy : disks.slice(0, 1)).map((x) => x.name).join(', '));
  const mx = GCareGraph.niceMax(hist.read, hist.write);
  drawGraph($('d-graph'), { series: [{ values: hist.read || [], color: G.g1, label: t('legend.read') }, { values: hist.write || [], color: G.g2, label: t('legend.write') }], max: mx, height: IGH, cap: LIVE_POINTS, xTicks: xTicks(), yLabel: fmtRate(mx), hover: true, format: fmtRate, ariaLabel: t('diskio') });
  const view = disks.map((x) => ({ name: x.name, r: fmtRate(x.read), w: fmtRate(x.write), idle: !x.read && !x.write }));
  tableRows($('d-disks'), () => view.length ? view.map((x) => h('div', { class: 'i-tr' + (x.idle ? ' idle' : ''), role: 'row' },
    h('span', { class: 'd-nm', role: 'cell', title: x.name }, x.name),
    h('span', { class: 'r', role: 'cell' }, x.r),
    h('span', { class: 'r', role: 'cell' }, x.w))) : [h('div', { class: 'i-tr t-empty' }, t(ok ? 'io.none' : 'health.waiting'))], JSON.stringify([LANG, ok, view]));
}

function renderBatteryItem() {
  const ok = liveReady(), b = ok ? liveDoc.battery : null, hist = (ok && liveDoc.history) || {};
  const none = ok && !b;
  $('b-sec').hidden = none;
  $('b-none').hidden = !none;
  // no battery: the centred "No battery" is the only message (no figure,
  // no note); '—' only while the first reading is awaited
  $('i-big').hidden = none;
  if (!b) {
    setBig('—'); setNote('');
    for (const id of ['b-state', 'b-time', 'b-cycles', 'b-health']) setText(id, '—');
    return;
  }
  const level = batteryLevel(b.pct);
  $('b-sec').dataset.level = level;
  fillWedge($('b-wedge'), b.pct);
  // low: a tally dot and the words under the wedge (the wedge stays grey)
  $('b-flag').hidden = level === 'ok';
  if (level !== 'ok') { $('b-flag').dataset.tone = level; setDot($('b-flag').querySelector('.dot'), level); setText('b-flag-text', t(level === 'bad' ? 'bat.veryLow' : 'bat.low')); }
  const state = t('batState.' + (BAT_STATES.includes(b.state) ? b.state : b.charging ? 'charging' : b.plugged ? 'ac' : 'discharging'));
  const draining = b.state === 'discharging' || (!b.charging && !b.plugged);
  const mins = draining ? b.timeToEmptyMin : b.charging ? b.timeToFullMin : 0;
  setText('b-time-h', t(draining || !b.charging ? 'bat.left' : 'bat.toFull'));
  setText('b-time', mins > 0 ? fmtMin(mins) : '—');
  setBig(b.pct + '%', mins > 0 ? t(draining ? 'timeLeft' : 'timeToFull', { t: fmtMin(mins) }) : '');
  setNote(state);
  setText('b-state', state);
  setText('b-cycles', b.cycles > 0 ? num(b.cycles) : '—');
  setText('b-health', b.health > 0 ? b.health + '%' : '—');
  drawGraph($('b-graph'), { series: [{ values: Array.isArray(hist.battery) ? hist.battery : [], color: G.g1, label: t('legend.level') /* series 1 always: a low battery is said by the tally dot and its words, not by a red area */ }], max: 100, height: IGH, cap: LIVE_POINTS, xTicks: xTicks(), yLabel: '100%', hover: true, format: pct0, ariaLabel: t('battery') });
}

function renderStorageItem() {
  const st = last || {};
  const disks = st.disks || [];
  // the head: the fullest volume that is there now (as the menu bar's figure)
  let worst = null;
  for (const d of disks) if (!(d.kind === 'network' && d.connected === false) && (!worst || d.pct > worst.pct)) worst = d;
  setBig(worst ? worst.pct + '%' : '—', worst ? worst.name : '');
  setNote(last ? healthText(st) : t('waiting'));
  $('s-disks').replaceChildren(...diskRows(disks, false));
  // the last cleanup as readouts: how much, and when
  const lc = st.lastClean;
  setText('s-last', lc ? fmtBytes(lc.bytes) : t(last ? 'noneYet' : 'waiting'));
  $('s-last').title = lc ? '' : t('nothingCleaned');
  $('s-last-at-f').hidden = !lc;
  if (lc) setText('s-last-at', df.format(new Date(lc.at)));
  // the alerts, each with its tally dot (hollow: none, or still waiting)
  const alerts = st.alerts || [];
  $('s-alerts').replaceChildren(...(alerts.length
    ? alerts.map((a) => { const lv = a.level === 'bad' ? 'bad' : 'warn'; return h('li', { 'data-level': lv, title: alertText(a) }, dot(lv), h('span', {}, alertText(a))); })
    : [h('li', { 'data-level': last && disks.length ? 'ok' : 'wait' }, dot(''), h('span', {}, t(last && disks.length ? 'alerts.none' : 'waiting')))]));
}

const ITEM_RENDER = { storage: renderStorageItem, cpu: renderCpuItem, gpu: renderGpuItem, memory: renderMemoryItem, network: renderNetworkItem, diskio: renderDiskioItem, battery: renderBatteryItem };
function renderItem() {
  if (MODE === 'all') return;
  setText('i-name', t('item.' + MODE));
  $('i-big').hidden = false; // the battery and gpu popovers hide it on a machine without one
  ITEM_RENDER[MODE]();
  reportHeight();
}

// setMode shows one mode: the "all" popover or an item's. It renders at
// once from what the page already has and reports the height (even an
// unchanged one: the shell waits for it before showing the window), then
// starts the polls the mode needs and stops the others.
function setMode(item, first) {
  const m = modeOf(item);
  if (m === MODE && !first) { reportHeight(true); return; }
  MODE = m;
  document.body.dataset.mode = m;
  const all = m === 'all';
  $('t-head').hidden = !all; $('t-body').hidden = !all;
  $('i-head').hidden = all; $('i-body').hidden = all;
  for (const el of document.querySelectorAll('.i-mode')) el.hidden = el.dataset.mode !== m;
  $('t-scan').hidden = !(all || m === 'storage');
  if (!all) {
    $('i-icon').setAttribute('href', '#i-' + ITEM_ICONS[m]);
    $('i-big').dataset.sig = '';
  }
  clearTimeout(confirmTimer); confirmPath = '';
  rerender();
  renderMemApps();
  reportHeight(true);
  startPolls();
}

if (native) {
  for (const id of ['t-mq-settings', 'm-mq-settings']) $(id).addEventListener('click', () => native.openAutomationSettings && native.openAutomationSettings());
  $('t-scan').addEventListener('click', () => native.trayAction('scan'));
  $('t-open').addEventListener('click', () => native.trayAction('open'));
  $('t-quit').addEventListener('click', () => native.trayAction('quit'));
  // the shell switches the item without a reload (a click on another menu
  // bar item, or a change of the popoverMode setting)
  if (typeof native.onTrayItem === 'function') native.onTrayItem((item) => setMode(item));
}
setMode(new URLSearchParams(location.search).get('item'), true);
