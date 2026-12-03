'use strict';

// The menu bar popover. It stays loaded while hidden, so it polls only
// while it is on screen and reads the status and the settings (for the
// language) again each time it is shown.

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
  $('t-health-text').title = htext;

  const c = st.cpu || {}, m = st.memory || {};
  if (!liveDoc) { // no live sample yet: the load-based figures from /api/status
    document.querySelector('[data-i18n="cpu"]').textContent = t(c.usage ? 'cpu' : 'cpuLoad');
    $('t-cpu').textContent = first ? '—' : c.pct + '%';
    $('t-cpu-sub').textContent = first ? '' : (c.load1 ?? 0).toFixed(2) + ' · ' + plural(c.cores, 'cores');
    $('t-mem').textContent = first ? '—' : m.pct + '%';
  }
  const pText = t(m.pressure === 'critical' ? 'pressureBad' : m.pressure === 'warn' ? 'pressureWarn' : 'pressureOK');
  if (!liveDoc) {
    $('t-mem-label').textContent = first ? t('memory') : t('memoryWith', { p: pText });
    $('t-mem-sub').textContent = first ? '' : t('ofTotal', { used: fmtBytes(m.used), total: fmtBytes(m.total) });
  }

  const disks = (st.disks || []).map((d) => {
    // a network volume carries the NAS tag; one not mounted now is dimmed
    const net = d.kind === 'network', off = net && d.connected === false;
    const li = h('li', { 'data-level': d.level, class: off ? 'off' : null },
      h('span', { class: 'd-name', title: d.source ? d.path + ' · ' + d.source : d.path }, icon(off ? 'clock' : levelIcon(d.level)), h('span', {}, d.name), net ? h('span', { class: 'd-tag' }, t('nas')) : null),
      h('span', { class: 'd-pct' }, d.pct + '%'),
      h('div', { class: 'bar' }, h('div', { class: 'fill' })),
      h('span', { class: 'd-sub' }, off ? t('notConnected', { ago: d.lastSeen ? fmtAgo(d.lastSeen) : '—' }) : t('ofTotal', { used: fmtBytes(d.used), total: fmtBytes(d.total) }) + ' · ' + t('free', { n: fmtBytes(d.free) })));
    li.querySelector('.fill').style.width = Math.max(0, Math.min(100, d.pct)) + '%';
    return li;
  });
  $('t-disks').replaceChildren(...(disks.length ? disks : [h('li', { class: 't-empty' }, t('health.waiting'))]));

  const alerts = st.alerts || [];
  $('t-alerts').hidden = !alerts.length;
  $('t-alerts').replaceChildren(...alerts.map((a) => h('li', { 'data-level': a.level }, icon('alert'), h('span', { title: alertText(a) }, alertText(a)))));

  $('t-uptime').textContent = first ? '—' : fmtUptime(st.uptimeSec);
  const lc = st.lastClean;
  $('t-last').replaceChildren(...(lc ? [fmtBytes(lc.bytes), h('small', {}, df.format(new Date(lc.at)))] : [t('noneYet'), h('small', {}, t('nothingCleaned'))]));
  reportHeight();
}

// reportHeight tells the shell how tall the content is (header + the
// body's full content + footer), so the window can grow to it: with the
// sparklines, the network and disk rows, a battery line and a few volumes
// the body no longer fits in 420 px. The shell clamps it to 420–560.
let reportedH = 0;
function reportHeight() {
  if (!native || !native.trayHeight) return;
  const hh = Math.ceil($('t-body').scrollHeight + document.querySelector('.t-head').offsetHeight + document.querySelector('.t-foot').offsetHeight);
  if (hh > 0 && hh !== reportedH) { reportedH = hh; native.trayHeight(hh); }
}

// ── live usage: /api/live?history=0 every liveSec while on screen ───────
//
// The popover keeps its own ring of the last 60 samples (2 minutes at the
// default 2 s) for the two small sparklines and writes every figure into
// the cells in place. The poll follows the engine's interval (the liveSec
// setting, 1–10 s, read with the settings in poll() and from the live
// document itself), so it asks once per sample, not more and not less.

const RING = 60, SW = 200, SH = 26, SP = 2;
const ring = { cpu: [], memory: [] };
let liveDoc = null, liveAt = '', liveTimer = 0;
let liveMs = 2000;
const liveSeconds = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(10, Math.max(1, Math.round(n))) : 2; };
const sparks = {};

function makeSpark(box) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${SW} ${SH}`); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
  const base = document.createElementNS(SVG, 'line');
  for (const [k, v] of Object.entries({ class: 's-base', x1: 0, y1: SH - 1, x2: SW, y2: SH - 1 })) base.setAttribute(k, v);
  const fill = document.createElementNS(SVG, 'path'); fill.setAttribute('class', 's-fill');
  const line = document.createElementNS(SVG, 'path'); line.setAttribute('class', 's-line');
  svg.append(base, fill, line);
  box.replaceChildren(svg);
  return { fill, line };
}

// drawSpark scales data (oldest first, up to RING points) to 0–100 with
// the latest point at the right edge.
function drawSpark(id, data) {
  const p = sparks[id] || (sparks[id] = makeSpark($(id)));
  if (data.length < 2) { p.fill.setAttribute('d', ''); p.line.setAttribute('d', ''); return; }
  const n = RING - 1;
  const pts = data.map((v, i) => `${((SW * (n - (data.length - 1) + i)) / n).toFixed(1)},${(SH - 1 - SP - (Math.max(0, Math.min(v, 100)) / 100) * (SH - 2 - SP * 2)).toFixed(1)}`);
  const x0 = pts[0].split(',')[0], x1 = pts[pts.length - 1].split(',')[0];
  p.line.setAttribute('d', 'M' + pts.join(' L'));
  p.fill.setAttribute('d', `M${x0},${SH - 1} L` + pts.join(' L') + ` L${x1},${SH - 1} Z`);
}

const setText = (id, s) => { const el = $(id); if (el.textContent !== s) el.textContent = s; };
const BAT_STATES = ['charging', 'discharging', 'charged', 'ac', 'finishing'];

function renderLive() {
  const doc = liveDoc;
  if (!doc || !doc.cpu || !doc.cpu.cores) return; // the engine has no sample yet
  const c = doc.cpu, m = doc.memory || {}, n = doc.network || {}, d = doc.diskIO || {};
  document.querySelector('[data-i18n="cpu"]').textContent = t('cpu');
  setText('t-cpu', c.pct.toFixed(0) + '%');
  setText('t-cpu-sub', t('userSys', { u: c.user.toFixed(0), s: c.sys.toFixed(0) }));
  setText('t-mem', m.pct + '%');
  const pText = t(m.pressure === 'critical' ? 'pressureBad' : m.pressure === 'warn' ? 'pressureWarn' : 'pressureOK');
  setText('t-mem-label', t('memoryWith', { p: pText }));
  setText('t-mem-sub', t('ofTotal', { used: fmtBytes(m.used), total: fmtBytes(m.total) }));
  drawSpark('t-spark-cpu', ring.cpu);
  drawSpark('t-spark-mem', ring.memory);
  setText('t-net-down', fmtRate(n.down)); setText('t-net-up', fmtRate(n.up));
  setText('t-io-read', fmtRate(d.read)); setText('t-io-write', fmtRate(d.write));
  const b = doc.battery;
  $('t-battery').hidden = !b;
  if (b) {
    setText('t-bat-pct', b.pct + '%');
    const state = t('bat.' + (BAT_STATES.includes(b.state) ? b.state : b.charging ? 'charging' : b.plugged ? 'ac' : 'discharging'));
    let when = '';
    if (b.state === 'discharging' || (!b.charging && !b.plugged)) { if (b.timeToEmptyMin > 0) when = t('timeLeft', { t: fmtMin(b.timeToEmptyMin) }); }
    else if (b.charging && b.timeToFullMin > 0) when = t('timeToFull', { t: fmtMin(b.timeToFullMin) });
    setText('t-bat-sub', when ? state + ' · ' + when : state);
  }
  reportHeight();
}

async function pollLive() {
  clearTimeout(liveTimer);
  if (document.visibilityState === 'visible') {
    try {
      const res = await fetch('/api/live?history=0', { credentials: 'same-origin' });
      if (res.ok) {
        const doc = await res.json();
        if (doc.cpu && doc.cpu.cores && doc.at !== liveAt) {
          liveAt = doc.at;
          ring.cpu.push(Number(doc.cpu.pct) || 0); ring.memory.push(Number((doc.memory || {}).pct) || 0);
          for (const k of ['cpu', 'memory']) if (ring[k].length > RING) ring[k].splice(0, ring[k].length - RING);
        }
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
