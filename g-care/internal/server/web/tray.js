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
    $('t-mem-of').textContent = first ? '' : t('ofTotal', { used: fmtBytes(m.used), total: fmtBytes(m.total) });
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
  setText('t-mem-of', t('ofTotal', { used: fmtBytes(m.used), total: fmtBytes(m.total) }));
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
      if (res.ok) { last = await res.json(); render(last); }
      else if (res.status === 401) $('t-health-text').textContent = t('expired');
    } catch { /* the engine is away; try again next time */ }
  }
  timer = setTimeout(poll, 5000);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { poll(); pollLive(); } });
window.addEventListener('focus', () => { poll(); pollLive(); });

if (native) {
  $('t-scan').addEventListener('click', () => native.trayAction('scan'));
  $('t-open').addEventListener('click', () => native.trayAction('open'));
  $('t-quit').addEventListener('click', () => native.trayAction('quit'));
}
poll();
pollLive();
