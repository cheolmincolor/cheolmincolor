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
const pkg = require('./package.json');

let engine = null;        // child process
let engineOrigin = '';    // e.g. http://127.0.0.1:51234
let engineToken = '';     // the session token from the engine's address
let engineGone = null;    // resolves when the engine has exited
let win = null;
let popover = null;       // the menu bar popover window
let popoverHiddenAt = 0;  // when it last hid (a click that hides it must not reopen it)
let tray = null;
let closingOnPurpose = false;
let shuttingDown = false;
let quitting = false;     // the app is quitting (not just its window closing)
let updater = null;
let relaunchAfterUpdate = false; // "Restart to Update" was clicked
let swapStarted = false;
let launching = true;      // the launch screen is still up

// What the engine last reported (see pollStatus and pollClean).
let status = null;        // GET /api/status
let settings = {};        // GET /api/settings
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
  if (tray) {
    if (process.platform !== 'darwin') tray.setContextMenu(trayMenu());
    updateTray();
  }
}

const POPOVER_W = 320, POPOVER_H = 420;
const DEFAULT_POLL_SEC = 60, MIN_POLL_SEC = 15, CLEAN_POLL_MS = 3000;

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

    child.stdout.on('data', (d) => {
      if (settled) return;
      out += d;
      const m = out.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]+/);
      if (m) { settled = true; clearTimeout(timer); resolve(m[0]); }
    });
    child.stderr.on('data', (d) => { out += d; });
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
// to the browser.
function webPreferences() {
  return {
    backgroundThrottling: false, // the hidden window keeps up with the engine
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
    backgroundColor: '#151515', // same as the page, so there is no white flash while it loads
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
  win.on('blur', () => { if (!launching) refreshSettings().then(updateTray); });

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
function apiGet(p) {
  return new Promise((resolve, reject) => {
    const req = http.get(engineOrigin + p, { headers: { Cookie: 'gcare_session=' + engineToken } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) { reject(new Error(p + ' answered ' + res.statusCode)); return; }
        try { resolve(JSON.parse(body)); } catch { reject(new Error(p + ' did not answer with JSON')); }
      });
    });
    req.setTimeout(5000, () => req.destroy(new Error(p + ': no answer within 5 seconds')));
    req.on('error', reject);
  });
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
    applyLanguage();
  } catch (e) {
    if (!shuttingDown) console.log('[settings] ' + e.message);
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
    if (s && typeof s === 'object') { status = s; notifyAlerts(s.alerts); }
  } catch (e) {
    if (!shuttingDown) console.log('[status] ' + e.message);
  }
  if (shuttingDown) return; // quit began while waiting: will-quit has cleared the timers
  updateTray();
  statusTimer = setTimeout(pollStatus, pollSec * 1000);
}

// notifyAlerts shows each alert once: the engine issues a new id every time
// a threshold is crossed, and an id already seen is never repeated. The
// text is worded here from the alert's kind, name and percent so it comes
// in the shell's language; an alert without them keeps the engine's text.
function notifyAlerts(alerts) {
  if (!Array.isArray(alerts)) return;
  for (const a of alerts) {
    if (!a || typeof a !== 'object' || !a.id || seenAlerts.has(a.id)) continue;
    seenAlerts.add(a.id);
    if (!Notification.isSupported()) continue;
    const body = strings.alertText(lang, a).slice(0, 300);
    if (!body) continue;
    const n = new Notification({ title: 'G-Care', body });
    n.on('click', showWindow);
    n.show();
  }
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
      if (!shuttingDown && !/answered 404/.test(e.message)) console.log('[clean] ' + e.message);
    }
  }
  if (shuttingDown) return;
  cleanTimer = setTimeout(pollClean, CLEAN_POLL_MS);
}

// ── menu bar ─────────────────────────────────────────────────────────────

const pct = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) + '%' : '');
function worstDiskPct() {
  const disks = status && Array.isArray(status.disks) ? status.disks : [];
  let worst = NaN;
  for (const d of disks) { const p = Number(d && d.pct); if (Number.isFinite(p) && !(p <= worst)) worst = p; }
  return Number.isFinite(worst) ? worst : NaN;
}
function pressureWord() {
  const p = status && status.memory ? status.memory.pressure : undefined;
  if (typeof p === 'string' && p) return p.toLowerCase();
  if (p === 1) return 'normal';
  if (p === 2) return 'warning';
  if (p === 4) return 'critical';
  return '';
}

// The text next to the icon: the fullest disk, CPU or memory, as chosen in Settings.
function trayTitle() {
  const what = settings.menuBar || 'disk';
  if (what === 'none' || !status) return '';
  let t = '';
  if (what === 'disk') t = pct(worstDiskPct());
  else if (what === 'cpu') t = pct(status.cpu && status.cpu.pct);
  else if (what === 'memory') t = pct(status.memory && status.memory.pct);
  return t ? ' ' + t : '';
}

function trayTooltip() {
  if (!status) return tr('tipStarting');
  const parts = [];
  const d = pct(worstDiskPct());
  if (d) parts.push(tr('tipDisk', { v: d }));
  const m = strings.pressureText(lang, pressureWord()) || pct(status.memory && status.memory.pct);
  if (m) parts.push(tr('tipMemory', { v: m }));
  return 'G-Care' + (parts.length ? ' — ' + parts.join(' · ') : '');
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

// popTrayMenu pops the menu up in the language the settings say now; the
// settings are read first, but never waited for longer than a moment.
async function popTrayMenu() {
  await Promise.race([refreshSettings(), new Promise((r) => setTimeout(r, 700))]);
  if (tray) tray.popUpContextMenu(trayMenu());
}

// The menu bar icon: a left click opens the popover, a right click the menu.
function updateTray() {
  try {
    if (!tray) {
      const img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'trayTemplate.png'));
      img.setTemplateImage(true);
      tray = new Tray(img);
      if (process.platform === 'darwin') {
        tray.on('click', togglePopover);
        tray.on('right-click', popTrayMenu);
      } else {
        tray.setContextMenu(trayMenu()); // click events do not come on Linux: the menu is the way in
      }
    }
    tray.setToolTip(trayTooltip());
    if (process.platform === 'darwin') tray.setTitle(trayTitle());
  } catch { /* no menu bar on this system */ }
}

// The popover: a small frameless window under the menu bar icon with the
// engine's tray.html. It shares the main window's session (so the engine's
// cookie), hides when it loses focus, and is made once and then reused.
function createPopover() {
  popover = new BrowserWindow({
    width: POPOVER_W, height: POPOVER_H,
    show: false, frame: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: true,
    backgroundColor: '#121212',
    webPreferences: webPreferences(),
  });
  lockToEngine(popover);
  popover.setMenuBarVisibility(false);
  try { popover.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch { /* not everywhere */ }
  popover.on('blur', hidePopover);
  popover.on('closed', () => { popover = null; });
  popover.loadURL(engineOrigin + '/tray.html'); // the main window's session cookie signs it in
}

function placePopover() {
  const b = tray.getBounds();
  const display = displays.getDisplayNearestPoint({ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) });
  const wa = display.workArea;
  let x, y;
  if (b.width || b.height) {
    x = Math.round(b.x + b.width / 2 - POPOVER_W / 2);
    // Below the icon when the bar is at the top (macOS), above it when it is at the bottom.
    y = b.y + b.height / 2 < wa.y + wa.height / 2 ? Math.round(b.y + b.height + 4) : Math.round(b.y - POPOVER_H - 4);
  } else {
    x = wa.x + wa.width - POPOVER_W - 8; // the bar did not say where the icon is
    y = wa.y + 8;
  }
  x = Math.max(wa.x, Math.min(x, wa.x + wa.width - POPOVER_W));
  y = Math.max(wa.y, Math.min(y, wa.y + wa.height - POPOVER_H));
  popover.setBounds({ x, y, width: POPOVER_W, height: POPOVER_H });
}

function togglePopover() {
  if (launching || !engineOrigin) return;
  if (popover && popover.isVisible()) { hidePopover(); return; }
  if (Date.now() - popoverHiddenAt < 300) return; // this click is what hid it
  if (!popover) createPopover();
  placePopover();
  popover.show();
  popover.focus();
}

function hidePopover() {
  if (!popover || popover.isDestroyed() || !popover.isVisible()) return;
  popoverHiddenAt = Date.now();
  popover.hide();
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
    updateTray();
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
    clearTimeout(statusTimer);
    clearTimeout(cleanTimer);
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
