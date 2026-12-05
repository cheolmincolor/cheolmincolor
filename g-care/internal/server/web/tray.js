'use strict';

// The menu bar popover (v0.4: iStat-style sections with colour graphs,
// drawn by graph.js). It stays loaded while hidden, so it polls only while
// it is on screen and reads the status and the settings (for the language)
// again each time it is shown. The live figures and the graphs come from
// /api/live with its history, once per liveSec.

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
  const v = STRINGS[LANG]['n.' + key] ?? STRINGS.en['n.' + key];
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

const levelIcon = (level) => level === 'bad' || level === 'warn' ? 'alert' : 'check';

// alertText words an alert from its kind, name and percentage; the
// engine's English text is the fallback.
function alertText(a) {
  if (a.kind === 'disk') return t('alert.disk', { name: a.name, pct: a.pct });
  if (a.kind === 'memory') return t(a.level === 'bad' ? 'alert.memBad' : 'alert.memWarn');
  return a.text || '';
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

  // Storage: one row per volume, NAS included; the bar is blue, orange at
  // the warning level, red at the critical one (the thresholds are the
  // engine's settings); a volume not mounted now is dimmed.
  const disks = (st.disks || []).map((d) => {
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
  $('t-disks').replaceChildren(...(disks.length ? disks : [h('li', { class: 't-empty' }, t('health.waiting'))]));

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
// 420 px. The shell clamps it to 420–680 (POPOVER_MIN_H / POPOVER_MAX_H).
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
function reportHeight() {
  if (!native || !native.trayHeight) return;
  const hh = Math.ceil(contentHeight($('t-body')) + document.querySelector('.t-head').offsetHeight + document.querySelector('.t-foot').offsetHeight);
  if (hh > 0 && hh !== reportedH) { reportedH = hh; native.trayHeight(hh); }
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
function setMemOf(used, total) {
  const el = $('t-mem-of');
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
  const procs = (doc.processes || []).slice(0, 5);
  const maxCpu = procs.reduce((mx, p) => Math.max(mx, p.cpu), 0);
  const rows = $('t-procs');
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
  reportHeight();
}

async function pollLive() {
  clearTimeout(liveTimer);
  if (document.visibilityState === 'visible') {
    try {
      const res = await fetch('/api/live', { credentials: 'same-origin' });
      if (res.ok) {
        const doc = await res.json();
        if (doc.interval) liveMs = liveSeconds(doc.interval) * 1000;
        liveDoc = doc;
        renderLive();
      }
    } catch { /* the engine is away; try again next time */ }
  }
  liveTimer = setTimeout(pollLive, liveMs);
}

let last = null;   // the last status, rendered again when the language changes
let timer = 0;
async function poll() {
  clearTimeout(timer);
  if (document.visibilityState === 'visible') {
    try {
      const [res, set] = await Promise.all([
        fetch('/api/status', { credentials: 'same-origin' }),
        fetch('/api/settings', { credentials: 'same-origin' }).catch(() => null),
      ]);
      if (set && set.ok) {
        const s = await set.json().catch(() => ({}));
        liveMs = liveSeconds(s.liveSec) * 1000;
        if (resolveLang(s.language) !== LANG) { applyLanguage(s.language); if (last) render(last); renderLive(); }
      }
      if (res.ok) {
        last = await res.json();
        if (memPressure()) await loadMemApps(); else memDoc = null;
        render(last);
      } else if (res.status === 401) $('t-health-text').textContent = t('expired');
    } catch { /* the engine is away; try again next time */ }
  }
  timer = setTimeout(poll, 5000);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { poll(); pollLive(); return; }
  // hidden: a finished quit's line and a pending "Confirm" are put away
  resetConfirm();
  if (!quitWaiting()) { memShown = null; renderMemApps(); }
});
window.addEventListener('focus', () => { poll(); pollLive(); });

// ── memory apps (v0.5) ──────────────────────────────────────────────────
//
// Under memory pressure — the engine says warn or critical, or 80 % or
// more is used — the popover lists the three apps using the most memory
// (GET /api/memory/apps, read with the status every 5 s and only then).
// Each has a small Quit that must be pressed twice: the first press turns
// it into "Confirm" for 3 s. The second asks the engine to quit that app
// (POST /api/memory/quit {path}: a graceful quit, as ⌘Q); the popover
// follows it every second and shows the outcome as one status line.

const MEM_REASONS = ['system', 'self', 'noid', 'unsupported'];
const CONFIRM_MS = 3000;
let memDoc = null;        // the last /api/memory/apps (null: not under pressure)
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

// renderMemApps shows or hides the section and writes its rows (rebuilt:
// three short rows) and the status line. While it shows, the process
// list makes way (body.mem-tight) so the popover stays within 680 px.
function renderMemApps() {
  const apps = memDoc && memPressure() ? (memDoc.apps || []).slice(0, 3) : [];
  const line = memJob || memShown;
  const on = apps.length > 0 || !!line;
  $('t-memapps').hidden = !on;
  document.body.classList.toggle('mem-tight', on);
  if (!on) return;
  const busy = quitWaiting();
  $('t-mapps').replaceChildren(...apps.map((a) => {
    const armed = confirmPath === a.path;
    const act = a.quittable
      ? h('button', { class: 'btn mini' + (armed ? ' confirm' : ''), type: 'button', disabled: busy, 'aria-label': t(armed ? 'mem.confirmAria' : 'mem.quitAria', { name: a.name }), onclick: () => pressQuit(a) }, t(armed ? 'mem.confirm' : 'mem.quit'))
      : h('span', { class: 'm-reason', title: memReason(a.reason) }, memReason(a.reason));
    return h('li', { class: a.quittable ? null : 'blocked' }, h('span', { class: 'm-name', title: a.name }, a.name), h('span', { class: 'm-size' }, t('mem.about', { bytes: fmtMem(a.bytes) })), act);
  }));
  // keep the keyboard focus on an armed button across the rebuild
  if (confirmPath) { const b = $('t-mapps').querySelector('.btn.confirm'); if (b) b.focus(); }
  const mq = $('t-mq');
  mq.hidden = !line;
  if (line) {
    const v = quitLine(line);
    mq.dataset.tone = v.tone;
    $('t-mq-icon').setAttribute('href', '#i-' + v.icon);
    const canOpen = !!v.denied && !!native && typeof native.openAutomationSettings === 'function';
    const text = v.denied && !canOpen ? v.text + ' · ' + t('mem.deniedHow') : v.text;
    $('t-mq-text').textContent = text;
    $('t-mq-text').title = line.error ? text + '\n' + line.error : text;
    $('t-mq-settings').hidden = !canOpen;
  }
}

if (native) {
  $('t-mq-settings').addEventListener('click', () => native.openAutomationSettings && native.openAutomationSettings());
  $('t-scan').addEventListener('click', () => native.trayAction('scan'));
  $('t-open').addEventListener('click', () => native.trayAction('open'));
  $('t-quit').addEventListener('click', () => native.trayAction('quit'));
}
poll();
pollLive();
