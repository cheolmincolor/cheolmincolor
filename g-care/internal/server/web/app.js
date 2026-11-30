'use strict';

// ── small helpers ───────────────────────────────────────────────────────

const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';

// h builds DOM nodes. Strings always become text nodes, so file and folder
// names can never be interpreted as markup.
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

function icon(name, cls) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'ico' + (cls ? ' ' + cls : ''));
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

const nf = new Intl.NumberFormat('en-US');
const num = (n) => nf.format(n || 0);
// plural(3, 'item') → "3 items"
const plural = (n, word, many) => num(n) + ' ' + (n === 1 ? word : many || word + 's');

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1000) return n + ' B';
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let i = -1;
  do { n /= 1000; i++; } while (n >= 1000 && i < units.length - 1);
  return n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2) + ' ' + units[i];
}

function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return sec + 's';
  if (sec < 3600) return Math.floor(sec / 60) + 'm ' + (sec % 60) + 's';
  return Math.floor(sec / 3600) + 'h ' + Math.floor((sec % 3600) / 60) + 'm';
}

// Uptime in the units people use for it: "3 h 12 m", "5 d 4 h".
function fmtUptime(sec) {
  sec = Math.max(0, Math.round(sec));
  const d = Math.floor(sec / 86400), hh = Math.floor((sec % 86400) / 3600), mm = Math.floor((sec % 3600) / 60);
  if (d > 0) return d + ' d ' + hh + ' h';
  if (hh > 0) return hh + ' h ' + mm + ' m';
  return mm + ' m';
}

// "12 s ago", "3 min ago", "2 h ago"
function fmtAgo(iso) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return s + ' s ago';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  return Math.floor(s / 86400) + ' d ago';
}

const dfLong = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const dfDay = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
const fmtWhen = (iso) => dfLong.format(new Date(iso));

// The home folder is written as "~" the way the Finder's path bar does.
function tilde(p) {
  if (!p) return '';
  const home = state.home;
  if (home && (p === home || p.startsWith(home + '/'))) return '~' + p.slice(home.length);
  return p;
}
// Long paths are cut at the front (the end is what tells folders apart).
// The mark keeps punctuation such as a leading "/" where it belongs.
const tailPath = (p) => '‎' + p;

// Present only inside the desktop app (see desktop/preload.js). In a plain
// browser everything below that uses it is simply skipped.
const native = window.gcareNative || null;
if (native) document.body.classList.add('native');

// Preferences live in the engine (see /api/settings), so they survive
// restarts in the desktop app, whose window address changes every launch.
const store = {
  data: {},
  queue: Promise.resolve(),
  async load() {
    try { this.data = await api('/api/settings'); } catch { /* start with defaults */ }
  },
  get(key, fallback) { return this.data[key] ?? fallback; },
  set(key, value) {
    this.data[key] = value;
    const patch = { [key]: JSON.parse(JSON.stringify(value)) };
    this.queue = this.queue.then(() => api('/api/settings', patch)).then((saved) => { this.data = saved; }).catch(() => {}); // saved in order
  },
  // patch sends only the fields given and resolves with the saved settings
  // (or rejects with the validation message).
  patch(fields) {
    const p = this.queue.then(() => api('/api/settings', fields)).then((saved) => { this.data = saved; return saved; });
    this.queue = p.catch(() => {});
    return p;
  },
};

// ── server calls ────────────────────────────────────────────────────────

function block(msg) { $('blocker-msg').textContent = msg; $('blocker').hidden = false; }
function unblock() { $('blocker').hidden = true; }

async function api(path, body) {
  const opt = body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  };
  let res;
  try {
    res = await fetch(path, opt);
  } catch (e) {
    block('Lost the connection to G-Care. Check that the app is running — this screen comes back by itself when it reconnects.');
    throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    block(data.error || 'Session expired.');
    throw new Error('unauthorized');
  }
  unblock();
  if (!res.ok) throw new Error(data.error || 'Something went wrong (' + res.status + ')');
  return data;
}

// ── state ───────────────────────────────────────────────────────────────

const state = {
  screen: 'dashboard',
  status: null,     // last /api/status
  modules: [],      // /api/modules
  home: '',         // the home folder (from the scan snapshot)
  scan: null,       // scan snapshot, or null when idle
  apply: null,      // apply snapshot, or null when idle
  sel: new Set(),   // selected item ids of the current scan
  seenScan: '',     // the scan id the selection was made for
  history: [],
};
const FINISHED = ['done', 'failed', 'cancelled'];
const modById = (id) => state.modules.find((m) => m.id === id);

// ── navigation ──────────────────────────────────────────────────────────

function showScreen(name) {
  state.screen = name;
  $('app').dataset.screen = name;
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== 'screen-' + name;
  for (const b of document.querySelectorAll('.nav')) {
    if (b.dataset.screen === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  document.title = name === 'dashboard' ? 'G-Care' : 'G-Care — ' + { clean: 'Clean', history: 'History', settings: 'Settings' }[name];
  if (name === 'history') loadHistory();
  if (name === 'settings') renderSettings();
  if (name === 'dashboard') pollStatus();
  window.scrollTo(0, 0);
}
for (const b of document.querySelectorAll('.nav')) b.addEventListener('click', () => showScreen(b.dataset.screen));

// ── status: dashboard and the status bar ────────────────────────────────

let statusTimer = 0;
async function pollStatus() {
  clearTimeout(statusTimer);
  if (document.visibilityState === 'visible') {
    try {
      state.status = await api('/api/status');
      renderStatus();
    } catch { /* shown by api() */ }
  }
  statusTimer = setTimeout(pollStatus, 5000);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pollStatus(); });

const levelIcon = (level) => level === 'bad' || level === 'warn' ? 'alert' : 'check';

function renderStatus() {
  const st = state.status;
  if (!st) return;
  const health = st.health || { level: 'ok', text: '' };
  const first = !st.disks || !st.disks.length;
  $('health').dataset.level = first ? 'wait' : health.level;
  $('health-icon').setAttribute('href', '#i-' + (first ? 'clock' : levelIcon(health.level)));
  $('health-text').textContent = health.text || (first ? 'Waiting for the first reading' : 'Everything looks fine');
  $('health-when').textContent = first ? '' : 'sampled ' + fmtAgo(st.at);

  $('fda-banner').hidden = st.fullDiskAccess !== 'missing';

  const alerts = st.alerts || [];
  $('alerts').hidden = !alerts.length;
  $('alerts').replaceChildren(...alerts.map((a) => h('li', { 'data-level': a.level }, icon('alert'), h('span', {}, a.text), h('span', { class: 'when' }, 'since ' + fmtWhen(a.since)))));

  const cards = [];
  for (const d of st.disks || []) {
    const card = h('div', { class: 'card', 'data-level': d.level },
      h('div', { class: 'card-head' }, icon('disk'), h('span', { class: 'card-name', title: d.path }, d.name), d.name === 'System' ? null : h('span', { class: 'card-kind' }, d.kind === 'system' ? 'System' : 'External'), icon(levelIcon(d.level), 'st ' + d.level)),
      h('div', { class: 'card-big' }, d.pct + '%', h('small', {}, 'used')),
      h('div', { class: 'bar' }, h('div', { class: 'fill' })),
      h('div', { class: 'card-sub' }, h('span', {}, h('b', {}, fmtBytes(d.used)), ' of ' + fmtBytes(d.total)), h('span', {}, fmtBytes(d.free) + ' free')));
    card.querySelector('.fill').style.width = Math.max(0, Math.min(100, d.pct)) + '%';
    cards.push(card);
  }
  if (first) {
    cards.push(h('div', { class: 'card' },
      h('div', { class: 'card-head' }, icon('disk'), h('span', { class: 'card-name' }, 'Disks')),
      h('div', { class: 'card-big' }, '—'),
      h('div', { class: 'bar wait' }, h('div', { class: 'fill' })),
      h('div', { class: 'card-sub' }, 'Waiting for the first reading')));
  }
  const m = st.memory || {};
  const pLevel = m.pressure === 'critical' ? 'bad' : m.pressure === 'warn' ? 'warn' : 'ok';
  const pText = m.pressure === 'critical' ? 'Pressure critical' : m.pressure === 'warn' ? 'Pressure raised' : 'Pressure normal';
  const mem = h('div', { class: 'card', 'data-level': pLevel },
    h('div', { class: 'card-head' }, icon('memory'), h('span', { class: 'card-name' }, 'Memory'), icon(levelIcon(pLevel), 'st ' + pLevel)),
    h('div', { class: 'card-big' }, first ? '—' : m.pct + '%', h('small', {}, 'used')),
    h('div', { class: 'bar' + (first ? ' wait' : '') }, h('div', { class: 'fill' })),
    h('div', { class: 'card-sub' }, first ? 'Waiting for the first reading' : [h('span', {}, h('b', {}, fmtBytes(m.used)), ' of ' + fmtBytes(m.total)), h('span', {}, pText)]));
  if (!first) mem.querySelector('.fill').style.width = Math.max(0, Math.min(100, m.pct)) + '%';
  cards.push(mem);
  const c = st.cpu || {};
  const cpu = h('div', { class: 'card' },
    h('div', { class: 'card-head' }, icon('cpu'), h('span', { class: 'card-name' }, 'CPU load'), h('span', { class: 'card-kind' }, '1 min')),
    h('div', { class: 'card-big' }, first ? '—' : c.pct + '%', h('small', {}, first ? '' : (c.load1 ?? 0).toFixed(2) + ' on ' + plural(c.cores, 'core'))),
    h('div', { class: 'bar' + (first ? ' wait' : '') }, h('div', { class: 'fill' })),
    h('div', { class: 'card-sub' }, first ? 'Waiting for the first reading' : [h('span', {}, '5 min ', h('b', {}, (c.load5 ?? 0).toFixed(2))), h('span', {}, '15 min ', h('b', {}, (c.load15 ?? 0).toFixed(2)))]));
  if (!first) cpu.querySelector('.fill').style.width = Math.max(0, Math.min(100, c.pct)) + '%';
  cards.push(cpu);
  cards.push(h('div', { class: 'card' },
    h('div', { class: 'card-head' }, icon('clock'), h('span', { class: 'card-name' }, 'Uptime')),
    h('div', { class: 'card-big' }, first ? '—' : fmtUptime(st.uptimeSec)),
    h('div', { class: 'card-sub' }, first ? 'Waiting for the first reading' : 'since ' + fmtWhen(new Date(Date.now() - st.uptimeSec * 1000).toISOString()))));
  const lc = st.lastClean;
  cards.push(h('div', { class: 'card' },
    h('div', { class: 'card-head' }, icon('broom'), h('span', { class: 'card-name' }, 'Last cleanup')),
    h('div', { class: 'card-big' }, lc ? fmtBytes(lc.bytes) : 'None yet', lc ? h('small', {}, plural(lc.items, 'item')) : null),
    h('div', { class: 'card-sub' }, lc ? [h('span', {}, fmtWhen(lc.at)), h('button', { class: 'link', type: 'button', onclick: () => showScreen('history') }, 'View')] : 'Nothing has been cleaned up on this Mac yet.')));
  $('dash-cards').replaceChildren(...cards);
  renderStatusBar();
}

// The status bar: what G-Care is doing on the left, the two figures that
// matter on the right.
function renderStatusBar() {
  const st = state.status;
  let left;
  if (state.apply && state.apply.status === 'applying') {
    const p = state.apply.progress || {};
    left = h('span', {}, 'Cleaning up · ', h('b', {}, num(p.done)), ' of ' + num(p.total));
  } else if (state.scan && state.scan.status === 'scanning') {
    const cur = state.scan.progress && state.scan.progress.current;
    left = h('span', {}, cur ? 'Scanning ' + tilde(cur) + '…' : 'Scanning…');
  } else if (!st) {
    left = h('span', {}, 'Connecting…');
  } else if (!st.disks || !st.disks.length) {
    left = h('span', {}, 'Watching · waiting for the first reading');
  } else {
    left = h('span', {}, 'Watching · sampled ' + fmtAgo(st.at));
  }
  $('st-left').replaceChildren(left);
  if (st && st.disks && st.disks.length) {
    const worst = Math.max(...st.disks.map((d) => d.pct));
    $('st-right').replaceChildren(h('span', {}, 'Disk ', h('b', {}, worst + '%'), ' · Memory ', h('b', {}, (st.memory || {}).pct + '%')));
  } else {
    $('st-right').textContent = '';
  }
}
setInterval(renderStatusBar, 1000); // "sampled 12 s ago" keeps counting

// ── modules (the left column of Clean) ──────────────────────────────────

async function loadModules() {
  try { state.modules = (await api('/api/modules')).modules; } catch { state.modules = []; }
  renderModules();
}

function moduleResult(id) {
  return state.scan && FINISHED.includes(state.scan.status) ? (state.scan.modules || []).find((m) => m.id === id) : null;
}

function renderModules() {
  const on = store.get('modulesOn', {});
  const busy = scanRunning() || applyRunning();
  $('module-list').replaceChildren(...state.modules.map((m) => {
    const r = moduleResult(m.id);
    const checked = on[m.id] ?? m.defaultOn;
    const sw = h('label', { class: 'switch', title: checked ? 'Included in the next scan' : 'Not scanned' },
      h('input', { type: 'checkbox', checked, disabled: busy, 'aria-label': 'Scan ' + m.name, onchange: (e) => {
        store.set('modulesOn', { ...store.get('modulesOn', {}), [m.id]: e.target.checked });
        renderModules();
      } }), h('span'));
    const size = r ? h('span', { class: 'm-size' + (r.bytes ? '' : ' empty') }, r.bytes ? fmtBytes(r.bytes) : 'nothing') : null;
    const li = h('li', { class: 'mod' + (checked ? '' : ' off'), 'data-module': m.id }, sw,
      h('div', { class: 'm-name' }, h('span', {}, m.name), m.permanent ? h('span', { class: 'm-perm', title: 'Deleted permanently (see Settings)' }, icon('alert'), 'permanent') : null, size),
      h('div', { class: 'm-desc' }, m.description));
    if (m.id === 'trash') {
      const emptyBtn = h('button', { class: 'btn small', type: 'button', disabled: applyRunning() || (r && !r.bytes), onclick: () => askEmptyTrash(r ? r.bytes : null) }, 'Empty Trash');
      li.append(h('div', { class: 'm-extra' }, h('span', {}, r ? (r.bytes ? fmtBytes(r.bytes) + ' in the Trash' : 'The Trash is empty') : 'Size known after a scan'), emptyBtn));
    } else if (r && r.denied) {
      li.append(h('div', { class: 'm-extra' }, icon('lock'), h('span', {}, plural(r.denied, 'folder') + ' could not be read')));
    }
    return li;
  }));
}

// ── scan ────────────────────────────────────────────────────────────────

const scanRunning = () => !!state.scan && state.scan.status === 'scanning';
const applyRunning = () => !!state.apply && state.apply.status === 'applying';

let jobTimer = 0;
function scheduleJobs(ms) {
  clearTimeout(jobTimer);
  jobTimer = setTimeout(pollJobs, ms);
}

// pollJobs follows the scan and the cleanup while either is running (every
// 400 ms, like the other GRAY ZONE apps), and once on start-up so a reload
// in the middle of a run shows it again.
async function pollJobs() {
  clearTimeout(jobTimer);
  let scan, apply;
  try {
    [scan, apply] = await Promise.all([api('/api/scan'), api('/api/clean')]);
  } catch {
    scheduleJobs(1500);
    return;
  }
  applySnapshots(scan, apply);
  if (scanRunning() || applyRunning()) scheduleJobs(400);
}

function applySnapshots(scan, apply) {
  const prevScan = state.scan, prevApply = state.apply;
  state.scan = scan && scan.status !== 'idle' ? scan : null;
  state.apply = apply && apply.status !== 'idle' ? apply : null;
  if (state.scan && state.scan.home) state.home = state.scan.home;
  // A new finished scan: start from the safe items.
  if (state.scan && FINISHED.includes(state.scan.status) && state.seenScan !== state.scan.id) {
    state.seenScan = state.scan.id;
    state.sel = new Set(safeIds());
    $('sel-safe').checked = true;
  }
  const scanChanged = JSON.stringify(prevScan && [prevScan.status, prevScan.id]) !== JSON.stringify(state.scan && [state.scan.status, state.scan.id]);
  const applyChanged = JSON.stringify(prevApply && [prevApply.status, prevApply.id]) !== JSON.stringify(state.apply && [state.apply.status, state.apply.id]);
  renderClean(scanChanged || applyChanged);
  if (applyChanged && state.apply && FINISHED.includes(state.apply.status)) { pollStatus(); state.history = []; } // "Last cleanup" and the history moved
  if (scanChanged || applyChanged) renderModules();
}

// Every item that can be ticked: the Trash is handled by its own button.
function allItems() {
  const out = [];
  for (const m of (state.scan && state.scan.modules) || []) if (m.id !== 'trash') for (const it of m.items || []) out.push(it);
  return out;
}
const safeIds = () => allItems().filter((it) => it.safe).map((it) => it.id);

async function startScan() {
  if (scanRunning() || applyRunning()) { showScreen('clean'); return; }
  showScreen('clean');
  $('scan-err').hidden = true;
  const on = store.get('modulesOn', {});
  const ids = state.modules.filter((m) => on[m.id] ?? m.defaultOn).map((m) => m.id);
  if (state.apply && FINISHED.includes(state.apply.status)) api('/api/clean/dismiss', { id: state.apply.id }).catch(() => {});
  try {
    const snap = await api('/api/scan', { modules: ids });
    state.apply = null;
    applySnapshots(snap, { status: 'idle' });
    scheduleJobs(400);
  } catch (e) {
    $('scan-err').textContent = e.message;
    $('scan-err').hidden = false;
    renderClean(true);
  }
}

async function cancelScan() {
  $('btn-scan-cancel').disabled = true;
  try { await api('/api/scan/cancel', {}); } catch { /* shown by api() */ }
}

async function dismissScan() {
  if (state.scan && FINISHED.includes(state.scan.status)) {
    try { await api('/api/scan/dismiss', { id: state.scan.id }); } catch { /* shown by api() */ }
  }
  state.scan = null;
}

// ── the Clean screen ────────────────────────────────────────────────────

function renderClean(full) {
  const scan = state.scan, apply = state.apply;
  const mode = apply && apply.status === 'applying' ? 'applying'
    : apply && FINISHED.includes(apply.status) ? 'applied'
    : scan && scan.status === 'scanning' ? 'scanning'
    : scan && scan.status === 'done' ? 'results'
    : 'idle';
  $('clean-idle').hidden = mode !== 'idle';
  $('scan-run').hidden = mode !== 'scanning';
  $('scan-results').hidden = mode !== 'results';
  $('apply-run').hidden = mode !== 'applying';
  $('apply-done').hidden = mode !== 'applied';
  $('denied-banner').hidden = !(scan && FINISHED.includes(scan.status) && scan.denied && mode !== 'applying');
  $('btn-scan').disabled = applyRunning();
  $('btn-scan-now').disabled = scanRunning() || applyRunning();
  $('btn-dash-scan').disabled = scanRunning() || applyRunning();
  $('btn-scan-cancel').disabled = !scanRunning();

  if (mode === 'idle' && scan && scan.status === 'failed' && full) {
    $('scan-err').textContent = scan.error || 'The scan failed.';
    $('scan-err').hidden = false;
  }
  if (mode === 'scanning') {
    const p = scan.progress || {};
    $('scan-phase').textContent = 'Scanning…';
    $('scan-stats').textContent = plural(p.items, 'item') + ' · ' + fmtBytes(p.bytes) + ' · module ' + Math.min(p.modulesDone + 1, p.modulesTotal) + ' of ' + p.modulesTotal;
    $('scan-track').classList.toggle('busy', !p.modulesDone); // nothing to measure against yet
    $('scan-fill').style.width = (p.modulesTotal ? Math.round(p.modulesDone / p.modulesTotal * 100) : 0) + '%';
    $('scan-file').textContent = p.current ? tailPath(tilde(p.current)) : '';
    $('scan-file').title = p.current || '';
  }
  if (mode === 'results' && full) renderResults();
  if (mode === 'results') renderSelection();
  if (mode === 'applying') renderApply();
  if (mode === 'applied' && full) renderApplied();
  const n = mode === 'results' ? allItems().length : 0;
  $('nav-clean-badge').hidden = !n;
  $('nav-clean-badge').textContent = n ? num(n) : '';
  renderStatusBar();
}

function renderResults() {
  const scan = state.scan;
  const items = allItems();
  const total = items.reduce((n, it) => n + it.bytes, 0);
  $('results-title').textContent = items.length ? fmtBytes(total) + ' can go' : 'Nothing to clean up';
  $('results-sub').textContent = items.length
    ? plural(items.length, 'item') + ' · ' + plural((scan.modules || []).filter((m) => m.id !== 'trash' && m.items && m.items.length).length, 'module') + ' · ' + fmtWhen(scan.endedAt || scan.startedAt)
    : 'The modules switched on found nothing to remove. Scanned ' + fmtWhen(scan.endedAt || scan.startedAt) + '.';
  $('results-err').hidden = true;
  const tables = [];
  for (const m of scan.modules || []) {
    if (m.id === 'trash') continue;
    const its = m.items || [];
    const head = h('header', {});
    const all = h('input', { type: 'checkbox', 'aria-label': 'Select all in ' + m.name, disabled: !its.length, onchange: (e) => {
      for (const it of its) if (e.target.checked) state.sel.add(it.id); else state.sel.delete(it.id);
      renderSelection();
    } });
    head.append(all, h('strong', {}, m.name), h('span', { class: 'count' }, plural(its.length, 'item')));
    if (m.denied) head.append(h('span', { class: 'denied' }, icon('lock'), plural(m.denied, 'folder') + ' not readable'));
    head.append(h('span', { class: 'size' }, fmtBytes(m.bytes)));
    const box = h('div', { class: 'rtable', 'data-module': m.id }, head);
    if (its.length) {
      const tbody = h('tbody', {});
      for (const it of its) {
        const cb = h('input', { type: 'checkbox', 'aria-label': 'Select ' + it.name, 'data-id': it.id, onchange: (e) => {
          if (e.target.checked) state.sel.add(it.id); else state.sel.delete(it.id);
          renderSelection();
        } });
        tbody.append(h('tr', { 'data-id': it.id },
          h('td', { class: 'c-check' }, cb),
          h('td', { class: 'c-name' },
            h('div', { class: 'nm' }, icon(it.kind === 'dir' ? 'folder' : 'file'), h('span', { title: it.name }, it.name), it.note ? h('span', { class: 'note', title: it.note }, shortNote(it.note)) : null, it.safe ? null : h('span', { class: 'note', title: 'Changed in the last day: an app may still be using it' }, 'recent')),
            h('div', { class: 'pth', title: it.path }, tailPath(tilde(it.path)))),
          h('td', { class: 'c-size' }, fmtBytes(it.bytes)),
          h('td', { class: 'c-mod' }, dfDay.format(new Date(it.modified)))));
      }
      box.append(h('table', {}, h('colgroup', {}, h('col', { class: 'c-check' }), h('col', { class: 'c-name' }), h('col', { class: 'c-size' }), h('col', { class: 'c-mod' })), tbody));
    } else {
      box.append(h('p', { class: 'none' }, m.denied ? 'Nothing readable was found.' : 'Nothing found.'));
    }
    if (m.errors && m.errors.length) box.append(h('p', { class: 'errs', title: m.errors.join('\n') }, plural(m.errors.length, 'problem') + ' while reading: ' + m.errors[0]));
    tables.push(box);
  }
  $('result-tables').replaceChildren(...tables);
  $('results-foot').hidden = !items.length;
}

// The engine's notes are sentences; the badge shows the gist and the
// tooltip the whole note.
function shortNote(note) {
  if (/^Contents only/i.test(note)) return 'contents only';
  if (/^Emptied, not moved/i.test(note)) return 'emptied';
  return note.length > 24 ? note.slice(0, 22) + '…' : note;
}

// renderSelection updates the ticks, the totals and the button label from
// state.sel without rebuilding the tables.
function renderSelection() {
  const items = allItems();
  const byId = new Map(items.map((it) => [it.id, it]));
  for (const id of [...state.sel]) if (!byId.has(id)) state.sel.delete(id);
  for (const cb of document.querySelectorAll('#result-tables td.c-check input')) {
    const on = state.sel.has(cb.dataset.id);
    cb.checked = on;
    cb.closest('tr').classList.toggle('off', !on);
  }
  for (const box of document.querySelectorAll('#result-tables .rtable')) {
    const cbs = [...box.querySelectorAll('td.c-check input')];
    const on = cbs.filter((c) => c.checked).length;
    const all = box.querySelector('header input');
    all.checked = cbs.length > 0 && on === cbs.length;
    all.indeterminate = on > 0 && on < cbs.length;
  }
  const safe = safeIds();
  $('sel-safe').checked = safe.length > 0 && state.sel.size === safe.length && safe.every((id) => state.sel.has(id));
  const sel = [...state.sel].map((id) => byId.get(id));
  const bytes = sel.reduce((n, it) => n + it.bytes, 0);
  $('results-count').replaceChildren(sel.length ? h('span', {}, h('b', {}, plural(sel.length, 'item')), ' selected · ', h('b', {}, fmtBytes(bytes))) : 'Nothing selected');
  const perm = sel.length > 0 && sel.every((it) => (modById(it.module) || {}).permanent);
  $('apply-label').textContent = perm ? 'Delete ' + plural(sel.length, 'item') + ' permanently' : 'Move to Trash';
  $('apply-warn').hidden = !perm;
  $('btn-apply').disabled = !sel.length || applyRunning();
  $('btn-apply').classList.toggle('primary', true);
}

$('sel-safe').addEventListener('change', (e) => {
  state.sel = new Set(e.target.checked ? safeIds() : []);
  renderSelection();
});

// ── applying: confirm, progress, result ─────────────────────────────────

function selectedItems() {
  const byId = new Map(allItems().map((it) => [it.id, it]));
  return [...state.sel].map((id) => byId.get(id)).filter(Boolean);
}

function askApply() {
  const sel = selectedItems();
  if (!sel.length) return;
  const byMod = new Map();
  for (const it of sel) {
    const e = byMod.get(it.module) || { n: 0, bytes: 0 };
    e.n++; e.bytes += it.bytes;
    byMod.set(it.module, e);
  }
  const bytes = sel.reduce((n, it) => n + it.bytes, 0);
  const permMods = [...byMod.keys()].filter((id) => (modById(id) || {}).permanent);
  const allPerm = permMods.length === byMod.size;
  $('cf-title').textContent = allPerm ? 'Delete ' + plural(sel.length, 'item') + ' permanently?' : 'Move ' + plural(sel.length, 'item') + ' to the Trash?';
  $('cf-sum').textContent = fmtBytes(bytes) + ' in ' + plural(sel.length, 'item');
  $('cf-list').replaceChildren(...state.modules.filter((m) => byMod.has(m.id)).map((m) => {
    const e = byMod.get(m.id);
    return h('li', {}, h('span', {}, h('b', {}, m.name), ' · ' + plural(e.n, 'item'), m.permanent ? [' · ', h('span', { class: 'perm' }, icon('alert'), 'deleted permanently')] : null), h('span', {}, fmtBytes(e.bytes)));
  }));
  const note = $('cf-note');
  note.classList.toggle('warn', allPerm);
  note.textContent = allPerm
    ? 'They are deleted at once and cannot be put back.'
    : permMods.length ? 'Items from ' + permMods.map((id) => (modById(id) || {}).name).join(', ') + ' are deleted permanently. The rest go to the Trash, where you can put them back.'
    : 'Items go to the Trash. You can put them back.';
  const go = $('cf-go');
  go.replaceChildren(...[allPerm ? icon('alert', 'warn-ico') : null, allPerm ? 'Delete Permanently' : 'Move to Trash'].filter(Boolean));
  go.disabled = false;
  $('confirm-dlg').showModal();
}

async function startApply() {
  const ids = [...state.sel];
  $('cf-go').disabled = true;
  try {
    const snap = await api('/api/clean', { scanId: state.scan.id, items: ids });
    $('confirm-dlg').close();
    applySnapshots(state.scan, snap);
    scheduleJobs(400);
  } catch (e) {
    $('confirm-dlg').close();
    $('results-err').textContent = e.message;
    $('results-err').hidden = false;
    if (/no longer current|not finished/i.test(e.message)) pollJobs();
  }
}

function renderApply() {
  const a = state.apply, p = a.progress || {};
  const perm = (a.results || []).some((r) => r.action === 'deleted') || selectedItems().every((it) => (modById(it.module) || {}).permanent);
  $('apply-phase').textContent = perm ? 'Deleting…' : 'Moving to the Trash…';
  $('apply-stats').textContent = num(p.done) + ' of ' + plural(p.total, 'item') + ' · ' + fmtBytes(p.bytes);
  const pct = p.total ? Math.round(p.done / p.total * 100) : 0;
  $('apply-pct').textContent = pct + '%';
  $('apply-fill').style.width = pct + '%';
  $('apply-file').textContent = a.current ? tailPath(tilde(a.current)) : '';
  $('apply-file').title = a.current || '';
}

function renderApplied() {
  const a = state.apply, s = a.summary || {};
  const ok = (s.trashed || 0) + (s.deleted || 0);
  const tone = a.status === 'cancelled' ? 'warn' : s.failed ? (ok ? 'warn' : 'bad') : 'ok';
  $('apply-done').dataset.tone = tone;
  $('res-icon').setAttribute('href', '#i-' + (tone === 'ok' ? 'check' : a.status === 'cancelled' ? 'stop' : 'alert'));
  let title;
  if (a.status === 'cancelled') title = 'Cleanup stopped';
  else if (!ok) title = 'Nothing could be removed';
  else if (s.deleted && !s.trashed) title = 'Deleted ' + plural(ok, 'item');
  else if (s.trashed && !s.deleted) title = 'Moved ' + plural(ok, 'item') + ' to the Trash';
  else title = 'Cleaned up ' + plural(ok, 'item');
  $('res-title').textContent = title;
  $('res-sub').textContent = (s.failed ? plural(s.failed, 'item') + ' could not be removed · ' : '') + fmtBytes(s.bytes) + ' freed' + (s.trashed ? ' once the Trash is emptied' : '') + ' · ' + fmtWhen(a.endedAt || a.startedAt);
  $('res-facts').replaceChildren(
    h('div', {}, h('dt', {}, 'Moved to Trash'), h('dd', {}, num(s.trashed))),
    h('div', {}, h('dt', {}, 'Deleted'), h('dd', {}, num(s.deleted))),
    h('div', {}, h('dt', {}, 'Failed'), h('dd', {}, num(s.failed))),
    h('div', {}, h('dt', {}, 'Freed'), h('dd', {}, fmtBytes(s.bytes))));
  const fails = (a.results || []).filter((r) => r.action === 'failed');
  $('res-errors-wrap').hidden = !fails.length;
  $('res-errors-title').textContent = plural(fails.length, 'item') + ' could not be removed';
  $('res-errors').replaceChildren(...fails.map((r) => h('li', {},
    h('div', { class: 'etext' }, h('div', { class: 'where', title: r.path }, tilde(r.path)), h('div', { class: 'why' }, r.error || 'Unknown error')),
    h('button', { class: 'btn small', type: 'button', onclick: (e) => reveal(r.path, e.target) }, 'Reveal'))));
}

async function reveal(path, btn) {
  if (btn) btn.disabled = true;
  try { await api('/api/reveal', { path }); } catch (e) { if (btn) btn.title = e.message; }
  if (btn) setTimeout(() => { btn.disabled = false; }, 800);
}

async function finishApplied() {
  const a = state.apply;
  if (a) { try { await api('/api/clean/dismiss', { id: a.id }); } catch { /* shown by api() */ } }
  state.apply = null;
  await dismissScan();
  renderClean(true);
  renderModules();
}

$('btn-scan').addEventListener('click', startScan);
$('btn-rescan').addEventListener('click', startScan);
$('btn-res-rescan').addEventListener('click', async () => { await finishApplied(); startScan(); });
$('btn-res-done').addEventListener('click', finishApplied);
$('btn-scan-cancel').addEventListener('click', cancelScan);
$('btn-apply').addEventListener('click', askApply);
$('cf-go').addEventListener('click', startApply);
$('btn-dash-scan').addEventListener('click', startScan);
$('btn-scan-now').addEventListener('click', startScan);
for (const id of ['fda-open', 'denied-open']) $(id).addEventListener('click', () => native && native.openPrivacySettings());

// ── emptying the Trash ──────────────────────────────────────────────────

function askEmptyTrash(bytes) {
  $('td-sum').textContent = bytes == null ? 'Everything in the Trash is deleted.' : bytes ? fmtBytes(bytes) + ' in the Trash' : 'The Trash is empty.';
  $('td-err').hidden = true;
  $('td-go').disabled = false;
  $('trash-dlg').showModal();
}

$('td-go').addEventListener('click', async () => {
  $('td-go').disabled = true;
  try {
    const r = await api('/api/trash/empty', {});
    $('trash-dlg').close();
    if (state.scan && FINISHED.includes(state.scan.status)) { // the Trash row shows the new size
      const t = (state.scan.modules || []).find((m) => m.id === 'trash');
      if (t) { t.bytes = 0; t.items = []; }
    }
    renderModules();
    pollStatus();
    state.history = [];
    if (native && native.notify) native.notify('G-Care', 'Emptied the Trash · ' + fmtBytes(r.bytes));
  } catch (e) {
    $('td-err').textContent = e.message;
    $('td-err').hidden = false;
    $('td-go').disabled = false;
  }
});

// ── history ─────────────────────────────────────────────────────────────

async function loadHistory() {
  const list = $('hist-list');
  let ops;
  try { ops = (await api('/api/history')).operations || []; } catch { return; }
  state.history = ops;
  if (!ops.length) {
    list.replaceChildren(h('li', { class: 'empty' }, 'No history yet. Finished cleanups appear here.'));
    return;
  }
  list.replaceChildren(...ops.map((op) => {
    const tone = op.failed ? (op.trashed + op.deleted ? 'warn' : 'bad') : 'ok';
    const ico = icon(op.kind === 'empty-trash' ? 'trash' : tone === 'ok' ? 'check' : 'alert', tone);
    let what;
    if (op.kind === 'empty-trash') what = 'Emptied the Trash · ' + fmtBytes(op.bytes);
    else {
      const parts = [];
      if (op.trashed) parts.push(fmtBytes(op.bytes) + ' to Trash');
      if (op.deleted) parts.push(plural(op.deleted, 'item') + ' deleted permanently');
      what = 'Cleaned ' + plural((op.modules || []).length, 'module') + ' · ' + (parts.length ? parts.join(' · ') : 'nothing removed');
    }
    const mods = (op.modules || []).map((id) => (modById(id) || { name: id }).name).join(', ');
    let detail = plural(op.items, 'item') + ' · ' + fmtBytes(op.bytes);
    if (op.failed) detail = plural(op.failed, 'item') + ' failed · ' + detail;
    if (mods) detail += ' · ' + mods;
    const li = h('li', {});
    const row = h('button', { class: 'h-row', type: 'button', 'aria-expanded': 'false', onclick: () => {
      const open = li.classList.toggle('open');
      row.setAttribute('aria-expanded', String(open));
      body.hidden = !open;
    } }, ico, h('span', { class: 'what', title: what }, what), h('span', { class: 'when' }, fmtWhen(op.at)), icon('chev', 'chev'), h('span', { class: 'detail' }, detail));
    const body = h('div', { class: 'h-body' }, h('ul', {}, ...(op.details || []).map((d) => h('li', { class: d.action },
      icon(d.action === 'failed' ? 'alert' : d.action === 'deleted' ? 'x' : 'check', d.action === 'failed' ? 'bad' : ''),
      h('span', { class: 'd-path', title: d.path }, tailPath(tilde(d.path))),
      h('span', { class: 'd-size' }, fmtBytes(d.bytes)),
      d.action === 'failed' ? h('button', { class: 'btn small', type: 'button', onclick: (e) => reveal(d.path, e.target) }, 'Reveal') : null,
      d.error ? h('span', { class: 'd-err' }, d.error) : null))));
    if (!(op.details || []).length) body.firstChild.append(h('li', {}, h('span', { class: 'd-path' }, 'No details were kept.')));
    body.hidden = true;
    li.append(row, body);
    return li;
  }));
}

// ── settings ────────────────────────────────────────────────────────────

function fillSelect(sel, values, label) {
  sel.replaceChildren(...values.map((v) => h('option', { value: String(v) }, label(v))));
}
fillSelect($('set-diskWarn'), [50, 55, 60, 65, 70, 75, 80, 85, 90, 95], (v) => v + '% used');
fillSelect($('set-diskBad'), [55, 60, 65, 70, 75, 80, 85, 90, 95, 99], (v) => v + '% used');

const SETTING_SELECTS = ['diskWarn', 'diskBad', 'sampleSec', 'installerDays', 'menuBar'];

function renderSettings() {
  const d = store.data;
  for (const key of SETTING_SELECTS) {
    const sel = $('set-' + key);
    const v = String(d[key] ?? '');
    if (![...sel.options].some((o) => o.value === v) && v !== '') sel.append(h('option', { value: v }, key === 'sampleSec' ? v + ' seconds' : key === 'installerDays' ? v + ' days' : v + '% used'));
    sel.value = v;
  }
  $('set-memoryAlerts').checked = d.memoryAlerts !== false;
  const perm = d.permanent || {};
  $('perm-list').replaceChildren(...state.modules.filter((m) => m.permanentAllowed).map((m) => h('div', { class: 'row sub' },
    h('div', { class: 'row-text' }, h('span', { class: 'row-label' }, m.name), h('span', { class: 'row-why' }, m.description)),
    h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: !!perm[m.id], 'aria-label': 'Delete ' + m.name + ' permanently', onchange: (e) => saveSetting({ permanent: { [m.id]: e.target.checked } }) }), h('span')))));
  $('version-line').textContent = 'G-Care ' + ((state.status || {}).version || '');
  if (native) {
    native.getLoginItem().then((on) => { $('set-login').checked = !!on; }).catch(() => {});
    // The automatic check is a preference of the desktop shell. Older shells
    // only offer it in the app menu; then the switch makes way for a note.
    const hasAuto = typeof native.getAutoUpdate === 'function' && typeof native.setAutoUpdate === 'function';
    $('auto-update-switch').hidden = !hasAuto;
    if (hasAuto) {
      native.getAutoUpdate().then((on) => {
        if (on === null) { // updates are disabled in this build: nothing to switch
          $('auto-update-switch').hidden = true;
          $('auto-update-why').textContent = 'Updates are not available in this build.';
        } else $('set-autoUpdate').checked = !!on;
      }).catch(() => {});
    } else $('auto-update-why').textContent = 'Switched on or off in the G-Care menu: Check for Updates Automatically.';
  }
}

async function saveSetting(fields) {
  $('settings-err').hidden = true;
  try {
    await store.patch(fields);
    if ('permanent' in fields) { await loadModules(); }
  } catch (e) {
    $('settings-err').textContent = e.message;
    $('settings-err').hidden = false;
  }
  renderSettings(); // show what was really saved
  if ('diskWarn' in fields || 'diskBad' in fields) pollStatus();
}

for (const key of SETTING_SELECTS) {
  $('set-' + key).addEventListener('change', (e) => saveSetting({ [key]: key === 'menuBar' ? e.target.value : Number(e.target.value) }));
}
$('set-memoryAlerts').addEventListener('change', (e) => saveSetting({ memoryAlerts: e.target.checked }));
$('set-login').addEventListener('change', (e) => native && native.setLoginItem(e.target.checked));
$('set-autoUpdate').addEventListener('change', (e) => native && native.setAutoUpdate && native.setAutoUpdate(e.target.checked));
$('btn-check-update').addEventListener('click', () => checkNow());

// ── dialogs: close buttons, click outside ───────────────────────────────

for (const dlg of document.querySelectorAll('dialog')) {
  for (const b of dlg.querySelectorAll('[data-close]')) b.addEventListener('click', () => dlg.close());
  let pressedOutside = false;
  dlg.addEventListener('mousedown', (e) => { pressedOutside = e.target === dlg; });
  dlg.addEventListener('click', (e) => { if (e.target === dlg && pressedOutside) dlg.close(); });
}

// ── updates (desktop app only) ─────────────────────────────────────────

const updates = { state: null };

function renderUpdate(st) {
  updates.state = st;
  const pill = $('update-pill');
  if (st.status === 'ready') {
    pill.hidden = false;
    pill.classList.remove('loading');
    $('update-pill-text').textContent = 'Update ' + st.version + ' ready';
    pill.setAttribute('aria-label', 'Update ' + st.version + ' ready'); pill.title = 'Update ' + st.version + ' ready';
  } else if (st.status === 'available') { // found, not downloaded: automatic updates are switched off
    pill.hidden = false;
    pill.classList.remove('loading');
    $('update-pill-text').textContent = 'Update ' + st.version + ' available';
    pill.setAttribute('aria-label', $('update-pill-text').textContent); pill.title = 'Click to download it';
  } else if (st.status === 'downloading') {
    pill.hidden = false;
    pill.classList.add('loading');
    $('update-pill-text').textContent = 'Downloading ' + st.version + (st.progress ? ' · ' + Math.floor(st.progress * 100) + '%' : '');
    pill.setAttribute('aria-label', $('update-pill-text').textContent); pill.title = $('update-pill-text').textContent;
  } else {
    pill.hidden = true;
  }
  if ($('update-dlg').open && UPD.mode === 'update') renderUpdateDialog();
  else if ($('update-dlg').open && UPD.mode === 'checking' && ['downloading', 'ready', 'available'].includes(st.status)) openUpdateDialog('update');
  maybeShowUpdate();
}

// The update window. It opens by itself once for each new version (when
// nothing else is going on), and whenever the top-bar button or the menu's
// "Check for Updates…" is used.
const UPD = { mode: 'update', message: '' }; // mode: update | checking | uptodate | error

function renderUpdateDialog() {
  const st = updates.state || {};
  const busy = applyRunning();
  const show = (id, on) => { $(id).hidden = !on; };
  const btn = $('up-install'), later = $('up-later');
  show('up-progress', false);
  show('up-dot', true);
  $('up-notes').textContent = '';
  $('up-versions').textContent = '';
  $('up-sub').textContent = '';
  $('up-sub').title = '';
  later.hidden = false; later.textContent = 'Later';
  btn.hidden = false; btn.disabled = false; btn.title = '';
  if (UPD.mode === 'checking') {
    show('up-dot', false);
    $('up-title').textContent = 'Checking for updates…';
    btn.hidden = true; later.textContent = 'Close';
    $('up-hint').textContent = '';
    return;
  }
  if (UPD.mode === 'uptodate') {
    show('up-dot', false);
    $('up-title').textContent = 'G-Care is up to date';
    $('up-sub').textContent = 'Version ' + (st.current || '') + ' is the latest.';
    later.hidden = true; btn.textContent = 'OK';
    $('up-hint').textContent = '';
    return;
  }
  if (UPD.mode === 'error') {
    show('up-dot', false);
    $('up-title').textContent = 'Could not check for updates';
    // in plain words; the technical reason is kept for whoever needs it
    const why = String(UPD.message || '');
    $('up-sub').textContent = /net::|ENOTFOUND|ECONN|ETIMEDOUT|timed? ?out|abort|fetch failed/i.test(why) || !why
      ? 'The update server could not be reached. Check the internet connection, then Try Again.'
      : why;
    $('up-sub').title = why;
    later.textContent = 'Close'; btn.textContent = 'Try Again';
    $('up-hint').textContent = '';
    return;
  }
  $('up-title').textContent = 'A new version is available';
  $('up-versions').textContent = (st.current || '') + ' → ' + (st.version || '');
  $('up-notes').textContent = st.notes || '';
  if (st.status === 'available') { // automatic updates are off: download when asked
    btn.textContent = 'Download';
    $('up-hint').textContent = 'Automatic updates are off, so it has not been downloaded yet.';
  } else if (st.status === 'downloading') {
    show('up-progress', true);
    const p = Math.floor((st.progress || 0) * 100);
    $('up-fill').style.width = p + '%';
    $('up-pct').textContent = p + '%';
    btn.textContent = 'Restart to Update'; btn.disabled = true;
    $('up-hint').textContent = 'Downloading and checking the update…';
  } else {
    btn.textContent = 'Restart to Update';
    btn.disabled = busy;
    btn.title = busy ? 'Wait until the cleanup has finished' : '';
    $('up-hint').textContent = busy ? 'A cleanup is running — it will be installed after you quit G-Care.' : 'Choose Later and it installs when you quit G-Care.';
  }
}

function openUpdateDialog(mode = 'update') {
  UPD.mode = mode;
  $('up-err').hidden = true;
  renderUpdateDialog();
  if (!$('update-dlg').open) $('update-dlg').showModal();
}

// A new version opens the window by itself, once per version, but never
// over a cleanup in progress or another window.
let storeReady = false;
function maybeShowUpdate() {
  const st = updates.state;
  if (!native || !storeReady || !st || !st.version || !['downloading', 'ready', 'available'].includes(st.status)) return;
  if (store.get('updateShown', '') === st.version) return;
  if (applyRunning() || document.querySelector('dialog[open]')) return;
  store.set('updateShown', st.version);
  openUpdateDialog('update');
}

async function checkNow() { // the menu's "Check for Updates…", Settings' Check Now and Try Again
  if (!native || !native.checkUpdate) return;
  openUpdateDialog('checking');
  let r;
  try { r = await native.checkUpdate(); } catch (e) { r = { status: 'error', message: e.message }; }
  if (!$('update-dlg').open) return; // closed meanwhile
  if (r.status === 'uptodate') openUpdateDialog('uptodate');
  else if (r.status === 'error' || r.status === 'unavailable') { UPD.message = r.message; openUpdateDialog('error'); }
  else openUpdateDialog('update');
}

if (native && native.getUpdate) {
  $('update-pill').addEventListener('click', () => openUpdateDialog('update'));
  $('up-install').addEventListener('click', async () => {
    if (UPD.mode === 'uptodate') { $('update-dlg').close(); return; }
    if (UPD.mode === 'error') { checkNow(); return; }
    const st = updates.state || {};
    if (st.status === 'available') { native.checkUpdate(); return; } // download it now; the window follows the progress
    $('up-install').disabled = true;
    const r = await native.installUpdate();
    if (r.status !== 'installing') {
      $('up-err').textContent = r.message || 'The update could not be installed.';
      $('up-err').hidden = false;
      renderUpdateDialog();
    } else {
      $('up-install').textContent = 'Restarting…';
    }
  });
  native.onUpdate(renderUpdate);
  native.getUpdate().then(renderUpdate);
  if (native.onCheckRequest) native.onCheckRequest(checkNow);
  // when a window closes, or a cleanup ends, a waiting update may be shown
  for (const dlg of document.querySelectorAll('dialog')) dlg.addEventListener('close', () => setTimeout(maybeShowUpdate, 300));
}

// ── start-up ────────────────────────────────────────────────────────────

(async function init() {
  await store.load();
  storeReady = true;
  await loadModules();
  await pollJobs();     // a scan or cleanup already running (page reload) is picked up again
  await pollStatus();
  renderClean(true);
  renderSettings();
  if (native && native.onScanNow) native.onScanNow(() => startScan()); // the menu bar's "Scan Now"
  maybeShowUpdate();
})();
