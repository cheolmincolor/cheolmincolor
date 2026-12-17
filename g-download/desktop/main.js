'use strict';

// G-Download desktop app: saves YouTube videos at the quality you choose.
//
// The window (index.html) only asks; this process does the work with the
// yt-dlp and ffmpeg the app carries (downloader.js), one video at a time.

const { app, BrowserWindow, Menu, Notification, dialog, ipcMain, powerSaveBlocker, shell } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { Updater } = require('./updater');
const { Launch } = require('./launch');
const dl = require('./downloader');
const { renamePlan, renameScript } = require('./rename');
const pkg = require('./package.json');

let win = null;
let tools = null;
let hasFfmpeg = false;
let updater = null;
let relaunchAfterUpdate = false;
let swapStarted = false;
let launching = true;
let quitting = false;
let awake = -1;

// ── settings ─────────────────────────────────────────────────────────────

const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
let settings = { folder: '', quality: 1080, askEachTime: false };

// The app was called G-Save until 0.4.0: its settings and update choice
// are taken over once, so the save folder stays as it was.
function takeOverOldSettings() {
  const from = path.join(app.getPath('appData'), 'G-Save');
  const to = app.getPath('userData');
  for (const name of ['settings.json', 'updater.json']) {
    const src = path.join(from, name), dst = path.join(to, name);
    try {
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        fs.mkdirSync(to, { recursive: true });
        fs.copyFileSync(src, dst);
        console.log('[settings] took over ' + name + ' from G-Save');
      }
    } catch (e) { console.log('[settings] could not take over ' + name + ': ' + e.message); }
  }
}

function loadSettings() {
  takeOverOldSettings();
  try { Object.assign(settings, JSON.parse(fs.readFileSync(settingsPath(), 'utf8'))); } catch { /* first start */ }
  if (!settings.folder || !fs.existsSync(settings.folder)) settings.folder = app.getPath('downloads');
}

function saveSettings() {
  try { fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2)); } catch (e) { console.log('[settings] not saved: ' + e.message); }
}

// ── downloads: a queue, one at a time ───────────────────────────────────

const jobs = [];     // { id, url, title, height, folder, state, fraction, stage, file, error }
let running = null;  // { job, cancel }
let nextId = 1;

function publicJob(j) {
  const { id, url, title, channel, height, folder, state, fraction, stage, file, error, speed } = j;
  return { id, url, title, channel, height, folder, state, fraction, stage, file, error, speed };
}

function sendJobs() {
  if (win && !win.isDestroyed()) win.webContents.send('jobs', jobs.map(publicJob));
  const active = jobs.filter((j) => j.state === 'downloading' || j.state === 'waiting');
  if (win && !win.isDestroyed()) {
    const cur = jobs.find((j) => j.state === 'downloading');
    win.setProgressBar(cur ? Math.max(0.01, cur.fraction || 0) : -1);
  }
  // Keep the Mac awake while something downloads.
  if (active.length && awake < 0) awake = powerSaveBlocker.start('prevent-app-suspension');
  if (!active.length && awake >= 0) { powerSaveBlocker.stop(awake); awake = -1; }
}

function pump() {
  if (running) return;
  const job = jobs.find((j) => j.state === 'waiting');
  if (!job) return;
  job.state = 'downloading';
  job.fraction = 0;
  job.stage = 'downloading';
  sendJobs();
  let lastSent = 0;
  const run = dl.download(tools, job, (ev) => {
    const making = job.stage === 'converting' || job.stage === 'packing';
    if (ev.type === 'progress' && making) {
      job.fraction = ev.fraction; // the .mov step counts from 0 again
      job.speed = 0;
    } else if (ev.type === 'progress') {
      job.fraction = ev.fraction;
      job.speed = ev.speed;
      job.stage = ev.streams > 1 ? (ev.stream === 1 ? 'picture' : 'sound') : 'downloading';
    } else if (ev.type === 'stage') {
      job.stage = ev.stage;
      if (ev.stage === 'converting' || ev.stage === 'packing') job.fraction = 0;
    }
    const now = Date.now();
    if (now - lastSent > 150 || ev.type === 'stage') { lastSent = now; sendJobs(); }
  });
  running = { job, cancel: run.cancel };
  run.promise.then((file) => {
    job.state = 'done';
    job.fraction = 1;
    job.file = file;
    notify('저장했습니다', job.title || path.basename(file));
  }).catch((e) => {
    if (e.cancelled) { job.state = 'cancelled'; return; }
    job.state = 'failed';
    job.error = e.message;
    console.log('[download] failed: ' + job.url + '\n' + (e.detail || e.message));
    notify('저장하지 못했습니다', job.title || job.url);
  }).finally(() => {
    running = null;
    sendJobs();
    pump();
  });
}

function notify(title, body) {
  if (!win || win.isFocused() || !Notification.isSupported()) return;
  const n = new Notification({ title, body: String(body).slice(0, 200) });
  n.on('click', showWindow);
  n.show();
}

function busy() { return jobs.some((j) => j.state === 'downloading' || j.state === 'waiting'); }

// ── window ───────────────────────────────────────────────────────────────

function createWindow() {
  win = new BrowserWindow({
    width: 960, height: 680, minWidth: 640, minHeight: 480,
    title: 'G-Download',
    backgroundColor: '#121212', // same as the page: no white flash
    autoHideMenuBar: true,
    // Mac: no title bar strip; the top bar runs to the top of the window and
    // the traffic lights sit in its upper 28pt (index.html leaves them room)
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden' } : {}),
    show: false,                // shown when the launch screen is done
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
    },
  });
  const page = 'file://' + path.join(__dirname, 'index.html');
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('close', (e) => {
    if (quitting || !busy()) return;
    e.preventDefault();
    if (askStop()) { quitting = true; app.quit(); }
  });
  win.on('closed', () => { win = null; });
  // full screen has no traffic lights, so the app name moves back to the edge
  const sendFull = () => win && win.webContents.send('full-screen', win.isFullScreen());
  win.on('enter-full-screen', sendFull);
  win.on('leave-full-screen', sendFull);
  win.webContents.on('did-finish-load', sendFull);
  win.loadURL(page);
}

function askStop() {
  const box = {
    type: 'warning', buttons: ['계속 받기', '멈추고 종료'], defaultId: 0, cancelId: 0,
    message: '영상을 받는 중입니다',
    detail: '지금 종료하면 받던 영상은 저장되지 않습니다. 이미 저장한 영상은 그대로 남습니다.',
  };
  return (win ? dialog.showMessageBoxSync(win, box) : dialog.showMessageBoxSync(box)) === 1;
}

function showWindow() {
  if (!win || launching) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const updates = [
    { label: '업데이트 확인…', enabled: !!updater, click: () => checkForUpdates() },
    { label: '자동으로 업데이트 확인', type: 'checkbox', checked: !updater || updater.prefs.auto, enabled: !!updater, click: (item) => updater && updater.setAuto(item.checked) },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{
      label: app.name,
      submenu: [{ role: 'about', label: 'G-Download에 관하여' }, { type: 'separator' }, ...updates, { type: 'separator' },
        { role: 'services', label: '서비스' }, { type: 'separator' }, { role: 'hide', label: 'G-Download 가리기' }, { role: 'hideOthers', label: '기타 가리기' }, { role: 'unhide', label: '모두 보기' }, { type: 'separator' }, { role: 'quit', label: 'G-Download 종료' }],
    }] : []),
    { role: 'editMenu', label: '편집' },   // copy and paste in the link field need this on macOS
    { role: 'windowMenu', label: '윈도우' },
    ...(isMac ? [] : [{ label: '도움말', submenu: updates }]),
  ]));
}

// ── updates (same scheme as G-Copy) ─────────────────────────────────────

function sendUpdate(state) {
  if (win && !win.isDestroyed()) win.webContents.send('update', state);
}

async function checkForUpdates() {
  if (!updater) return;
  if (!win || launching) return;
  showWindow();
  win.webContents.send('update-check');
}

function startUpdater() {
  try {
    updater = new Updater({
      feed: process.env.GDOWNLOAD_UPDATE_FEED || pkg.updateFeed,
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

// The update check every start makes (a GRAY ZONE rule): it waits for the
// answer, but never more than 5 seconds, and a failed check never stops
// the app.
const UPDATE_WAIT_MS = Number(process.env.GDOWNLOAD_UPDATE_WAIT_MS) || 5000;
async function checkAtLaunch(ui) {
  startUpdater();
  if (!updater) { console.log('[update] skipped at launch: updates are disabled in this build'); return; }
  const slow = new Promise((r) => setTimeout(() => r({ result: 'slow' }), UPDATE_WAIT_MS));
  const out = await Promise.race([updater.launchCheck(), slow]);
  if (out.result === 'skipped') console.log('[update] skipped at launch: ' + out.message);
  else if (out.result === 'slow') console.log('[update] no answer within ' + UPDATE_WAIT_MS / 1000 + ' s: the check continues in the background');
  else if (out.result === 'failed') {
    console.log('[update] check at launch failed: ' + out.message);
    ui.doing('업데이트를 확인하지 못했습니다(계속 진행)');
    await new Promise((r) => setTimeout(r, 1200)); // long enough to read
  } else console.log('[update] at launch: ' + out.result + (out.version ? ' ' + out.version : ''));
}

// ── what the window may ask ──────────────────────────────────────────────

// Only our own page may call in.
function trusted(event) {
  return !!win && !win.isDestroyed() && event.sender === win.webContents;
}

ipcMain.handle('info', (event) => {
  if (!trusted(event)) return null;
  return { version: app.getVersion(), folder: settings.folder, quality: settings.quality, askEachTime: !!settings.askEachTime, hasFfmpeg, platform: process.platform };
});

ipcMain.handle('probe', async (event, url) => {
  if (!trusted(event)) return { error: '허용되지 않은 요청입니다.' };
  if (!dl.isVideoUrl(url)) return { error: '영상 주소가 아닙니다. 주소를 확인하세요.' };
  try { return await dl.probe(tools, String(url).trim()); } catch (e) {
    console.log('[probe] failed: ' + url + '\n' + (e.detail || e.message));
    return { error: e.message };
  }
});

// chooseFolder: the system folder dialog; the new folder, or null.
async function chooseFolder(title) {
  const res = await dialog.showOpenDialog(win, {
    title, buttonLabel: '여기에 저장', defaultPath: settings.folder,
    properties: ['openDirectory', 'createDirectory'],
  });
  return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
}

ipcMain.handle('add', async (event, req) => {
  if (!trusted(event) || !req || !dl.isVideoUrl(req.url)) return { error: '영상 주소가 아닙니다.' };
  let folder = settings.folder;
  if (settings.askEachTime) {
    folder = await chooseFolder('이 영상을 저장할 폴더');
    if (!folder) return { cancelled: true };
    settings.folder = folder; // the next dialog starts here
  }
  const problem = dl.folderProblem(folder);
  if (problem) return { error: problem };
  const height = Number(req.height) > 0 ? Math.floor(Number(req.height)) : null;
  const job = {
    id: nextId++, url: String(req.url), title: String(req.title || ''), channel: String(req.channel || ''),
    height, folder, state: 'waiting', fraction: 0, stage: '', file: '', error: '', speed: 0,
  };
  jobs.push(job);
  settings.quality = height || 0;
  saveSettings();
  sendJobs();
  pump();
  return { id: job.id, folder };
});

ipcMain.handle('ask-each-time', (event, on) => {
  if (!trusted(event)) return;
  settings.askEachTime = !!on;
  saveSettings();
});

ipcMain.handle('job', (event, id, action) => {
  if (!trusted(event)) return;
  const job = jobs.find((j) => j.id === id);
  if (!job) return;
  if (action === 'cancel') {
    if (job.state === 'waiting') job.state = 'cancelled';
    else if (job.state === 'downloading' && running && running.job === job) running.cancel();
  } else if (action === 'retry' && (job.state === 'failed' || job.state === 'cancelled')) {
    Object.assign(job, { state: 'waiting', fraction: 0, error: '', stage: '' });
  } else if (action === 'remove' && job.state !== 'downloading') {
    jobs.splice(jobs.indexOf(job), 1);
  } else if (action === 'reveal' && job.file) {
    shell.showItemInFolder(job.file);
  }
  sendJobs();
  pump();
});

ipcMain.handle('clear-finished', (event) => {
  if (!trusted(event)) return;
  for (let i = jobs.length - 1; i >= 0; i--) if (['done', 'cancelled'].includes(jobs[i].state)) jobs.splice(i, 1);
  sendJobs();
});

ipcMain.handle('pick-folder', async (event) => {
  if (!trusted(event)) return null;
  const folder = await chooseFolder('저장 폴더 고르기');
  if (!folder) return null;
  settings.folder = folder;
  saveSettings();
  return folder;
});

ipcMain.handle('open-folder', (event) => {
  if (!trusted(event)) return;
  shell.openPath(settings.folder);
});

ipcMain.handle('update', async (event, action) => {
  if (!trusted(event) || !updater) return { status: 'unavailable', message: '이 버전에서는 업데이트를 쓸 수 없습니다.' };
  if (action === 'check') return updater.check(true);
  if (action === 'download') return updater.check(true, { announceOnly: false });
  if (action === 'install') {
    if (busy()) return { ...updater.state, message: '영상을 다 받은 뒤에 업데이트하세요.' };
    if (!updater.ready) return updater.state;
    relaunchAfterUpdate = true;
    setTimeout(() => { quitting = true; app.quit(); }, 50);
    return { ...updater.state, status: 'installing' };
  }
  return updater.state;
});

// ── launch ───────────────────────────────────────────────────────────────

function ffmpegWorks(p) {
  return new Promise((resolve) => {
    if (!p) return resolve(false);
    execFile(p, ['-version'], { timeout: 15000 }, (err) => resolve(!err));
  });
}

function launchProblem(e) {
  const m = String(e && e.message || e);
  if (/yt-dlp not found|ENOENT/.test(m)) return '다운로드 도구가 없습니다. G-Download를 다시 설치하세요.';
  if (/EACCES|EPERM/.test(m)) return '다운로드 도구를 실행할 수 없습니다. G-Download를 다시 설치하세요.';
  if (/ETIMEDOUT|timed out|killed/.test(m)) return '다운로드 도구가 응답하지 않습니다. G-Download를 다시 여세요.';
  if (/could not be loaded/.test(m)) return 'G-Download 화면을 불러오지 못했습니다. 다시 여세요.';
  return 'G-Download를 시작하지 못했습니다. 다시 열거나 다시 설치하세요.';
}

// launch: one start-up step per cell of the launch screen's wedge.
async function launch() {
  const screen = new Launch();
  const selfTest = process.env.GDOWNLOAD_SELFTEST_SHOT || '';
  const ui = screen;
  try {
    await screen.open();
    ui.doing('G-Download를 시작하는 중');
    ui.done(1);                                   // 1 the app itself is up

    ui.doing('메뉴를 만드는 중');
    buildMenu();
    ui.done(2);                                   // 2 menus

    ui.doing('설정을 읽는 중');
    loadSettings();
    ui.done(3);                                   // 3 save folder and last quality

    ui.doing('다운로드 도구를 찾는 중');
    tools = dl.findTools({
      toolsDir: path.join(app.isPackaged ? process.resourcesPath : __dirname, 'tools'),
      nodePath: process.execPath, // Electron runs as Node for yt-dlp
    });
    if (!tools.ytdlp) throw new Error('yt-dlp not found');
    ui.done(4);                                   // 4 the tools are there

    ui.doing('다운로드 도구를 확인하는 중');
    const v = await dl.version(tools);
    console.log('[launch] yt-dlp ' + v + ' at ' + tools.ytdlp);
    ui.done(5);                                   // 5 yt-dlp runs

    ui.doing('영상 합치는 도구를 확인하는 중');
    hasFfmpeg = await ffmpegWorks(tools.ffmpeg);
    if (!hasFfmpeg) { console.log('[launch] no working ffmpeg: only single-file qualities'); tools.ffmpeg = ''; }
    else {
      console.log('[launch] ffmpeg at ' + tools.ffmpeg);
      ui.doing('H.264 변환기를 확인하는 중');
      tools.h264 = await dl.h264Encoder(tools.ffmpeg);
      console.log('[launch] H.264 encoder: ' + (tools.h264 || 'none'));
    }
    ui.done(6);                                   // 6 ffmpeg answered (or is known to be missing)

    ui.doing('메인 창을 만드는 중');
    createWindow();
    const wc = win.webContents;
    const once = (emitter, event) => new Promise((r) => emitter.once(event, r));
    const loadFailed = new Promise((_, reject) => wc.once('did-fail-load', (_e, code, desc, _u, isMain) => {
      if (isMain) reject(new Error('The interface could not be loaded: ' + desc + ' (' + code + ')'));
    }));
    const [domReady, loaded, drawn] = [once(wc, 'dom-ready'), once(wc, 'did-finish-load'), once(win, 'ready-to-show')];
    ui.done(7);                                   // 7 main window exists

    ui.doing('화면을 불러오는 중');
    await Promise.race([domReady, loadFailed]);
    ui.done(8);                                   // 8 page is built
    await Promise.race([loaded, loadFailed]);
    ui.done(9);                                   // 9 fonts, scripts and styles are in
    ui.doing('메인 창을 그리는 중');
    await drawn;
    ui.done(10);                                  // 10 first frame is ready

    ui.doing('업데이트 확인 중');
    await checkAtLaunch(ui);
    ui.done(11);                                  // 11 whether there is a newer version is known (or still being checked)
    ui.doing('준비 완료');

    if (selfTest) await screen.capture(selfTest);
    await ui.finish();
    launching = false;
    if (win) win.show();
    if (process.env.GDOWNLOAD_FRAME_TEST) await frameTest(process.env.GDOWNLOAD_FRAME_TEST);
    if (process.env.GDOWNLOAD_MAIN_SHOT) {
      await new Promise((r) => setTimeout(r, 800));
      fs.writeFileSync(process.env.GDOWNLOAD_MAIN_SHOT, (await win.webContents.capturePage()).toPNG());
    }
    if (selfTest) { console.log('[launch] self-test passed'); quitting = true; app.quit(); }
  } catch (e) {
    console.log('[launch] ' + e.message);
    if (!screen.win) {
      dialog.showErrorBox('G-Download를 시작하지 못했습니다', launchProblem(e));
      app.exit(1);
      return;
    }
    screen.onFailedClose = () => app.exit(1);
    screen.failed(launchProblem(e));
    if (selfTest) { await screen.capture(selfTest); app.exit(1); }
  }
}

// frameTest (CI on a Mac): capture the whole window, traffic lights
// included, as a normal window, at its smallest and in full screen, and log
// where the app name starts. Then drag the top bar with the real mouse
// (tools/drag.swift) and log whether the window moved.
async function frameTest(dir) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const run = (cmd, args) => new Promise((r) => execFile(cmd, args, (e, out, err) => r(e ? 'failed: ' + (err || e.message) : out)));
  const shot = async (name) => {
    await wait(1200);
    const b = win.getBounds();
    const left = await win.webContents.executeJavaScript("getComputedStyle(document.querySelector('.topbar')).paddingLeft");
    const r = await run('screencapture', ['-x', '-R' + [b.x, b.y, b.width, b.height].join(','), path.join(dir, name + '.png')]);
    console.log('[frame] ' + name + ': ' + b.width + 'x' + b.height + ', app name at ' + left + (r.startsWith('failed') ? ', screenshot ' + r : ''));
  };
  win.setBounds({ x: 120, y: 120, width: 960, height: 680 });
  win.focus();
  await shot('normal');
  const before = win.getBounds();
  // press on an empty part of the top bar (to the right of the name) and drag 150, 90
  const from = [before.x + 420, before.y + 28];
  console.log('[frame] drag: ' + (await run('swift', [process.env.GDOWNLOAD_DRAG_TOOL, String(from[0]), String(from[1]), String(from[0] + 150), String(from[1] + 90)])).trim());
  await wait(800);
  const after = win.getBounds();
  console.log('[frame] window moved by ' + (after.x - before.x) + ', ' + (after.y - before.y));
  win.setBounds({ x: 120, y: 120, width: 640, height: 480 });
  await shot('smallest');
  win.setFullScreen(true);
  for (let i = 0; i < 40 && !win.isFullScreen(); i++) await wait(250);
  await shot('fullscreen');
  win.setFullScreen(false);
  for (let i = 0; i < 40 && win.isFullScreen(); i++) await wait(250);
  await shot('after-fullscreen');
}

// renameFromOldName: a G-Save that updated itself to G-Download is still
// called G-Save.app. Quit, and let a shell script rename it G-Download.app
// and open it again (see rename.js). true = this copy is about to quit.
function renameFromOldName() {
  if (!app.isPackaged) return false;
  const failedMark = path.join(app.getPath('userData'), 'rename-failed');
  const plan = renamePlan(process.execPath, { exists: fs.existsSync, failedMark });
  if (!plan) return false;
  if (plan.blocked) { console.log('[rename] staying ' + plan.from + ': ' + plan.blocked); return false; }
  try {
    fs.accessSync(path.dirname(plan.from), fs.constants.W_OK);
    const script = path.join(app.getPath('temp'), 'gdownload-rename-' + process.pid + '.sh');
    fs.writeFileSync(script, renameScript);
    fs.mkdirSync(path.dirname(failedMark), { recursive: true });
    const child = require('node:child_process').spawn('/bin/sh',
      [script, String(process.pid), plan.from, plan.to, failedMark, 'open'],
      { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (e) {
    console.log('[rename] staying ' + plan.from + ': ' + e.message);
    return false;
  }
  console.log('[rename] ' + plan.from + ' -> ' + plan.to + ' after quitting');
  app.exit(0);
  return true;
}

// ── app lifecycle ────────────────────────────────────────────────────────

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.whenReady().then(() => { if (!renameFromOldName()) launch(); });
  app.on('window-all-closed', () => app.quit());

  app.on('before-quit', (e) => {
    if (quitting) return;
    if (busy() && !askStop()) { e.preventDefault(); return; }
    quitting = true;
  });

  app.on('will-quit', () => {
    if (running) running.cancel();
    if (updater && updater.ready && !swapStarted) swapStarted = updater.install(relaunchAfterUpdate);
  });
}
