'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, safeStorage, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { Store } = require('./src/store');
const { Service } = require('./src/service');
const { Updater } = require('./src/updater');
const { UserError } = require('./src/core');

const UPDATE_EVERY_MS = 6 * 60 * 60 * 1000;

// 앱 데이터 폴더 이름(로그인·시트 연결이 저장된 곳)이라 바꾸지 않습니다. 화면에 보이는 이름은 DISPLAY_NAME.
const APP_NAME = 'GRAYZONE 장부';
const DISPLAY_NAME = 'G-Account';
app.setName(APP_NAME);
if (process.env.GZ_USER_DATA) app.setPath('userData', process.env.GZ_USER_DATA); // 테스트용
if (process.platform === 'win32') app.setAppUserModelId('com.grayzone.ledger');

// 안전망: 업데이트를 받다가 네트워크 라이브러리 안에서 오류가 나도 앱이 죽거나 오류 창이 뜨지 않게 합니다.
process.on('uncaughtException', (e) => {
  console.error(e);
  if (updater && /checking|available|downloading/.test(updater.state.status)) {
    updater.abort('업데이트를 받다가 연결이 끊겼습니다. 다음에 다시 받습니다.');
  }
});

let win = null;
let splash = null;
let service = null;
let updater = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const w = win || splash;
    if (w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); w.focus(); }
  });
  app.whenReady().then(start);
  app.on('window-all-closed', () => app.quit());
  // 받아 둔 업데이트가 있으면 앱을 끌 때 설치합니다(다시 열지는 않음).
  app.on('before-quit', () => {
    if (updater && updater.state.status === 'ready') {
      try { updater.install({ relaunch: false }); } catch (e) { console.error(e); }
    }
  });
}

function start() {
  nativeTheme.themeSource = 'dark'; // 메뉴·파일 선택 창·스크롤바도 어둡게
  const store = new Store(app.getPath('userData'), {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b),
  });
  updater = new Updater({
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    packaged: app.isPackaged,
    execPath: process.execPath,
    workDir: path.join(app.getPath('userData'), 'updates'),
    pid: process.pid,
    extract,
    spawn,
    feed: !app.isPackaged ? process.env.GZ_UPDATE_FEED : undefined, // 테스트용 가짜 릴리스 주소(개발 실행에서만)
    onChange: (state) => {
      if (win && !win.isDestroyed()) win.webContents.send('gz:update', state);
      if (launchProgress) launchProgress(state);
    },
  });
  app.setAboutPanelOptions({ applicationName: DISPLAY_NAME, applicationVersion: app.getVersion(), copyright: '© GRAY ZONE' });
  service = new Service({
    store,
    updater,
    quit: () => setTimeout(() => app.quit(), 200),
    openExternal: (url) => shell.openExternal(url),
    pickFile: async () => {
      const r = await dialog.showOpenDialog(win, {
        title: 'OAuth 클라이언트 파일 고르기',
        buttonLabel: '고르기',
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (r.canceled || !r.filePaths.length) return null;
      return fs.readFileSync(r.filePaths[0], 'utf8');
    },
    log: (e) => console.error(e),
    savePdf: (name) => saveQuotePdf(name),
    print: () => printQuote(),
    makePdf: () => (win ? win.webContents.printToPDF(PDF_OPTIONS) : Promise.reject(new UserError('장부 창이 없습니다.'))),
  });
  ipcMain.handle('gz:call', (_e, name, args) => service.run(String(name), args));
  buildMenu();
  if (process.env.GZ_NO_UPDATE) { openMain(); return; }
  launch();
  setInterval(() => updater.check({ download: true }), UPDATE_EVERY_MS);
}

// ---------- 앱을 열 때: GRAYZONE 런치 화면 ----------

const MIN_LAUNCH_MS = 1000; // 로딩이 아주 빨라도 최소 1초는 보여 줍니다(규격)
const NOTE_MS = 1200;
const CHECK_WAIT_MS = 5000; // 업데이트 확인을 기다리는 최대 시간(공통 규칙). 넘으면 뒤에서 계속 확인       // 넘어가도 되는 문제(업데이트 확인 실패)를 읽을 수 있게 잠깐 멈추는 시간

/**
 * 런치 화면(640×400, GRAYZONE 공통 규격)을 띄우고 실제 초기화 단계를 차례로 진행합니다.
 * 웨지 11칸은 단계에 연결되어 있습니다:
 *   1칸 설정 읽기 · 6칸 업데이트 확인 · 10칸 장부 창 준비 · 11칸 장부 읽기
 * 런치 화면에서는 설치하지 않습니다. 새 버전은 뒤에서 받고, 장부 창의 업데이트 창으로 알립니다.
 * 앱을 쓸 수 없는 오류는 무엇이 실패했는지 적고 멈춥니다. 업데이트 확인·설치 실패는 한 줄로 알리고 계속합니다.
 */
async function launch() {
  const t0 = Date.now();
  let done = false;
  let state = { version: app.getVersion(), filled: 0, text: '시작하는 중…' };
  global.gzLaunchLog = []; // 보여 준 단계 기록(테스트가 읽습니다)
  const show = (patch) => { state = { ...state, ...patch }; global.gzLaunchLog.push({ filled: state.filled, text: state.text }); toSplash(state); };
  // 오류로 멈춤: 무엇이 실패했는지 적고, 클릭하거나 키를 누르면 앱을 끝냅니다(창에 닫기 버튼이 없으므로).
  const stop = (what, e) => {
    done = 'failed';
    console.error(e);
    show({ failed: true, text: `${what} 실패(${e && e.message ? e.message : e}). 아무 곳이나 누르면 닫힙니다.` });
  };
  ipcMain.on('gz:splash-quit', () => { if (done === 'failed') app.quit(); });

  splash = new BrowserWindow({
    width: 640,
    height: 400,
    useContentSize: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    frame: false,
    show: false,
    center: true,
    title: DISPLAY_NAME,
    backgroundColor: '#121212',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'splash-preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  splash.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  splash.webContents.on('will-navigate', (e) => e.preventDefault());
  splash.once('ready-to-show', () => splash.show());
  splash.on('closed', () => { splash = null; if (done !== true) app.quit(); }); // 끝나기 전에 닫으면 앱을 끝냅니다
  const ready = new Promise((resolve) => ipcMain.once('gz:splash-ready', resolve));
  splash.loadFile(path.join(__dirname, 'app', 'splash.html'));
  await ready;
  show({});

  // 1. 설정 읽기
  show({ text: '설정을 읽는 중…' });
  const st = await service.run('status');
  if (st.err) return stop('설정 읽기', new Error(st.err));
  show({ filled: 1 });

  // 2. 업데이트 확인: 결과만 봅니다. 새 버전이 있으면 뒤에서 내려받기를 이어 가고, 런치 화면에서는 설치하지 않습니다.
  //    (장부 창이 열린 뒤 업데이트 창으로 알립니다.) 5초 안에 답이 없으면 뒤에서 계속 확인하게 두고 넘어갑니다.
  show({ text: '업데이트를 확인하는 중…' });
  const answered = new Promise((resolve) => { launchProgress = (u) => { if (u.status !== 'checking') resolve(u); }; });
  updater.check({ download: true }).catch((e) => console.error(e));
  const u = await Promise.race([answered, delay(CHECK_WAIT_MS).then(() => null)]);
  launchProgress = null;
  if (!u) {
    show({ filled: 6, text: '업데이트 확인이 늦어 뒤에서 계속 확인합니다.' });
    await delay(NOTE_MS);
  } else if (u.latest && u.latest !== u.current && /available|downloading|ready|unsupported/.test(u.status)) {
    show({ filled: 6, text: `새 버전 ${u.latest}이 있습니다. 장부 창에서 알려 드립니다.` });
  } else if (u.status === 'error' || u.status === 'unsupported') {
    show({ filled: 6, text: (u.status === 'error' ? '업데이트 확인 실패(계속 진행): ' : '업데이트 건너뜀: ') + (u.error || '') });
    await delay(NOTE_MS);
  } else {
    show({ filled: 6, text: '최신 버전입니다.' });
  }

  // 4. 장부 창 준비 → 5. 장부 읽기 (장부 창이 첫 화면을 그리면 끝)
  show({ text: '장부 창을 준비하는 중…' });
  const loaded = new Promise((resolve) => ipcMain.once('gz:loaded', resolve));
  const pageReady = new Promise((resolve, reject) => {
    createWindow({ hidden: true });
    win.webContents.once('did-finish-load', resolve);
    win.webContents.once('did-fail-load', (_e, code, desc) => reject(new Error(desc || String(code))));
  });
  try { await pageReady; } catch (e) { return stop('장부 창 준비', e); }
  show({ filled: 10, text: '장부를 읽는 중…' });
  await loaded;
  show({ filled: 11, text: '준비 완료' });

  await delay(Math.max(0, MIN_LAUNCH_MS - (Date.now() - t0)));
  done = true;
  if (win && !win.isDestroyed()) win.show();
  if (splash && !splash.isDestroyed()) splash.destroy();
}

let launchProgress = null;

function toSplash(state) {
  if (splash && !splash.isDestroyed()) splash.webContents.send('gz:splash', state);
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function openMain() {
  if (win) return;
  createWindow();
}

/** 업데이트 zip 풀기: Mac 은 ditto(서명·링크 보존), Windows 는 기본 tar(10 이상), 그 밖은 unzip */
function extract(zip, dest) {
  const [cmd, args] = process.platform === 'darwin' ? ['/usr/bin/ditto', ['-x', '-k', zip, dest]]
    : process.platform === 'win32' ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', dest]]
    : ['unzip', ['-q', zip, '-d', dest]];
  return new Promise((resolve, reject) => execFile(cmd, args, (e) => (e ? reject(new Error('업데이트 파일을 풀지 못했습니다: ' + e.message)) : resolve())));
}

function createWindow(opts = {}) {
  win = new BrowserWindow({
    width: 980,
    height: 880,
    minWidth: 500,
    minHeight: 560,
    title: DISPLAY_NAME,
    backgroundColor: '#121212',
    icon: path.join(__dirname, 'build', 'icon.png'),
    show: false,
    // Mac: 제목 띠를 없애고 머리줄을 창 맨 위에 둡니다(신호등 단추는 기본 자리). Windows 는 그대로.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden' } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  if (!opts.hidden) win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  // 전체 화면에서는 신호등 단추가 사라지므로 머리줄 왼쪽 여백을 78 → 16 으로 줄입니다.
  const sendFs = (on) => { if (win && !win.isDestroyed()) win.webContents.send('gz:fullscreen', on); };
  win.on('enter-full-screen', () => sendFs(true));
  win.on('leave-full-screen', () => sendFs(false));
  win.webContents.on('did-finish-load', () => sendFs(win.isFullScreen()));
  // 화면 안의 링크(시트 열기 등)는 기본 브라우저로 엽니다. 앱 창은 다른 페이지로 이동하지 않습니다.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
}

// ---------- 견적서: 화면이 인쇄용 영역(#printArea)에 그려 둔 한 장을 PDF·인쇄로 ----------
const PDF_OPTIONS = { pageSize: 'A4', printBackground: true, margins: { marginType: 'none' }, preferCSSPageSize: true };

async function saveQuotePdf(name) {
  if (!win) return null;
  const r = await dialog.showSaveDialog(win, {
    title: '견적서 PDF 저장',
    buttonLabel: '저장',
    defaultPath: path.join(app.getPath('documents'), name),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return null;
  const data = await win.webContents.printToPDF(PDF_OPTIONS);
  fs.writeFileSync(r.filePath, data);
  shell.openPath(r.filePath); // 바로 열어 확인할 수 있게
  return r.filePath;
}

function printQuote() {
  if (!win) return Promise.resolve(false);
  return new Promise((resolve, reject) => {
    win.webContents.print({ silent: false, printBackground: true, pageSize: 'A4', margins: { marginType: 'none' } }, (ok, reason) => {
      if (ok) resolve(true);
      else if (!reason || /cancel/i.test(reason)) resolve(false); // 인쇄 창에서 취소
      else reject(new UserError('인쇄하지 못했습니다 (' + reason + '). 프린터 연결을 확인하거나 「PDF로 저장」을 써 주세요.'));
    });
  });
}

function send(action) {
  if (win) win.webContents.send('gz:menu', action);
}

function buildMenu() {
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{
      label: DISPLAY_NAME,
      submenu: [
        { role: 'about', label: `${DISPLAY_NAME} 정보` },
        { label: '업데이트 확인…', click: () => send('update') },
        { type: 'separator' },
        { label: '설정…', accelerator: 'Cmd+,', click: () => send('settings') },
        { type: 'separator' },
        { role: 'hide', label: `${DISPLAY_NAME} 가리기` },
        { role: 'hideOthers', label: '기타 가리기' },
        { role: 'unhide', label: '모두 보기' },
        { type: 'separator' },
        { role: 'quit', label: `${DISPLAY_NAME} 종료` },
      ],
    }] : []),
    {
      label: '파일',
      submenu: [
        { label: '작업 등록', accelerator: 'CmdOrCtrl+N', click: () => send('add') },
        { label: '새로 고침', accelerator: 'CmdOrCtrl+R', click: () => send('refresh') },
        { label: '시트 열기', accelerator: 'CmdOrCtrl+Shift+O', click: () => send('sheet') },
        ...(mac ? [] : [
          { type: 'separator' },
          { label: '설정…', accelerator: 'Ctrl+,', click: () => send('settings') },
          { label: '업데이트 확인…', click: () => send('update') },
          { type: 'separator' },
          { role: 'quit', label: '끝내기' },
        ]),
      ],
    },
    {
      label: '편집',
      submenu: [
        { role: 'undo', label: '실행 취소' }, { role: 'redo', label: '다시 실행' }, { type: 'separator' },
        { role: 'cut', label: '잘라내기' }, { role: 'copy', label: '복사' }, { role: 'paste', label: '붙여넣기' },
        { role: 'selectAll', label: '모두 선택' },
      ],
    },
    {
      label: '보기',
      submenu: [
        { label: '요약', accelerator: 'CmdOrCtrl+1', click: () => send('tab:home') },
        { label: '장부', accelerator: 'CmdOrCtrl+2', click: () => send('tab:ledger') },
        { label: '미수금', accelerator: 'CmdOrCtrl+3', click: () => send('tab:unpaid') },
        { type: 'separator' },
        { role: 'resetZoom', label: '실제 크기' }, { role: 'zoomIn', label: '확대' }, { role: 'zoomOut', label: '축소' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '전체 화면' },
      ],
    },
    { role: 'windowMenu', label: '윈도우' },
  ]));
}
