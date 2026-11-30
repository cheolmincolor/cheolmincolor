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
    'cpu': 'CPU load',
    'memory': 'Memory',
    'memoryWith': 'Memory · {p}',
    'pressureBad': 'critical',
    'pressureWarn': 'pressure raised',
    'pressureOK': 'normal',
    'ofTotal': '{used} of {total}',
    'free': '{n} free',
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
    'cpu': 'CPU 부하',
    'memory': '메모리',
    'memoryWith': '메모리 · {p}',
    'pressureBad': '위험',
    'pressureWarn': '주의',
    'pressureOK': '정상',
    'ofTotal': '{total} 중 {used}',
    'free': '{n} 남음',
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
  $('t-cpu').textContent = first ? '—' : c.pct + '%';
  $('t-cpu-sub').textContent = first ? '' : (c.load1 ?? 0).toFixed(2) + ' · ' + plural(c.cores, 'cores');
  $('t-mem').textContent = first ? '—' : m.pct + '%';
  const pText = t(m.pressure === 'critical' ? 'pressureBad' : m.pressure === 'warn' ? 'pressureWarn' : 'pressureOK');
  $('t-mem-label').textContent = first ? t('memory') : t('memoryWith', { p: pText });
  $('t-mem-sub').textContent = first ? '' : t('ofTotal', { used: fmtBytes(m.used), total: fmtBytes(m.total) });

  const disks = (st.disks || []).map((d) => {
    const li = h('li', { 'data-level': d.level },
      h('span', { class: 'd-name', title: d.path }, icon(levelIcon(d.level)), h('span', {}, d.name)),
      h('span', { class: 'd-pct' }, d.pct + '%'),
      h('div', { class: 'bar' }, h('div', { class: 'fill' })),
      h('span', { class: 'd-sub' }, t('ofTotal', { used: fmtBytes(d.used), total: fmtBytes(d.total) }) + ' · ' + t('free', { n: fmtBytes(d.free) })));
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
        if (resolveLang(s.language) !== LANG) { applyLanguage(s.language); if (last) render(last); }
      }
      if (res.ok) { last = await res.json(); render(last); }
      else if (res.status === 401) $('t-health-text').textContent = t('expired');
    } catch { /* the engine is away; try again next time */ }
  }
  timer = setTimeout(poll, 5000);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') poll(); });
window.addEventListener('focus', poll);

if (native) {
  $('t-scan').addEventListener('click', () => native.trayAction('scan'));
  $('t-open').addEventListener('click', () => native.trayAction('open'));
  $('t-quit').addEventListener('click', () => native.trayAction('quit'));
}
poll();
