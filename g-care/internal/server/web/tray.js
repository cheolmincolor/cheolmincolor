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
const SVG = 'http://www.w3.org/2000/svg';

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

function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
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
    'userSys': 'user {u}% · sys {s}%',
    'memory': 'Memory',
    'network': 'Network',
    'diskio': 'Disk I/O',
    'battery': 'Battery',
    'bat.charging': 'charging',
    'bat.discharging': 'on battery',
    'bat.charged': 'charged',
    'bat.ac': 'on power',
    'bat.finishing': 'finishing charge',
    'timeLeft': '{t} remaining',
    'timeToFull': '{t} to full',
    'memoryWith': 'Memory · {p}',
    'pressureBad': 'critical',
    'pressureWarn': 'pressure raised',
    'pressureOK': 'normal',
    'ofTotal': '{used} of {total}',
    'ofTotalShort': '{used} / {total}',
    'free': '{n} free',
    'nas': 'NAS',
    'notConnected': 'Not connected · last seen {ago}',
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
    'load': 'load {load} · {cores}',
    'swap': 'swap in {in} · out {out}',
    'storage': 'Storage',
    'procs': 'Top processes',
    'cycles': '{n} cycles',
    'health': 'health {p}%',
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
    'mem.freed': "'{name}' quit · freed about {bytes}",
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
    'load3': 'load {l1} · {l5} · {l15} · {cores}',
    'pressure.normal': 'Pressure normal',
    'pressure.warn': 'Pressure raised',
    'pressure.critical': 'Pressure critical',
    'mem.none': 'No apps to show',
    'mem.waiting': 'Reading the apps…',
    'net.ifaces': 'Interfaces',
    'tbl.name': 'Name',
    'net.ipv4': 'IPv4',
    'net.noAddr': 'No IPv4',
    'net.none': 'No interfaces in use',
    'net.session': 'This session: ↓ {down} · ↑ {up}',
    'io.disks': 'Disks',
    'io.none': 'No disks',
    'bat.state': 'State',
    'bat.left': 'Time remaining',
    'bat.toFull': 'Time to full',
    'bat.cycles': 'Cycles',
    'bat.health': 'Health',
    'bat.none': 'No battery',
    // the battery popover's state, on its own (the bat.* above sit mid-sentence in the "all" popover)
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
    'userSys': '사용자 {u}% · 시스템 {s}%',
    'memory': '메모리',
    'network': '네트워크',
    'diskio': '디스크 I/O',
    'battery': '배터리',
    'bat.charging': '충전 중',
    'bat.discharging': '배터리 사용 중',
    'bat.charged': '충전 완료',
    'bat.ac': '전원 연결됨',
    'bat.finishing': '충전 마무리 중',
    'timeLeft': '남은 시간 {t}',
    'timeToFull': '완충까지 {t}',
    'memoryWith': '메모리 · {p}',
    'pressureBad': '위험',
    'pressureWarn': '주의',
    'pressureOK': '정상',
    'ofTotal': '{total} 중 {used}',
    'ofTotalShort': '{used} / {total}',
    'free': '{n} 남음',
    'nas': 'NAS',
    'notConnected': '연결 안 됨 · 마지막 확인 {ago}',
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
    'load': '부하 {load} · {cores}',
    'swap': '스왑 인 {in} · 아웃 {out}',
    'storage': '저장 공간',
    'procs': '상위 프로세스',
    'cycles': '사이클 {n}회',
    'health': '건강 {p}%',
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
    'mem.freed': "'{name}' 종료 · 약 {bytes} 확보",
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
    'load3': '부하 {l1} · {l5} · {l15} · {cores}',
    'pressure.normal': '압박 정상',
    'pressure.warn': '압박 주의',
    'pressure.critical': '압박 위험',
    'mem.none': '표시할 앱 없음',
    'mem.waiting': '앱 목록을 읽는 중…',
    'net.ifaces': '인터페이스',
    'tbl.name': '이름',
    'net.ipv4': 'IPv4',
    'net.noAddr': 'IPv4 없음',
    'net.none': '사용 중인 인터페이스 없음',
    'net.session': '세션 누적: ↓ {down} · ↑ {up}',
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

const levelIcon = (level) => level === 'bad' || level === 'warn' ? 'alert' : 'check';

// alertText words an alert from its kind, name and percentage; the
// engine's English text is the fallback.
function alertText(a) {
  if (a.kind === 'disk') return t('alert.disk', { name: a.name, pct: a.pct });
  if (a.kind === 'memory') return t(a.level === 'bad' ? 'alert.memBad' : 'alert.memWarn');
  return a.text || '';
}

// diskRows is the storage list (the "all" popover's and the storage
// popover's): one row per volume, NAS included; the bar is blue, orange at
// the warning level, red at the critical one (the thresholds are the
// engine's settings); a volume not mounted now is dimmed.
function diskRows(list) {
  const disks = (list || []).map((d) => {
    const net = d.kind === 'network', off = net && d.connected === false;
    const figures = t('ofTotal', { used: fmtBytes(d.used), total: fmtBytes(d.total) }) + ' · ' + t('free', { n: fmtBytes(d.free) });
    const li = h('li', { 'data-level': d.level, class: off ? 'off' : null, title: (d.source ? d.path + ' · ' + d.source : d.path) + '\n' + figures },
      h('span', { class: 'd-name' }, icon(off ? 'clock' : levelIcon(d.level)), h('span', {}, d.name), net ? h('span', { class: 'd-tag' }, t('nas')) : null),
      h('span', { class: 'd-of' }, t('free', { n: fmtBytes(d.free) })),
      h('span', { class: 'd-pct' }, d.pct + '%'),
      h('div', { class: 'bar' }, h('div', { class: 'bar-fill' })),
      off ? h('span', { class: 'd-sub' }, t('notConnected', { ago: d.lastSeen ? fmtAgo(d.lastSeen) : '—' })) : null);
    li.querySelector('.bar-fill').style.width = Math.max(0, Math.min(100, d.pct)) + '%';
    return li;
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
  $('t-health-icon').setAttribute('href', '#i-' + (first ? 'clock' : levelIcon(health.level)));
  let htext = health.kind ? alertText(health) : health.text || '';
  if (health.kind && health.more > 0) htext += ' (' + t('health.more', { n: health.more }) + ')';
  $('t-health-text').textContent = first ? t('waiting') : health.level === 'ok' ? t('allFine') : htext;
  $('t-health-text').title = (st.alerts || []).map(alertText).join('\n') || htext; // every alert, in the tooltip

  const c = st.cpu || {}, m = st.memory || {};
  if (!liveDoc) { // no live sample yet: the load-based figures from /api/status
    $('t-cpu-h').textContent = t(c.usage ? 'cpu' : 'cpuLoad');
    $('t-cpu').textContent = first ? '—' : c.pct + '%';
    $('t-cpu-sub').textContent = first ? '' : t('load', { load: (c.load1 ?? 0).toFixed(2), cores: plural(c.cores, 'cores') });
    $('t-mem').textContent = first ? '—' : m.pct + '%';
  }
  const pText = t(m.pressure === 'critical' ? 'pressureBad' : m.pressure === 'warn' ? 'pressureWarn' : 'pressureOK');
  if (!liveDoc) {
    $('t-mem-h').textContent = first ? t('memory') : t('memoryWith', { p: pText });
    if (first) $('t-mem-of').textContent = ''; else setMemOf(m.used, m.total);
  }

  $('t-disks').replaceChildren(...diskRows(st.disks));

  $('t-uptime').textContent = first ? '—' : fmtUptime(st.uptimeSec);
  const lc = st.lastClean;
  $('t-last').replaceChildren(...(lc ? [fmtBytes(lc.bytes), h('small', {}, df.format(new Date(lc.at)))] : [t('noneYet')]));
  $('t-last').title = lc ? fmtBytes(lc.bytes) + ' · ' + df.format(new Date(lc.at)) : t('nothingCleaned'); // the date may be cut off on the one line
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
const G = { g1: 'var(--g1)', g2: 'var(--g2)', g3: 'var(--g3)', ok: 'var(--g-ok)', warn: 'var(--g-warn)', bad: 'var(--g-bad)' };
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
// "Apple M2 · 10 cores"; the name alone when the engine has no core count
const gpuNameCores = (g) => Number(g.cores) > 0 ? g.name + ' · ' + plural(Number(g.cores), 'gpu.cores') : String(g.name || '');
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
    ? list.map((g) => g.name + ' ' + pct0(gpuPct(g))).join(' · ')
    : [gpuNameCores(list[0]), ...gpuFacts(list[0]).map(([k, v]) => k + ' ' + v)].join(' · ');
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
  setText('t-cpu-sub', t('load', { load: (c.load1 ?? 0).toFixed(2), cores: plural(c.cores, 'cores') }));
  drawGraph($('t-graph-cpu'), { series: cpuSeries(hist), max: 100, height: GH, cap: LIVE_POINTS, hover: true, format: pct1, ariaLabel: t('cpu') });

  // GPU (v0.6), only when the engine reads one
  renderGpuRow(gpuList(doc), hist);

  // Memory: the split as a bar and as stacked history (percent of the total)
  setText('t-mem', m.pct + '%');
  const pText = t(m.pressure === 'critical' ? 'pressureBad' : m.pressure === 'warn' ? 'pressureWarn' : 'pressureOK');
  setText('t-mem-h', t('memoryWith', { p: pText }));
  const total = m.total || 1;
  const segs = $('t-mem-stack').querySelectorAll('.seg');
  [m.app, m.wired, m.compressed].forEach((v, i) => { const w = v ? Math.max(0, Math.min(100, (v / total) * 100)).toFixed(2) + '%' : '0%'; if (segs[i].style.width !== w) segs[i].style.width = w; });
  setText('t-mem-app', fmtBytes(m.app)); setText('t-mem-wired', fmtBytes(m.wired)); setText('t-mem-comp', fmtBytes(m.compressed));
  setMemOf(m.used, m.total);
  setText('t-mem-sub', t('swap', { in: fmtBytes(m.swapIn), out: fmtBytes(m.swapOut) }));
  drawGraph($('t-graph-mem'), { series: memSeries(hist), max: 100, height: GH, cap: LIVE_POINTS, hover: true, format: pct1, ariaLabel: t('memory') });

  // Network and disk I/O: two lines each, the scale from the window's peak
  setText('t-net-down', fmtRate(n.down)); setText('t-net-up', fmtRate(n.up));
  drawGraph($('t-graph-net'), { series: [{ values: hist.down || [], color: G.g1, label: t('legend.down') }, { values: hist.up || [], color: G.g2, label: t('legend.up') }], max: 'auto', height: GH, cap: LIVE_POINTS, hover: true, format: fmtRate, ariaLabel: t('network') });
  setText('t-net-sub', (n.ifaces || []).filter((i) => i.down || i.up).map((i) => i.name).join(' · ') || ((n.ifaces || [])[0] || {}).name || '');
  setText('t-io-read', fmtRate(d.read)); setText('t-io-write', fmtRate(d.write));
  drawGraph($('t-graph-io'), { series: [{ values: hist.read || [], color: G.g1, label: t('legend.read') }, { values: hist.write || [], color: G.g2, label: t('legend.write') }], max: 'auto', height: GH, cap: LIVE_POINTS, hover: true, format: fmtRate, ariaLabel: t('diskio') });
  setText('t-io-sub', (d.disks || []).filter((x) => x.read || x.write).map((x) => x.name).join(' · ') || ((d.disks || [])[0] || {}).name || '');

  // Battery, when there is one: the level bar in the level's colour
  const b = doc.battery;
  $('t-battery').hidden = !b;
  if (b) {
    setText('t-bat-pct', b.pct + '%');
    $('t-battery').dataset.level = b.pct >= 20 ? 'ok' : b.pct >= 10 ? 'warn' : 'bad';
    const w = Math.max(0, Math.min(100, b.pct)) + '%';
    if ($('t-bat-fill').style.width !== w) $('t-bat-fill').style.width = w;
    const state = t('bat.' + (BAT_STATES.includes(b.state) ? b.state : b.charging ? 'charging' : b.plugged ? 'ac' : 'discharging'));
    let when = '';
    if (b.state === 'discharging' || (!b.charging && !b.plugged)) { if (b.timeToEmptyMin > 0) when = t('timeLeft', { t: fmtMin(b.timeToEmptyMin) }); }
    else if (b.charging && b.timeToFullMin > 0) when = t('timeToFull', { t: fmtMin(b.timeToFullMin) });
    setText('t-bat-sub', when ? state + ' · ' + when : state);
    setText('t-bat-facts', [b.cycles > 0 ? t('cycles', { n: num(b.cycles) }) : '', b.health > 0 ? t('health', { p: b.health }) : ''].filter(Boolean).join(' · '));
  }

  // Top five processes: name · a small CPU bar (--g1) · %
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
    case 'error': return { icon: 'alert', tone: 'warn', text: st.text };
    case 'waiting': return { icon: 'clock', tone: 'wait', text: t('mem.quitting', { name }) };
    case 'quit': {
      const b = Number(st.freedSystem) > 0 ? st.freedSystem : st.freedApp;
      return { icon: 'check', tone: 'ok', text: Number(b) > 0 ? t('mem.freed', { name, bytes: fmtMem(b) }) : t('mem.freedNone', { name }) };
    }
    case 'still-running': return { icon: 'alert', tone: 'warn', text: t('mem.stillRunning', { name }) };
    case 'denied': return { icon: 'lock', tone: 'warn', text: t('mem.denied'), denied: true };
    default: return { icon: 'alert', tone: 'bad', text: t('mem.failed', { name, error: st.error || t('mem.unknownError') }) };
  }
}

// memView is where the list goes: the "all" popover's section (three
// rows, only under pressure) or the memory popover's (five, always).
function memView() {
  const m = MODE === 'memory' ? 'm' : 't';
  return { sec: $(m + '-memapps'), list: $(m + '-mapps'), mq: $(m + '-mq'), icon: $(m + '-mq-icon'), text: $(m + '-mq-text'), settings: $(m + '-mq-settings'), always: m === 'm', max: m === 'm' ? 5 : 3 };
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
    v.icon.setAttribute('href', '#i-' + q.icon);
    const canOpen = !!q.denied && !!native && typeof native.openAutomationSettings === 'function';
    const text = q.denied && !canOpen ? q.text + ' · ' + t('mem.deniedHow') : q.text;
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
// the "5 min ago · 2.5 min ago · now" ticks. They render from the last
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
const batteryTone = (pct) => pct >= 20 ? G.ok : pct >= 10 ? G.warn : G.bad;
const liveReady = () => !!(liveDoc && liveDoc.cpu && liveDoc.cpu.cores);

// the head's large figure: plain text, text with a small note, or two rates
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
  el.replaceChildren(
    h('span', { class: 'i-rate' }, h('span', { class: 'arrow', 'aria-hidden': 'true' }, a), h('b', {}, av)),
    h('span', { class: 'i-rate' }, h('span', { class: 'arrow', 'aria-hidden': 'true' }, b), h('b', {}, bv)));
}
function setNote(s) { setText('i-note', s); $('i-note').title = s; }

// procRows writes the top processes by CPU: name · a small bar (--g1,
// against the busiest) · % (the "all" popover lists five, cpu eight).
function procRows(rows, procs) {
  const maxCpu = procs.reduce((mx, p) => Math.max(mx, p.cpu), 0);
  while (rows.children.length < procs.length) rows.append(h('li', {}, h('span', { class: 'p-name' }), h('div', { class: 'bar', 'aria-hidden': 'true' }, h('div', { class: 'bar-fill' })), h('span', { class: 'p-cpu' })));
  while (rows.children.length > procs.length) rows.lastChild.remove();
  procs.forEach((p, i) => {
    const li = rows.children[i];
    const nameEl = li.firstChild;
    if (nameEl.textContent !== p.name) { nameEl.textContent = p.name || ''; nameEl.title = p.name || ''; }
    const w = (maxCpu > 0 ? Math.round((p.cpu / maxCpu) * 100) : 0) + '%';
    const fillEl = li.children[1].firstChild;
    if (fillEl.style.width !== w) fillEl.style.width = w;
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
  setBig(ok ? pct0(c.pct) : '—');
  setNote(ok ? plural(c.cores, 'cores') : '');
  setText('c-user', ok ? pct1(c.user) : '—');
  setText('c-sys', ok ? pct1(c.sys) : '—');
  setText('c-idle', ok ? pct1(c.idle) : '—');
  drawGraph($('c-graph'), { series: cpuSeries(hist), max: 100, height: IGH, cap: LIVE_POINTS, xTicks: xTicks(), yLabel: '100%', hover: true, format: pct1, ariaLabel: t('cpu') });
  const sc = (last && last.cpu) || {};
  const l2 = (v) => (Number(v) || 0).toFixed(2);
  setText('c-load', !ok ? '' : sc.load5 != null && sc.load15 != null
    ? t('load3', { l1: l2(c.load1), l5: l2(sc.load5), l15: l2(sc.load15), cores: plural(c.cores, 'cores') })
    : t('load', { load: l2(c.load1), cores: plural(c.cores, 'cores') }));
  procRows($('c-procs'), ok ? (liveDoc.processes || []).slice(0, 8) : []);
}

// gpu (v0.6): the busiest GPU's figure in the head with its name and cores
// (every name with two or more), renderer · tiler · memory as far as the
// engine read them, the history; with two or more GPUs a row each. With no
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
  setBig(pct0(Math.max(...list.map(gpuPct))));
  setNote(multi ? list.map((g) => g.name).join(' · ') : gpuNameCores(list[0]));
  // one GPU: its figures in the three columns, each only when it was read
  const g = list[0];
  const cells = multi ? [] : [['g-renderer', known(g.renderer) ? pct0(Math.max(0, Math.min(100, g.renderer))) : ''], ['g-tiler', known(g.tiler) ? pct0(Math.max(0, Math.min(100, g.tiler))) : ''], ['g-mem', gpuMem(g)]];
  for (const [id, v] of cells) { $(id + '-f').hidden = !v; if (v) setText(id, v); }
  $('g-facts').hidden = multi || !cells.some(([, v]) => v);
  drawGraph($('g-graph'), { series: gpuSeries(hist), max: 100, height: IGH, cap: LIVE_POINTS, xTicks: xTicks(), yLabel: '100%', hover: true, format: pct1, ariaLabel: t('gpu.title') });
  if (!multi) return;
  const view = list.map((x) => ({ name: x.name, pct: gpuPct(x), sub: gpuFacts(x).map(([k, v]) => k + ' ' + v).join(' · ') }));
  tableRows($('g-list'), () => view.map((x) => {
    const li = h('li', { title: x.sub ? x.name + ' · ' + x.sub : x.name },
      h('span', { class: 'g-name' }, h('b', {}, x.name), x.sub ? h('span', {}, x.sub) : null),
      h('div', { class: 'bar', 'aria-hidden': 'true' }, h('div', { class: 'bar-fill' })),
      h('span', { class: 'g-pct' }, pct0(x.pct)));
    li.querySelector('.bar-fill').style.width = x.pct + '%';
    return li;
  }), JSON.stringify([LANG, view]));
}

function renderMemoryItem() {
  const ok = liveReady(), m = ok ? liveDoc.memory || {} : {}, hist = (ok && liveDoc.history) || {};
  if (ok) {
    setBig(m.pct + '%', t('ofTotal', { used: fmtBytes(m.used), total: fmtBytes(m.total) }));
    setMemOf(m.used, m.total, $('i-big').querySelector('small')); // the short form when the long one does not fit
  } else setBig('—');
  setNote(ok ? t('pressure.' + (m.pressure === 'critical' || m.pressure === 'warn' ? m.pressure : 'normal')) : '');
  const total = m.total || 1;
  const segs = $('m-stack').querySelectorAll('.seg');
  [m.app, m.wired, m.compressed].forEach((v, i) => { const w = v ? Math.max(0, Math.min(100, (v / total) * 100)).toFixed(2) + '%' : '0%'; if (segs[i].style.width !== w) segs[i].style.width = w; });
  const avail = m.free != null ? m.free : Math.max(0, (m.total || 0) - (m.used || 0));
  setText('m-app', ok ? fmtBytes(m.app) : '—'); setText('m-wired', ok ? fmtBytes(m.wired) : '—');
  setText('m-comp', ok ? fmtBytes(m.compressed) : '—'); setText('m-avail', ok ? fmtBytes(avail) : '—');
  drawGraph($('m-graph'), { series: memSeries(hist), max: 100, height: IGH, cap: LIVE_POINTS, xTicks: xTicks(), yLabel: '100%', hover: true, format: pct1, ariaLabel: t('memory') });
  setText('m-swap', ok ? t('swap', { in: fmtBytes(m.swapIn), out: fmtBytes(m.swapOut) }) : '');
  renderMemApps();
}

function renderNetworkItem() {
  const ok = liveReady(), n = ok ? liveDoc.network || {} : {}, hist = (ok && liveDoc.history) || {};
  const ifs = n.ifaces || [];
  if (ok) setBigRates('↓', fmtRate(n.down), '↑', fmtRate(n.up)); else setBig('—');
  const busy = ifs.filter((i) => i.down || i.up);
  setNote((busy.length ? busy : ifs.slice(0, 1)).map((i) => i.label || i.name).join(' · '));
  const mx = GCareGraph.niceMax(hist.down, hist.up);
  drawGraph($('n-graph'), { series: [{ values: hist.down || [], color: G.g1, label: t('legend.down') }, { values: hist.up || [], color: G.g2, label: t('legend.up') }], max: mx, height: IGH, cap: LIVE_POINTS, xTicks: xTicks(), yLabel: fmtRate(mx), hover: true, format: fmtRate, ariaLabel: t('network') });
  setText('n-total', ok ? t('net.session', { down: fmtBytes(n.totalDown), up: fmtBytes(n.totalUp) }) : '');
  // one row per interface: its friendly name over its device name and IPv4
  // address ("en12 · 192.168.1.23"), then ↓ and ↑. The friendly name has the
  // whole first line (a USB LAN adapter's port name is long, and its device
  // name can be en12 or higher); the device name is left out of the second
  // line when it is the friendly name too (no other name: Linux).
  const view = ifs.map((i) => ({ label: i.label || i.name, name: i.name, addr: i.addr || '', down: fmtRate(i.down), up: fmtRate(i.up), idle: !i.down && !i.up }));
  tableRows($('n-ifaces'), () => view.length ? view.map((i) => h('div', { class: 'i-tr' + (i.idle ? ' idle' : ''), role: 'row', title: [i.label, i.name, i.addr].filter((x, k, a) => x && a.indexOf(x) === k).join(' · ') },
    h('span', { class: 'n-name', role: 'cell' },
      h('b', { class: 'n-label' }, i.label),
      h('span', { class: 'n-addr' }, i.label !== i.name ? h('span', { class: 'n-dev' }, i.name + ' · ') : null, h('span', { class: i.addr ? null : 'none' }, i.addr || t('net.noAddr')))),
    h('span', { class: 'r', role: 'cell' }, i.down),
    h('span', { class: 'r', role: 'cell' }, i.up))) : [h('div', { class: 'i-tr t-empty' }, t(ok ? 'net.none' : 'health.waiting'))], JSON.stringify([LANG, ok, view]));
}

function renderDiskioItem() {
  const ok = liveReady(), d = ok ? liveDoc.diskIO || {} : {}, hist = (ok && liveDoc.history) || {};
  const disks = d.disks || [];
  if (ok) setBigRates('R', fmtRate(d.read), 'W', fmtRate(d.write)); else setBig('—');
  const busy = disks.filter((x) => x.read || x.write);
  setNote((busy.length ? busy : disks.slice(0, 1)).map((x) => x.name).join(' · '));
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
  const level = b.pct >= 20 ? 'ok' : b.pct >= 10 ? 'warn' : 'bad';
  $('b-sec').dataset.level = level;
  const w = Math.max(0, Math.min(100, b.pct)) + '%';
  if ($('b-fill').style.width !== w) $('b-fill').style.width = w;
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
  drawGraph($('b-graph'), { series: [{ values: Array.isArray(hist.battery) ? hist.battery : [], color: batteryTone(b.pct), label: t('legend.level') }], max: 100, height: IGH, cap: LIVE_POINTS, xTicks: xTicks(), yLabel: '100%', hover: true, format: pct0, ariaLabel: t('battery') });
}

function renderStorageItem() {
  const st = last || {};
  const disks = st.disks || [];
  // the head: the fullest volume that is there now (as the menu bar's figure)
  let worst = null;
  for (const d of disks) if (!(d.kind === 'network' && d.connected === false) && (!worst || d.pct > worst.pct)) worst = d;
  setBig(worst ? worst.pct + '%' : '—', worst ? worst.name + ' · ' + t('free', { n: fmtBytes(worst.free) }) : '');
  setNote(last ? healthText(st) : t('waiting'));
  $('s-disks').replaceChildren(...diskRows(disks));
  const lc = st.lastClean;
  $('s-last').replaceChildren(...(lc ? [fmtBytes(lc.bytes), h('small', {}, df.format(new Date(lc.at)))] : [t(last ? 'noneYet' : 'waiting')]));
  $('s-last').title = lc ? fmtBytes(lc.bytes) + ' · ' + df.format(new Date(lc.at)) : t('nothingCleaned');
  const alerts = st.alerts || [];
  $('s-alerts').replaceChildren(...(alerts.length
    ? alerts.map((a) => h('li', { 'data-level': a.level === 'bad' ? 'bad' : 'warn', title: alertText(a) }, icon('alert'), h('span', {}, alertText(a))))
    : [h('li', { 'data-level': last && disks.length ? 'ok' : 'wait' }, icon(last && disks.length ? 'check' : 'clock'), h('span', {}, t(last && disks.length ? 'alerts.none' : 'waiting')))]));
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
