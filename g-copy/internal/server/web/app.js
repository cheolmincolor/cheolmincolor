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
// plural(3, 'file') → "3 files"; plural(2, 'copy', 'copies') → "2 copies"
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

// The remaining time, rounded so it does not pretend to be exact, and the
// estimated clock time of the finish (which only moves when the estimate
// really changes; see the engine's estimator).
function fmtLeft(job) {
  if (!job.finishAt || !(job.eta > 0)) return 'estimating time left…';
  const m = Math.round(job.eta / 60);
  const left = job.eta < 50 ? 'less than a minute' : m < 60 ? 'about ' + m + ' min' : 'about ' + Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  const end = new Date(job.finishAt);
  return left + ' left · done around ' + String(end.getHours()).padStart(2, '0') + ':' + String(end.getMinutes()).padStart(2, '0');
}

function fmtLeftParts(job) {
  if (!job.finishAt || !(job.eta > 0)) return ['Estimating…', ''];
  const m = Math.round(job.eta / 60);
  const left = job.eta < 50 ? 'Under a minute' : m < 60 ? 'About ' + m + ' min' : 'About ' + Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  const end = new Date(job.finishAt);
  return [left, 'done around ' + String(end.getHours()).padStart(2, '0') + ':' + String(end.getMinutes()).padStart(2, '0')];
}

function baseName(p) {
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : p;
}

// Long paths are cut at the front (the end is what tells folders apart).
// The mark keeps punctuation such as a leading "/" where it belongs.
const tailPath = (p) => '\u200E' + p;

function joinPath(a, b) {
  const sep = a.includes('\\') && !a.includes('/') ? '\\' : '/';
  return a.replace(/[\\/]+$/, '') + sep + b;
}

// Present only inside the desktop app (see desktop/preload.js). In a plain
// browser everything below that uses it is simply skipped.
const native = window.gcopyNative || null;
if (native) document.body.classList.add('native');
// Mac window without a title bar: room for the traffic lights, except in full
// screen, where the Mac hides them (style.css, "window chrome").
if (native && native.platform === 'darwin') document.documentElement.classList.add('mac-chrome');
if (native && native.onFullScreen) native.onFullScreen((on) => document.documentElement.toggleAttribute('data-fullscreen', on));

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
    const snapshot = JSON.parse(JSON.stringify(this.data));
    this.queue = this.queue.then(() => api('/api/settings', snapshot)).catch(() => {}); // saved in order
  },
};

// notify: a notification of the system (desktop app only).
const notify = (title, body) => { if (native) native.notify(T(title), T(body)); };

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
    block('Lost the connection to G-Copy. Check that the app is running — this screen comes back by itself when it reconnects.');
    throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    block(data.error || 'Session expired.');
    throw new Error('unauthorized');
  }
  unblock();
  if (!res.ok) { const err = new Error(data.error || 'Something went wrong (' + res.status + ')'); err.data = data; throw err; }
  return data;
}

// ── state ───────────────────────────────────────────────────────────────

const state = {
  queue: [],       // backups waiting for the running one (see /api/queue)
  detached: false, // the person left a running backup on its own to set up another
  volumes: [],     // last known disks, for icons
  mode: 'setup',   // setup | running | finished
  sources: [],     // { path, isVolume }
  dests: [],       // { path, isVolume, free, extraEl }
  job: null,
  tails: [],       // backups that no longer need their card, copying on behind the next one
};

const FINISHED = ['done', 'failed', 'cancelled'];
// A run whose sources hold no files at all (a card that did not mount
// properly, or the wrong folder): never shown as a success.
const emptyRun = (job) => job.status === 'done' && (job.sources || []).length > 0 && job.sources.every((x) => x.files === 0) && !job.filesCopied && !job.filesSkipped && !job.filesVerified;
// A destination that was only compared by size and date this time, so
// nothing on it was read back: "Up to date", not "Verified".
// A run that stopped before copying because a destination had no room: which ones.
const shortDests = (job) => job.status === 'failed' && !job.workDone ? (job.dests || []).filter((d) => d.free >= 0 && d.need > d.free) : [];
const onlyCompared = (s) => s.complete && !s.copied && !s.reverified && !s.datesFixed && !s.failed;
const isVolume = (p) => state.volumes.some((v) => v.path === p && v.kind !== 'home');
const item = (p) => ({ path: p, isVolume: isVolume(p) });

function setMode(mode) {
  state.mode = mode;
  $('app').dataset.mode = mode;
}

// "Also re-check…" as the person set it. While verification is off the box
// is shown empty and disabled; their choice comes back with verification.
let recheckWanted = false;
const wantRecheck = () => ($('opt-verify').checked ? $('opt-reverify').checked : recheckWanted);

function options() {
  return {
    sources: state.sources.map((s) => s.path),
    destinations: state.dests.map((d) => d.path),
    algo: 'xxh64',
    noVerify: !$('opt-verify').checked,
    subfolder: $('opt-subfolder').checked,
    reverify: $('opt-verify').checked && wantRecheck(),
    mirror: $('opt-mirror').checked,
    folder: dayFolder(),
    first: firstDest(),
  };
}

// ── the day folder ──────────────────────────────────────────────────────
//
// <destination>/<day folder>/<card>. The person moves on to the next day,
// never the clock: a night shoot stays in one folder after midnight.

const dayFolder = () => ($('opt-day').checked ? $('day-folder').value.trim() : '');
const today = () => fmtStamp(new Date().toISOString()).slice(0, 10);

// nextDay: Day03 → Day04, Film/2026-12-31 → Film/2027-01-01, Day → Day 2
function nextDay(folder) {
  const cut = folder.lastIndexOf('/') + 1;
  const head = folder.slice(0, cut), last = folder.slice(cut);
  const d = last.match(/(\d{4})(-?)(\d\d)\2(\d\d)(?!\d)/);
  if (d && !/\d/.test(last[d.index - 1] || '')) {
    const t = new Date(Number(d[1]), Number(d[3]) - 1, Number(d[4]));
    if (t.getMonth() === Number(d[3]) - 1 && t.getDate() === Number(d[4])) {
      t.setDate(t.getDate() + 1);
      const next = [t.getFullYear(), pad2(t.getMonth() + 1), pad2(t.getDate())].join(d[2]);
      return head + last.slice(0, d.index) + next + last.slice(d.index + d[0].length);
    }
  }
  const n = last.match(/^(.*?)(\d+)(\D*)$/);
  if (!n) return head + (last ? last + ' 2' : 'Day01');
  return head + n[1] + String(Number(n[2]) + 1).padStart(n[2].length, '0') + n[3];
}

function saveDay() {
  if (state.editing) return; // these are the queued backup's
  store.set('day', { on: $('opt-day').checked, folder: $('day-folder').value, at: today() });
}
function loadDay() {
  const d = store.get('day', {});
  $('opt-day').checked = !!d.on;
  $('day-folder').value = d.folder || 'Day01';
}
function renderDay() {
  const on = $('opt-day').checked;
  $('day-pick').hidden = !on;
  const at = store.get('day', {}).at;
  const old = on && !state.editing && at && at !== today();
  $('day-note').hidden = !old;
  if (old) $('day-note').textContent = ko() ? at + '에 정한 폴더입니다. 촬영일이 바뀌었으면 "다음 날로"를 누르세요.' : 'Set on ' + at + '. If the shooting day has changed, press Next Day.';
}

// ── one destination first ───────────────────────────────────────────────
//
// The card is copied to and verified on one destination; the others are then
// copied from there, so the card can come out (and the next one start) while
// a slow NAS is still being written.

const canFirst = () => state.dests.length > 1 && $('opt-verify').checked;
function firstDest() {
  if (!canFirst() || !$('opt-first').checked) return '';
  const want = $('first-dest').value;
  return state.dests.some((d) => d.path === want) ? want : '';
}
function renderFirst() {
  $('first-row').hidden = !canFirst();
  if (!canFirst()) return;
  const sel = $('first-dest');
  const local = state.dests.find((d) => d.network === false);
  const want = [state.firstWant, sel.value, store.get('first', {}).dest].find((p) => p && state.dests.some((d) => d.path === p)) || (local || state.dests[0]).path;
  sel.replaceChildren(...state.dests.map((d) => h('option', { value: d.path, class: 'names' }, baseName(d.path))));
  sel.value = want;
}
const saveFirst = () => { if (!state.editing) store.set('first', { on: $('opt-first').checked, dest: $('first-dest').value }); };

// where a run put a card, below its destination: "Day03/A001-2". Said only
// when it is not simply the card's name.
function realFolder(job) {
  const o = job.options, sub = o.subfolder || o.sources.length > 1;
  const deep = (o.folder ? o.folder.split('/').length : 0) + (sub ? 1 : 0);
  const names = new Set();
  let plain = true;
  for (const d of job.dests || []) {
    (d.folders || []).forEach((f, i) => {
      const at = deep ? f.split(/[\\/]+/).filter(Boolean).slice(-deep).join('/') : '';
      if (at && at !== baseName(o.sources[i] || '')) plain = false;
      if (at) names.add(at);
    });
  }
  return plain ? '' : [...names].join(', ');
}
const folderNote = (job) => { const f = realFolder(job); return f ? ' (' + f + ')' : ''; };

// ── can this card be formatted? ─────────────────────────────────────────
//
// The engine says on how many disks every file is, verified (card.go); the
// person says how many it takes. "Format" is only said of a whole card.

const copiesNeeded = () => Number($('opt-copies').value) || 2;

function cardVerdict(c) { // → { tone, title, text } or null
  if (!c || !c.files) return null;
  const need = copiesNeeded(), k = ko();
  const by = new Map(); // disk → what is best on it
  for (const x of c.copies || []) {
    const good = !x.sameDisk && !x.offline;
    const b = by.get(x.disk + (x.offline ? '\0off' : ''));
    if (!b || (good && x.verified > b.verified)) by.set(x.disk + (x.offline ? '\0off' : ''), x);
  }
  const all = [...by.values()].sort((a, b) => b.verified - a.verified);
  const usable = all.filter((x) => !x.sameDisk && !x.offline);
  const full = usable.filter((x) => x.verified === c.files), part = usable.filter((x) => x.verified < c.files);
  const names = (l) => l.slice(0, 3).map((x) => x.name).join(', ') + (l.length > 3 ? '…' : '');
  const safe = !c.unread && c.disks >= need;
  const text = [];
  if (full.length) text.push(k ? '파일 ' + num(c.files) + '개 모두 디스크 ' + c.disks + '개에 검증됨: ' + names(full) + '.' : 'All ' + plural(c.files, 'file') + ' verified on ' + plural(c.disks, 'disk') + ': ' + names(full) + '.');
  if (!safe) {
    if (c.unread) text.push(k ? '카드 일부를 읽지 못했습니다.' : 'Part of the card could not be read.');
    for (const x of part.slice(0, 3)) text.push(k ? x.name + '에는 ' + num(c.files) + '개 중 ' + num(x.verified) + '개만 있습니다.' : x.name + ' has ' + num(x.verified) + ' of ' + plural(c.files, 'file') + '.');
    if (c.disks < need) text.push(k ? '디스크 ' + (need - c.disks) + '개에 더 백업해야 합니다.' : plural(need - c.disks, 'more disk') + (need - c.disks === 1 ? ' is' : ' are') + ' needed.');
    if (all.some((x) => x.sameDisk)) text.push(k ? '카드와 같은 디스크에 있는 사본은 세지 않습니다.' : 'A copy on the card\'s own disk does not count.');
    const off = all.filter((x) => x.offline);
    if (off.length) text.push(k ? '연결되지 않아 확인하지 못한 곳: ' + names(off) + '.' : 'Not connected, so not counted: ' + names(off) + '.');
  }
  const title = c.whole
    ? (safe ? (k ? '포맷해도 됩니다' : 'Safe to format') : (k ? '아직 포맷하지 마세요' : 'Do not format yet'))
    : (safe ? (k ? '사본이 충분합니다' : 'Enough copies') : (k ? '사본이 더 필요합니다' : 'More copies needed'));
  return { tone: safe ? 'ok' : c.whole ? 'warn' : 'idle', title, text: text.join(' ') };
}
function cardLine(c, withName) {
  const v = cardVerdict(c);
  if (!v) return null;
  return h('div', { class: 'cardline', title: c.path }, tally(v.tone),
    h('p', {}, h('strong', {}, (withName ? c.name + ': ' : '') + v.title), h('span', {}, ' ' + v.text)));
}
const cardLines = (job) => { const l = job.cards || []; return l.map((c) => cardLine(c, l.length > 1)).filter(Boolean); };

// ── lanes ───────────────────────────────────────────────────────────────

// ── the zone wedge: 11 cells, filled 0 → X with the zone greys ───────────
// It replaces progress bars and rings. A cell being filled shows its share;
// failed work is hatched instead of grey. G-Copy is zone III.
const ZONE_GREYS = ['#000000', '#1B1B1B', '#303030', '#474747', '#5E5E5E', '#777777', '#919191', '#ABABAB', '#C6C6C6', '#E0E0E0', '#FFFFFF'];
const ZONE_NAMES = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
function wedgeEl(size, label) {
  const w = h('div', { class: 'wedge ' + size, role: 'progressbar', 'aria-label': label || 'Progress', 'aria-valuemin': '0', 'aria-valuemax': '100' });
  ZONE_GREYS.forEach((g, i) => { const c = h('span', { class: 'cell', 'data-i': String(i) }, h('i')); c.style.setProperty('--z', g); w.append(c); });
  return w;
}
function setWedge(w, frac, state) {
  if (!w) return;
  const f = Math.max(0, Math.min(1, Number(frac) || 0));
  const n = f * 11;
  w.dataset.state = state || '';
  w.setAttribute('aria-valuenow', String(Math.round(f * 100)));
  [...w.children].forEach((c, i) => {
    const part = Math.max(0, Math.min(1, n - i));
    c.classList.toggle('full', part >= 1);
    c.firstChild.style.width = (part >= 1 ? 100 : part * 100) + '%';
  });
}
// wedges written in the page as placeholders
for (const slot of document.querySelectorAll('[data-wedge]')) {
  const w = wedgeEl(slot.dataset.wedge, slot.dataset.label);
  w.id = slot.id;
  slot.replaceWith(w);
}
setWedge(document.getElementById('run-wedge'), 0, 'wait');

// A tally dot: 8px, the only colour on the screen. tone: now, ok, warn, bad, idle (hollow).
const tally = (tone) => h('span', { class: 'tally', 'data-tone': tone || 'idle', 'aria-hidden': 'true' });

// setRing(d, fraction 0..1, state, value): a row's wedge, dot and figure.
// state: cap (disk space, setting up), wait, run, ok, warn, bad
function setRing(d, frac, state, value) {
  if (!d.wedgeEl) return;
  setWedge(d.wedgeEl, frac, state === 'bad' ? 'fail' : state);
  if (d.dotEl) d.dotEl.dataset.tone = { run: 'now', ok: 'ok', warn: 'warn', bad: 'bad' }[state] || 'idle';
  if (d.metaEl && value != null) d.metaEl.textContent = ringText(value);
}

function card(item, kind, index) {
  const extra = h('div', { class: 'extra' });
  const cap = h('div', { class: 'cap', hidden: true });
  item.extraEl = extra;
  item.capEl = cap;
  item.metaEl = h('span', { class: 'meta' });
  item.wedgeEl = null; item.dotEl = null;
  let lead;
  if (kind === 'dst') {
    lead = item.dotEl = tally('idle');
    item.wedgeEl = wedgeEl('small', 'Progress on ' + baseName(item.path));
    const used = item.total > 0 ? 1 - item.free / item.total : 0;
    setRing(item, used, 'cap');
  } else {
    lead = h('span', { class: 'glyph', title: item.isVolume ? 'Disk' : 'Folder' }, icon(item.isVolume ? 'disk' : 'folder'));
  }
  return item.cardEl = h('li', { class: 'card ' + kind },
    lead,
    h('span', { class: 'who' },
      h('span', { class: 'name', title: item.path }, baseName(item.path)),
      h('span', { class: 'path', title: item.path }, tailPath(item.path))),
    item.wedgeEl,
    item.metaEl,
    h('span', { class: 'card-acts' },
      h('button', {
        class: 'iconbtn remove', type: 'button', 'aria-label': 'Remove ' + baseName(item.path),
        onclick: () => removeItem(kind, index),
      }, icon('x')),
      item.ejectEl = h('button', { // shown before the X (see style.css)
        class: 'iconbtn eject', type: 'button', hidden: true,
        onclick: () => ejectDisk(item.path),
      }, icon('eject'))),
    cap,
    extra,
  );
}

// removeItem takes a source or destination off the list. On a finished
// result it also puts the result away and goes back to setting up, keeping
// the other rows, so the next backup can start with one row fewer.
async function removeItem(kind, index) {
  if (state.mode === 'finished') {
    try { await api('/api/job/dismiss', { id: state.job && state.job.id }); } catch { return; }
    state.job = null;
    state.saved = null;
    forgetSources();
    state.sources = state.sources.map((x) => item(x.path));
    state.dests = state.dests.map((x) => item(x.path));
    (kind === 'src' ? state.sources : state.dests).splice(index, 1);
    saveDests();
    setMode('setup');
    document.title = T('G-Copy');
    renderSetup();
    refreshDests();
    return;
  }
  (kind === 'src' ? state.sources : state.dests).splice(index, 1);
  saveDests();
  renderSetup();
}

// ── ejecting a disk, so the next card can go in without the Finder ─────

// diskOf: the ejectable disk that holds path, or null.
function diskOf(path) {
  let best = null;
  for (const v of state.volumes) {
    if (!v.ejectable) continue;
    const root = v.path.replace(/\/+$/, '');
    if ((path === root || path.startsWith(root + '/')) && (!best || root.length > best.path.length)) best = v;
  }
  return best;
}

// Show the eject button on each card whose disk can be ejected.
function syncEject() {
  for (const it of [...state.sources, ...state.dests]) {
    if (!it.ejectEl) continue;
    const v = it.ejected ? null : diskOf(it.path);
    it.ejectEl.hidden = !v;
    if (v) { it.ejectEl.title = 'Eject ' + v.name; it.ejectEl.setAttribute('aria-label', 'Eject ' + v.name); }
  }
}

let volsAt = 0;
async function refreshVolumes(force) {
  if (!force && Date.now() - volsAt < 5000) return;
  volsAt = Date.now();
  try { state.volumes = (await api('/api/volumes')).volumes; } catch { return; }
  syncEject();
  noticeDisks();
}

// ── a card was just connected ─────────────────────────────────────────
//
// Twenty or thirty cards a day: when a new external disk shows up, offer it
// as the source in one click, or, while a backup runs, queue it to the same
// destinations.

let knownDisks = null; // paths of the external disks seen so far
let newDisk = null;    // the one offered in the banner

function noticeDisks() {
  const ext = (state.volumes || []).filter((v) => v.kind === 'external');
  if (knownDisks === null) { knownDisks = new Set(ext.map((v) => v.path)); return; }
  for (const p of [...knownDisks]) if (!ext.some((v) => v.path === p)) { knownDisks.delete(p); if (newDisk && newDisk.path === p) newDisk = null; }
  const inUse = (v) => [...state.sources, ...state.dests].some((x) => x.path === v.path || x.path.startsWith(v.path.replace(/\/+$/, '') + '/'));
  for (const v of ext) {
    if (knownDisks.has(v.path)) continue;
    knownDisks.add(v.path);
    if (!inUse(v)) newDisk = v; // a destination plugged back in is not a card
  }
  renderDiskBanner();
}

function renderDiskBanner() {
  const b = $('disk-banner');
  if (!newDisk || [...state.sources, ...state.dests].some((x) => x.path === newDisk.path)) { b.hidden = true; return; }
  const busy = state.mode === 'running' || state.mode === 'confirm';
  b.hidden = false;
  $('db-text').textContent = newDisk.name + (ko() ? ' 연결됨' : ' connected') + (newDisk.total > 0 ? ' · ' + fmtBytes(newDisk.total) : '');
  $('db-add').textContent = busy ? 'Add to Queue with the Same Destinations' : 'Add as Source';
  $('db-add').disabled = false;
}

$('db-close').addEventListener('click', () => { newDisk = null; $('disk-banner').hidden = true; });
$('db-add').addEventListener('click', async () => {
  const v = newDisk;
  if (!v) return;
  $('db-add').disabled = true;
  if ((state.mode === 'running' || state.mode === 'confirm') && state.job) {
    const opts = { ...state.job.options, sources: [v.path] };
    for (const k of ['label', 'queued', 'unattended', 'hintSpeed']) delete opts[k];
    try { state.queue = (await api('/api/queue', opts)).queue; } catch (e) { $('db-text').textContent = e.message; $('db-add').disabled = false; return; }
    newDisk = null;
    $('disk-banner').hidden = true;
    renderQueue();
    return;
  }
  if (state.mode === 'finished') { $('btn-new').click(); await new Promise((r) => setTimeout(r, 50)); }
  newDisk = null;
  $('disk-banner').hidden = true;
  await addPaths('src', [v.path]);
});

let ejecting = false;
// A card whose last backup is not complete is ejected only on a second
// press within a few seconds (the engine says why it is not safe).
let ejectArmed = null;
async function ejectDisk(path) { // → { ejected, path } once it is out, else null
  const v = diskOf(path);
  if (!v || ejecting) return null;
  const force = !!ejectArmed && ejectArmed.path === v.path;
  if (ejectArmed) { clearTimeout(ejectArmed.timer); ejectArmed = null; }
  let done = null;
  ejecting = true;
  for (const it of [...state.sources, ...state.dests]) if (it.ejectEl && diskOf(it.path) === v) it.ejectEl.disabled = true;
  showEject('wait', 'Ejecting ' + v.name + '…');
  try {
    const r = await api('/api/eject', { path, force });
    const gone = (it) => it.path === r.path || it.path.startsWith(r.path.replace(/\/+$/, '') + '/');
    if (state.mode === 'setup') { // its folders cannot be used any more
      const n = state.sources.length + state.dests.length;
      state.sources = state.sources.filter((it) => !gone(it));
      state.dests = state.dests.filter((it) => !gone(it));
      if (state.sources.length + state.dests.length !== n) { saveDests(); renderSetup(); }
    } else {
      for (const it of [...state.sources, ...state.dests]) {
        if (!gone(it)) continue;
        it.ejected = true;
        if (it.cardEl) it.cardEl.classList.add('ejected');
        if (it.cardEl) it.cardEl.querySelector('.path').textContent = 'Ejected';
      }
    }
    showEject(force ? 'warn' : 'ok', r.ejected + ' was ejected. ' + (force ? 'Its last backup is not complete — keep the card until it has been backed up.' : (r.backedUp ? r.backedUp + ' ' : '') + 'You can unplug it now.'));
    done = r;
  } catch (e) {
    if (e.data && e.data.notBackedUp) {
      ejectArmed = { path: v.path, timer: setTimeout(() => { ejectArmed = null; }, 8000) };
      showEject('bad', e.message + ' Press Eject again to eject it anyway.');
    } else showEject('bad', e.message || ('Could not eject ' + v.name + '.'));
  } finally {
    ejecting = false;
    await refreshVolumes(true);
    for (const it of [...state.sources, ...state.dests]) if (it.ejectEl) it.ejectEl.disabled = false;
  }
  return done;
}

function showEject(tone, text) {
  const b = $('eject-banner');
  b.dataset.tone = tone;
  $('eb-text').textContent = text;
  b.hidden = false;
  const pn = $('picker-eject'); // the picker covers the banner
  pn.dataset.tone = tone;
  pn.textContent = text;
  pn.hidden = !$('picker').open;
}

function saveDests() { store.set('dests', state.dests.map((d) => d.path)); }

function renderLanes() {
  $('src-list').replaceChildren(...state.sources.map((s, i) => card(s, 'src', i)));
  $('dst-list').replaceChildren(...state.dests.map((d, i) => card(d, 'dst', i)));
  syncEject();
  drawFlow();
}

// ── flow lines from each source to each destination ────────────────────

let flowState = []; // per destination: '', 'live', 'ok' or 'bad'

function drawFlow() {
  const svg = $('flow-lines');
  const stage = $('stage').getBoundingClientRect();
  const srcs = [...$('src-list').children], dsts = [...$('dst-list').children];
  if (!srcs.length || !dsts.length || getComputedStyle(svg).display === 'none') { svg.replaceChildren(); return; }
  const parts = [];
  const x1 = srcs[0].getBoundingClientRect().right - stage.left;
  const x2 = dsts[0].getBoundingClientRect().left - stage.left;
  const mid = (x1 + x2) / 2;
  // all sources meet at one point, then fan out to the destinations
  const ys = srcs.map((el) => { const r = el.getBoundingClientRect(); return r.top + Math.min(r.height / 2, 40) - stage.top; });
  const hubY = ys.reduce((a, b) => a + b, 0) / ys.length;
  for (const y of ys) parts.push(['M', x1, y, 'C', mid - 10, y, mid - 30, hubY, mid, hubY].join(' '));
  const out = dsts.map((el, i) => {
    const r = el.getBoundingClientRect();
    const y = r.top + Math.min(r.height / 2, 40) - stage.top;
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', ['M', mid, hubY, 'C', mid + 30, hubY, mid + 10, y, x2, y].join(' '));
    if (flowState[i]) p.setAttribute('class', flowState[i]);
    return p;
  });
  const live = flowState.some((x) => x === 'live');
  const allOk = flowState.length === dsts.length && flowState.every((x) => x === 'ok');
  const ins = parts.map((d) => {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    if (live || allOk) p.setAttribute('class', live ? 'live' : 'ok');
    return p;
  });
  const hub = document.createElementNS(SVG, 'circle');
  hub.setAttribute('cx', String(mid)); hub.setAttribute('cy', String(hubY)); hub.setAttribute('r', '3.5');
  svg.replaceChildren(...ins, ...out, hub);
}

new ResizeObserver(() => drawFlow()).observe($('stage'));

// The rings and lines follow the job.
function renderDestProgress(job) {
  const finished = FINISHED.includes(job.status);
  const unverified = !!job.options.noVerify;
  flowState = state.dests.map((d, i) => {
    const s = job.dests[i];
    if (!s) return '';
    if (d.cardEl) d.cardEl.classList.toggle('failed', finished && job.status === 'failed' && !s.complete && (!shortDests(job).length || shortDests(job).includes(s)));
    if (finished) {
      // copied but not verified: complete, yet never shown with the "verified" tick
      if (s.complete && (s.unverified > 0 || (unverified && s.copied > 0))) { setRing(d, 1, 'warn', 'Not verified'); return ''; }
      if (emptyRun(job)) { setRing(d, 0, 'warn', 'Nothing copied'); return ''; }
      if (onlyCompared(s)) { setRing(d, 1, 'idle', 'Up to date'); return ''; }
      if (s.complete) { setRing(d, 1, 'ok', unverified ? 'Done' : 'Verified'); return 'ok'; }
      if (job.status === 'cancelled') { setRing(d, s.workTotal ? s.workDone / s.workTotal : 0, 'warn', 'Cancelled'); return ''; }
      const short = shortDests(job);
      if (short.length) { // only the full one failed; the others were never started
        if (short.includes(s)) { setRing(d, 0, 'bad', 'Not enough space'); return 'bad'; }
        setRing(d, 0, 'idle', 'Not started'); return '';
      }
      setRing(d, s.workTotal ? s.workDone / s.workTotal : 0, 'bad', 'Failed');
      return 'bad';
    }
    if (job.status !== 'copying') { setRing(d, 0, 'wait', 'Waiting'); return ''; }
    if (job.paused && s.workTotal && s.workDone < s.workTotal) { setRing(d, s.workDone / s.workTotal, 'cap', 'Paused · ' + Math.floor((s.workDone / s.workTotal) * 100) + '%'); return ''; }
    if (!s.workTotal) { setRing(d, 1, s.unverified > 0 ? 'warn' : 'ok', s.unverified > 0 ? 'Not verified' : 'Up to date'); return s.unverified > 0 ? '' : 'ok'; } // nothing to copy here
    const f = s.workDone / s.workTotal;
    if (isFree(job) && f >= 1 && !s.failed && !s.stopped) { setRing(d, 1, 'ok', 'Verified'); return 'ok'; }
    setRing(d, f, s.stopped ? 'bad' : 'run', s.stopped ? 'Stopped' : Math.floor(f * 100) + '%');
    return s.stopped ? 'bad' : f >= 1 ? 'ok' : 'live';
  });
  drawFlow();
}

// The Start button's words: what pressing it does.
let startArmed = 0;
function startLabel() {
  if (state.editing) return 'Save Changes';
  const plain = $('opt-verify').checked;
  if (mustWait()) return plain ? 'Add to Queue' : 'Add to Queue Without Verify';
  return plain ? 'Start Backup' : 'Start Without Verify';
}

function disarmStart() { if (startArmed) { clearTimeout(startArmed); startArmed = 0; } }

function renderSetup() {
  flowState = []; // plain lines until something runs
  if ([...state.sources, ...state.dests].some((x) => x.ejected)) { // ejected after the last backup
    state.sources = state.sources.filter((x) => !x.ejected);
    state.dests = state.dests.filter((x) => !x.ejected);
    saveDests();
  }
  renderLanes();
  const need = sourceNeed();
  for (const s of state.sources) {
    const e = sizes.get(s.path);
    s.capEl.hidden = true;
    s.extraEl.replaceChildren();
    s.metaEl.textContent = !e || e.pending ? 'Checking size…' : e.failed ? '' : plural(e.files, 'file') + ' · ' + fmtBytes(e.bytes);
    const c = checkCard(s.path);
    if (c && c.copies.length) { const l = cardLine(c); if (l) s.extraEl.append(l); }
  }
  // Where the files will really go, on every destination row; and which
  // destinations came back from last time (yesterday's project folder?).
  const subf = $('opt-subfolder').checked || state.sources.length > 1;
  const names = state.sources.map((x) => baseName(x.path));
  const day = dayFolder().split('/').filter(Boolean).join('/');
  const dayAt = day ? '/' + day : '';
  for (const d of state.dests) {
    d.capEl.hidden = true;
    const where = baseName(d.path) + dayAt + (subf && names.length ? '/' + (names.length === 1 ? names[0] : '{' + names.join(', ') + '}') : '');
    const kids = [h('span', { class: 'goes', title: d.path + dayAt + (subf && names.length ? '/' + names.join(', ') : '') }, '→ ' + where + (names.length ? '' : (subf ? (ko() ? '/<원본 이름>' : '/<source name>') : ''))),
      d.fromLast ? h('span', { class: 'from-last', title: 'Chosen in an earlier session. Check that it is the right place for today.' }, 'from last time') : null].filter(Boolean);
    if (d.free == null) { d.metaEl.textContent = ''; d.extraEl.replaceChildren(...kids); continue; }
    d.metaEl.textContent = fmtBytes(d.free) + ' free' + (d.total > 0 ? ' of ' + fmtBytes(d.total) : '');
    setRing(d, d.total > 0 ? 1 - d.free / d.total : 0, 'cap');
    if (need.checking) kids.push(h('span', {}, 'Checking size…'));
    else if (need.known && need.bytes > d.free) kids.push(h('span', { class: 'space', title: 'The source holds ' + fmtBytes(need.bytes) + '. Files already on this destination are not copied again, so it may still fit.' }, icon('alert'), ko() ? '이 원본을 담기에 공간이 부족합니다' : 'Not enough space for this source'));
    d.extraEl.replaceChildren(...kids);
  }
  const verify = $('opt-verify').checked;
  $('verify-warn').hidden = verify;
  $('verify-warn-text').textContent = ko() ? '검증 없이 복사합니다. 사본을 원본과 비교하지 않습니다.' : 'Files will be copied without verification.';
  $('tagline').textContent = verify ? 'Copies only what is new, then verifies it' : 'Copies only what is new';
  const rv = $('opt-reverify');
  if (!verify && !rv.disabled) { recheckWanted = rv.checked; rv.checked = false; }
  if (verify && rv.disabled) rv.checked = recheckWanted;
  rv.disabled = !verify;
  $('reverify-why').hidden = verify;

  renderDay();
  renderFirst();

  const many = state.sources.length > 1;
  const sub = $('opt-subfolder');
  if (many) sub.checked = true;
  sub.disabled = many;

  const ready = state.sources.length > 0 && state.dests.length > 0;
  // While another backup runs, a new one waits its turn in the queue.
  if (!startArmed) $('btn-start').textContent = startLabel();
  const editing = state.editing && (state.queue || []).find((x) => x.id === state.editing);
  $('edit-note').hidden = !editing;
  $('edit-note').textContent = editing ? 'Editing queued backup ' + ((state.queue || []).indexOf(editing) + 1) + ' (' + editing.name + '). Change the folders or options, then Save Changes.' : '';
  $('btn-edit-cancel').hidden = !editing;
  $('btn-save-sched').hidden = !!editing;
  $('btn-start').disabled = !ready;
  $('btn-save-sched').disabled = !ready;
  $('start-err').hidden = true;

  let hint = '';
  if (!state.sources.length) hint = 'Add a source';
  else if (!state.dests.length) hint = 'Add a destination';
  else {
    const d = day ? joinPath(state.dests[0].path, day) : state.dests[0].path;
    const first = sub.checked ? joinPath(d, baseName(state.sources[0].path)) : d;
    const more = state.sources.length * state.dests.length - 1;
    hint = 'Copies to:  ' + first + (more > 0 ? '  and ' + more + ' more' : '');
  }
  $('hint').textContent = hint;
  $('mirror-hint').hidden = !$('opt-mirror').checked;
}

// ── how big the sources are, to warn about a destination that is too small ──

const sizes = new Map(); // source path → { bytes } | { pending } | { failed }
const cardChecks = new Map(); // source path → what is known of its backups, or null
const forgetSources = () => { sizes.clear(); cardChecks.clear(); };

function checkCard(path) {
  if (cardChecks.has(path)) return cardChecks.get(path);
  cardChecks.set(path, null);
  api('/api/card?path=' + encodeURIComponent(path)).then((c) => {
    if (!cardChecks.has(path)) return;
    cardChecks.set(path, c);
    if (state.mode === 'setup' && c.copies && c.copies.length) renderSetup();
  }, () => {});
  return null;
}

function sourceNeed() {
  let bytes = 0, checking = false, known = state.sources.length > 0;
  for (const s of state.sources) {
    let e = sizes.get(s.path);
    if (!e) {
      e = { pending: true };
      sizes.set(s.path, e);
      const path = s.path;
      api('/api/size?path=' + encodeURIComponent(path))
        .then((r) => sizes.set(path, { bytes: r.bytes, files: r.files }), () => sizes.set(path, { failed: true }))
        .then(() => { if (state.mode === 'setup') renderSetup(); });
    }
    if (e.pending) checking = true;
    else if (e.failed) known = false;
    else bytes += e.bytes;
  }
  return { bytes, checking, known: known && !checking };
}

// ── sizes, once the source has been read and compared ─────────────────

function capBar(parts) { // [class, bytes, key label]
  const total = parts.reduce((n, p) => n + Math.max(0, p[1]), 0) || 1;
  const bar = h('div', { class: 'capbar', role: 'img', 'aria-label': parts.map((p) => T(p[2]) + ' ' + fmtBytes(p[1])).join(', ') });
  for (const [cls, bytes] of parts) { const seg = h('i', { class: cls }); seg.style.width = (Math.max(0, bytes) / total) * 100 + '%'; if (bytes > 0) seg.style.minWidth = '3px'; bar.append(seg); } // a small share still shows
  const colour = { used: '#5E5E5E', copy: '#ABABAB', have: '#777777', free: '#303030', over: '#9A9A9A' };
  const key = h('div', { class: 'cap-key' }, ...parts.filter((p) => p[1] > 0).map((p) => { const k = h('span', {}, p[2]); k.style.setProperty('--k', colour[p[0]]); return k; }));
  return [bar, key];
}

function renderSizes(job) {
  const known = job.sources && job.sources.length > 0;
  state.sources.forEach((s, i) => {
    const st = known && job.sources[i];
    s.capEl.hidden = !st;
    if (!st) { if (s.extraEl) s.extraEl.replaceChildren(); return; }
    s.extraEl.replaceChildren();
    const have = st.bytes - st.copyBytes;
    s.capEl.replaceChildren(
      h('div', { class: 'cap-text' },
        h('span', {}, h('b', {}, plural(st.files, 'file') + ' · ' + fmtBytes(st.bytes)), ' in this source'),
        h('span', {}, st.copyFiles > 0 ? plural(st.copyFiles, 'file') + ' · ' + fmtBytes(st.copyBytes) + ' to copy' : 'nothing new to copy')),
      ...capBar([['copy', st.copyBytes, 'To copy'], ['have', have, 'Already on the destination']]),
    );
  });
  state.dests.forEach((d, i) => {
    const st = job.dests[i];
    const show = known && st && st.total > 0 && st.free >= 0;
    d.capEl.hidden = !show;
    if (!show) return;
    const used = Math.max(0, st.total - st.free);
    const after = st.free - st.need;
    const short = after < 0;
    d.capEl.replaceChildren(
      h('div', { class: 'cap-text' },
        h('span', {}, 'This backup ', h('b', {}, fmtBytes(st.need))),
        h('span', {}, 'Free before ', h('b', {}, fmtBytes(st.free))),
        short ? h('span', { class: 'short' }, icon('alert'), 'Short by ' + fmtBytes(-after))
          : h('span', {}, 'Free after ', h('b', {}, fmtBytes(after)))),
      ...capBar(short ? [['used', used, 'Used'], ['over', st.free, 'Not enough room for ' + fmtBytes(st.need)]]
        : [['used', used, 'Used'], ['copy', st.need, 'This backup'], ['free', after, 'Free after']]),
    );
  });
}

function destExtra(job, i) {
  const d = job.dests[i];
  const out = [];
  if (!d) return out;
  const finished = FINISHED.includes(job.status);
  if (job.status === 'scanning' || job.status === 'comparing') return [h('span', {}, 'Waiting')];
  if (job.status === 'confirming') {
    if (job.clash === 'pending') return [d.clash > 0 || d.others > 0 ? h('span', { class: 'warnc' }, 'May hold another card') : h('span', {}, 'No other card here')];
    return [d.toRemove > 0
      ? h('span', { class: 'warnc' }, plural(d.toRemove, 'file') + ' to clean up · ' + fmtBytes(d.toRemoveBytes))
      : h('span', {}, 'Nothing to clean up')];
  }
  const copiedText = job.options.noVerify ? ' copied, not verified' : ' copied & verified';
  if (d.complete && job.options.noVerify && d.copied > 0) {
    out.push(h('span', { class: 'unverified' }, plural(d.copied, 'file') + copiedText));
  } else if (d.complete && d.unverified > 0) {
    out.push(h('span', { class: 'unverified' }, d.copied > 0 ? plural(d.copied, 'file') + copiedText : 'Nothing new to copy'));
  } else if (d.complete) {
    out.push(d.copied > 0 || d.reverified > 0 || d.datesFixed > 0
      ? h('span', { class: 'ok' }, d.copied > 0 ? '✓ ' + plural(d.copied, 'file') + copiedText : d.reverified > 0 ? '✓ ' + plural(d.reverified, 'file') + ' re-checked' : '✓ Up to date')
      : h('span', {}, d.skipped > 0 ? 'Up to date · size and date match, not read again' : 'Nothing to copy'));
  } else {
    out.push(h('span', {}, plural(d.copied, 'file') + copiedText));
  }
  if (d.copied > 0 && d.reverified > 0) out.push(h('span', {}, num(d.reverified) + ' re-checked'));
  if (d.unverified > 0 && !(job.options.noVerify && d.unverified === d.copied)) out.push(h('span', { class: 'unverified' }, plural(d.unverified, 'file') + (d.unverified === 1 ? ' was' : ' were') + ' copied without verification'));
  if (d.skipped > 0) out.push(h('span', {}, num(d.skipped) + ' skipped'));
  if (d.replaced > 0) { // files of the same name were there: worth knowing, never silent
    const why = job.clash === 'replace' || job.clash === 'auto' ? ' (same name as another card) · ' : ' · ';
    out.push(h('span', { class: 'warnc' }, icon('alert'), plural(d.replaced, 'file') + ' replaced' + why + 'old ' + (d.replaced === 1 ? 'one' : 'ones') + ' kept in _G-Copy_Replaced'));
  }
  if (d.datesFixed > 0) out.push(h('span', {}, num(d.datesFixed) + ' dates fixed'));
  if (d.failed > 0) out.push(h('span', { class: 'bad' }, num(d.failed) + ' failed'));
  if (d.stopped) out.push(h('span', { class: 'bad' }, 'Stopped'));
  if (d.removed > 0) out.push(h('span', {}, num(d.removed) + ' cleaned up'));
  else if (job.mirror === 'approved' && d.toRemove > 0 && !finished) out.push(h('span', {}, num(d.toRemove) + ' to clean up'));
  if (finished) {
    out.push(h('button', { class: 'link', type: 'button', onclick: () => reveal(d) }, 'Show in Finder'));
    for (const r of d.reports) out.push(h('span', { class: 'report', title: r }, T('Report: ') + baseName(r)));
  }
  return out;
}

async function reveal(d) {
  for (const p of [d.folders[0], d.path]) {
    try { await api('/api/reveal', { path: p }); return; } catch { /* try the next one */ }
  }
}

// ── running ─────────────────────────────────────────────────────────────

function renderRun(job) {
  let phase, pct = '', file = '', notes = [];
  const sum = (k) => (job.sources || []).reduce((n, x) => n + (x[k] || 0), 0);
  const m = { copied: '—', speed: '—', left: '—', leftAt: '', files: '—' };

  if (job.status === 'scanning') {
    phase = 'Reading the source';
    m.files = num(job.scanFiles); m.copied = fmtBytes(job.scanBytes) + ' found';
  } else if (job.status === 'comparing') {
    phase = 'Comparing with the destinations';
    m.files = num(job.scanFiles); m.copied = fmtBytes(job.scanBytes) + ' found';
  } else {
    phase = job.options.noVerify ? 'Copying (not verifying)' : 'Copying and verifying';
    const p = Math.min(99, Math.floor(runShare(job) * 100));
    pct = p + '%';
    const rl = job.relay;
    if (rl && !rl.free) phase = 'Copying the card to ' + baseName(rl.first) + ' and verifying';
    else if (rl && rl.free) {
      const rest = job.dests.filter((d) => d.path !== rl.first).map((d) => baseName(d.path)).join(', ');
      phase = rl.waiting ? 'The card is free. Waiting for another backup to finish copying' : 'The card is free. Copying from ' + baseName(rl.first) + ' to ' + rest;
    }
    const toCopy = sum('copyBytes'), toFiles = sum('copyFiles');
    m.copied = fmtBytes(job.bytesCopied) + (toCopy > 0 ? ' / ' + fmtBytes(toCopy) : '');
    m.files = num(job.filesCopied) + (toFiles > 0 ? ' / ' + num(toFiles) : '');
    // By relay a file counts only when it is everywhere: show the part going on.
    const on = job.relay && job.dests.filter((d) => (d.path === job.relay.first) !== job.relay.free).sort((a, b) => a.copied - b.copied)[0];
    if (on) {
      m.copied = fmtBytes(on.workTotal > 0 ? on.need * Math.min(1, on.workDone / on.workTotal) : 0) + ' / ' + fmtBytes(on.need);
      m.files = num(on.copied) + (toFiles > 0 ? ' / ' + num(toFiles) : '');
    }
    m.speed = fmtBytes(job.speed) + '/s';
    [m.left, m.leftAt] = fmtLeftParts(job);
    if (rl && !rl.free) m.leftAt = m.leftAt.replace('done', 'free');
    if (job.filesSkipped) notes.push(num(job.filesSkipped) + ' skipped');
    if (job.filesVerified) notes.push(num(job.filesVerified) + ' re-checked');
    if (job.filesFailed) notes.push(num(job.filesFailed) + ' failed');
    if (job.current.length) file = (job.options.noVerify ? 'Copying ' : 'Copying and verifying ') + job.current[0] + (job.current.length > 1 ? '  and ' + (job.current.length - 1) + ' more' : '');
  }
  let stats = notes.join(' · ');
  if (job.paused) { phase = 'Paused'; stats = 'Paused — nothing is being read or written.' + (job.relay ? '' : ' ' + num(job.filesCopied) + ' copied so far.'); file = ''; m.speed = '—'; m.left = '—'; m.leftAt = ''; }
  setWedge($('run-wedge'), runShare(job), job.paused ? 'paused' : job.status !== 'copying' ? 'wait' : 'run');
  $('btn-pause').hidden = job.status !== 'copying';
  $('pause-text').textContent = job.paused ? 'Resume' : 'Pause';
  $('pause-icon').setAttribute('href', job.paused ? '#i-play' : '#i-pause');
  $('btn-pause').classList.toggle('primary', !!job.paused);
  $('btn-pause').classList.toggle('ghost', !job.paused);
  const order = ['scanning', 'comparing', 'copying', 'report'];
  const at = order.indexOf(job.status);
  for (const li of $('run-steps').children) {
    const k = order.indexOf(li.dataset.step);
    li.className = k < at ? 'done' : k === at ? 'now' : '';
  }
  $('step-copy').textContent = job.options.noVerify ? 'Copy' : 'Copy & verify';
  $('run-phase').textContent = phase;
  $('run-name').textContent = job.options.sources.map(baseName).join(', ');
  $('run-pct').textContent = pct || '—';
  $('m-copied').textContent = m.copied;
  $('m-speed').textContent = m.speed;
  $('m-left').textContent = m.left;
  $('m-left-at').textContent = m.leftAt;
  $('m-files').textContent = m.files;
  $('run-stats').textContent = stats;
  $('run-file').textContent = file;
  document.title = T((job.paused ? 'Paused — ' : pct ? pct + ' — ' : '') + 'G-Copy');
  // Dock / taskbar: a bar while copying, a pulsing one while still counting.
  // Paused: the Mac may sleep.
  if (native) native.setProgress(job.status === 'copying' && job.workTotal > 0 ? runShare(job) : 2, true, !!job.paused);
  $('m-left-lab').textContent = job.relay && !job.relay.free ? 'Until the card is free' : 'Time left';
  $('btn-add-job').title = isFree(job) ? 'Set up the next card. It starts at once: this backup goes on in the background.' : 'Set up another backup. It waits in the queue and starts when this one has finished.';
  $('free-card').replaceChildren(...(isFree(job) ? [freeLine(job)] : []));
}

// runShare: how far the part on screen is. By relay that is first the card,
// then (from 0 again) the copies made without it.
function runShare(job) {
  if (job.status !== 'copying' || !(job.workTotal > 0)) return 0;
  const r = job.relay;
  if (!r) return job.workDone / job.workTotal;
  if (!r.free) return r.workTotal > 0 ? Math.min(1, r.workDone / r.workTotal) : 0;
  const rest = job.workTotal - r.workTotal;
  return rest > 0 ? Math.max(0, Math.min(1, (job.workDone - r.workTotal) / rest)) : 1;
}

// freeLine: "A001 can come out", with a button that ejects it.
function freeWords(job) {
  const names = job.options.sources.map(baseName).join(', '), first = baseName(job.relay.first);
  return job.relay.short > 0
    ? { ok: false, title: 'Keep ' + names, text: plural(job.relay.short, 'file') + ' of ' + names + ' are not verified on ' + first + '. Keep the card.' }
    : { ok: true, title: names + ' can come out', text: 'Every file is verified on ' + first + '. Do not format it until this backup has finished.' };
}
function freeLine(job) {
  const w = freeWords(job);
  const disks = w.ok ? [...new Map(job.options.sources.map(diskOf).filter(Boolean).map((v) => [v.path, v])).values()] : [];
  return h('div', { class: 'cardline' }, tally(w.ok ? 'ok' : 'warn'),
    h('p', {}, h('strong', {}, w.title), ' ', h('span', {}, w.text)),
    ...disks.map((v) => h('button', { class: 'btn small', type: 'button', onclick: () => ejectDisk(v.path) }, 'Eject ' + v.name)));
}

// Said once per backup, wherever its screen is: the person is waiting to
// put the next card in.
const freeTold = new Set();
function noticeFree(jobs) {
  for (const job of jobs) {
    if (!job || !job.id || !isFree(job) || freeTold.has(job.id)) continue;
    freeTold.add(job.id);
    if (FINISHED.includes(job.status) || Date.parse(job.relay.freeAt) < pageOpened) continue;
    const w = freeWords(job);
    notify('G-Copy — ' + w.title, w.text);
    if (native && native.finished) native.finished(w.ok ? 'ok' : 'warn');
  }
}

// ── backups that go on without their card ──────────────────────────────

let tailArmed = null;
function renderTails() {
  const list = state.tails || [];
  $('tails-panel').hidden = !list.length;
  $('tails-list').replaceChildren(...list.map((j) => {
    const r = j.relay || {}, name = jobName(j);
    const to = j.dests.filter((d) => d.path !== r.first).map((d) => baseName(d.path)).join(', ');
    const armed = tailArmed === j.id;
    const w = freeWords(j);
    return h('li', { class: w.ok ? '' : 'failed' },
      h('span', { class: 'q-n' }, tally(w.ok ? 'now' : 'warn')),
      h('span', { class: 'q-name', title: j.options.sources.join('\n') }, name),
      h('span', { class: 'q-acts' }, h('button', { class: 'btn small' + (armed ? ' armed' : ''), type: 'button', 'aria-label': 'Cancel the copying of ' + name, onclick: () => cancelTail(j.id) }, armed ? 'Click Again to Cancel' : 'Cancel')),
      h('span', { class: 'q-scan' }, 'from ' + baseName(r.first || '') + ' to ' + to + ' · ' + (r.waiting ? 'waiting its turn' : Math.floor(runShare(j) * 100) + '%')),
      w.ok ? null : h('span', { class: 'q-err' }, w.text));
  }));
}
async function cancelTail(id) {
  if (tailArmed !== id) {
    tailArmed = id;
    renderTails();
    setTimeout(() => { if (tailArmed === id) { tailArmed = null; renderTails(); } }, 4000);
    return;
  }
  tailArmed = null;
  try { state.tails = (await api('/api/tail/' + encodeURIComponent(id) + '/cancel', {})).tails || []; } catch { return; }
  renderTails();
}

// ── finished ────────────────────────────────────────────────────────────

function fact(label, value, small, under) {
  return h('div', {}, h('dt', {}, label, under ? h('small', {}, under) : null), h('dd', {}, value, small ? ' ' : null, small ? h('small', {}, small) : null));
}

// verdict: the result of a finished backup in words (also used by the report).
function verdict(job) {
  const algo = job.options.algo === 'md5' ? 'MD5' : 'xxHash64';
  const unverified = !!job.options.noVerify;
  let tone = 'ok', ico = 'check', title, sub, retry = false;
  let key = '', nUnv = 0, kShort = [], kWhole = [];

  let verifyAgain = false;
  if (job.status === 'done') {
    if (emptyRun(job)) {
      tone = 'warn'; ico = 'alert';
      title = 'Nothing found in the source'; key = 'empty';
      sub = job.sources.map((x) => baseName(x.path)).join(', ') + (job.sources.length === 1 ? ' has' : ' have') + ' no files. Check that the card is mounted and that you chose the right folder.';
    } else if (job.filesCopied > 0 && unverified) {
      tone = 'warn'; ico = 'alert';
      title = 'Copied, not verified'; key = 'copiedUnverified';
      sub = plural(job.filesCopied, 'file') + (job.filesCopied === 1 ? ' was' : ' were') + ' copied. Verification was turned off, so the copies were not read back and compared with the source. To check them, turn verification on and run this backup again: it checks them by itself.';
    } else if (job.filesCopied > 0) {
      title = 'Backup complete'; key = 'complete';
      sub = 'All ' + plural(job.filesCopied, 'copied file') + ' were read back from the destination and match the source (' + algo + ').';
    } else if (job.filesVerified > 0) {
      title = 'Verification complete'; key = 'verified';
      sub = 'All ' + plural(job.filesVerified, 'file') + ' already on the destination were read back and match the source (' + algo + ').';
    } else if (job.dests.some((d) => d.unverified > 0)) {
      const n = Math.max(...job.dests.map((d) => d.unverified));
      tone = 'warn'; ico = 'alert';
      title = 'Up to date, but not verified'; key = 'upToDateUnverified'; nUnv = n;
      sub = 'Nothing needed copying. ' + plural(n, 'file') + ' on the destination ' + (n === 1 ? 'was' : 'were') + ' copied earlier without verification and ' + (n === 1 ? 'has' : 'have') + ' not been checked since. Turn verification on and run this backup again: it checks them by itself.';
    } else if (job.dests.some((d) => d.removed > 0)) {
      title = 'Sync complete'; key = 'sync';
      sub = 'Nothing needed copying; files no longer in the source were cleaned up on the destination.';
    } else {
      tone = 'idle';
      title = 'Already up to date'; key = 'upToDate';
      sub = 'Nothing to copy: ' + plural(job.filesSkipped, 'file') + ' are already on the destination with the same size and date. They were not read again this time — "Verify Again" reads every copy back and compares it with the source.';
      verifyAgain = !unverified;
    }
  } else if (job.status === 'cancelled') {
    tone = 'warn'; ico = 'stop'; retry = true;
    title = 'Cancelled'; key = 'cancelled';
    sub = plural(job.filesCopied, unverified ? 'copied file' : 'verified file') + ' stay on the destination. "Run Again" copies only the rest.';
  } else {
    tone = 'bad'; ico = 'alert'; retry = true;
    const short = job.dests.filter((d) => d.failed > 0 || d.stopped);
    const whole = job.dests.filter((d) => d.complete);
    const names = (list) => list.map((d) => baseName(d.path)).join(', ');
    if (job.message) {
      title = 'The backup could not run'; key = 'couldNotRun';
      sub = job.message;
    } else if (short.length && whole.length) {
      // say which destination is short, and which one is safe
      title = plural(Math.max(...short.map((d) => d.failed)), 'file') + ' could not be copied to ' + names(short); key = 'partly'; kShort = short; kWhole = whole;
      sub = names(whole) + ' has every file. Fix the problem below, then "Run Again" copies only the missing files.';
    } else if (job.filesFailed > 0) {
      title = plural(job.filesFailed, 'file') + ' could not be backed up'; key = 'failed';
      sub = 'Everything else was copied' + (unverified ? ' (not verified)' : ' and verified') + '. Fix the problem below, then "Run Again" copies only the failed files.';
    } else {
      title = plural(job.errorCount, 'problem') + ' to check'; key = 'problems';
      sub = (unverified ? 'The files were copied (not verified)' : 'The copied files are verified') + ', but the items below need a look.';
    }
  }

  if (lang === 'ko' && KO_VERDICT[key]) ({ title, sub } = KO_VERDICT[key]({ job, algo, unverified, n: nUnv, short: kShort, whole: kWhole, title, sub }));
  return { tone, ico, title, sub, retry, verifyAgain };
}

// ── 한국어: 판정과 경고 ──────────────────────────────────────────────────
//
// The verdicts, whose sentences depend on the figures. Everything else is
// looked up in ko.js.

const dn = (list) => list.map((d) => baseName(d.path)).join(', ');
const KO_VERDICT = {
  empty: ({ job }) => ({ title: '원본에서 파일을 찾지 못했습니다', sub: job.sources.map((x) => baseName(x.path)).join(', ') + '에 파일이 없습니다. 카드가 연결되어 있는지, 올바른 폴더를 골랐는지 확인하세요.' }),
  copiedUnverified: ({ job }) => ({ title: '복사됨 — 검증하지 않음', sub: num(job.filesCopied) + '개 파일을 복사했습니다. 검증이 꺼져 있어 사본을 다시 읽어 원본과 비교하지 않았습니다. 확인하려면 검증을 켜고 이 백업을 다시 실행하세요. 자동으로 검사합니다.' }),
  complete: ({ job, algo }) => ({ title: '백업 완료', sub: '복사한 ' + num(job.filesCopied) + '개 파일을 모두 대상에서 다시 읽었고, 원본과 일치합니다 (' + algo + ').' }),
  verified: ({ job, algo }) => ({ title: '검증 완료', sub: '대상에 있던 ' + num(job.filesVerified) + '개 파일을 모두 다시 읽었고, 원본과 일치합니다 (' + algo + ').' }),
  upToDateUnverified: ({ n }) => ({ title: '최신 상태 — 검증되지 않음', sub: '복사할 것이 없습니다. 대상의 ' + num(n) + '개 파일은 예전에 검증 없이 복사된 뒤 아직 검사하지 않았습니다. 검증을 켜고 다시 실행하면 자동으로 검사합니다.' }),
  sync: () => ({ title: '동기화 완료', sub: '복사할 것이 없었고, 원본에 없는 파일을 대상에서 정리했습니다.' }),
  upToDate: ({ job }) => ({ title: '이미 최신 상태', sub: '복사할 것이 없습니다. ' + num(job.filesSkipped) + '개 파일이 같은 크기·날짜로 대상에 이미 있습니다. 이번에는 다시 읽지 않았습니다 — "다시 검증"을 누르면 모든 사본을 다시 읽어 원본과 비교합니다.' }),
  cancelled: ({ job, unverified }) => ({ title: '취소됨', sub: (unverified ? '복사한' : '검증한') + ' 파일 ' + num(job.filesCopied) + '개는 대상에 남아 있습니다. "다시 실행"을 누르면 나머지만 복사합니다.' }),
  couldNotRun: ({ sub }) => ({ title: '백업을 실행하지 못했습니다', sub }),
  partly: ({ short, whole }) => ({ title: dn(short) + '에 파일 ' + num(Math.max(...short.map((d) => d.failed))) + '개를 복사하지 못했습니다', sub: dn(whole) + '에는 모든 파일이 있습니다. 아래 문제를 해결한 뒤 "다시 실행"을 누르면 빠진 파일만 복사합니다.' }),
  failed: ({ job, unverified }) => ({ title: '파일 ' + num(job.filesFailed) + '개를 백업하지 못했습니다', sub: '나머지는 모두 ' + (unverified ? '복사했습니다(검증하지 않음)' : '복사하고 검증했습니다') + '. 아래 문제를 해결한 뒤 "다시 실행"을 누르면 실패한 파일만 복사합니다.' }),
  problems: ({ job, unverified }) => ({ title: '확인할 문제 ' + num(job.errorCount) + '건', sub: (unverified ? '파일은 복사했지만(검증하지 않음)' : '복사한 파일은 검증했지만') + ', 아래 항목을 확인해야 합니다.' }),
};
// A destination's status next to its wedge.
const KO_RING = { Verified: '검증됨', Done: '완료', Failed: '실패', 'Not started': '시작 안 함', 'Not enough space': '공간 부족', 'Not verified': '검증 안 됨', 'Up to date': '최신', 'Nothing copied': '복사된 것 없음', Cancelled: '취소됨', Waiting: '대기' };
const ringText = (v) => (ko() && v != null ? (KO_RING[v] || v.replace(/^Paused · /, '일시정지 · ')) : v);

function renderResult(job) {
  const unverified = !!job.options.noVerify;
  const { tone, ico, title, sub, retry, verifyAgain } = verdict(job);
  $('result').dataset.tone = tone;
  $('res-icon').setAttribute('href', '#i-' + ico);
  $('res-title').textContent = title;
  $('res-sub').textContent = sub;
  $('btn-retry').hidden = !retry;
  $('btn-verify-again').hidden = !verifyAgain;
  // One destination is full and the others have room: copy to those now.
  const short = shortDests(job), rest = job.dests.filter((d) => !short.includes(d));
  $('btn-run-without').hidden = !(short.length && rest.length);
  if (short.length && rest.length) $('btn-run-without').textContent = 'Run Without ' + short.map((d) => baseName(d.path)).join(', ');
  // The bright button is the one the text recommends: after a failure or a
  // cancel that is "Run Again" ("New Backup" clears the source list).
  $('btn-retry').classList.toggle('primary', retry);
  $('btn-retry').classList.toggle('ghost', !retry);
  $('btn-new').classList.toggle('primary', !retry);
  $('btn-new').classList.toggle('ghost', retry);
  if (!$('btn-run-without').hidden) { // running again would stop at the same full disk
    $('btn-run-without').classList.replace('ghost', 'primary');
    $('btn-retry').classList.replace('primary', 'ghost');
  } else $('btn-run-without').classList.replace('primary', 'ghost');
  // A run that never started (not enough space, a missing folder) has no figures.
  if (job.status === 'failed' && job.message) $('result').dataset.norun = ''; else delete $('result').dataset.norun;

  const multi = job.dests.length > 1; // then a file can succeed in one place and fail in another
  const failedOn = job.dests.filter((d) => d.failed > 0 || d.stopped).map((d) => baseName(d.path)).join(', ');
  $('res-facts').replaceChildren(
    fact(unverified ? 'Copied, not verified' : 'Copied & verified', num(job.filesCopied), fmtBytes(job.bytesCopied), multi ? 'on every destination' : ''),
    job.filesVerified > 0
      ? fact('Re-checked', num(job.filesVerified), num(job.filesSkipped) + ' skipped')
      : fact('Skipped', num(job.filesSkipped), 'already up to date'),
    fact('Failed', num(job.filesFailed), '', multi && failedOn ? 'on ' + failedOn : ''),
    fact('Time', fmtDur(job.seconds), job.workDone > 0 ? 'avg ' + fmtBytes(job.speed) + '/s' : ''),
  );

  const notes = job.warnings.map((w) => h('li', { class: 'warn' }, w));
  const removed = job.dests.reduce((n, d) => n + d.removed, 0);
  const listed = job.dests.reduce((n, d) => n + d.toRemove, 0);
  if (job.mirror === 'approved' && removed > 0) notes.push(h('li', {}, 'Sync: ' + plural(removed, 'file') + ' no longer in the source were moved (not deleted) to each destination\'s _G-Copy_Removed folder.'));
  if (job.mirror === 'declined') notes.push(h('li', {}, 'Sync: ' + plural(listed, 'file') + ' no longer in the source were left where they are.'));
  if (job.options.label) notes.unshift(h('li', {}, (job.options.queued ? 'Started from the queue: ' : 'Scheduled run: ') + job.options.label));
  if (unverified && job.filesCopied > 0) notes.unshift(h('li', { class: 'warn' }, 'Verification was off: no checksum report (MHL) was written for the files copied in this run.'));
  if (job.datesFixed > 0) notes.push(h('li', {}, plural(job.datesFixed, 'file') + ' had the same size but a different date on the destination. Their content was read back and matches the source, so only the date was corrected — nothing was copied again.'));
  if (job.retried > 0) notes.push(h('li', {}, plural(job.retried, 'copy', 'copies') + ' needed a second try after a temporary problem (a read error or a checksum mismatch).' + (unverified ? '' : ' Every file listed as copied was verified on its final try.')));
  if (job.mirror === 'nothing') notes.push(h('li', {}, 'Sync: the destinations had nothing that is not in the source.'));
  const left = [];
  if (job.excluded > 0) left.push(plural(job.excluded, 'system file') + ' such as .DS_Store');
  if (job.special > 0) left.push(plural(job.special, 'link or special file'));
  if (left.length) notes.push(h('li', {}, 'Left out of the backup: ' + left.join(' and ') + '.'));
  $('res-notes').replaceChildren(...notes);
  $('res-cards').replaceChildren(...cardLines(job));

  const wrap = $('res-errors-wrap');
  wrap.hidden = job.errors.length === 0;
  $('res-errors-title').textContent = plural(job.errorCount, 'problem') +
    (job.errorCount > job.errors.length ? ' (first ' + job.errors.length + ' shown)' : '');
  // One cause, many files (a locked folder, a full disk): one line per cause
  // and destination, with its files folded, so other problems are not buried.
  const groups = new Map();
  for (const e of job.errors) {
    const k = e.message + '\0' + (e.dest || '');
    if (!groups.has(k)) groups.set(k, { message: e.message, dest: e.dest, paths: [] });
    groups.get(k).paths.push(e.path);
  }
  $('res-errors').replaceChildren(...[...groups.values()].map((g) => g.paths.length === 1
    ? h('li', {}, h('p', { class: 'why' }, g.message), h('p', { class: 'where' }, [g.paths[0], g.dest].filter(Boolean).join('  →  ')))
    : h('li', {},
      h('p', { class: 'why' }, g.message + ' — ' + plural(g.paths.length, 'file') + (g.dest ? ' on ' + baseName(g.dest) : '')),
      h('details', { class: 'where' }, h('summary', {}, 'Show files'), h('ul', {}, ...g.paths.map((p) => h('li', {}, p)))))));

  document.title = T((job.status === 'done' ? (emptyRun(job) ? 'Nothing found' : tone === 'warn' ? 'Not verified' : tone === 'idle' ? 'Up to date' : '✓ Done') : job.status === 'cancelled' ? 'Cancelled' : '⚠ Check needed') + ' — G-Copy');
  if (native) native.setProgress(-1, false);
  if (announce !== job.id) return;
  announce = null; // tell the user once, in case the window is in the background
  if (native) notify('G-Copy — ' + title, sub);
  soundFor([job]);
  setTimeout(() => openReport(job.id, true), 600); // the report, once the result is on screen
}

// ── job lifecycle ───────────────────────────────────────────────────────

let announce = null; // id of a job seen running in this window: its end is worth a notification

let pollTimer = 0;
function schedule(ms) {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, ms);
}

function applyJob(job) {
  if (job.status === 'idle') {
    state.job = null;
    if (native) native.setProgress(-1, false);
    if (state.mode !== 'setup') { setMode('setup'); renderSetup(); document.title = T('G-Copy'); }
    return;
  }
  const fresh = !state.job || state.job.id !== job.id || state.mode === 'setup';
  state.job = job;
  const finished = FINISHED.includes(job.status);
  if (fresh) {
    // also covers a page reload in the middle of a run
    state.sources = job.options.sources.map(item);
    state.dests = job.options.destinations.map(item);
    renderLanes();
  }
  setMode(finished ? 'finished' : job.status === 'confirming' ? 'confirm' : 'running');
  if (!finished) announce = job.id;
  renderSizes(job);
  state.dests.forEach((d, i) => d.extraEl && d.extraEl.replaceChildren(...destExtra(job, i)));
  renderDestProgress(job);
  if (finished) renderResult(job);
  else if (job.status === 'confirming') renderConfirm(job);
  else renderRun(job);
}

// ── sync: show what would be moved, and ask ─────────────────────────────

let confirmShown = null; // job id: the list is built once, so scrolling it is not reset

let confirmKind = 'sync'; // what the confirm panel asks: 'sync' or 'clash'

function renderConfirm(job) {
  if (job.clash === 'pending') return renderClash(job);
  if (confirmShown === job.id) return;
  confirmShown = job.id;
  confirmKind = 'sync';
  $('cf-move').textContent = 'Move and Continue';
  $('cf-keep').textContent = 'Back Up Only';
  $('cf-keep').hidden = false;
  $('cf-keep').classList.replace('primary', 'ghost'); $('cf-move').classList.replace('ghost', 'primary');
  const total = job.dests.reduce((n, d) => n + d.toRemove, 0);
  const bytes = job.dests.reduce((n, d) => n + d.toRemoveBytes, 0);
  $('cf-title').textContent = 'The destinations have ' + plural(total, 'file') + ' that are not in the source';
  $('cf-sub').textContent = '"Move and Continue" moves these files (' + fmtBytes(bytes) + ') to each destination\'s ' +
    '_G-Copy_Removed folder after the backup. Nothing is deleted, so you can get them back.';
  if (ko()) {
    $('cf-title').textContent = '대상에 원본에 없는 파일이 ' + num(total) + '개 있습니다';
    $('cf-sub').textContent = '"옮기고 계속"은 이 파일들(' + fmtBytes(bytes) + ')을 백업이 끝난 뒤 각 대상의 _G-Copy_Removed 폴더로 옮깁니다. 지우지 않으므로 되돌릴 수 있습니다.';
  }
  $('cf-dests').replaceChildren(...job.dests.map((d) => h('section', { class: 'cf-dest' },
    h('header', {}, h('strong', { title: d.path }, baseName(d.path)),
      h('span', {}, d.toRemove > 0 ? plural(d.toRemove, 'file') + ' · ' + fmtBytes(d.toRemoveBytes) : 'none')),
    d.toRemove > 0
      ? h('ul', {}, ...d.removeList.map((p) => h('li', {}, p)),
        d.toRemove > d.removeList.length ? h('li', { class: 'more' }, 'and ' + num(d.toRemove - d.removeList.length) + ' more') : null)
      : h('p', { class: 'none' }, 'Nothing to clean up on this destination.'),
  )));
  for (const b of ['cf-move', 'cf-keep', 'cf-cancel']) $(b).disabled = false;
  document.title = T('Check needed — G-Copy');
  if (native) {
    native.setProgress(-1, true);
    notify('G-Copy — Your decision is needed', 'Choose whether to clean up ' + plural(total, 'file') + ' that are no longer in the source.');
  }
}

// Another card with the same name: its folder on a destination already has
// files of these names and other content (clash), or only files that are not
// on this card (others). Copy into a new folder, or use the same one.
function renderClash(job) {
  if (confirmShown === 'clash:' + job.id) return;
  confirmShown = 'clash:' + job.id;
  confirmKind = 'clash';
  const total = job.dests.reduce((n, d) => n + d.clash, 0);
  const others = job.dests.reduce((n, d) => n + (d.others || 0), 0);
  const names = job.options.sources.map(baseName).join(', ');
  const to = [...new Set(job.dests.flatMap((d) => d.clashTo).map(baseName))];
  const apart = to.length ? '"Copy to ' + to.join(', ') + '" keeps the two cards apart. ' : '';
  const apartKo = to.length ? '"' + to.join(', ') + '에 복사"는 두 카드를 따로 보관합니다. ' : '';
  if (total > 0) {
    $('cf-title').textContent = 'This may be a different card: ' + plural(total, 'file') + ' with the same name ' + (total === 1 ? 'is' : 'are') + ' already there';
    $('cf-sub').textContent = 'The folder ' + names + ' on the destination has files with the same names as this source but other content — often another card with the same name. ' +
      apart + '"Replace" puts this card\'s files in their place; the old ones are moved to _G-Copy_Replaced, not deleted.';
  } else {
    $('cf-title').textContent = 'This may be a different card: the folder already holds ' + plural(others, 'other file');
    $('cf-sub').textContent = 'The folder ' + names + ' on the destination has files that are not in this source, and hardly any that are — often another card with the same name. ' +
      apart + '"Use the Same Folder" puts this card\'s files next to them.';
  }
  if (ko()) {
    if (total > 0) {
      $('cf-title').textContent = '다른 카드일 수 있습니다: 이름이 같은 파일 ' + num(total) + '개가 이미 있습니다';
      $('cf-sub').textContent = '대상의 ' + names + ' 폴더에 이 원본과 이름은 같지만 내용이 다른 파일이 있습니다 — 이름이 같은 다른 카드인 경우가 많습니다. ' +
        apartKo + '"바꾸기"는 이 카드의 파일로 바꾸고, 기존 파일은 지우지 않고 _G-Copy_Replaced로 옮깁니다.';
    } else {
      $('cf-title').textContent = '다른 카드일 수 있습니다: 폴더에 다른 파일 ' + num(others) + '개가 이미 있습니다';
      $('cf-sub').textContent = '대상의 ' + names + ' 폴더에 이 원본에 없는 파일이 들어 있고, 원본과 같은 파일은 거의 없습니다 — 이름이 같은 다른 카드인 경우가 많습니다. ' +
        apartKo + '"같은 폴더에 넣기"는 같은 폴더에 함께 넣습니다.';
    }
  }
  $('cf-dests').replaceChildren(...job.dests.map((d) => h('section', { class: 'cf-dest' },
    h('header', {}, h('strong', { title: d.path }, baseName(d.path)),
      h('span', {}, [d.clash > 0 && plural(d.clash, 'file') + ' with the same name, other content', d.others > 0 && plural(d.others, 'file') + ' not in this source'].filter(Boolean).join(' · ') || 'no clash')),
    d.clash > 0 || d.others > 0
      ? h('ul', {}, ...d.folders.map((f, i) => h('li', {}, f + (d.clashTo.length ? '  →  ' + (d.clashTo[i] || d.clashTo[0]) : ''))))
      : h('p', { class: 'none' }, 'No other card is in the way here.'),
  )));
  $('cf-keep').hidden = !to.length;
  $('cf-keep').textContent = 'Copy to ' + (to.length === 1 ? to[0] : 'New Folders');
  $('cf-move').textContent = total > 0 ? 'Replace (Old Files Kept)' : 'Use the Same Folder';
  // The safe answer is the bright one: nothing of the other card is touched.
  if (to.length) { $('cf-keep').classList.replace('ghost', 'primary'); $('cf-move').classList.replace('primary', 'ghost'); }
  for (const b of ['cf-move', 'cf-keep', 'cf-cancel']) $(b).disabled = false;
  document.title = T('Check needed — G-Copy');
  if (native) {
    native.setProgress(-1, true);
    notify('G-Copy — Your decision is needed', names + ': the folder on the destination seems to hold another card with the same name.');
  }
}

async function answerConfirm(remove) {
  for (const b of ['cf-move', 'cf-keep', 'cf-cancel']) $(b).disabled = true;
  try {
    applyJob(await api('/api/job/confirm', confirmKind === 'clash' ? { clash: remove ? 'replace' : 'newfolder' } : { remove }));
  } catch (e) {
    $('cf-sub').textContent = e.message;
    for (const b of ['cf-move', 'cf-keep', 'cf-cancel']) $(b).disabled = false;
  }
  schedule(250);
}

$('cf-move').addEventListener('click', () => answerConfirm(true));
$('cf-keep').addEventListener('click', () => answerConfirm(false));
$('cf-cancel').addEventListener('click', async () => {
  for (const b of ['cf-move', 'cf-keep', 'cf-cancel']) $(b).disabled = true;
  try { await api('/api/job/cancel', {}); } catch { /* shown by api() */ }
  schedule(100);
});

// ── keeping up with the engine ─────────────────────────────────────────
//
// Only one backup runs at a time. A scheduled run that starts while the
// person is choosing folders (or reading a result) is shown in a banner
// instead of taking over the screen; "View" opens it.

let bannerJob = null;     // the scheduled run shown in the banner
let announceSched = null; // id of a scheduled run seen running: its end gets a notification
let schedLoaded = 0;      // when the schedule list was last fetched

async function poll() {
  let job;
  try {
    job = await api('/api/job');
  } catch {
    schedule(1500); // keep trying: the run itself continues in the app
    return;
  }
  const mine = state.job && job.id === state.job.id;
  if (state.mode === 'running' || state.mode === 'confirm') {
    if (mine || job.status === 'idle' || !state.job) {
      applyJob(job);
    } else {
      // Ours no longer needs its card and goes on behind the next one: show that.
      await loadQueue();
      if (state.tails.some((t) => t.id === state.job.id)) {
        applyJob(job);
        schedule(400);
        return;
      }
      // Our run ended and a scheduled one started right after it: show our
      // result (from the history), and the new run in the banner.
      let ours = null;
      try { ours = (await api('/api/history')).history.find((x) => x.id === state.job.id); } catch { /* shown by api() */ }
      if (ours) applyJob(ours); else { setMode('setup'); renderSetup(); }
      renderBanner(job);
    }
  } else if (job.status !== 'idle' && !mine && job.options && (job.options.label || state.detached)) {
    renderBanner(job); // a scheduled or queued run, or one the person stepped away from to set up another
  } else if (!mine && !FINISHED.includes(job.status) && job.status !== 'idle') {
    applyJob(job); // a backup started from another window: follow it here too
  } else {
    hideBanner();
  }
  if (job.status === 'idle') state.detached = false;
  noticeFree([job]);
  await loadQueue();
  refreshVolumes(); // also while copying: a new card can be queued
  if (state.mode === 'setup' && !startArmed) $('btn-start').textContent = startLabel();
  if (state.editing && !(state.queue || []).some((x) => x.id === state.editing)) { // it started, or was removed elsewhere
    state.editing = null;
    renderSetup();
    $('start-err').textContent = 'The backup you were editing is no longer in the queue (it has started, or was removed). Your changes were not saved — Add to Queue adds them as a new backup.';
    $('start-err').hidden = false;
  }
  if (Date.now() - schedLoaded > 30000) loadSchedules();
  const busy = state.mode === 'running' || state.mode === 'confirm';
  maybeShowUpdate(); // a backup may just have ended
  schedule(busy ? 400 : bannerJob && !FINISHED.includes(bannerJob.status) ? 1000 : 3000);
}

// What a background run is called: a schedule's name, a queued backup's, or its folders.
const jobKind = (job) => (job.options.queued ? 'Queued backup' : job.options.label ? 'Scheduled run' : 'Backup');
const jobName = (job) => job.options.label || job.options.sources.map(baseName).join(', ') + ' → ' + job.options.destinations.map(baseName).join(', ') + folderNote(job);

function renderBanner(job) {
  bannerJob = job;
  const finished = FINISHED.includes(job.status);
  let text, tone = '';
  if (!finished) {
    const copying = job.status === 'copying' && job.workTotal > 0;
    const pct = copying ? Math.floor((job.workDone / job.workTotal) * 100) + '%' : '';
    const where = job.status === 'confirming' ? 'needs your decision — click View'
      : job.paused ? 'paused · ' + pct
      : copying ? pct + ' · ' + (isFree(job) && !job.relay.short ? 'the card can come out · ' : '') + fmtLeft(job) : 'preparing';
    text = jobKind(job) + (job.status === 'confirming' ? ' ' : ' in progress · ') + (job.status === 'confirming' ? '· ' : '') + jobName(job) + ' · ' + where;
    if (job.status === 'confirming') tone = 'warn';
    if (job.status === 'confirming' && announceSched !== 'ask:' + job.id && native) notify('G-Copy — Your decision is needed', jobName(job) + (job.clash === 'pending' ? ': the folder on the destination seems to hold another card with the same name.' : ': choose whether to clean up files that are no longer in the source.'));
    announceSched = job.status === 'confirming' ? 'ask:' + job.id : job.id;
    if (native) native.setProgress(copying ? job.workDone / job.workTotal : 2, true, !!job.paused);
  } else {
    const loose = (job.options.noVerify && job.filesCopied > 0) || job.dests.some((d) => d.unverified > 0);
    const verdict = job.status === 'done' ? (loose ? 'done, not verified' : 'complete') : job.status === 'cancelled' ? 'cancelled' : 'needs a look';
    tone = job.status === 'done' ? (loose ? 'warn' : 'ok') : job.status === 'cancelled' ? 'warn' : 'bad';
    text = jobKind(job) + ' ' + verdict + ' · ' + jobName(job) + ' · ' + num(job.filesCopied) + ' copied' +
      (job.filesFailed ? ', ' + num(job.filesFailed) + ' failed' : '');
    // A queue that went on past a failure: its last run's green must not hide it.
    const others = (state.finished || []).filter((j) => j.id !== job.id && !cleanRun(j));
    if (others.length) {
      text = plural((state.finished || []).length, 'backup') + ' finished · ' + others.length + ' need' + (others.length === 1 ? 's' : '') + ' a look (' + others.map((j) => j.options.sources.map(baseName).join(', ')).join('; ') + ') — see This session below · last: ' + text;
      tone = 'bad';
    }
    if (native) native.setProgress(-1, false);
    if (announceSched === job.id || announceSched === 'ask:' + job.id) announceSched = null; // announced from This session (noticeFinished)
  }
  const b = $('sched-banner');
  b.hidden = false;
  b.dataset.tone = tone;
  $('sb-icon').setAttribute('href', '#i-' + (tone === 'ok' ? 'check' : tone === 'bad' ? 'alert' : tone === 'warn' ? (job.status === 'cancelled' ? 'stop' : 'alert') : job.paused ? 'pause' : job.options.label && !job.options.queued ? 'cal' : 'disk'));
  $('sb-text').textContent = text;
  $('sb-view').textContent = finished ? 'View Result' : 'View';
  $('sb-close').hidden = !finished;
}

function hideBanner() {
  if (bannerJob && !FINISHED.includes(bannerJob.status) && native) native.setProgress(-1, false);
  bannerJob = null;
  $('sched-banner').hidden = true;
  $('sb-text').textContent = '';
}

$('sb-view').addEventListener('click', () => {
  const job = bannerJob;
  if (!job) return;
  if (state.mode === 'setup') { // come back to these after looking
    state.saved = { sources: state.sources.map((x) => x.path), dests: state.dests.map((x) => x.path) };
  }
  hideBanner();
  state.job = null;
  state.detached = false;
  state.editing = null; // a backup being edited stays on hold; its row offers Edit and Release
  applyJob(job);
  schedule(100);
});

$('eb-close').addEventListener('click', () => { $('eject-banner').hidden = true; });
$('sb-close').addEventListener('click', async () => {
  const job = bannerJob;
  hideBanner();
  if (job) { try { await api('/api/job/dismiss', { id: job.id }); } catch { /* shown by api() */ } }
});

// Starting a backup also confirms the day folder for today.
function rememberSetup() { if (state.mode === 'setup') { saveDay(); saveFirst(); } }

async function startJob(opts) {
  const err = $('start-err');
  err.hidden = true;
  $('btn-start').disabled = true;
  const behind = otherRunning();
  try {
    const job = await api('/api/job', opts);
    if (bannerJob) hideBanner(); // what it told is in This session, or goes on behind this one
    state.detached = false;
    rememberSetup();
    store.set('opts', { verify: !opts.noVerify, subfolder: opts.subfolder, reverify: wantRecheck(), mirror: !!opts.mirror });
    setWedge($('run-wedge'), 0, 'wait');
    $('run-pct').textContent = '—'; // not the last run's number
    applyJob(job);
    schedule(250);
  } catch (e) {
    if (behind) return addToQueue(opts); // it is still copying into the same folder: wait for it
    if (state.mode !== 'setup') { setMode('setup'); renderSetup(); }
    err.textContent = e.message;
    err.hidden = false;
    $('btn-start').disabled = false;
  }
}

// ── the queue ───────────────────────────────────────────────────────────

// otherRunning: a backup is going on that this screen is not showing in full.
const otherRunning = () => !!bannerJob && !FINISHED.includes(bannerJob.status);
// mustWait: …and it still needs its card, so a new one goes into the queue.
const mustWait = () => otherRunning() && !isFree(bannerJob);
const isFree = (job) => !!(job.relay && job.relay.free);

async function loadQueue() {
  let r;
  try { r = await api('/api/queue'); } catch { return; }
  state.queue = r.queue;
  state.finished = r.finished || [];
  state.tails = r.tails || [];
  noticeFree(state.tails);
  renderTails();
  renderQueue();
  noticeFinished(state.finished);
  renderSession();
}

const runsByRelay = () => { const j = bannerJob || state.job; return !!(j && j.relay); };
function renderQueue() {
  const q = state.queue || [];
  $('queue-panel').hidden = q.length === 0;
  const waiting = q.filter((x) => !x.error).length;
  if (native && native.setQueueCount) native.setQueueCount(waiting);
  $('queue-sub').textContent = waiting ? plural(waiting, 'backup') + ' waiting. ' + (waiting === 1 ? 'It starts' : 'They start one after another') + (runsByRelay() ? ' when the running backup no longer needs its card.' : ' when the running backup has finished.') : 'These could not start.';
  const act = async (path) => { try { state.queue = (await api(path, {})).queue; renderQueue(); } catch { /* shown by api() */ } };
  const editingHere = (it) => state.editing === it.id;
  $('queue-list').replaceChildren(...q.map((it, i) => h('li', { class: [it.error && 'failed', it.held && 'held'].filter(Boolean).join(' ') },
    h('span', { class: 'q-n', title: 'Number ' + (i + 1) + ' in the queue' }, tally(it.error ? 'bad' : 'idle')),
    h('span', { class: 'q-name', title: it.options.sources.concat(it.options.destinations).join('\n') }, it.name + fmtQueueOpts(it.options)),
    h('span', { class: 'q-acts' },
      i > 0 && !it.error ? h('button', { class: 'btn small', type: 'button', 'aria-label': 'Move ' + it.name + ' up', onclick: () => act('/api/queue/' + it.id + '/up') }, 'Move Up') : null,
      editingHere(it) ? null : h('button', { class: 'btn small', type: 'button', 'aria-label': 'Edit ' + it.name, onclick: () => editQueued(it) }, 'Edit'),
      it.held && !editingHere(it) ? h('button', { class: 'btn small', type: 'button', 'aria-label': 'Let ' + it.name + ' start when its turn comes', onclick: () => act2('/api/queue/' + it.id + '/hold', { held: false }) }, 'Release') : null,
      h('button', { class: 'btn small', type: 'button', 'aria-label': 'Remove ' + it.name + ' from the queue', onclick: () => { if (editingHere(it)) stopEditing(); act('/api/queue/' + it.id + '/delete'); } }, 'Remove')),
    it.held ? h('span', { class: 'q-held' }, editingHere(it) ? 'Being edited above — it waits until you save or cancel.' : 'On hold — it does not start until released or saved.') : null,
    it.error ? h('span', { class: 'q-err' }, 'Could not start: ' + it.error) : null,
    ...queueScanLines(it),
  )));
}
const act2 = async (path, body) => { try { state.queue = (await api(path, body)).queue; renderQueue(); } catch { /* shown by api() */ } };

// ── this session: every backup that finished since the app was opened ──
//
// The engine keeps them (a queued backup starts 50ms after the one before
// it, faster than this screen asks), so a failure in the middle of a queue
// stays here until it is cleared — with two clicks, as it needs a look.

let seenRuns = null;   // ids already shown here; null until the first answer
const pageOpened = Date.now();
let clearArmed = null; // { id, timer }: a run that needs a look, clicked once

const cleanRun = (job) => { const t = verdict(job).tone; return t === 'ok' || t === 'idle'; };

function runLine(job) {
  const v = verdict(job);
  const bits = [v.title];
  if (job.filesCopied) bits.push(num(job.filesCopied) + ' copied · ' + fmtBytes(job.bytesCopied));
  else if (job.filesSkipped && job.status === 'done') bits.push(plural(job.filesSkipped, 'file') + ' already there');
  if (job.filesFailed) bits.push(num(job.filesFailed) + ' failed');
  const full = shortDests(job);
  const short = full.length ? full : (job.dests || []).filter((d) => d.failed > 0 || d.stopped || (!d.complete && job.status !== 'cancelled'));
  if (short.length && job.status !== 'done') bits.push('on ' + short.map((d) => baseName(d.path)).join(', '));
  return bits.join(' · ');
}

function renderSession() {
  const runs = state.finished || [];
  if (bannerJob && FINISHED.includes(bannerJob.status)) renderBanner(bannerJob); // its summary counts these
  $('session-panel').hidden = runs.length === 0;
  if (!runs.length) return;
  const look = runs.filter((j) => !cleanRun(j)).length;
  $('session-sub').textContent = ko() ? '백업 ' + runs.length + '개 완료' + (look ? ' · ' + look + '개 확인 필요' : ', 모두 검증됨')
    : plural(runs.length, 'backup') + ' finished' + (look ? ' · ' + look + ' need' + (look === 1 ? 's' : '') + ' a look' : ', all verified');
  $('btn-clear-finished').hidden = look === runs.length;
  const busy = state.mode === 'running' || state.mode === 'confirm';
  const onScreen = (j) => state.mode === 'finished' && state.job && state.job.id === j.id;
  $('session-list').replaceChildren(...runs.map((j) => {
    const v = verdict(j);
    const armed = clearArmed && clearArmed.id === j.id;
    return h('li', { class: cleanRun(j) ? '' : 'failed' },
      h('span', { class: 'q-n' }, tally(v.tone)),
      h('span', { class: 'q-name', title: j.options.sources.concat(j.options.destinations).join('\n') }, jobName(j)),
      h('span', { class: 'q-acts' },
        h('button', { class: 'btn small', type: 'button', 'aria-label': 'Report for ' + jobName(j), onclick: () => openReport(j.id, false) }, 'Report'),
        onScreen(j) ? null : h('button', { class: 'btn small', type: 'button', disabled: busy, title: busy ? 'Available when the backup that is running has finished' : null, 'aria-label': 'View the result of ' + jobName(j), onclick: () => viewPast(j) }, 'View'),
        h('button', { class: 'btn small' + (armed ? ' armed' : ''), type: 'button', 'aria-label': 'Clear ' + jobName(j) + ' from this list', onclick: () => clearRun(j) }, armed ? 'Click Again to Clear' : 'Clear')),
      h('span', { class: 'q-scan' }, (j.options.queued ? 'Queued · ' : j.options.label ? 'Scheduled · ' : '') + runLine(j) + ' · ' + fmtStamp(j.endedAt).slice(11, 16)),
      ...(j.cards || []).filter((c) => c.whole).map((c) => { const v = cardVerdict(c); return v && h('span', { class: 'q-scan', title: v.text }, ((j.cards || []).length > 1 ? c.name + ': ' : '') + v.title); }),
    );
  }));
}

// soundFor: the desktop app plays a sound (another for a problem) and badges
// its Dock icon for one that needs a look.
function soundFor(runs) {
  if (!native || !native.finished || !runs.length) return;
  const tones = runs.map((j) => verdict(j).tone);
  native.finished(tones.includes('bad') ? 'bad' : tones.every((t) => t === 'ok' || t === 'idle') ? 'ok' : 'warn');
}

async function clearRun(j) {
  if (!cleanRun(j) && !(clearArmed && clearArmed.id === j.id)) {
    if (clearArmed) clearTimeout(clearArmed.timer);
    clearArmed = { id: j.id, timer: setTimeout(() => { clearArmed = null; renderSession(); }, 4000) };
    renderSession();
    return;
  }
  if (clearArmed) { clearTimeout(clearArmed.timer); clearArmed = null; }
  try { state.finished = (await api('/api/session/clear', { id: j.id })).finished; } catch { return; }
  renderSession();
}

$('btn-clear-finished').addEventListener('click', async () => {
  try { state.finished = (await api('/api/session/clear', { finished: true })).finished; } catch { return; }
  renderSession();
});

// noticeFinished: a run that ended without this screen showing it (queued,
// scheduled, or one the person stepped away from) is announced and its
// report opened — even when the next backup started before the screen
// could see it end.
function noticeFinished(runs) {
  if (seenRuns === null) seenRuns = new Set(runs.filter((j) => Date.parse(j.endedAt) < pageOpened).map((j) => j.id)); // ended before this page was opened: not news
  const fresh = runs.filter((j) => !seenRuns.has(j.id));
  fresh.forEach((j) => seenRuns.add(j.id));
  const shown = state.job ? state.job.id : null;
  const quiet = fresh.filter((j) => j.id !== shown);
  if (!quiet.length) return;
  const bad = quiet.filter((j) => !cleanRun(j));
  if (native) {
    if (quiet.length === 1) notify('G-Copy — ' + jobKind(quiet[0]) + ': ' + verdict(quiet[0]).title, jobName(quiet[0]) + ' · ' + runLine(quiet[0]));
    else notify('G-Copy — ' + quiet.length + ' backups finished', bad.length ? bad.length + ' need' + (bad.length === 1 ? 's' : '') + ' a look: ' + bad.map(jobName).join('; ') : 'All verified.');
  }
  soundFor(quiet);
  loadSchedules();
  const pick = bad[0] || quiet[0];
  if (state.mode !== 'running' && state.mode !== 'confirm') setTimeout(() => openReport(pick.id, true), 300);
}

// What a queued backup would copy, and whether each destination will still
// have room when its turn comes (after the backups before it).
function queueScanLines(it) {
  const sc = it.scan;
  if (it.error) return [];
  if (!sc || sc.state === 'waiting') return [h('span', { class: 'q-scan' }, 'Waiting to be checked…')];
  if (sc.state === 'failed') return [h('span', { class: 'q-err' }, 'Could not be checked: ' + sc.message)];
  const p = sc.preview;
  if (!p) return [h('span', { class: 'q-scan' }, 'Checking size…')];
  const files = p.sources.reduce((n, s) => n + s.files, 0), bytes = p.sources.reduce((n, s) => n + s.bytes, 0);
  const cFiles = p.sources.reduce((n, s) => n + s.copyFiles, 0), cBytes = p.sources.reduce((n, s) => n + s.copyBytes, 0);
  const out = [h('span', { class: 'q-scan' }, plural(files, 'file') + ' · ' + fmtBytes(bytes) + ' — ' + (cFiles ? plural(cFiles, 'file') + ' · ' + fmtBytes(cBytes) + ' to copy' : 'nothing new to copy') + (sc.state === 'scanning' ? ' (checking again…)' : ''))];
  for (const pd of p.dests || []) if (pd.clash > 0 || pd.others > 0) out.push(h('span', { class: 'q-room' }, h('span', { class: 'short' }, icon('alert'), baseName(pd.path) + ': the folder seems to hold another card with the same name. It asks before copying.')));
  const fits = [];
  for (const r of sc.room || []) {
    const name = baseName(r.path);
    if (r.freeNow < 0) { out.push(h('span', { class: 'q-room' }, h('span', {}, name + ': needs ', h('b', {}, fmtBytes(r.need)), ' (free space unknown)'))); continue; }
    // Fits: one word (the figures are in its tooltip). Only a problem gets the sentence.
    if (r.fits) { fits.push(h('span', { title: name + ' needs ' + fmtBytes(r.need) + '; about ' + fmtBytes(r.freeAtTurn) + ' free when its turn comes' + (r.ahead > 0 ? ' (' + fmtBytes(r.ahead) + ' still to be written before it)' : '') }, name + ': ', h('b', {}, 'Fits'))); continue; }
    out.push(h('span', { class: 'q-room' },
      h('span', {}, name + ': needs ', h('b', {}, fmtBytes(r.need))),
      h('span', { class: 'short' }, icon('alert'), 'Will not fit: about ' + fmtBytes(Math.max(0, r.freeAtTurn)) + ' free when its turn comes' + (r.ahead > 0 ? ', after ' + fmtBytes(r.ahead) + ' for the backups before it' : '')),
    ));
  }
  if (fits.length) out.splice(1, 0, h('span', { class: 'q-room' }, ...fits));
  return out;
}

// ── editing a queued backup ────────────────────────────────────────────

async function editQueued(it) {
  if (state.editing && state.editing !== it.id) await stopEditing();
  try { state.queue = (await api('/api/queue/' + it.id + '/hold', { held: true })).queue; } catch { return; }
  // to the set-up screen, the running backup (if shown) goes to the banner
  if (state.mode === 'running' || state.mode === 'confirm') $('btn-add-job').click();
  else if (state.mode === 'finished') { try { await api('/api/job/dismiss', { id: state.job && state.job.id }); } catch { /* */ } state.job = null; setMode('setup'); }
  const o = it.options;
  state.editing = it.id;
  state.sources = o.sources.map(item);
  state.dests = o.destinations.map(item);
  forgetSources();
  $('opt-subfolder').checked = o.subfolder !== false;
  $('opt-mirror').checked = !!o.mirror;
  $('opt-verify').checked = !o.noVerify;
  $('opt-reverify').disabled = false;
  $('opt-reverify').checked = recheckWanted = !!o.reverify;
  $('opt-day').checked = !!o.folder;
  if (o.folder) $('day-folder').value = o.folder;
  $('opt-first').checked = !!o.first;
  state.firstWant = o.first || null;
  renderSetup();
  state.firstWant = null;
  refreshDests();
  renderQueue();
  window.scrollTo(0, 0);
}

async function stopEditing(release = true) {
  const id = state.editing;
  state.editing = null;
  loadDay();
  if (release && id) { try { state.queue = (await api('/api/queue/' + id + '/hold', { held: false })).queue; } catch { /* it may have gone */ } }
  state.sources = [];
  forgetSources();
  renderSetup();
  renderQueue();
}

async function saveQueued(opts) {
  const err = $('start-err');
  err.hidden = true;
  $('btn-start').disabled = true;
  try {
    state.queue = (await api('/api/queue/' + state.editing, opts)).queue;
    state.editing = null;
    loadDay();
    state.sources = [];
    forgetSources();
    renderSetup();
    renderQueue();
  } catch (e) {
    err.textContent = e.message; // e.g. it started meanwhile: the fields stay, Add to Queue still works
    err.hidden = false;
    if (/no longer in the queue/.test(e.message)) state.editing = null;
    renderSetup();
    err.hidden = false;
  }
}

$('btn-edit-cancel').addEventListener('click', () => stopEditing());
const fmtQueueOpts = (o) => { const x = [o.mirror && 'sync', o.reverify && 're-check', o.noVerify && 'not verified'].filter(Boolean); return (o.folder ? ' (' + o.folder + ')' : '') + optsNote([o.first && T('to ' + baseName(o.first) + ' first'), ...x.map(T)]); };
const optsNote = (list) => { const l = list.filter(Boolean); return l.length ? '  ·  ' + l.join(' · ') : ''; };

async function addToQueue(opts) {
  const err = $('start-err');
  err.hidden = true;
  $('btn-start').disabled = true;
  try {
    state.queue = (await api('/api/queue', opts)).queue;
    rememberSetup();
    store.set('opts', { verify: !opts.noVerify, subfolder: opts.subfolder, reverify: wantRecheck(), mirror: !!opts.mirror });
    state.sources = []; // the next card, to the same place
    forgetSources();
    renderQueue();
    renderSetup();
    schedule(100);
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
    $('btn-start').disabled = false;
  }
}

// Copying without verification takes a second click, so it is never the
// thing that happens by habit.
$('btn-start').addEventListener('click', () => {
  if (!$('opt-verify').checked && !state.editing) {
    if (!startArmed) {
      $('btn-start').textContent = 'Click Again to Copy Without Verifying';
      startArmed = setTimeout(() => { startArmed = 0; $('btn-start').textContent = startLabel(); }, 3000);
      return;
    }
    clearTimeout(startArmed);
    startArmed = 0;
  }
  $('btn-start').textContent = startLabel();
  return state.editing ? saveQueued(options()) : mustWait() ? addToQueue(options()) : startJob(options());
});

// Step away from the running backup to set up another: it carries on, shown in the banner.
$('btn-add-job').addEventListener('click', () => {
  const job = state.job;
  if (!job) return;
  state.detached = true;
  state.job = null;
  state.sources = [];
  state.dests = state.dests.map((d) => item(d.path));
  forgetSources();
  setMode('setup');
  document.title = T('G-Copy');
  renderBanner(job);
  renderSetup();
  refreshDests();
  schedule(100);
});

$('btn-pause').addEventListener('click', async () => {
  const job = state.job;
  if (!job) return;
  $('btn-pause').disabled = true;
  try { applyJob(await api(job.paused ? '/api/job/resume' : '/api/job/pause', {})); } catch { /* shown by api(); the next poll puts the button right */ }
  $('btn-pause').disabled = false;
  schedule(250);
});

let cancelArmed = 0;
$('btn-cancel').addEventListener('click', async () => {
  const btn = $('btn-cancel');
  if (!cancelArmed) { // ask once more, without a system dialog
    btn.textContent = 'Really cancel?';
    cancelArmed = setTimeout(() => { cancelArmed = 0; btn.textContent = 'Cancel'; }, 3000);
    return;
  }
  clearTimeout(cancelArmed);
  cancelArmed = 0;
  btn.textContent = 'Cancel';
  try { await api('/api/job/cancel', {}); } catch { /* shown by api() */ }
});

// Verify Again: the same backup, re-reading every copy already there.
$('btn-verify-again').addEventListener('click', async () => {
  const opts = { ...state.job.options, reverify: true, noVerify: false };
  delete opts.label; delete opts.queued; delete opts.unattended;
  try { await api('/api/job/dismiss', { id: state.job.id }); } catch { return; }
  state.job = null;
  await startJob(opts);
});

$('btn-run-without').addEventListener('click', async () => {
  const short = shortDests(state.job).map((d) => d.path);
  const opts = { ...state.job.options, destinations: state.job.options.destinations.filter((p, i) => !short.includes(state.job.dests[i].path)) };
  delete opts.label; delete opts.queued; delete opts.unattended;
  try { await api('/api/job/dismiss', { id: state.job.id }); } catch { return; }
  state.job = null;
  await startJob(opts);
});

$('btn-retry').addEventListener('click', async () => {
  const opts = state.job.options;
  try { await api('/api/job/dismiss', { id: state.job.id }); } catch { return; }
  state.job = null;
  await startJob(opts);
});

$('btn-new').addEventListener('click', async () => {
  try { await api('/api/job/dismiss', { id: state.job && state.job.id }); } catch { return; }
  state.job = null;
  forgetSources();
  if (state.saved) { // back to what was being set up before looking at a scheduled run
    state.sources = state.saved.sources.map(item);
    state.dests = state.saved.dests.map(item);
    state.saved = null;
  } else {
    state.sources = [];                       // the next drive…
    state.dests = state.dests.map((d) => item(d.path)); // …to the same place
  }
  setMode('setup');
  document.title = T('G-Copy');
  renderSetup();
  refreshDests();
});

$('opt-day').addEventListener('change', () => { saveDay(); renderSetup(); if ($('opt-day').checked) $('day-folder').select(); });
$('day-folder').addEventListener('input', () => { saveDay(); renderSetup(); });
$('day-next').addEventListener('click', () => { $('day-folder').value = nextDay($('day-folder').value.trim()); saveDay(); renderSetup(); });
$('opt-first').addEventListener('change', () => { saveFirst(); renderSetup(); });
$('first-dest').addEventListener('change', () => { saveFirst(); renderSetup(); });
$('opt-copies').addEventListener('change', () => {
  store.set('copies', copiesNeeded());
  if (state.mode === 'finished' && state.job) $('res-cards').replaceChildren(...cardLines(state.job)); else if (state.mode === 'setup') renderSetup();
  renderSession();
});

for (const id of ['opt-subfolder', 'opt-reverify', 'opt-mirror', 'opt-verify']) $(id).addEventListener('change', () => { disarmStart(); renderSetup(); });

// ── folder picker ───────────────────────────────────────────────────────

const picker = { kind: 'src', path: '', free: null, volumes: [], typed: false };

// Once the person types in the path field, nothing loading in the
// background may replace what they typed.
$('path-input').addEventListener('input', () => { picker.typed = true; });

function volButton(name, meta, path, ico, used, ejectable) {
  return h('li', { class: ejectable ? 'has-eject' : null }, ejectable ? h('button', {
    class: 'iconbtn vol-eject', type: 'button', title: 'Eject ' + name, 'aria-label': 'Eject ' + name,
    onclick: async () => {
      const r = await ejectDisk(path);
      picker.volumes = state.volumes;
      renderSide();
      if (r && (picker.path === r.path || picker.path.startsWith(r.path.replace(/\/+$/, '') + '/'))) { // it was showing that disk
        const start = state.volumes.find((v) => v.kind === 'external' && v.path !== r.path) || state.volumes.find((v) => v.kind === 'home') || state.volumes[0];
        if (start) browse(start.path);
      }
    },
  }, icon('eject')) : null, h('button', {
    class: 'vol', type: 'button', title: path, 'aria-current': picker.path === path ? 'true' : null,
    onclick: () => browse(path),
  },
    icon(ico),
    h('span', { class: 'vname' }, name),
    meta ? h('span', { class: 'vmeta' }, meta) : null,
    used != null ? (() => { const w = wedgeEl('small meter', name + ' used'); setWedge(w, used / 100, 'cap'); return w; })() : null,
  ));
}

function renderSide() {
  $('vol-list').replaceChildren(...picker.volumes.map((v) => volButton(
    v.kind === 'external' ? v.name : T(v.name),
    v.total > 0 ? fmtBytes(v.free) + ' free of ' + fmtBytes(v.total) : '',
    v.path,
    v.kind === 'home' ? 'home' : 'disk',
    v.total > 0 ? Math.round((1 - v.free / v.total) * 100) : null,
    v.ejectable,
  )));
  const recent = store.get('recent.' + picker.kind, []);
  $('recent-head').hidden = recent.length === 0;
  $('recent-list').replaceChildren(...recent.map((p) => volButton(baseName(p), p, p, 'folder', null)));
}

// Only the most recent request may update the list: a slow answer for an
// earlier click must not replace what the user asked for afterwards.
let browseSeq = 0;

async function browse(path) {
  const err = $('browse-err');
  const seq = ++browseSeq;
  const input = $('path-input');
  let data;
  try {
    data = await api('/api/browse?path=' + encodeURIComponent(path));
  } catch (e) {
    if (seq !== browseSeq) return false;
    err.textContent = e.message;
    err.hidden = false;
    return false;
  }
  if (seq !== browseSeq) return false;
  err.hidden = true;
  picker.path = data.path;
  picker.free = data.free ?? null;
  picker.total = data.total ?? null;
  picker.network = !!data.network;
  // Never change the field while the person is in it (or has typed in it),
  // unless this is the path they just asked for.
  const busyTyping = picker.typed || document.activeElement === input;
  if (!busyTyping || path === input.value.trim()) { input.value = data.path; picker.typed = false; }
  $('picker-chosen').textContent = tailPath(data.path);
  $('picker-choose').disabled = false;

  const rows = [];
  if (data.parent) {
    rows.push(h('li', {}, h('button', { class: 'dir up', type: 'button', onclick: () => browse(data.parent) }, icon('up'), h('span', {}, 'Enclosing folder'))));
  }
  for (const d of data.dirs) {
    rows.push(h('li', {}, h('button', { class: 'dir', type: 'button', onclick: () => browse(d.path) }, icon('folder'), h('span', {}, d.name))));
  }
  if (!data.dirs.length) {
    rows.push(h('li', { class: 'empty' }, 'No folders inside' + (data.files ? ' (' + plural(data.files, 'file') + ')' : '') + '. Click "Choose This Folder" to use this one.'));
  }
  $('dir-list').replaceChildren(...rows);
  $('dir-list').scrollTop = 0;
  renderSide();
  return true;
}

async function openPicker(kind) {
  $('picker-eject').hidden = true;
  picker.kind = kind;
  picker.path = '';
  picker.typed = false;
  $('path-input').value = '';
  $('picker-title').textContent = kind === 'src' ? 'Choose Source' : kind === 'audit' ? 'Choose a Backup to Check' : 'Choose Destination';
  $('btn-mkdir').hidden = kind !== 'dst';
  $('mkdir-form').hidden = true;
  $('browse-err').hidden = true;
  $('picker-choose').disabled = true;
  $('picker-chosen').textContent = '';
  $('dir-list').replaceChildren();
  $('picker').showModal();
  const seq = ++browseSeq; // forget answers still on their way from last time
  try {
    picker.volumes = state.volumes = (await api('/api/volumes')).volumes;
  } catch { return; }
  renderSide();
  if (seq !== browseSeq || picker.typed || document.activeElement === $('path-input')) return; // the user already went somewhere, or is typing
  const start = picker.volumes.find((v) => v.kind === 'external') || picker.volumes.find((v) => v.kind === 'home') || picker.volumes[0];
  if (start) await browse(start.path);
}

$('add-src').addEventListener('click', () => openPicker('src'));
$('add-dst').addEventListener('click', () => openPicker('dst'));

$('path-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const p = $('path-input').value.trim();
  if (p) browse(p);
});

$('btn-mkdir').addEventListener('click', () => {
  $('mkdir-form').hidden = false;
  $('mkdir-input').value = '';
  $('mkdir-input').focus();
});
$('mkdir-cancel').addEventListener('click', () => { $('mkdir-form').hidden = true; });
$('mkdir-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('browse-err');
  try {
    const made = await api('/api/mkdir', { parent: picker.path, name: $('mkdir-input').value });
    $('mkdir-form').hidden = true;
    await browse(made.path);
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

function addFolder(kind, path, free, total, network) {
  const list = kind === 'src' ? state.sources : state.dests;
  if (!list.some((x) => x.path === path)) list.push({ ...item(path), free, total, network });
  if (kind === 'src') { sizes.delete(path); cardChecks.delete(path); } // measure it afresh
  const key = 'recent.' + kind;
  store.set(key, [path, ...store.get(key, []).filter((p) => p !== path)].slice(0, 6));
  saveDests();
  renderSetup();
}

$('picker-choose').addEventListener('click', () => {
  if (!picker.path) return;
  $('picker').close();
  if (picker.kind === 'audit') { startAudit(picker.path); return; }
  addFolder(picker.kind, picker.path, picker.free, picker.total, picker.network);
});

// ── desktop app only: the system's folder dialog, and dropped folders ───

// addPaths checks each path with the engine first, so a dropped file (or a
// disk that just went away) is explained instead of silently added.
async function addPaths(kind, paths) {
  const err = $('start-err');
  const problems = [];
  for (const p of paths) {
    try {
      const info = await api('/api/browse?path=' + encodeURIComponent(p));
      addFolder(kind, info.path, info.free ?? null, info.total ?? null, !!info.network);
    } catch (e) {
      problems.push(/not found/i.test(e.message) ? 'Only folders can be added: ' + p : e.message);
    }
  }
  if (problems.length) {
    err.textContent = problems.join('  ·  ');
    err.hidden = false;
  }
}

if (native) {
  const btn = $('btn-native');
  btn.textContent = native.platform === 'darwin' ? 'Choose in Finder…' : native.platform === 'win32' ? 'Choose in Explorer…' : 'Choose in File Manager…';
  btn.addEventListener('click', async () => {
    const kind = picker.kind;
    const chosen = await native.pickFolder(kind, picker.path);
    if (!chosen) return; // dialog cancelled
    $('picker').close();
    if (kind === 'audit') { startAudit(chosen); return; }
    await addPaths(kind, [chosen]);
  });

  for (const [id, kind] of [['lane-src', 'src'], ['lane-dst', 'dst']]) {
    const lane = $(id);
    const droppable = (e) => state.mode === 'setup' && [...e.dataTransfer.types].includes('Files');
    lane.addEventListener('dragover', (e) => {
      if (!droppable(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      lane.classList.add('drop');
    });
    lane.addEventListener('dragleave', (e) => { if (!lane.contains(e.relatedTarget)) lane.classList.remove('drop'); });
    lane.addEventListener('drop', async (e) => {
      lane.classList.remove('drop');
      if (!droppable(e)) return;
      e.preventDefault();
      const paths = [...e.dataTransfer.files].map((f) => native.pathForFile(f)).filter(Boolean);
      if (paths.length) await addPaths(kind, paths);
    });
  }
  // A folder dropped anywhere else must not make the window navigate to it.
  for (const type of ['dragover', 'drop']) {
    window.addEventListener(type, (e) => { if (!e.defaultPrevented) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'; } });
  }
}

for (const btn of document.querySelectorAll('[data-close]')) {
  btn.addEventListener('click', () => btn.closest('dialog').close());
}
for (const dlg of document.querySelectorAll('dialog')) {
  // Close on a click on the backdrop, but not when a text selection that
  // started inside the dialog merely ends out there.
  let pressedOutside = false;
  dlg.addEventListener('mousedown', (e) => { pressedOutside = e.target === dlg; });
  dlg.addEventListener('click', (e) => { if (e.target === dlg && pressedOutside) dlg.close(); });
}

// ── checking a backup without its card ─────────────────────────────────
//
// Reads every file of a backup again and compares it with the checksum
// reports in it, months later if need be. No card, no source.

let auditTimer = 0, auditNow = { status: 'idle' }, auditTold = null;
const auditBusy = () => ['scanning', 'copying'].includes(auditNow.status);

$('btn-audit').addEventListener('click', () => { if (auditBusy()) { renderAudit(); $('audit-dlg').showModal(); } else openPicker('audit'); });
$('au-again').addEventListener('click', () => { $('audit-dlg').close(); openPicker('audit'); });
$('au-stop').addEventListener('click', async () => { try { auditNow = await api('/api/audit/cancel', {}); renderAudit(); } catch { /* shown by api() */ } });

async function startAudit(path) {
  $('au-err').hidden = true;
  try {
    auditNow = await api('/api/audit', { path });
    auditTold = null;
  } catch (e) {
    auditNow = { status: 'idle', folder: path };
    $('au-err').textContent = e.message;
    $('au-err').hidden = false;
  }
  const recent = store.get('recent.audit', []).filter((p) => p !== path);
  store.set('recent.audit', [path, ...recent].slice(0, 6));
  renderAudit();
  if (!$('audit-dlg').open) $('audit-dlg').showModal();
  pollAudit();
}

async function pollAudit() {
  clearTimeout(auditTimer);
  if (auditBusy()) {
    try { auditNow = await api('/api/audit'); } catch { auditTimer = setTimeout(pollAudit, 1500); return; }
    renderAudit();
  }
  if (auditBusy()) { auditTimer = setTimeout(pollAudit, 400); return; }
  if (!auditNow.id || auditTold === auditNow.id) return;
  auditTold = auditNow.id;
  if (auditNow.status === 'cancelled') return;
  const v = auditVerdict(auditNow);
  notify('G-Copy — ' + v.title, baseName(auditNow.folder));
  if (native && native.finished) native.finished(v.tone);
}

const auditBad = (a) => a.damaged + a.missing + a.unread;
function auditVerdict(a) {
  const bad = auditBad(a);
  if (a.status === 'failed') return { tone: 'bad', title: 'The check could not run', sub: a.message };
  if (a.status === 'cancelled') return { tone: 'warn', title: 'The check was stopped', sub: num(a.checked) + ' of ' + num(a.files) + ' files had been read; ' + num(a.good) + ' of them are unchanged.' };
  if (bad) return { tone: 'bad', title: plural(bad, 'file') + (bad === 1 ? ' is not as it was' : ' are not as they were') + ' backed up', sub: plural(a.good, 'other file') + (a.good === 1 ? ' is' : ' are') + ' unchanged. Copy these again from the card or from another backup.' };
  return { tone: 'ok', title: 'Nothing has changed since the backup', sub: 'All ' + plural(a.good, 'file') + ' were read again and match the checksums of ' + plural(a.lists, 'report') + '.' };
}

function renderAudit() {
  const a = auditNow, busy = auditBusy();
  const share = a.bytes > 0 ? a.bytesDone / a.bytes : a.files > 0 ? a.checked / a.files : 0;
  $('btn-audit').textContent = busy ? (a.status === 'copying' ? 'Checking… ' + Math.floor(share * 100) + '%' : 'Checking…') : 'Check a Backup…';
  $('au-folder').textContent = a.folder || '';
  $('au-stop').hidden = !busy;
  $('au-again').hidden = busy;
  $('au-run').hidden = !busy;
  if (busy) {
    $('au-phase').textContent = a.status === 'scanning' ? 'Reading the checksum reports' : 'Reading every file again';
    setWedge($('au-wedge'), a.status === 'copying' ? share : 0, a.status === 'copying' ? 'run' : 'wait');
  }
  const cell = (label, value) => h('div', {}, h('dt', {}, label), h('dd', {}, value));
  const out = [];
  if (busy) {
    out.push(h('dl', { class: 'rp-grid rp-facts' }, cell('Checked', num(a.checked) + ' / ' + num(a.files)), cell('Amount', fmtBytes(a.bytesDone) + ' / ' + fmtBytes(a.bytes)), cell('Time taken', fmtDur(a.seconds)), cell('Damaged', num(a.damaged)), cell('Missing', num(a.missing))));
  } else if (a.id) {
    const v = auditVerdict(a);
    out.push(h('div', { class: 'rp-verdict' }, tally(v.tone), h('h4', {}, v.title), h('p', {}, v.sub)));
    if (a.status !== 'failed') {
      const facts = [cell('Unchanged', num(a.good)), cell('Damaged', num(a.damaged)), cell('Missing', num(a.missing)), cell('Time taken', fmtDur(a.seconds))];
      if (a.unread) facts.splice(3, 0, cell('Not readable', num(a.unread)));
      if (a.unlisted) facts.splice(3, 0, cell('In no report', num(a.unlisted)));
      out.push(h('dl', { class: 'rp-grid rp-facts' }, ...facts));
    }
    if ((a.problems || []).length) {
      out.push(h('ul', { class: 'rp-problems' }, ...a.problems.slice(0, 200).map((p) => h('li', {},
        h('p', { class: 'why' }, p.why || (p.kind === 'missing' ? 'It is not there any more' : 'Damaged')), h('p', { class: 'where' }, p.path)))));
      const more = auditBad(a) - Math.min(200, a.problems.length);
      if (more > 0) out.push(h('p', { class: 'rp-note' }, 'and ' + plural(more, 'more problem')));
    }
    if (a.moved) out.push(h('p', { class: 'rp-note' }, plural(a.moved, 'file') + ' were moved to _G-Copy_Removed by a sync. They are not counted.'));
    if (a.noSum) out.push(h('p', { class: 'rp-note' }, plural(a.noSum, 'file') + ' have a kind of checksum G-Copy does not know. They were not compared.'));
    if (a.unlisted) out.push(h('details', { class: 'rp-note' }, h('summary', {}, plural(a.unlisted, 'file') + ' are in no report, so there is nothing to compare them with'), h('ul', { class: 'names' }, ...(a.looseList || []).slice(0, 200).map((p) => h('li', {}, p)))));
  }
  $('au-body').replaceChildren(...out);
}

// ── copy report ─────────────────────────────────────────────────────────
// A readable record of one finished backup: the verdict, the figures, each
// source and destination, the problems, and every file that was read back
// with its checksum (from the backup's own MHL files). It opens by itself when
// a backup finishes, and prints or saves as a PDF.

const pad2 = (n) => String(n).padStart(2, '0');
function fmtStamp(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}

// destVerdict: one destination's outcome, as on its row in the main window.
function destVerdict(job, s) {
  const unverified = !!job.options.noVerify;
  if (emptyRun(job)) return ['warn', 'Nothing copied'];
  if (s.complete && (s.unverified > 0 || (unverified && s.copied > 0))) return ['warn', 'Not verified'];
  if (onlyCompared(s)) return ['idle', 'Up to date'];
  if (s.complete) return ['ok', unverified ? 'Done' : 'Verified'];
  if (job.status === 'cancelled') return ['warn', 'Cancelled'];
  return ['bad', 'Failed'];
}

const KO_DEST = { 'Nothing copied': '복사한 것 없음', 'Not verified': '검증 안 됨', 'Up to date': '이미 최신', Verified: '검증 완료', Done: '완료', Cancelled: '취소됨', Failed: '실패' };

// briefReport: what pops up when a backup finishes — the verdict and what to
// do about it, without the file list. "Full Report" shows the rest.
function briefReport(job) {
  const v = verdict(job);
  const k = ko();
  const unverified = !!job.options.noVerify;
  const algo = job.options.algo === 'md5' ? 'MD5' : 'xxHash64';
  // Readout grid (label above, value below) instead of a dot-joined line.
  const cell = (label, value) => h('div', {}, h('dt', {}, label), h('dd', {}, value));
  const facts = [
    cell(k ? '복사한 파일' : 'Files copied', num(job.filesCopied)),
    cell(k ? '복사한 양' : 'Size', fmtBytes(job.bytesCopied)),
    cell(k ? '걸린 시간' : 'Time', fmtDur(job.seconds)),
    cell(k ? '검증' : 'Checksum', unverified ? (k ? '검증 안 함' : 'Not verified') : algo),
  ];
  if (job.filesFailed > 0) facts.push(cell(k ? '실패' : 'Failed', num(job.filesFailed)));
  const body = [
    h('div', { class: 'rp-verdict' }, tally(v.tone === 'idle' ? 'idle' : v.tone), h('h4', {}, v.title), h('p', {}, v.sub)),
    h('dl', { class: 'rp-grid rp-facts' }, ...facts),
    h('ul', { class: 'rp-rows rp-brief' }, ...job.dests.map((d) => {
      const [tone, label] = destVerdict(job, d);
      return h('li', {}, tally(tone), h('span', { class: 'rn' }, baseName(d.path)),
        h('span', { class: 'rv' }, d.failed
          ? h('strong', {}, k ? '실패 ' + num(d.failed) + '개' : plural(d.failed, 'file') + ' failed')
          : h('strong', {}, k ? KO_DEST[label] || label : label)));
    })),
  ];
  body.splice(1, 0, ...cardLines(job));
  if (job.errors && job.errors.length) {
    const seen = new Map();
    for (const e of job.errors) seen.set(e.message, (seen.get(e.message) || 0) + 1);
    const top = [...seen].slice(0, 3);
    const more = job.errorCount - top.reduce((n, [, c]) => n + c, 0);
    body.push(h('ul', { class: 'rp-problems' }, ...top.map(([m, c]) => h('li', {}, h('p', { class: 'why' }, m + (c > 1 ? '  ×' + c : ''))))));
    if (more > 0) body.push(h('p', { class: 'rp-note' }, k ? '그 밖에 문제 ' + num(more) + '건 — 전체 리포트에서 볼 수 있습니다.' : 'And ' + plural(more, 'more problem') + ' — see the full report.'));
  }
  return body;
}

let reportShown = null; // id of the backup the report shows
let reportData = null;
async function openReport(id, auto) {
  let data;
  try { data = await api('/api/report?id=' + encodeURIComponent(id)); } catch { return; }
  if (auto && !$('rp-auto').checked) return;
  reportShown = id;
  reportData = data;
  const dlg = $('report');
  if (auto) {
    const job = data.job;
    $('rp-title').textContent = (ko() ? '카피 결과 — ' : 'Copy Result — ') + job.options.sources.map(baseName).join(', ');
    $('rp-body').replaceChildren(...briefReport(job));
    $('rp-full').textContent = ko() ? '전체 리포트' : 'Full Report';
    $('rp-full').hidden = false;
    dlg.classList.add('brief');
    if (!dlg.open) {
      if (document.querySelector('dialog[open]')) return; // never on top of something the person is doing
      dlg.showModal();
    }
    return;
  }
  renderFullReport(data);
  if (!dlg.open) dlg.showModal();
  $('rp-body').scrollTop = 0;
}

function renderFullReport(data) {
  const job = data.job;
  $('rp-full').hidden = true;
  $('report').classList.remove('brief');
  const v = verdict(job);
  const algo = job.options.algo === 'md5' ? 'MD5' : 'xxHash64';
  const dd = (label, value) => [h('div', {}, h('dt', {}, label), h('dd', {}, value))];
  const srcFiles = (job.sources || []).reduce((n, x) => n + x.files, 0);
  const srcBytes = (job.sources || []).reduce((n, x) => n + x.bytes, 0);
  const body = [
    h('div', { class: 'rp-verdict' }, tally(v.tone === 'idle' ? 'idle' : v.tone), h('h4', {}, v.title), h('p', {}, v.sub)),
    h('dl', { class: 'rp-grid' },
      ...dd('Started', fmtStamp(job.startedAt)),
      ...dd('Finished', fmtStamp(job.endedAt)),
      ...dd('Time', fmtDur(job.seconds)),
      ...dd(job.options.noVerify ? 'Copied, not verified' : 'Copied & verified', plural(job.filesCopied, 'file') + ', ' + fmtBytes(job.bytesCopied)),
      ...dd(job.filesVerified > 0 ? 'Re-checked' : 'Skipped', num(job.filesVerified > 0 ? job.filesVerified : job.filesSkipped)),
      ...dd('Failed', num(job.filesFailed)),
      ...dd('Average speed', job.workDone > 0 ? fmtBytes(job.speed) + '/s' : '—'),
      ...dd('Checksum', job.options.noVerify ? 'Not verified' : algo),
    ),
    h('section', { class: 'rp-sec' }, h('h5', {}, (job.sources || job.options.sources).length === 1 ? 'Source' : 'Sources'),
      h('ul', { class: 'rp-rows' }, ...(job.sources && job.sources.length ? job.sources : job.options.sources.map((p) => ({ path: p }))).map((x) =>
        h('li', {}, h('span', { class: 'glyph' }), h('span', { class: 'rn' }, baseName(x.path)),
          h('span', { class: 'rv' }, x.files != null ? plural(x.files, 'file') + ' · ' + fmtBytes(x.bytes) : ''),
          h('span', { class: 'rp-path' }, x.path))))),
    h('section', { class: 'rp-sec' }, h('h5', {}, job.dests.length === 1 ? 'Destination' : 'Destinations'),
      h('ul', { class: 'rp-rows' }, ...job.dests.map((d) => {
        const [tone, label] = destVerdict(job, d);
        const bits = [d.copied && plural(d.copied, 'file') + ' copied', d.reverified && num(d.reverified) + ' re-checked', d.skipped && num(d.skipped) + ' skipped', d.failed && num(d.failed) + ' failed'].filter(Boolean).join(' · ');
        return h('li', {}, tally(tone), h('span', { class: 'rn' }, baseName(d.path)),
          h('span', { class: 'rv' }, h('strong', {}, label), bits ? '  ' + bits : ''),
          h('span', { class: 'rp-path' }, (d.folders && d.folders[0]) || d.path),
          ...(d.reports || []).map((r) => h('span', { class: 'rp-path' }, T('Report: ') + r)));
      }))),
  ];
  const cl = cardLines(job);
  if (cl.length) body.splice(4, 0, h('section', { class: 'rp-sec' }, h('h5', {}, (job.cards || []).some((c) => c.whole) ? 'Can the card be formatted?' : 'Where every file is'), ...cl));
  if (job.errors && job.errors.length) {
    body.push(h('section', { class: 'rp-sec' }, h('h5', {}, plural(job.errorCount, 'problem') + (job.errorCount > job.errors.length ? ' (first ' + job.errors.length + ' shown)' : '')),
      h('ul', { class: 'rp-problems' }, ...job.errors.map((e) => h('li', {}, h('p', { class: 'why' }, e.message), h('p', { class: 'where' }, [e.path, e.dest].filter(Boolean).join('  →  ')))))));
  }
  const files = data.files || [];
  const fsec = h('section', { class: 'rp-sec' }, h('h5', {}, 'Files read back and verified (' + num(files.length + (data.moreFiles || 0)) + ')'));
  if (files.length) {
    fsec.append(h('table', { class: 'rp-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'File'), h('th', { class: 'num' }, 'Size'), h('th', {}, algo), h('th', {}, 'On'))),
      h('tbody', {}, ...files.map((f) => h('tr', {}, h('td', {}, f.file), h('td', { class: 'num' }, fmtBytes(f.size)), h('td', { class: 'hash' }, f.hash), h('td', {}, f.dests.join(', ')))))));
    if (data.moreFiles) fsec.append(h('p', { class: 'rp-note' }, 'And ' + plural(data.moreFiles, 'more file') + ' — every file is listed in the MHL report on each destination.'));
  } else {
    fsec.append(h('p', { class: 'rp-note' }, job.options.noVerify ? 'Verification was off: no file was read back, and no checksum report was written.' : 'No file was read back in this run.'));
  }
  if (job.filesSkipped > 0 && files.length) fsec.append(h('p', { class: 'rp-note' }, plural(job.filesSkipped, 'file') + ' already on the destination with the same size and date ' + (job.filesSkipped === 1 ? 'is' : 'are') + ' not listed: ' + (job.filesSkipped === 1 ? 'it was' : 'they were') + ' not read again.'));
  body.push(fsec);
  body.push(h('p', { class: 'rp-foot' }, 'G-Copy ' + data.version + (data.host ? ' · ' + data.host : '') + ' · report made ' + fmtStamp(new Date().toISOString())));
  $('rp-title').textContent = 'Copy Report — ' + job.options.sources.map(baseName).join(', ');
  $('rp-body').replaceChildren(...body);
}

$('rp-close').addEventListener('click', () => $('report').close());
$('btn-report').addEventListener('click', () => { if (state.job) openReport(state.job.id, false); });
$('rp-full').addEventListener('click', () => { if (reportData) { renderFullReport(reportData); $('rp-body').scrollTop = 0; } });
$('rp-print').addEventListener('click', () => {
  if (reportData && $('report').classList.contains('brief')) renderFullReport(reportData); // print the whole record

  document.body.classList.add('printing');
  window.print();
  setTimeout(() => document.body.classList.remove('printing'), 500);
});
window.addEventListener('afterprint', () => document.body.classList.remove('printing'));
$('rp-auto').addEventListener('change', () => store.set('autoReport', $('rp-auto').checked));

// ── history ─────────────────────────────────────────────────────────────

$('btn-history').addEventListener('click', async () => {
  $('hist-list').replaceChildren();
  $('history').showModal();
  try { renderHistory((await api('/api/history')).history); } catch { /* shown by api() */ }
});

let histClearArmed = null;

// A history row reads like a slate: the verdict, then figures in columns.
function histStatus(j) {
  const v = verdict(j);
  const okDests = (j.dests || []).filter((d) => d.complete).length;
  if (v.tone === 'ok') return j.options.noVerify ? 'Done' : 'Verified' + ((j.dests || []).length > 1 ? ' ×' + okDests : '');
  if (v.tone === 'idle') return 'Up to date';
  if (j.status === 'cancelled') return 'Cancelled';
  if (j.status === 'failed') return j.message ? 'Could not run' : 'Failed · ' + num(j.filesFailed);
  if (emptyRun(j)) return 'Nothing found';
  return 'Not verified';
}
const histFiles = (j) => (j.sources && j.sources.length ? j.sources.reduce((n, x) => n + x.files, 0) : j.filesCopied + j.filesSkipped);
const histBytes = (j) => (j.sources && j.sources.length ? j.sources.reduce((n, x) => n + x.bytes, 0) : j.bytesCopied);
const histWhat = (j) => j.options.sources.map(baseName).join(', ') + ' → ' + j.options.destinations.map(baseName).join(', ') + folderNote(j);
const hhmm = (iso) => fmtStamp(iso).slice(11, 16);

function renderHistory(items) {
  const list = $('hist-list');
  histItems = items;
  $('hist-foot').hidden = !items.length;
  $('btn-hist-copy').hidden = !items.length;
  if (!items.length) {
    list.replaceChildren(h('li', { class: 'empty' }, 'No history yet. Finished backups appear here.'));
    return;
  }
  const df = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
  const today = new Date().toDateString();
  const busy = state.mode === 'running' || state.mode === 'confirm';
  const head = h('li', { class: 'hist-head', 'aria-hidden': 'true' }, h('span'), h('span', {}, 'Backup'), h('span', {}, 'Result'), h('span', { class: 'n' }, 'Files'), h('span', { class: 'n' }, 'Size'), h('span', { class: 'n' }, 'Time'), h('span', { class: 'n' }, 'When'), h('span'));
  list.replaceChildren(head, ...items.map((j) => {
    const v = verdict(j);
    const what = histWhat(j);
    const notes = [];
    if (j.options.label) notes.push(j.options.queued ? 'Queued' : 'Scheduled · ' + j.options.label);
    if (j.status === 'failed') notes.push(j.message || plural(j.errorCount, 'problem'));
    const gone = (j.dests || []).reduce((n, d) => n + (d.removed || 0), 0);
    if (gone > 0) notes.push(num(gone) + ' cleaned up');
    const replaced = (j.dests || []).reduce((n, d) => n + (d.replaced || 0), 0);
    if (replaced > 0) notes.push(num(replaced) + ' replaced');
    const when = new Date(j.startedAt);
    const acts = h('span', { class: 'acts' },
      h('button', { class: 'btn small', type: 'button', 'aria-label': 'Report for ' + what, onclick: () => { $('history').close(); openReport(j.id, false); } }, 'Report'),
      h('button', { class: 'btn small view', type: 'button', disabled: busy, title: busy ? 'Available when the backup that is running has finished' : null, onclick: () => viewPast(j) }, j.status === 'done' ? 'View' : 'View Problems'),
      h('button', { class: 'btn small', type: 'button', 'aria-label': 'Remove ' + what + ' from the history', title: 'Takes it out of this list. The backup and its report on the destination stay.', onclick: async () => {
        try { renderHistory((await api('/api/history/remove', { id: j.id })).history); } catch { /* shown by api() */ }
      } }, 'Remove'));
    return h('li', {},
      tally(v.tone),
      h('span', { class: 'what', title: j.options.sources.concat(j.options.destinations).join('\n') }, what),
      h('span', { class: 'res' }, histStatus(j)),
      h('span', { class: 'n' }, num(histFiles(j))),
      h('span', { class: 'n' }, fmtBytes(histBytes(j))),
      h('span', { class: 'n' }, fmtDur(j.seconds)),
      h('span', { class: 'n when' }, (when.toDateString() === today ? '' : df.format(when) + ' ') + hhmm(j.startedAt)),
      acts,
      notes.length ? h('span', { class: 'detail' }, notes.join(' · ')) : null);
  }));
}

// Copy Summary: today's backups as text, to paste into a report or a message.
let histItems = [];
function historySummary(items) {
  const today = new Date().toDateString();
  const day = items.filter((j) => new Date(j.startedAt).toDateString() === today);
  const rows = day.length ? day : items.slice(0, 20);
  const date = fmtStamp(rows[0] ? rows[0].startedAt : new Date().toISOString()).slice(0, 10);
  const lines = rows.slice().reverse().map((j) => [hhmm(j.startedAt), histWhat(j), histStatus(j), plural(histFiles(j), 'file'), fmtBytes(histBytes(j)), fmtDur(j.seconds)].join('  ·  '));
  const bad = rows.filter((j) => !cleanRun(j)).length;
  return ['G-Copy — ' + (day.length ? date : 'last ' + rows.length + ' backups'), ...lines, '', plural(rows.length, 'backup') + (bad ? ' · ' + bad + ' need' + (bad === 1 ? 's' : '') + ' a look' : ' · all verified')].join('\n');
}
$('btn-hist-copy').addEventListener('click', async () => {
  const text = historySummary(histItems);
  const b = $('btn-hist-copy');
  try { await navigator.clipboard.writeText(text); } catch {
    const ta = h('textarea', {}); ta.value = text; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  b.textContent = 'Copied';
  setTimeout(() => { b.textContent = 'Copy Summary'; }, 1500);
});

$('btn-hist-clear').addEventListener('click', async () => {
  const b = $('btn-hist-clear');
  if (!histClearArmed) {
    b.textContent = 'Click Again to Clear the History';
    b.classList.add('armed');
    histClearArmed = setTimeout(() => { histClearArmed = null; b.textContent = 'Clear History…'; b.classList.remove('armed'); }, 4000);
    return;
  }
  clearTimeout(histClearArmed); histClearArmed = null;
  b.textContent = 'Clear History…'; b.classList.remove('armed');
  try { renderHistory((await api('/api/history/clear', {})).history); } catch { /* shown by api() */ }
});

// viewPast shows an earlier run's result again, the way "View Result" does
// for a scheduled run. Not while a backup is running in this window.
function viewPast(job) {
  if (state.mode === 'running' || state.mode === 'confirm') return;
  $('history').close();
  if (state.mode === 'finished' && state.job) api('/api/job/dismiss', { id: state.job.id }).catch(() => {}); // the result on screen makes way
  if (state.mode === 'setup') { // come back to these after looking
    state.saved = { sources: state.sources.map((x) => x.path), dests: state.dests.map((x) => x.path) };
  }
  state.job = null;
  applyJob(job);
  window.scrollTo(0, 0);
}

// ── schedules ───────────────────────────────────────────────────────────

const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // shown Monday first
const sched = { list: [], editing: null, armed: null };
const two = (n) => String(n).padStart(2, '0');

function fmtAt(iso) {
  const d = new Date(iso), now = new Date();
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  const hm = two(d.getHours()) + ':' + two(d.getMinutes());
  if (days === 0) return 'today ' + hm;
  if (days === 1) return 'tomorrow ' + hm;
  if (days === -1) return 'yesterday ' + hm;
  return WEEK[d.getDay()] + ', ' + MONTH[d.getMonth()] + ' ' + d.getDate() + ' ' + hm;
}

function fmtWhen(w) {
  if (w.kind === 'daily') return 'Daily at ' + w.time;
  if (w.kind === 'weekly') {
    const days = WEEK_ORDER.filter((d) => w.days.includes(d));
    const label = days.length === 5 && !days.includes(0) && !days.includes(6) ? 'weekdays' : days.map((d) => WEEK[d]).join(', ');
    return 'Weekly on ' + label + ' at ' + w.time;
  }
  return w.hours === 1 ? 'Every hour' : 'Every ' + w.hours + ' hours';
}

function fmtWhat(o) {
  const extras = [o.mirror && 'sync', o.reverify && 're-check', o.noVerify && 'not verified'].filter(Boolean);
  return o.sources.map(baseName).join(', ') + '  →  ' + o.destinations.map(baseName).join(', ') + (o.folder ? ' (' + o.folder + ')' : '') + optsNote([o.first && T('to ' + baseName(o.first) + ' first'), ...extras.map(T)]);
}

function fmtLast(l) {
  const when = 'Last run ' + fmtAt(l.at) + ' · ';
  if (l.status === 'done') return [l.unverified ? 'warn' : 'ok', when + 'done, ' + num(l.copied) + ' copied' + (l.unverified ? ' (not verified)' : '') + (l.removed ? ', ' + num(l.removed) + ' cleaned up' : '')];
  if (l.status === 'skipped') return ['warn', when + 'skipped — the disk was not connected', l.message];
  if (l.status === 'cancelled') return ['warn', when + 'cancelled'];
  return ['bad', when + 'needs a look' + (l.failed ? ' — ' + num(l.failed) + ' failed' : '') + (l.message ? ' — ' + l.message : '')];
}

async function loadSchedules() {
  schedLoaded = Date.now();
  try { sched.list = (await api('/api/schedules')).schedules; } catch { return; }
  renderNextRun();
  if ($('schedules').open) renderSchedules();
}

function renderNextRun() {
  const on = sched.list.filter((s) => s.enabled && s.nextRun);
  const next = on.slice().sort((a, b) => new Date(a.nextRun) - new Date(b.nextRun))[0];
  $('next-run').textContent = next ? '· ' + fmtAt(next.nextRun) : '';
  if (native && native.setScheduleInfo) {
    native.setScheduleInfo(on.length, next ? 'Next: ' + fmtAt(next.nextRun) + '  ' + next.name : 'No active schedules');
  }
}

function renderSchedules() {
  const list = $('sched-list');
  const ready = state.mode === 'setup' && state.sources.length > 0 && state.dests.length > 0;
  $('sched-add').disabled = !ready;
  $('sched-add').title = ready ? '' : 'First choose a source and a destination on the main screen';
  if (!sched.list.length) {
    list.replaceChildren(h('li', { class: 'empty' }, 'No schedules yet. Choose a source and a destination on the main screen, then click "Save as Schedule…".'));
    return;
  }
  list.replaceChildren(...sched.list.map((sc) => {
    const toggle = h('input', { type: 'checkbox', 'aria-label': 'Turn on ' + sc.name });
    toggle.checked = sc.enabled;
    toggle.addEventListener('change', async () => {
      try { await api('/api/schedules/' + sc.id, { enabled: toggle.checked }); } catch { toggle.checked = !toggle.checked; }
      loadSchedules();
    });
    let now = null;
    if (sc.running) now = h('p', { class: 's-now' }, 'Running now');
    else if (sc.queued) now = h('p', { class: 's-now' }, 'Waiting — runs when the current backup finishes');
    const last = sc.last ? fmtLast(sc.last) : null;
    const del = h('button', { class: 'btn ghost', type: 'button' }, 'Delete');
    del.addEventListener('click', async () => {
      if (sched.armed !== sc.id) { // ask once more
        sched.armed = sc.id;
        del.textContent = 'Really delete';
        setTimeout(() => { if (sched.armed === sc.id) { sched.armed = null; del.textContent = 'Delete'; } }, 3000);
        return;
      }
      sched.armed = null;
      try { await api('/api/schedules/' + sc.id + '/delete', {}); } catch { /* shown by api() */ }
      loadSchedules();
    });
    return h('li', { class: 'sched' + (sc.enabled ? '' : ' off') },
      h('label', { class: 'switch' }, toggle, h('span')),
      h('div', { class: 's-main' },
        h('p', { class: 's-name' }, sc.name),
        h('p', { class: 's-when' }, fmtWhen(sc.when) + (sc.enabled && sc.nextRun ? '  ·  next ' + fmtAt(sc.nextRun) : sc.enabled ? '' : '  ·  off')),
        h('p', { class: 's-what', title: sc.options.sources.concat(sc.options.destinations).join('\n') }, fmtWhat(sc.options)),
        now,
        last ? h('p', { class: 's-last ' + last[0], title: last[2] || null }, last[1]) : null,
      ),
      h('div', { class: 's-actions' },
        h('button', { class: 'btn ghost', type: 'button', disabled: sc.running || sc.queued, onclick: async () => {
          try { await api('/api/schedules/' + sc.id + '/run', {}); } catch { return; }
          $('schedules').close();
          schedule(150);
          loadSchedules();
        } }, 'Run Now'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => openEditor(sc) }, 'Edit'),
        del,
      ),
    );
  }));
}

$('btn-schedules').addEventListener('click', async () => {
  $('schedules').showModal();
  renderSchedules();
  loadSchedules();
  if (native) $('login-item').checked = await native.getLoginItem();
});
$('login-item').addEventListener('change', () => native && native.setLoginItem($('login-item').checked));
$('sched-add').addEventListener('click', () => { $('schedules').close(); openEditor(null); });
$('btn-save-sched').addEventListener('click', () => openEditor(null));

// the editor

$('se-days').replaceChildren(...WEEK_ORDER.map((d) => h('label', {},
  h('input', { type: 'checkbox', value: String(d), 'aria-label': WEEK[d] }), h('span', {}, WEEK[d]))));

// Time of day: 24-hour, like everywhere else on the screen. Minutes in
// steps of five; a schedule saved with another minute keeps it.
$('se-hour').replaceChildren(...Array.from({ length: 24 }, (_, i) => h('option', { value: two(i) }, two(i))));
function setTime(hhmm) {
  const [hh, mm] = /^\d{1,2}:\d{2}$/.test(hhmm) ? hhmm.split(':').map((x) => two(Number(x))) : ['02', '00'];
  const mins = Array.from({ length: 12 }, (_, i) => two(i * 5));
  if (!mins.includes(mm)) { mins.push(mm); mins.sort(); }
  $('se-min').replaceChildren(...mins.map((m) => h('option', { value: m }, m)));
  $('se-hour').value = hh;
  $('se-min').value = mm;
}

function editorKind() { return document.querySelector('input[name="se-kind"]:checked').value; }

function renderEditorRows() {
  const kind = editorKind();
  $('se-days-row').hidden = kind !== 'weekly';
  $('se-time-row').hidden = kind === 'hours';
  $('se-hours-row').hidden = kind !== 'hours';
}
for (const r of document.querySelectorAll('input[name="se-kind"]')) r.addEventListener('change', renderEditorRows);

function openEditor(sc) {
  sched.editing = sc;
  const opts = sc ? sc.options : options();
  const w = sc ? sc.when : { kind: 'daily', time: '02:00', days: [1, 2, 3, 4, 5], hours: 6 };
  $('se-title').textContent = sc ? 'Edit Schedule' : 'Save as Schedule';
  $('se-name').value = sc ? sc.name : opts.sources.map(baseName).join(', ') + ' → ' + opts.destinations.map(baseName).join(', ');
  document.querySelector('input[name="se-kind"][value="' + w.kind + '"]').checked = true;
  setTime(w.time || '02:00');
  $('se-hours').value = String(w.hours || 6);
  const days = w.days && w.days.length ? w.days : [1, 2, 3, 4, 5];
  for (const c of $('se-days').querySelectorAll('input')) c.checked = days.includes(Number(c.value));
  renderEditorRows();

  $('se-what').replaceChildren(
    h('b', {}, 'Source '), h('span', { class: 'names' }, opts.sources.map(baseName).join(', ')), '  →  ', h('b', {}, 'Destination '), h('span', { class: 'names' }, opts.destinations.map(baseName).join(', ')),
    [opts.folder && ' (' + opts.folder + ')', opts.first && ' · to ' + baseName(opts.first) + ' first', opts.subfolder && ' · folder named after source', opts.mirror && ' · sync', opts.reverify && ' · re-check earlier copies', opts.noVerify && ' · not verified'].filter(Boolean).join(''),
  );
  const notes = [
    h('li', {}, native ? 'Runs while G-Copy is open. Closing the window keeps G-Copy running in the menu bar.' : 'Runs only while G-Copy is running.'),
    h('li', {}, 'A run missed because the Mac was asleep or G-Copy was closed is made up once, as soon as possible.'),
    h('li', {}, 'If a disk is not connected at that time, that run is skipped and noted.'),
  ];
  if (opts.noVerify) notes.push(h('li', { class: 'warn' }, 'Verification is off: these runs copy files without checking them, and write no checksum report.'));
  if (opts.mirror) {
    notes.push(h('li', { class: 'warn' }, 'Sync: scheduled runs move files no longer in the source to _G-Copy_Removed without asking — except when the source is empty or more than 25% of a destination would be moved; then nothing is moved and it is noted.'));
  }
  $('se-notes').replaceChildren(...notes);
  $('se-err').hidden = true;
  $('se-save').disabled = false;
  $('sched-edit').showModal();
  $('se-name').select();
}

$('se-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const kind = editorKind();
  const when = { kind };
  if (kind !== 'hours') when.time = $('se-hour').value + ':' + $('se-min').value;
  if (kind === 'weekly') when.days = [...$('se-days').querySelectorAll('input:checked')].map((c) => Number(c.value));
  if (kind === 'hours') when.hours = Number($('se-hours').value);
  const body = { name: $('se-name').value, when };
  const sc = sched.editing;
  if (!sc) body.options = options();
  $('se-save').disabled = true;
  try {
    await api(sc ? '/api/schedules/' + sc.id : '/api/schedules', body);
  } catch (ex) {
    $('se-err').textContent = ex.message;
    $('se-err').hidden = false;
    $('se-save').disabled = false;
    return;
  }
  $('sched-edit').close();
  if (!sc) store.set('opts', { verify: !body.options.noVerify, subfolder: body.options.subfolder, reverify: wantRecheck(), mirror: !!body.options.mirror });
  await loadSchedules();
  $('schedules').showModal();
  renderSchedules();
});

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
  const busy = state.mode === 'running' || state.mode === 'confirm' || (bannerJob && !FINISHED.includes(bannerJob.status));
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
    $('up-title').textContent = 'G-Copy is up to date';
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
    setWedge($('up-wedge'), p / 100, 'run');
    $('up-pct').textContent = p + '%';
    btn.textContent = 'Restart to Update'; btn.disabled = true;
    $('up-hint').textContent = 'Downloading and checking the update…';
  } else {
    btn.textContent = 'Restart to Update';
    btn.disabled = busy;
    btn.title = busy ? 'Wait until the backup has finished' : '';
    $('up-hint').textContent = busy ? 'A backup is running — it will be installed after you quit G-Copy.' : 'Choose Later and it installs when you quit G-Copy.';
  }
}

function openUpdateDialog(mode = 'update') {
  UPD.mode = mode;
  $('up-err').hidden = true;
  renderUpdateDialog();
  if (!$('update-dlg').open) $('update-dlg').showModal();
}

// A new version opens the window by itself, once per version, but never
// over a backup in progress, a paused one, a sync question or another window.
let storeReady = false;
function maybeShowUpdate() {
  const st = updates.state;
  if (!native || !storeReady || !st || !st.version || !['downloading', 'ready', 'available'].includes(st.status)) return;
  if (store.get('updateShown', '') === st.version) return;
  const busy = state.mode === 'running' || state.mode === 'confirm' || (bannerJob && !FINISHED.includes(bannerJob.status));
  if (busy || document.querySelector('dialog[open]')) return;
  store.set('updateShown', st.version);
  openUpdateDialog('update');
}

async function checkNow() { // the menu's "Check for Updates…" and Try Again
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
  // when a window closes, or a backup ends, a waiting update may be shown
  for (const dlg of document.querySelectorAll('dialog')) dlg.addEventListener('close', () => setTimeout(maybeShowUpdate, 300));
}

// ── language ────────────────────────────────────────────────────────────

function setLang(l) {
  lang = l === 'ko' ? 'ko' : 'en';
  document.documentElement.lang = lang;
  const b = $('btn-lang');
  b.replaceChildren(h('span', { class: 'long' }, ko() ? 'English' : '한국어'), h('span', { class: 'short' }, ko() ? 'EN' : '한'));
  b.title = ko() ? 'Show in English' : '한국어로 보기';
  b.setAttribute('aria-label', b.title);
  koWalk(document.body);
}
$('btn-lang').addEventListener('click', () => {
  setLang(ko() ? 'en' : 'ko');
  store.set('lang', lang);
  if (state.job && (state.mode === 'finished' || state.mode === 'running' || state.mode === 'confirm')) { confirmShown = null; applyJob(state.job); }
  else renderSetup();
  if (bannerJob) renderBanner(bannerJob);
  renderSession();
  renderQueue();
  renderTails();
  renderDiskBanner();
});

// ── keyboard ────────────────────────────────────────────────────────────
//
// Return starts the backup, Space pauses or resumes it, Escape puts a
// result away (as New Backup does), Cmd+E (Ctrl+E) ejects the source disk.
// Not while typing, nor while a dialog is open (it has its own keys).

const shortcut = (btn) => { const b = $(btn); if (b && !b.hidden && !b.disabled && b.offsetParent !== null) { b.click(); return true; } return false; };

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing) return;
  if (document.querySelector('dialog[open]')) return;
  const t = e.target;
  const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  const onButton = t && /^(BUTTON|SUMMARY|A)$/.test(t.tagName);
  const mod = e.metaKey || e.ctrlKey;
  if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'e') {
    const src = state.sources.find((x) => x.ejectEl && !x.ejectEl.hidden);
    if (src && state.mode !== 'running' && state.mode !== 'confirm') { e.preventDefault(); ejectDisk(src.path); }
    return;
  }
  if (typing || mod || e.altKey) return;
  if (e.key === 'Enter' && !onButton && state.mode === 'setup') { if (shortcut('btn-start')) e.preventDefault(); return; }
  if (e.key === ' ' && !onButton && state.mode === 'running') { if (shortcut('btn-pause')) e.preventDefault(); return; }
  if (e.key === 'Escape' && state.mode === 'finished') { if (shortcut('btn-new')) e.preventDefault(); }
});

// ── start-up ────────────────────────────────────────────────────────────

// refreshDests re-reads free space and drops destinations that are no
// longer connected.
async function refreshDests() {
  const free = new Map(), gone = new Set();
  for (const d of [...state.dests]) {
    try {
      const info = await api('/api/browse?path=' + encodeURIComponent(d.path));
      free.set(d.path, [info.free ?? null, info.total ?? null, !!info.network]);
    } catch { gone.add(d.path); /* not mounted today */ }
  }
  if (state.mode !== 'setup') return;
  // Apply to the list as it is now: the user may have changed it meanwhile.
  state.dests = state.dests.filter((d) => !gone.has(d.path));
  for (const d of state.dests) if (free.has(d.path)) [d.free, d.total, d.network] = free.get(d.path);
  renderSetup();
}

(async function init() {
  await store.load();
  storeReady = true;
  const o = store.get('opts', null);
  if (o) {
    // Verification is on every time G-Copy opens: turning it off is for one
    // backup, never something the next person inherits without noticing.
    $('opt-verify').checked = true;
    $('opt-subfolder').checked = o.subfolder !== false;
    $('opt-reverify').checked = recheckWanted = !!o.reverify;
    $('opt-mirror').checked = !!o.mirror;
  }
  $('rp-auto').checked = store.get('autoReport', true) !== false;
  loadDay();
  $('opt-first').checked = store.get('first', {}).on === true;
  $('opt-copies').value = String(store.get('copies', 2));
  setLang(store.get('lang', 'en'));
  renderSetup();
  let job;
  try {
    state.volumes = (await api('/api/volumes')).volumes;
    volsAt = Date.now();
    noticeDisks(); // the disks already there are not news
    job = await api('/api/job');
  } catch { schedule(1500); return; }
  loadSchedules();
  try { auditNow = await api('/api/audit'); if (auditBusy()) { renderAudit(); pollAudit(); } else auditTold = auditNow.id; } catch { /* shown by api() */ }
  if (job.status !== 'idle' && !(job.options && job.options.label)) {
    applyJob(job); // a backup someone started (this window was reloaded)
    schedule(state.mode === 'running' || state.mode === 'confirm' ? 400 : 3000);
    return;
  }
  if (job.status !== 'idle') renderBanner(job); // a scheduled run: do not take over
  // Remember where backups went last time: the NAS path rarely changes.
  state.dests = store.get('dests', []).map((p) => ({ ...item(p), fromLast: true }));
  refreshDests();
  schedule(job.status !== 'idle' ? 1000 : 3000);
})();
