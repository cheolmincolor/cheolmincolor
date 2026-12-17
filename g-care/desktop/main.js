'use strict';

// G-Care desktop shell.
//
// The engine is a separate program (built from the Go code one folder up).
// This shell starts it, shows its interface in an app window, and adds what
// only a desktop app can do: the menu bar icon with its readings and
// popover, system notifications when a threshold is crossed, the login
// item and self-update.

const { app, BrowserWindow, Menu, Notification, Tray, dialog, ipcMain, nativeImage, screen: displays, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { Updater } = require('./updater');
const { Launch } = require('./launch');
const strings = require('./strings');
const graph = require('./graph');
const popoverState = require('./popover-state');
const pkg = require('./package.json');

let engine = null;        // child process
let engineOrigin = '';    // e.g. http://127.0.0.1:51234
let engineToken = '';     // the session token from the engine's address
let engineGone = null;    // resolves when the engine has exited
let win = null;
let popover = null;       // the menu bar popover window
let popoverHiddenAt = 0;  // when it last hid (a click that hides it must not reopen it)
// The v0.5 item popovers (popover-state.js decides; see togglePopover):
let popoverAnchor = null;     // the menu bar item ('cpu', ...) the popover is (or was last) under
let popoverItem = null;       // what its page shows: a menu bar item or 'all'
let popoverLoadedItem = null; // what the page was loaded with (tray.html?item=<id>; 'all': no ?item=)
let popoverPageItem = null;   // what the page last said it shows (its height reports name it)
let popoverMode = '';         // the popoverMode setting as last applied ('item' | 'all')
// The menu bar items: one Tray per enabled entry of the menuBarItems
// setting, keyed by item name ("storage" | "cpu" | ...), in the spec's
// order (strings.MENU_BAR_ITEMS). `trayItems` is the order they were
// made in; `tray` stays the storage item (or the first one) for the code
// that needs any one of them.
const trays = new Map();
let trayItems = [];
let tray = null;
let linuxTraysNoted = false; // Linux gets the first item only; said once in the log
let closingOnPurpose = false;
let shuttingDown = false;
let quitting = false;     // the app is quitting (not just its window closing)
let updater = null;
let relaunchAfterUpdate = false; // "Restart to Update" was clicked
let swapStarted = false;
let launching = true;      // the launch screen is still up

// What the engine last reported (see pollStatus and pollClean).
let status = null;        // GET /api/status
let live = null;          // GET /api/live?history=0 (null until read, or without /api/live)
let settings = {};        // GET /api/settings
// The last graph.MAX_SAMPLES live samples, one ring per series, for the
// menu bar mini graphs (the v0.4 spec): fed by pollLive, cleared when the
// interval changes (the engine forgets its history then too), when a live
// poll fails, or when the live poll stops. The storage bar needs no ring (/api/status, the fullest disk).
// gpu is the busiest GPU's pct (v0.6); it is emptied by a sample without a
// GPU, so a GPU that comes back starts a fresh graph rather than one with
// false zeros in it.
const liveRings = { user: [], sys: [], gpu: [], memory: [], down: [], up: [], read: [], write: [] };
let liveRingAt = null;    // the `at` of the sample last pushed (a repeated document is not pushed twice)
// gpuSample is the last live sample (a document with figures, not the
// empty one before the engine's first sample) as far as the gpu menu bar
// item goes: the item shows while it has a GPU (strings.enabledMenuBarItems).
// A failed poll leaves it as it was — the engine still has its GPU, and
// the row of items is not made again for a missed reading — while an
// engine without /api/live and the live poll stopping clear it.
let gpuSample = null;
let cleanRunning = false; // GET /api/clean says a cleanup is in progress
const seenAlerts = new Set(); // alert ids already shown as a notification

// ── language ─────────────────────────────────────────────────────────────

// The shell speaks English or Korean, as the Language setting says
// ("system" follows the system locale). The dictionary is in strings.js;
// `lang` is the language resolved last, and every word the shell shows
// goes through tr().
let lang = 'en';
const tr = (key, vars) => strings.tr(lang, key, vars);

function resolveLanguage() {
  let locale = '';
  try { locale = app.getLocale(); } catch { /* before ready: English */ }
  return strings.resolveLanguage(settings.language, locale);
}

// applyLanguage re-resolves the language and, when it changed, rebuilds
// what is built once and kept: the application menu, the menu bar's
// context menu (where it is set rather than popped up) and its tooltip.
function applyLanguage() {
  const next = resolveLanguage();
  if (next === lang) return;
  lang = next;
  buildMenu();
  if (trays.size) {
    if (process.platform !== 'darwin') for (const t of trays.values()) t.setContextMenu(trayMenu());
    updateTrays();
  }
}

// The popover is 320 wide and, per the v0.5 item popovers spec, 260–680
// high as its content needs: tray.js reports the content height after each
// render ('tray-height') and popoverH follows it within the bounds
// (popover-state.clampHeight; tray.css has the same ones).
const { POPOVER_W } = popoverState;
let popoverH = popoverState.POPOVER_START_H;
const DEFAULT_POLL_SEC = 60, MIN_POLL_SEC = 15, CLEAN_POLL_MS = 3000;
const LIVE_MISSING_RETRY_MS = 60000; // /api/live answered 404 (an older engine): ask again this much later

// shell.json keeps the shell's own few bits (what the user has been told).
const shellPrefsPath = () => path.join(app.getPath('userData'), 'shell.json');
let shellPrefs = { toldAboutBackground: false };
function loadShellPrefs() {
  try { Object.assign(shellPrefs, JSON.parse(fs.readFileSync(shellPrefsPath(), 'utf8'))); } catch { /* defaults */ }
}
function saveShellPrefs() {
  try { fs.writeFileSync(shellPrefsPath(), JSON.stringify(shellPrefs)); } catch { /* not important */ }
}

function enginePath() {
  if (process.env.GCARE_ENGINE) return process.env.GCARE_ENGINE;
  const name = process.platform === 'win32' ? 'gcare-engine.exe' : 'gcare-engine';
  return path.join(app.isPackaged ? process.resourcesPath : __dirname, 'engine', name);
}

// startEngine launches the engine and resolves with the address it prints.
function startEngine(onSpawn) {
  return new Promise((resolve, reject) => {
    const extra = (process.env.GCARE_ENGINE_ARGS || '').split(' ').filter(Boolean);
    const child = spawn(enginePath(), ['-desktop', ...extra], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    engine = child;
    if (onSpawn) child.once('spawn', onSpawn);
    engineGone = new Promise((done) => child.once('exit', done));

    let out = '';
    let settled = false;
    // The message is for the log (English); key and vars word it for the
    // user through the dictionary (see startProblem).
    const fail = (msg, key, vars) => { if (!settled) { settled = true; reject(Object.assign(new Error(msg), { key, vars })); } };
    const timer = setTimeout(() => fail('The engine did not respond within 10 seconds.', 'engineNoAnswer'), 10000);

    // `out` is kept only until the engine has started (its address, or the
    // reason it did not come) and never beyond a few KB: the engine's log
    // lines (stderr) must not pile up in the shell for as long as it runs.
    const keep = (d) => { if (settled) return; out += d; if (out.length > 8192) out = out.slice(-4096); };
    child.stdout.on('data', (d) => {
      if (settled) return;
      keep(d);
      const m = out.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]+/);
      if (m) { settled = true; clearTimeout(timer); resolve(m[0]); }
    });
    child.stderr.on('data', keep);
    child.once('error', (e) => {
      clearTimeout(timer);
      if (engine === child && child.pid === undefined) engine = null; // it never ran: nothing to wait for when quitting
      fail('Cannot start the engine: ' + e.message, 'engineCannotStart', { detail: e.message });
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      const wasUp = settled; // it had started: this is a crash, not a failed start
      fail('The engine exited right after starting (code ' + code + '). ' + out.trim().slice(-300), 'engineExitedEarly', { code });
      if (wasUp && !shuttingDown) engineDied(code);
    });
  });
}

// stopEngine closes the engine's stdin, which it takes as the signal to
// cancel any scan or cleanup in flight and exit.
async function stopEngine() {
  if (!engine || engine.exitCode !== null) return;
  try { engine.stdin.end(); } catch { /* already closed */ }
  const timeout = new Promise((r) => setTimeout(() => r('timeout'), 15000));
  if ((await Promise.race([engineGone, timeout])) === 'timeout') engine.kill();
}

function engineDied(code) {
  if (shuttingDown) return;
  dialog.showErrorBox('G-Care', tr('engineStopped', { code }));
  shuttingDown = true;
  app.quit();
}

// Both windows show the engine's pages and nothing else; other links go
// to the browser. Neither is throttled while hidden: the main window keeps
// up with the engine, and the popover draws a change of item while hidden,
// so the window shows the new item and not, for a frame, the one before.
// Unthrottled, a page's visibilityState stays 'visible' while its window
// is hidden, so the popover's page is told instead ('tray-visible', see
// tellPopoverShown) and polls the engine only while it is on screen.
function webPreferences() {
  return {
    backgroundThrottling: false,
    preload: path.join(__dirname, 'preload.js'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    spellcheck: false,
  };
}
function lockToEngine(bw) {
  bw.webContents.on('will-navigate', (e, to) => { if (new URL(to).origin !== engineOrigin) e.preventDefault(); });
  bw.webContents.setWindowOpenHandler(({ url: to }) => {
    if (/^https?:\/\//.test(to) && new URL(to).origin !== engineOrigin) shell.openExternal(to);
    return { action: 'deny' };
  });
}

function createWindow(url) {
  const u = new URL(url);
  engineOrigin = u.origin;
  engineToken = u.searchParams.get('token') || '';
  win = new BrowserWindow({
    width: 1120, height: 800, minWidth: 860, minHeight: 560,
    title: 'G-Care',
    backgroundColor: '#121212', // same as the page (--bg), so there is no white flash while it loads
    autoHideMenuBar: true,
    show: false, // shown when the launch screen is done
    webPreferences: webPreferences(),
  });
  lockToEngine(win);

  // Closing the window never ends G-Care: it keeps watching from the menu bar.
  win.on('close', (e) => {
    if (quitting || closingOnPurpose) return;
    e.preventDefault();
    win.hide();
    if (!shellPrefs.toldAboutBackground) {
      shellPrefs.toldAboutBackground = true;
      saveShellPrefs();
      if (Notification.isSupported()) {
        const n = new Notification({ title: 'G-Care', body: tr('backgroundNote') });
        n.on('click', showWindow);
        n.show();
      }
    }
  });
  win.on('closed', () => { win = null; });
  // Leaving the window (for the menu bar, say) right after a change in
  // Settings: the shell follows the new language and menu bar figure now.
  win.on('blur', () => { if (!launching) refreshSettings().then(updateTrays); });

  win.loadURL(url);
}

// askStopClean asks before a running cleanup is cut short; true = quit anyway.
function askStopClean() {
  const box = {
    type: 'warning',
    buttons: [tr('stopCleanKeep'), tr('stopCleanQuit')],
    defaultId: 0,
    cancelId: 0,
    message: tr('stopCleanMessage'),
    detail: tr('stopCleanDetail'),
  };
  return (win && win.isVisible() ? dialog.showMessageBoxSync(win, box) : dialog.showMessageBoxSync(box)) === 1;
}

function showWindow() {
  if (!win || launching) return;
  hidePopover();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// scanNow opens the window and asks the page to start a scan.
function scanNow() {
  showWindow();
  if (win && !win.isDestroyed()) win.webContents.send('scan-now');
}

// ── engine readings ──────────────────────────────────────────────────────

// apiGet reads one JSON answer from the engine, signed in with its token.
// Every request in flight is kept in `inflight` so that quitting can cut
// them short (stopPolling) instead of waiting on the engine.
const inflight = new Set();
function apiGet(p) {
  return new Promise((resolve, reject) => {
    if (pollingStopped) { reject(new Error(p + ': quitting')); return; }
    const req = http.get(engineOrigin + p, { headers: { Cookie: 'gcare_session=' + engineToken } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) { reject(new Error(p + ' answered ' + res.statusCode)); return; }
        try { resolve(JSON.parse(body)); } catch { reject(new Error(p + ' did not answer with JSON')); }
      });
    });
    inflight.add(req);
    req.on('close', () => inflight.delete(req));
    req.setTimeout(5000, () => req.destroy(new Error(p + ': no answer within 5 seconds')));
    req.on('error', reject);
  });
}

// stopPolling ends every poll for good (will-quit): the timers are
// cleared, nothing re-arms them, and the requests in flight are aborted.
let pollingStopped = false;
function stopPolling() {
  pollingStopped = true;
  clearTimeout(statusTimer);
  clearTimeout(cleanTimer);
  clearTimeout(liveTimer);
  statusTimer = cleanTimer = liveTimer = null;
  for (const req of inflight) { try { req.destroy(new Error('quitting')); } catch { /* already closed */ } }
  inflight.clear();
}

// refreshSettings reads the settings (a small local answer) and applies
// what the shell takes from them: the poll pace, the menu bar figure and
// the language. It runs with every status poll, when the main window
// loses focus (the Settings screen was just used) and before the menu bar
// menu pops up, so a change of Language reaches the shell at once.
async function refreshSettings() {
  if (shuttingDown || !engineOrigin) return;
  try {
    const s = await apiGet('/api/settings');
    settings = s && typeof s === 'object' ? s : {};
    const n = Number(settings.sampleSec);
    pollSec = Number.isFinite(n) && n > 0 ? Math.max(MIN_POLL_SEC, Math.floor(n)) : DEFAULT_POLL_SEC;
    const sec = strings.liveSeconds(settings);
    if (sec !== liveSec) { liveSec = sec; clearLiveRings(); } // a new time axis: the graphs start over, as the engine's history does
    applyLanguage();
    syncTrays();       // the menu bar items follow the menuBarItems setting
    syncLivePolling(); // and /api/live is read only while one of them needs it
    followPopoverMode(); // an open popover follows a change of popoverMode
  } catch (e) {
    if (!shuttingDown && !pollingStopped) console.log('[settings] ' + e.message);
  }
}

// pollStatus keeps the latest readings even while the window is hidden, so
// the menu bar and the notifications work without it. The pace follows the
// engine's sample period.
let pollSec = DEFAULT_POLL_SEC;
let statusTimer = null;
async function pollStatus() {
  if (shuttingDown || !engineOrigin) return;
  await refreshSettings();
  try {
    const s = await apiGet('/api/status');
    if (s && typeof s === 'object') { status = s; notifyAlerts(s.alerts, s.disks); }
  } catch (e) {
    if (!shuttingDown && !pollingStopped) console.log('[status] ' + e.message);
  }
  if (shuttingDown || pollingStopped) return; // quit began while waiting: will-quit has cleared the timers
  updateTrays();
  statusTimer = setTimeout(pollStatus, pollSec * 1000);
}

// pollLive reads the live document (CPU, memory, network, disk I/O,
// battery; no history) every liveSec seconds for the menu bar items other
// than storage. It runs only while one of them is enabled (syncLivePolling)
// — with the storage item alone the shell polls /api/status only, as in
// v0.1. An engine without /api/live (404) leaves `live` null, so the items
// show "—", and is asked again only once a minute. A failed poll empties
// the graph rings too, so the graphs agree with the "—". After each poll
// the row of items is checked against the gpu reading (syncTrays), so the
// gpu item appears with the first sample that has a GPU and goes when a
// sample says "gpu": null; a row that did not change is left alone.
let liveSec = 2;
let liveTimer = null;
let livePolling = false;
let liveBusy = false; // a pollLive is running (so a second loop is never started)
let liveMissingNoted = false;
async function pollLive() {
  if (shuttingDown || pollingStopped || !livePolling || !engineOrigin || liveBusy) return;
  liveBusy = true;
  clearTimeout(liveTimer);
  liveTimer = null;
  let wait = liveSec * 1000;
  try {
    const l = await apiGet('/api/live?history=0');
    live = l && typeof l === 'object' ? l : null;
    if (live) pushLiveSample(live);
    liveMissingNoted = false;
  } catch (e) {
    // No reading: the titles say "—", and the graphs start over empty
    // rather than keep showing the last samples as if they were live (and
    // the next sample is not joined to the old ones across the gap).
    live = null;
    clearLiveRings();
    if (/answered 404/.test(e.message)) {
      wait = LIVE_MISSING_RETRY_MS;
      setGpuSample(null); // an engine without /api/live has no GPU reading either
      if (!liveMissingNoted) { liveMissingNoted = true; console.log('[live] the engine has no /api/live: the live menu bar items show —'); }
    } else if (!shuttingDown && !pollingStopped) console.log('[live] ' + e.message);
  }
  liveBusy = false;
  if (shuttingDown || pollingStopped || !livePolling) return;
  syncTrays(); // the gpu item comes or goes with its reading (costs nothing when the row is unchanged)
  updateTrays();
  liveTimer = setTimeout(pollLive, wait);
}

// setGpuSample keeps the sample the gpu item follows.
function setGpuSample(l) {
  gpuSample = l && typeof l === 'object' ? l : null;
}

// syncLivePolling starts or stops the live poll as the enabled menu bar
// items say: any item but storage needs it. The gpu item is in the menu
// bar only once a live sample has a GPU, so it is counted when it is
// switched on and would have its place (not on Linux behind another
// item): without that, storage + gpu would never poll to find the GPU.
const GPU_PRESENT = Object.freeze({ gpu: Object.freeze([Object.freeze({ pct: 0 })]) });
function syncLivePolling() {
  const need = trayItems.some((k) => k !== 'storage') || trayItemsFor(GPU_PRESENT).includes('gpu');
  if (need && !livePolling) {
    livePolling = true;
    if (engineOrigin && !launching) pollLive(); // else launch() starts it once the launch screen is done
  } else if (!need && livePolling) {
    livePolling = false;
    clearTimeout(liveTimer);
    liveTimer = null;
    live = null;
    setGpuSample(null);
    clearLiveRings();
  }
}

// pushLiveSample appends one live document's figures to the rings, once
// per sample (told apart by its `at`). The document the engine serves
// before its first sample (every figure zero, no cores, no memory total)
// is not a sample and is left out, so a graph never starts with a false 0.
function pushLiveSample(l) {
  const at = l.at;
  if (at !== undefined && at === liveRingAt) return;
  const cpu = l.cpu && typeof l.cpu === 'object' ? l.cpu : {};
  const mem = l.memory && typeof l.memory === 'object' ? l.memory : {};
  if (!(Number(cpu.cores) > 0 || Number(mem.total) > 0)) return;
  liveRingAt = at;
  setGpuSample(l);
  const net = l.network && typeof l.network === 'object' ? l.network : {};
  const dio = l.diskIO && typeof l.diskIO === 'object' ? l.diskIO : {};
  pushRing('user', cpu.user);
  pushRing('sys', cpu.sys);
  const gpu = strings.liveGpuPct(l); // the busiest GPU; NaN without one
  if (Number.isFinite(gpu)) pushRing('gpu', gpu);
  else liveRings.gpu.length = 0;
  pushRing('memory', mem.pct);
  pushRing('down', net.down);
  pushRing('up', net.up);
  pushRing('read', dio.read);
  pushRing('write', dio.write);
}
function pushRing(k, v) {
  const n = Number(v);
  const ring = liveRings[k];
  ring.push(Number.isFinite(n) && n > 0 ? n : 0);
  if (ring.length > graph.MAX_SAMPLES) ring.splice(0, ring.length - graph.MAX_SAMPLES);
}
function clearLiveRings() {
  for (const k of Object.keys(liveRings)) liveRings[k].length = 0;
  liveRingAt = null;
}

// notifyAlerts shows each alert once: the engine issues a new id every time
// a threshold is crossed, and an id already seen is never repeated. The
// text is worded here from the alert's kind, name and percent so it comes
// in the shell's language; an alert without them keeps the engine's text.
// `disks` (the same status's list) tells a network volume from a local
// disk, so a full NAS is called one.
function notifyAlerts(alerts, disks) {
  if (!Array.isArray(alerts)) return;
  for (const a of alerts) {
    if (!a || typeof a !== 'object' || !a.id || seenAlerts.has(a.id)) continue;
    seenAlerts.add(a.id);
    if (!Notification.isSupported()) continue;
    const body = strings.alertText(lang, a, disks).slice(0, 300);
    if (!body) continue;
    const n = new Notification({ title: 'G-Care', body });
    // A memory alert names the apps using the most memory (v0.5): its
    // click opens the window at the Monitor's apps card, where they can be quit.
    n.on('click', a.kind === 'memory' ? showMemoryApps : showWindow);
    n.show();
  }
}

// showMemoryApps opens the window and asks the page to show the apps
// using the most memory.
function showMemoryApps() {
  showWindow();
  if (win && !win.isDestroyed() && !launching) win.webContents.send('show-memory-apps');
}

// pollClean follows a cleanup so that quitting in the middle of one can
// ask first. It only asks the engine while the window is visible (a
// cleanup is started from there) or while one is known to be running.
let cleanTimer = null;
async function pollClean() {
  if (shuttingDown || !engineOrigin) return;
  if (cleanRunning || (win && !win.isDestroyed() && win.isVisible())) {
    try {
      const c = await apiGet('/api/clean');
      cleanRunning = !!(c && typeof c === 'object' && c.status === 'applying'); // clean.StatusApplying
    } catch (e) {
      cleanRunning = false;
      if (!shuttingDown && !pollingStopped && !/answered 404/.test(e.message)) console.log('[clean] ' + e.message);
    }
  }
  if (shuttingDown || pollingStopped) return;
  cleanTimer = setTimeout(pollClean, CLEAN_POLL_MS);
}

// ── menu bar ─────────────────────────────────────────────────────────────
//
// Each item is a Tray with an image and a title. With the menuBarGraphs
// setting on (the default; an older engine has no such key) the image is
// the item's mini graph from graph.js, in colour, drawn from the live
// rings; off, it is the item's template icon. With menuBarText off the
// title is empty (both off: the icon alone). Both are re-applied on every
// poll, since refreshSettings runs with each one.

const pct = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) + '%' : '');
// fullestDisk is the volume the storage item stands for: the fullest of
// the local disks and the connected network volumes (a NAS whose mount is
// gone is left out: its figure is the last one seen, not the state now).
function fullestDisk() {
  return strings.fullestDisk(status && status.disks);
}
function worstDiskPct() {
  const d = fullestDisk();
  const p = d ? Number(d.pct) : NaN;
  return Number.isFinite(p) ? p : NaN;
}
function pressureWord() {
  const p = status && status.memory ? status.memory.pressure : undefined;
  if (typeof p === 'string' && p) return p.toLowerCase();
  if (p === 1) return 'normal';
  if (p === 2) return 'warning';
  if (p === 4) return 'critical';
  return '';
}

// The text next to the storage item's icon: the fullest disk, CPU or
// memory, as chosen in Settings (the v0.1 menu bar figure).
function trayTitle() {
  const what = settings.menuBar || 'disk';
  if (what === 'none' || !status) return '';
  let t = '';
  if (what === 'disk') t = pct(worstDiskPct());
  else if (what === 'cpu') t = pct(status.cpu && status.cpu.pct);
  else if (what === 'memory') t = pct(status.memory && status.memory.pct);
  return t ? ' ' + t : '';
}

// "Disk 91%" for a local disk; a network volume is named, since there may
// be several and the menu bar does not say which: "NAS 'media' 91%".
function trayTooltip() {
  if (!status) return tr('tipStarting');
  const parts = [];
  const disk = fullestDisk();
  const d = pct(worstDiskPct());
  if (d) parts.push(strings.isNetworkDisk(disk) ? tr('tipNas', { name: disk.name, v: d }) : tr('tipDisk', { v: d }));
  const m = strings.pressureText(lang, pressureWord()) || pct(status.memory && status.memory.pct);
  if (m) parts.push(tr('tipMemory', { v: m }));
  return 'G-Care' + (parts.length ? ' — ' + parts.join(' · ') : '');
}

// The title and tooltip of one item: storage from /api/status (above), the
// live items from /api/live (strings.liveTitle / liveTooltip, which show
// "—" and say so while there is no live document).
function itemTitle(item) {
  return item === 'storage' ? trayTitle() : ' ' + strings.liveTitle(item, live);
}
function itemTooltip(item) {
  return item === 'storage' ? trayTooltip() : 'G-Care — ' + strings.liveTooltip(lang, item, live);
}

// The v0.4 settings behind the menu bar graphs; a missing key means on.
const menuBarGraphsOn = () => settings.menuBarGraphs !== false;
const menuBarTextOn = () => settings.menuBarText !== false;

// itemGraphData is what graph.render draws for one item: the live rings
// for cpu, gpu, memory, network and disk I/O; the live battery; the fullest
// connected disk for storage, with its level from the engine's disk
// thresholds (diskWarn / diskBad). No reading → {} (the empty graph).
function itemGraphData(item) {
  switch (item) {
    case 'cpu': return { user: liveRings.user, sys: liveRings.sys };
    case 'gpu': return { pct: liveRings.gpu };
    case 'memory': return { pct: liveRings.memory };
    case 'network': return { down: liveRings.down, up: liveRings.up };
    case 'diskio': return { read: liveRings.read, write: liveRings.write };
    case 'battery': {
      const b = live && live.battery;
      return b && typeof b === 'object' ? { pct: b.pct, charging: b.charging === true } : {};
    }
    case 'storage': {
      const d = fullestDisk();
      return d ? { pct: d.pct, level: strings.diskLevel(d.pct, settings, d.level) } : {};
    }
    default: return {};
  }
}

// applyTrayImage sets one item's image: its graph (rendered only when the
// values it shows have changed since the image last set, which dataKey
// tells cheaply) or, with the graphs off, its template icon. The key of
// the image each item has now is in trayImageKeys ('icon' for the icon).
// A render that fails (it never should) falls back to the icon and is
// logged once per item.
const trayImageKeys = new Map();
const trayGraphFailed = new Set();
function applyTrayImage(item, t) {
  if (!menuBarGraphsOn() || trayGraphFailed.has(item)) {
    if (trayImageKeys.get(item) === 'icon') return;
    t.setImage(trayIcon(item));
    trayImageKeys.set(item, 'icon');
    return;
  }
  const data = itemGraphData(item);
  let key, png;
  try {
    key = graph.dataKey(item, data);
    if (trayImageKeys.get(item) === key) return;
    png = graph.render(item, data, { scale: 2 });
  } catch (e) {
    trayGraphFailed.add(item);
    console.log('[tray] the ' + item + ' graph could not be drawn (' + e.message + '): showing its icon');
    applyTrayImage(item, t);
    return;
  }
  t.setImage(nativeImage.createFromBuffer(png, { scaleFactor: 2 })); // in colour: not a template image
  trayImageKeys.set(item, key);
}

// Built on demand (macOS pops it up on a right click) or set again by
// applyLanguage (Linux keeps it), so it is always in the current language.
function trayMenu() {
  return Menu.buildFromTemplate([
    { label: tr('menuOpen'), click: showWindow },
    { label: tr('menuScan'), click: scanNow },
    { type: 'separator' },
    { label: tr('menuQuit'), click: () => app.quit() },
  ]);
}

// popTrayMenu pops the menu up under the item that was right-clicked, in
// the language the settings say now; the settings are read first, but
// never waited for longer than a moment.
async function popTrayMenu(t) {
  await Promise.race([refreshSettings(), new Promise((r) => setTimeout(r, 700))]);
  const target = t && !t.isDestroyed() ? t : tray;
  if (target && !target.isDestroyed()) target.popUpContextMenu(trayMenu());
}

// wantedTrayItems is the list of items the menu bar should show now: the
// menuBarItems setting in the spec's order (storage alone without it),
// gpu only while the last live sample has a GPU. Linux may not take
// several Tray instances, so it gets the first one.
function trayItemsFor(gpuDoc) {
  const items = strings.enabledMenuBarItems(settings, gpuDoc);
  return process.platform !== 'darwin' ? items.slice(0, 1) : items;
}
function wantedTrayItems() {
  const all = strings.enabledMenuBarItems(settings, gpuSample);
  if (process.platform !== 'darwin' && all.length > 1 && !linuxTraysNoted) {
    linuxTraysNoted = true;
    console.log('[tray] only one menu bar item on this system: ' + all[0] + ' (skipped: ' + all.slice(1).join(', ') + ')');
  }
  return trayItemsFor(gpuSample);
}

// trayIconPath is the icon of one menu bar item: assets/tray-<item>Template.png
// (storage, cpu, gpu, memory, network, diskio, battery; each with a @2x next to
// it, which createFromPath picks up by itself). The names end in
// "Template" so macOS draws them black or white as the menu bar is. An
// item without its own file gets the default gauge (trayTemplate.png),
// and the log says so once per item.
const trayIconMissingNoted = new Set();
function trayIconPath(item) {
  const own = path.join(__dirname, 'assets', 'tray-' + item + 'Template.png');
  if (fs.existsSync(own)) return own;
  if (!trayIconMissingNoted.has(item)) {
    trayIconMissingNoted.add(item);
    console.log('[tray] no icon for the ' + item + ' item (' + own + '): using the default');
  }
  return path.join(__dirname, 'assets', 'trayTemplate.png');
}

// trayIcon is the item's template icon as a nativeImage.
function trayIcon(item) {
  const img = nativeImage.createFromPath(trayIconPath(item));
  img.setTemplateImage(true);
  return img;
}

// makeTray creates one menu bar item with its icon (updateTrays puts the
// graph in its place right after): a left click opens the popover under
// it, a right click the common menu.
function makeTray(item) {
  const t = new Tray(trayIcon(item));
  trayImageKeys.set(item, 'icon');
  if (process.platform === 'darwin') {
    t.on('click', () => togglePopover(item));
    t.on('right-click', () => popTrayMenu(t));
  } else {
    t.setContextMenu(trayMenu()); // click events do not come on Linux: the menu is the way in
  }
  return t;
}

// syncTrays makes the menu bar agree with the settings (and the gpu item
// with its reading): when the list of items changed, every item is made
// again in order. (macOS puts a new status item to the left of the app's
// existing ones, so they are made last to first, and the whole row is
// rebuilt rather than patched so the order holds.) An unchanged list
// costs nothing here, so it runs after every live poll too. When making an item
// fails (no menu bar on this system), the items made so far are destroyed
// too — none may be left in the bar unattended — and the rebuild is not
// tried again before TRAY_RETRY_MS have passed, not on every poll.
const TRAY_RETRY_MS = 60000;
let traysRetryAt = 0;
function destroyTrays() {
  for (const t of trays.values()) { try { t.destroy(); } catch { /* already gone */ } }
  trays.clear();
  trayImageKeys.clear();
  trayItems = [];
  tray = null;
}
function syncTrays() {
  const wanted = wantedTrayItems();
  if (wanted.join() === trayItems.join()) return;
  if (Date.now() < traysRetryAt) return;
  try {
    destroyTrays();
    for (const item of [...wanted].reverse()) trays.set(item, makeTray(item));
    trayItems = wanted.filter((k) => trays.has(k));
    tray = trays.get('storage') || trays.get(trayItems[0]) || null;
    updateTrays();
    // An open popover is placed again under its item (made anew, maybe
    // elsewhere in the bar), or closes when its item is gone.
    if (popoverVisible()) applyPopover(popoverState.next(popoverNow(), { type: 'items', items: trayItems }));
  } catch (e) {
    console.log('[tray] ' + e.message); // no menu bar on this system
    destroyTrays();
    traysRetryAt = Date.now() + TRAY_RETRY_MS;
  }
}

// updateTrays writes every item's image, title and tooltip from the
// latest readings and the settings (menuBarGraphs, menuBarText). Digits
// are monospaced so a changing figure does not make the menu bar jitter.
function updateTrays() {
  if (!trays.size) { syncTrays(); return; }
  const text = menuBarTextOn();
  for (const [item, t] of trays) {
    try {
      if (t.isDestroyed()) continue;
      t.setToolTip(itemTooltip(item));
      applyTrayImage(item, t);
      if (process.platform === 'darwin') t.setTitle(text ? itemTitle(item) : '', { fontType: 'monospacedDigit' });
    } catch { /* no menu bar on this system */ }
  }
}

// The popover: a small frameless window under the menu bar icon with the
// engine's tray.html. It shares the main window's session (so the engine's
// cookie), hides when it loses focus, and is made once and then reused:
// the item popovers of v0.5 are the same window, told which item to show.
// The load says it in the address (tray.html?item=<id>; the full popover,
// "all", has no ?item=); after that the 'tray-item' message names one of
// the 7 menu bar items (gpu since v0.6), and going to "all" loads
// tray.html again (showInPage).
function createPopover(item) {
  popover = new BrowserWindow({
    width: POPOVER_W, height: popoverH,
    show: false, frame: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: true,
    backgroundColor: '#121212',
    webPreferences: webPreferences(),
  });
  lockToEngine(popover);
  popover.setMenuBarVisibility(false);
  try { popover.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch { /* not everywhere */ }
  popover.on('blur', () => applyPopover(popoverState.next(popoverNow(), { type: 'blur' })));
  popover.on('closed', () => { popover = null; popoverItem = popoverLoadedItem = popoverPageItem = null; });
  // A page loaded (again) is told whether it is on screen (a message sent
  // while it loaded is lost), and, when its address names another item
  // than the one it should show, the right one.
  popover.webContents.on('did-finish-load', () => {
    tellPopoverShown(popoverVisible());
    if (popoverItem && popoverItem !== popoverLoadedItem) showInPage(popoverItem, true);
  });
  loadPopoverPage(popoverState.isPopoverItem(item) ? item : 'all');
}

// loadPopoverPage loads tray.html for an item (?item=<id>), or for the
// full popover (no ?item=). The main window's session cookie signs it in.
function loadPopoverPage(item) {
  popoverItem = popoverLoadedItem = item;
  popoverPageItem = null;
  popover.loadURL(engineOrigin + '/tray.html' + popoverState.pageQuery(item));
}

// showInPage has the popover's page show another item. A menu bar item
// goes by the 'tray-item' message, whose value is exactly one of storage |
// cpu | gpu | memory | network | diskio | battery (checked here before it is
// sent); the full popover ("all") by loading tray.html again without
// ?item=. Either way the page reports its height, naming what it shows.
// True when the page was told something new.
function showInPage(item, again) {
  if (!popoverState.isPopoverItem(item) || !popover || popover.isDestroyed()) return false;
  if (item === popoverItem && !again) return false;
  if (popoverState.isMenuItem(item)) {
    popoverItem = item;
    popover.webContents.send('tray-item', item);
  } else loadPopoverPage(item);
  return true;
}

// tellPopoverShown tells the popover's page whether it is on screen, so it
// polls the engine only then (see webPreferences: its visibilityState
// cannot say it). A boolean only.
function tellPopoverShown(shown) {
  if (!popover || popover.isDestroyed()) return;
  popover.webContents.send('tray-visible', shown === true);
}

const popoverVisible = () => !!(popover && !popover.isDestroyed() && popover.isVisible());

// popoverNow is what is on screen now, as popover-state.next reads it.
function popoverNow() {
  return { open: popoverVisible(), item: popoverItem, anchor: popoverAnchor, hiddenAt: popoverHiddenAt };
}

// anchorTray is the menu bar item the popover goes under: the one named,
// else the storage item (or the first).
function anchorTray(anchor) {
  const t = anchor ? trays.get(anchor) : null;
  if (t && !t.isDestroyed()) return t;
  return tray && !tray.isDestroyed() ? tray : null;
}

// placePopover puts the popover under the menu bar item it belongs to now
// (popoverAnchor: the one last clicked), at its current height.
function placePopover() {
  if (!popover || popover.isDestroyed()) return;
  const under = anchorTray(popoverAnchor);
  const b = under ? under.getBounds() : { x: 0, y: 0, width: 0, height: 0 };
  const display = displays.getDisplayNearestPoint({ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) });
  popover.setBounds(popoverState.place(b, display.workArea, POPOVER_W, popoverH));
}

// The popover's page says how tall its content is after each render (and
// after a change of item), naming the item (or 'all') it measured; the
// window follows within the spec's 260–680 and, while on screen, is placed
// again so it stays under the item it was opened from (or above it, on a
// bar at the bottom). Only the popover's own page sizes the popover, and
// only a report of what it should show now: one of the item before (sent
// before the page took a 'tray-item' in) neither sizes the window nor lets
// an open waiting for the new item show it (popover-state.heightReport).
let heightWaiters = [];
ipcMain.on('tray-height', (event, h, item) => {
  if (!trusted(event) || !popover || popover.isDestroyed() || event.sender !== popover.webContents) return;
  const next = popoverState.clampHeight(h);
  if (next === null) return;
  const kind = popoverState.heightReport(item, popoverItem);
  if (popoverState.isPopoverItem(item)) popoverPageItem = item;
  if (kind === 'stale') return;
  if (kind === 'answer') {
    const waiting = heightWaiters;
    heightWaiters = [];
    for (const done of waiting) done();
  }
  if (next === popoverH) return;
  popoverH = next;
  if (popoverVisible()) placePopover();
});

// heightOrTimeout resolves on the page's next report of the item it should
// show now (its answer to the change), or after `ms`.
function heightOrTimeout(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { heightWaiters = heightWaiters.filter((f) => f !== done); resolve(); }, ms);
    const done = () => { clearTimeout(timer); resolve(); };
    heightWaiters.push(done);
  });
}

// togglePopover answers a left click on a menu bar item (macOS): open its
// popover under it, close it, or switch an open one to it — as
// popover-state.next decides for the popoverMode setting ("item", the
// default: that item's details; "all": the v0.4 full popover).
function togglePopover(item) {
  if (launching || !engineOrigin) return;
  const mode = popoverState.modeOf(settings);
  popoverMode = mode;
  applyPopover(popoverState.next(popoverNow(), { type: 'click', anchor: item, mode, now: Date.now() }));
}

// followPopoverMode applies a change of the popoverMode setting (read by
// refreshSettings) to an open popover at once; a hidden one gets the new
// content when it next opens.
function followPopoverMode() {
  const mode = popoverState.modeOf(settings);
  if (mode === popoverMode) return;
  popoverMode = mode;
  if (popoverVisible()) applyPopover(popoverState.next(popoverNow(), { type: 'mode', mode }));
}

// applyPopover carries out a decision of popover-state.next.
//   open:   the window (made on first use, with ?item=) gets the item, is
//           placed under its menu bar item and shown. When its page has to
//           change item first, or has not yet said it shows the item it
//           was last told (two clicks within one round trip), it is shown
//           once the page has re-rendered (its height report naming that
//           item) or after a moment at most, so the old item does not flash.
//   switch: an open window gets the item and moves under the new menu bar
//           item; the page's height report places it again once it has
//           the new content's height.
//   close:  hidden (nothing to do when it already is).
let showSeq = 0; // a newer open or a close cancels an open still waiting
const POPOVER_SHOW_WAIT_MS = 150;
async function applyPopover(d) {
  if (!d || d.action === 'close') { hidePopover(); return; }
  if (!popoverState.isPopoverItem(d.item) || !popoverState.isMenuItem(d.anchor)) return;
  if (d.action === 'switch') {
    if (!popoverVisible()) return;
    popoverAnchor = d.anchor;
    showInPage(d.item);
    placePopover();
    return;
  }
  // open
  const seq = ++showSeq;
  popoverAnchor = d.anchor;
  let changed = false;
  if (!popover || popover.isDestroyed()) createPopover(d.item);
  else changed = showInPage(d.item) || popoverPageItem !== popoverItem;
  if (changed) await heightOrTimeout(POPOVER_SHOW_WAIT_MS);
  if (seq !== showSeq || !popover || popover.isDestroyed() || launching) return;
  placePopover();
  popover.show();
  popover.focus();
  tellPopoverShown(true);
}

function hidePopover() {
  showSeq++; // an open still waiting for its page is called off
  if (!popoverVisible()) return;
  popoverHiddenAt = Date.now();
  popover.hide();
  tellPopoverShown(false);
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const updates = [
    { label: tr('menuCheckUpdates'), enabled: !!updater, click: () => checkForUpdates() },
    { label: tr('menuAutoUpdates'), type: 'checkbox', checked: !updater || updater.prefs.auto, enabled: !!updater, click: (item) => updater && updater.setAuto(item.checked) },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{
      label: app.name,
      submenu: [{ role: 'about' }, { type: 'separator' }, ...updates, { type: 'separator' },
        { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }],
    }] : []),
    { role: 'editMenu' },   // copy and paste in the settings fields need this on macOS
    { role: 'windowMenu' },
    ...(isMac ? [] : [{ label: tr('menuHelp'), submenu: updates }]),
  ]));
}

// ── updates ──────────────────────────────────────────────────────────────

function sendUpdate(state) {
  if (win && !win.isDestroyed()) win.webContents.send('update', state);
}

// The menu's "Check for Updates…": the main window shows the update window,
// the check, and its result (the same window a new version opens by itself).
async function checkForUpdates() {
  if (!updater) return;
  if (!win || launching) {
    const s = await updater.check(true); // no window yet: fall back to a plain message
    const box = (o) => dialog.showMessageBox(o);
    if (s.status === 'uptodate') box({ type: 'info', message: tr('upToDate'), detail: tr('upToDateDetail', { version: app.getVersion() }) });
    else if (s.status === 'unavailable') box({ type: 'warning', message: tr('updateCheckFailed'), detail: tr('updatesUnavailable') });
    else if (s.status === 'error') {
      console.log('[update] check failed: ' + s.message); // the technical reason, in the log
      box({ type: 'warning', message: tr('updateCheckFailed'), detail: tr('updateUnreachable') });
    }
    return;
  }
  showWindow();
  win.webContents.send('update-check');
}

function startUpdater() {
  try {
    updater = new Updater({
      feed: process.env.GCARE_UPDATE_FEED || pkg.updateFeed,
      publicKeyPath: path.join(__dirname, 'update-key.pem'),
      onChange: sendUpdate,
      log: (m) => console.log('[update] ' + m),
    });
  } catch (e) {
    console.log('[update] disabled: ' + e.message);
    return;
  }
  buildMenu();
  updater.start();
}

// checkAtLaunch is the update check every start makes (a GRAY ZONE rule):
// it waits for the answer, but never more than 5 seconds, and a failed
// check never stops the app — a site without internet must work as usual.
const UPDATE_WAIT_MS = Number(process.env.GCARE_UPDATE_WAIT_MS) || 5000;
async function checkAtLaunch(ui) {
  startUpdater();
  if (!updater) { console.log('[update] skipped at launch: updates are disabled in this build'); return; }
  const slow = new Promise((r) => setTimeout(() => r({ result: 'slow' }), UPDATE_WAIT_MS));
  const out = await Promise.race([updater.launchCheck(), slow]);
  if (out.result === 'skipped') console.log('[update] skipped at launch: ' + out.message);
  else if (out.result === 'slow') console.log('[update] no answer within ' + UPDATE_WAIT_MS / 1000 + ' s: the check continues in the background');
  else if (out.result === 'failed') {
    console.log('[update] check at launch failed: ' + out.message);
    ui.doing('Could not check for updates (continuing)');
    await new Promise((r) => setTimeout(r, 1200)); // long enough to read
  } else console.log('[update] at launch: ' + out.result + (out.version ? ' ' + out.version : ''));
}

// Only pages served by our own engine may call into the shell.
function trusted(event) {
  try { return new URL(event.senderFrame.url).origin === engineOrigin; } catch { return false; }
}

ipcMain.handle('login-item', (event, value) => {
  if (!trusted(event)) return false;
  if (typeof value === 'boolean') app.setLoginItemSettings({ openAtLogin: value });
  return app.getLoginItemSettings().openAtLogin;
});

// The Settings screen's "Check for updates automatically": the same
// preference as the menu's checkbox, which is rebuilt to agree.
ipcMain.handle('auto-update', (event, value) => {
  if (!trusted(event) || !updater) return null;
  if (typeof value === 'boolean') { updater.setAuto(value); buildMenu(); }
  return !!updater.prefs.auto;
});

ipcMain.handle('update', async (event, action) => {
  if (!trusted(event) || !updater) return { status: 'unavailable', message: tr('updatesUnavailable') };
  if (action === 'check') return updater.check(true);
  if (action === 'install') {
    if (cleanRunning) return { ...updater.state, message: tr('waitForClean') };
    if (!updater.ready) return updater.state;
    relaunchAfterUpdate = true;
    setTimeout(() => app.quit(), 50);
    return { ...updater.state, status: 'installing' };
  }
  return updater.state;
});

ipcMain.on('notify', (event, title, body) => {
  if (!trusted(event) || !win || win.isFocused()) return;
  if (Notification.isSupported()) {
    const n = new Notification({ title: String(title).slice(0, 120), body: String(body).slice(0, 300) });
    n.on('click', showWindow);
    n.show();
  }
  if (process.platform === 'win32') win.flashFrame(true);
});

// System Settings > Privacy & Security > Full Disk Access (macOS only).
ipcMain.handle('open-privacy-settings', async (event) => {
  if (!trusted(event) || process.platform !== 'darwin') return false;
  await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles');
  return true;
});

// System Settings > Privacy & Security > Automation (macOS only): where
// a refused quit is allowed (v0.5). The page passes nothing; this one
// fixed address is all the handler ever opens.
const AUTOMATION_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation';
ipcMain.handle('open-automation-settings', async (event) => {
  if (!trusted(event) || process.platform !== 'darwin') return false;
  await shell.openExternal(AUTOMATION_SETTINGS_URL);
  return true;
});

// The popover's buttons.
ipcMain.on('tray-action', (event, name) => {
  if (!trusted(event)) return;
  hidePopover();
  if (name === 'scan') scanNow();
  else if (name === 'open') showWindow();
  else if (name === 'quit') app.quit();
});

// ── launch ───────────────────────────────────────────────────────────────

// pingEngine resolves when the engine answers an HTTP request (any answer).
function pingEngine(origin) {
  return new Promise((resolve, reject) => {
    const req = http.get(origin + '/', (res) => { res.resume(); resolve(); });
    req.setTimeout(5000, () => req.destroy(new Error('no answer within 5 seconds')));
    req.on('error', (e) => reject(Object.assign(new Error('The engine does not answer: ' + e.message), { key: 'engineNoAnswer' })));
  });
}

// startProblem words a start-up error for the user in the shell's language:
// the error's dictionary key when it has one, else the text as it is.
function startProblem(e) {
  return e && e.key ? tr(e.key, e.vars) : String(e && e.message || e);
}

// launchProblem says in one short line what stopped the start-up and what
// to do. The technical text goes to the log only.
function launchProblem(e) {
  const m = String(e && e.message || e);
  if (/ENOENT/.test(m)) return 'The engine is missing. Reinstall G-Care.';
  if (/EACCES|EPERM/.test(m)) return 'The engine is not allowed to run. Reinstall G-Care.';
  if (/did not respond|does not answer|no answer/.test(m)) return 'The engine did not respond. Open G-Care again.';
  if (/exited right after starting/.test(m)) return 'The engine stopped while starting. Open G-Care again.';
  if (/interface could not be loaded/.test(m)) return 'The G-Care window could not be loaded. Open G-Care again.';
  return 'G-Care could not start. Open it again, or reinstall it.';
}

// launch starts everything, one step per cell of the launch screen's wedge.
async function launch() {
  // Opened at login: G-Care starts quietly in the menu bar, without windows.
  const quiet = process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin;
  const screen = new Launch();
  const noop = () => {};
  // The build's own check (CI): start for real, save a picture of the launch screen, quit.
  const selfTest = process.env.GCARE_SELFTEST_SHOT || '';
  const ui = quiet ? { doing: (t) => console.log('[launch] ' + t), done: noop, failed: noop, finish: async () => {} } : screen;
  try {
    if (!quiet) await screen.open();
    loadShellPrefs();
    lang = resolveLanguage(); // the system locale, until the engine's Language setting is read
    ui.doing('Starting G-Care');
    ui.done(1);                                   // 1 the app itself is up

    ui.doing('Building the menus');
    buildMenu();
    syncTrays();
    ui.done(2);                                   // 2 menus and menu bar icon

    ui.doing('Starting the engine');
    const started = startEngine(() => { ui.done(3); ui.doing('Waiting for the engine'); }); // 3 engine process runs
    const url = await started;
    ui.done(4);                                   // 4 engine printed its address

    ui.doing('Checking the engine');
    await pingEngine(new URL(url).origin);
    ui.done(5);                                   // 5 engine answers requests

    ui.doing('Creating the main window');
    createWindow(url);
    const wc = win.webContents;
    const once = (emitter, event) => new Promise((r) => emitter.once(event, r));
    const loadFailed = new Promise((_, reject) => wc.once('did-fail-load', (_e, code, desc, _u, isMain) => {
      if (isMain) reject(Object.assign(new Error('The interface could not be loaded: ' + desc + ' (' + code + ')'), { key: 'interfaceNotLoaded' }));
    }));
    const [navigated, domReady, loaded, drawn] = [once(wc, 'did-navigate'), once(wc, 'dom-ready'), once(wc, 'did-finish-load'), once(win, 'ready-to-show')];
    ui.done(6);                                   // 6 main window exists

    ui.doing('Loading the interface');
    await Promise.race([navigated, loadFailed]);
    ui.done(7);                                   // 7 engine served the page
    await Promise.race([domReady, loadFailed]);
    ui.done(8);                                   // 8 page is built
    ui.doing('Loading scripts and styles');
    await Promise.race([loaded, loadFailed]);
    ui.done(9);                                   // 9 everything on the page loaded
    ui.doing('Drawing the main window');
    await drawn;
    ui.done(10);                                  // 10 first frame is ready

    ui.doing('Checking for updates');
    await checkAtLaunch(ui);
    ui.done(11);                                  // 11 it is known whether there is a newer version (or the check goes on behind)
    ui.doing('Ready');

    if (selfTest) await screen.capture(selfTest);
    await ui.finish();
    launching = false;
    if (!quiet && win) win.show();
    if (selfTest) { console.log('[launch] self-test passed'); app.quit(); return; }
    // The menu bar readings and the notifications run from here on, window or not.
    pollStatus();
    pollClean();
    if (livePolling) pollLive();
  } catch (e) {
    console.log('[launch] ' + e.message);
    if (quiet || !screen.win) {
      dialog.showErrorBox(tr('couldNotStart'), startProblem(e));
      shuttingDown = true;
      app.quit();
      return;
    }
    // Stays on screen until a click or a key. Then G-Care ends at once: an
    // engine that hangs must not keep the app (and its single-instance
    // lock) alive, or "open it again" would do nothing.
    screen.onFailedClose = () => {
      shuttingDown = true;
      try { if (engine && engine.exitCode === null) engine.kill('SIGKILL'); } catch { /* already gone */ }
      app.exit(1);
    };
    screen.failed(launchProblem(e));
    if (selfTest) { await screen.capture(selfTest); app.exit(1); }
  }
}

// ── app lifecycle ────────────────────────────────────────────────────────

if (!app.requestSingleInstanceLock()) {
  app.quit(); // already running: its window is brought forward below
} else {
  app.on('second-instance', showWindow);
  app.on('activate', showWindow); // Dock icon clicked while the window is hidden

  app.whenReady().then(launch);

  // Closing the window only hides it: G-Care lives in the menu bar until Quit.
  app.on('window-all-closed', () => { /* keep running */ });

  // Cmd+Q, the menu bar's Quit, logging out: ask before cutting a cleanup short.
  app.on('before-quit', (e) => {
    if (shuttingDown || closingOnPurpose) { quitting = true; return; }
    if (cleanRunning && !askStopClean()) { e.preventDefault(); return; }
    quitting = true;
  });

  app.on('will-quit', (e) => {
    stopPolling(); // the timers never re-arm from here on; requests in flight are cut short
    if (engine && engine.exitCode === null) {
      e.preventDefault(); // wait for the engine to clean up, then quit for real
      shuttingDown = true;
      stopEngine().finally(() => app.quit());
      return;
    }
    // A downloaded update is put in place as G-Care quits.
    if (updater && updater.ready && !swapStarted) swapStarted = updater.install(relaunchAfterUpdate);
  });
}
