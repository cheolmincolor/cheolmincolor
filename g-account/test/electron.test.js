'use strict';
// 실제 Electron 으로 앱을 띄워 봅니다(설정 화면까지). Linux 에서는 화면이 필요해 xvfb-run 으로 실행합니다:
//   xvfb-run -a node --test test/electron.test.js
// 패키징된 앱:  GZ_EXE="dist/…/GRAYZONE Ledger" node --test test/electron.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright');

const needsDisplay = process.platform === 'linux' && !process.env.DISPLAY;

test('Electron 앱: 창·메뉴·격리', { skip: needsDisplay && 'DISPLAY 없음 (xvfb-run 으로 실행)' }, async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'gz-electron-'));
  // GZ_EXE 를 주면 패키징된 앱(zip 안의 실행 파일)을 띄웁니다.
  const exe = process.env.GZ_EXE;
  const app = await electron.launch({
    executablePath: exe || require('electron'),
    args: [...(process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []), ...(exe ? [] : [path.join(__dirname, '..')])],
    env: { ...process.env, GZ_USER_DATA: userData, GZ_NO_UPDATE: '1' },
  });
  try {
    const win = await app.firstWindow();
    const errors = [];
    win.on('pageerror', (e) => errors.push(String(e)));
    await win.waitForSelector('.steps');
    assert.equal(await win.title(), 'G-Account');
    assert.equal(await win.locator('.step.now h2').innerText(), 'OAuth 클라이언트 파일 고르기');

    // 화면은 Node.js 에 접근할 수 없고, gz 두 가지만 씁니다.
    assert.deepEqual(await win.evaluate(() => [typeof window.require, typeof window.process, Object.keys(window.gz).sort().join()]), ['undefined', 'undefined', 'call,loaded,onFullscreen,onMenu,onUpdate,platform']);
    // Mac 제목 띠: Mac 에서만 mac 표시. 전체 화면에 들어가고 나오면 화면에 전해짐(여백 78 ↔ 16).
    assert.equal(await win.evaluate(() => document.body.classList.contains('mac')), process.platform === 'darwin');
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => /index\.html/.test(x.webContents.getURL())); w.emit('enter-full-screen'); });
    await win.waitForFunction(() => document.body.classList.contains('fs'));
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => /index\.html/.test(x.webContents.getURL())); w.emit('leave-full-screen'); });
    await win.waitForFunction(() => !document.body.classList.contains('fs'));
    const up = (await win.evaluate(() => window.gz.call('update:status'))).ok;
    assert.deepEqual([up.status, up.current], ['idle', require('../package.json').version]);
    assert.deepEqual(await win.evaluate(() => window.gz.call('status')), { ok: { hasClient: false, signedIn: false, email: '', spreadsheetId: '', spreadsheetTitle: '', canSendMail: false } });
    assert.match((await win.evaluate(() => window.gz.call('setSheet', ['nope']))).err, /시트 주소가 아닙니다/);
    assert.match((await win.evaluate(() => window.gz.call('rm -rf'))).err, /알 수 없는 요청/);

    // 화면 안의 링크는 앱 창에서 열리지 않습니다(기본 브라우저로 넘김).
    const before = app.windows().length;
    await win.evaluate(() => window.open('about:blank', '_blank'));
    assert.equal(app.windows().length, before);

    const menu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((i) => i.label));
    assert.ok(menu.includes('파일') && menu.includes('편집') && menu.includes('보기'));
    assert.deepEqual(errors, []);
  } finally {
    await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('Electron 앱: 견적서를 실제 PDF로 저장 (A4 한 장, 견적서만)', { skip: needsDisplay && 'DISPLAY 없음 (xvfb-run 으로 실행)', timeout: 90000 }, async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'gz-electron-'));
  const pdfDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gz-pdf-'));
  const exe = process.env.GZ_EXE; // 주면 패키징된 앱으로
  const step = (s) => console.log('[견적서 PDF]', s);
  step('앱 띄우기 ' + (exe || '개발 실행'));
  const app = await electron.launch({
    executablePath: exe || require('electron'),
    args: [...(process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []), ...(exe ? [] : [path.join(__dirname, '..')])],
    env: { ...process.env, GZ_USER_DATA: userData, GZ_NO_UPDATE: '1' },
    timeout: 30000,
  });
  try {
    const win = await app.firstWindow();
    await win.waitForSelector('.steps', { timeout: 20000 });
    step('창 열림');
    // 저장 창 대신 정해 둔 경로를 돌려주고, 저장한 PDF를 여는 일은 기록만 합니다(앱 코드는 그대로).
    await app.evaluate(({ dialog, shell }, [dir, sep]) => {
      global.__opened = [];
      dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: dir + sep + o.defaultPath.split(/[\\/]/).pop() });
      shell.openPath = async (f) => { global.__opened.push(f); return ''; };
    }, [pdfDir, path.sep]);
    await win.evaluate(() => {
      const biz = { name: '예시 스튜디오', owner: '홍길동', regNo: '123-45-67890', address: '서울시 가상구 예시로 12', bizType: '서비스', bizItem: '영상 후반작업', phone: '02-000-0000', account: '가상은행 000-000000-00' };
      const q = { no: '20261117-102', date: '2026-11-17', to: '하늘 프로덕션', title: '가상 광고 후반작업', items: [{ name: '색보정', qty: 1, price: 1500000 }, { name: 'DI 마스터링', qty: 2, price: 250000 }], note: '유효기간: 견적일로부터 30일' };
      document.querySelector('#printArea').innerHTML = window.Quote.html(q, biz);
    });
    step('PDF 만들기');
    const r = await win.evaluate(() => window.gz.call('quote:pdf', ['견적서_하늘 프로덕션/가상?']));
    step('PDF 결과 ' + JSON.stringify(r));
    assert.equal(r.ok, path.join(pdfDir, '견적서_하늘 프로덕션 가상.pdf')); // 파일 이름에 못 쓰는 글자는 빈칸으로
    assert.deepEqual(await app.evaluate(() => global.__opened), [r.ok]); // 저장한 뒤 바로 엶
    const pdf = fs.readFileSync(r.ok);
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    if (process.platform === 'linux' && fs.existsSync('/usr/bin/pdfinfo')) {
      const { execFileSync } = require('child_process');
      const info = execFileSync('pdfinfo', [r.ok]).toString();
      assert.match(info, /Pages:\s+1\n/);
      assert.match(info, /Page size:\s+59[45]\.\d+ x 841\.\d+ pts \(A4\)/);
      const text = execFileSync('pdftotext', ['-layout', r.ok, '-']).toString();
      assert.match(text, /견 적 서/);
      assert.match(text, /합계금액\s*:\s*일금 이백이십만 원정 \(₩ 2,200,000\) \(부가세포함\)/);
      assert.match(text, /합계\s+2,000,000\s+200,000/);
      assert.match(text, /DI 마스터링/);
      assert.doesNotMatch(text, /OAuth|G-Account/); // 앱 화면은 들어가지 않음
      if (process.env.SHOTS) execFileSync('pdftoppm', ['-png', '-r', '110', '-singlefile', r.ok, path.join(process.env.SHOTS, '43-quote-pdf')]);
    } else {
      assert.ok(pdf.length > 20000); // 글꼴이 들어간 한 장
      assert.match(pdf.toString('latin1'), /\/Type\s*\/Page[^s]/);
    }
  } finally {
    step('앱 닫기');
    await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(pdfDir, { recursive: true, force: true });
  }
});
