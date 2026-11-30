'use strict';

// The menu bar popover. It stays loaded while hidden, so it polls only
// while it is on screen and reads the status again each time it is shown.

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

const nf = new Intl.NumberFormat('en-US');
const num = (n) => nf.format(n || 0);
const plural = (n, word, many) => num(n) + ' ' + (n === 1 ? word : many || word + 's');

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
  if (d > 0) return d + ' d ' + hh + ' h';
  if (hh > 0) return hh + ' h ' + mm + ' m';
  return mm + ' m';
}

const df = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

const native = window.gcareNative || null;
if (native) document.body.classList.add('native');

const levelIcon = (level) => level === 'bad' || level === 'warn' ? 'alert' : 'check';

function render(st) {
  const first = !st.disks || !st.disks.length;
  const health = st.health || {};
  $('t-health').dataset.level = first ? 'wait' : health.level || 'ok';
  $('t-health-icon').setAttribute('href', '#i-' + (first ? 'clock' : levelIcon(health.level)));
  $('t-health-text').textContent = first ? 'Waiting…' : health.level === 'ok' ? 'All fine' : health.text || '';
  $('t-health-text').title = health.text || '';

  const c = st.cpu || {}, m = st.memory || {};
  $('t-cpu').textContent = first ? '—' : c.pct + '%';
  $('t-cpu-sub').textContent = first ? '' : (c.load1 ?? 0).toFixed(2) + ' · ' + plural(c.cores, 'core');
  $('t-mem').textContent = first ? '—' : m.pct + '%';
  const pText = m.pressure === 'critical' ? 'critical' : m.pressure === 'warn' ? 'pressure raised' : 'normal';
  $('t-mem-label').textContent = first ? 'Memory' : 'Memory · ' + pText;
  $('t-mem-sub').textContent = first ? '' : fmtBytes(m.used) + ' of ' + fmtBytes(m.total);

  const disks = (st.disks || []).map((d) => {
    const li = h('li', { 'data-level': d.level },
      h('span', { class: 'd-name', title: d.path }, icon(levelIcon(d.level)), h('span', {}, d.name)),
      h('span', { class: 'd-pct' }, d.pct + '%'),
      h('div', { class: 'bar' }, h('div', { class: 'fill' })),
      h('span', { class: 'd-sub' }, fmtBytes(d.used) + ' of ' + fmtBytes(d.total) + ' · ' + fmtBytes(d.free) + ' free'));
    li.querySelector('.fill').style.width = Math.max(0, Math.min(100, d.pct)) + '%';
    return li;
  });
  $('t-disks').replaceChildren(...(disks.length ? disks : [h('li', { class: 't-empty' }, 'Waiting for the first reading')]));

  const alerts = st.alerts || [];
  $('t-alerts').hidden = !alerts.length;
  $('t-alerts').replaceChildren(...alerts.map((a) => h('li', { 'data-level': a.level }, icon('alert'), h('span', { title: a.text }, a.text))));

  $('t-uptime').textContent = first ? '—' : fmtUptime(st.uptimeSec);
  const lc = st.lastClean;
  $('t-last').replaceChildren(lc ? [fmtBytes(lc.bytes), h('small', {}, df.format(new Date(lc.at)))] : ['None yet', h('small', {}, 'nothing cleaned up')]);
}

let timer = 0;
async function poll() {
  clearTimeout(timer);
  if (document.visibilityState === 'visible') {
    try {
      const res = await fetch('/api/status', { credentials: 'same-origin' });
      if (res.ok) render(await res.json());
      else if (res.status === 401) $('t-health-text').textContent = 'Session expired';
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
