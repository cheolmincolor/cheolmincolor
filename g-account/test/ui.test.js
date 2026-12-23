'use strict';
// 화면(app/index.html)을 실제 브라우저(Chromium)로 열고, 가짜 구글에 연결된 Service 를 앱 본체 대신 붙여 끝까지 눌러 봅니다.
// SHOTS=폴더 를 주면 화면 캡처를 저장합니다.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { chromium } = require('playwright');
const { makeService } = require('./helpers');
const { serialToIso } = require('../src/core');
const { ID } = require('./fake-google');

const SHOTS = process.env.SHOTS;
const PAGE = 'file://' + path.join(__dirname, '..', 'app', 'index.html');

async function open(browser, opts = {}) {
  const env = makeService({ ready: opts.ready !== false });
  if (opts.before) opts.before(env.google);
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 980, height: 860 }, colorScheme: 'light', deviceScaleFactor: SHOTS ? 2 : 1, ...(opts.ctx || {}) });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.exposeFunction('__gz', (name, args) => env.service.run(name, args));
  await page.addInitScript((platform) => {
    window.gz = { call: (n, a) => window.__gz(n, a), onMenu: (fn) => { window.__menu = fn; }, onUpdate: (fn) => { window.__update = fn; }, platform, onFullscreen: (fn) => { window.__fs = fn; } };
    window.confirm = () => true;
  }, opts.platform || 'linux');
  await page.goto(PAGE);
  await page.waitForSelector(opts.wait || (opts.ready === false ? '.steps' : '.kpis'));
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  return { ...env, page, errors, shot, close: () => ctx.close() };
}
const done = (page) => page.waitForSelector('.scrim', { state: 'detached' });

test('화면', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());

  await t.test('처음 설정 화면 → 로그인 → 시트 연결 → 요약', async () => {
    const { page, errors, shot, close, store } = await open(browser, { ready: false });
    assert.equal(await page.isVisible('nav'), false);
    await shot('0-setup');
    await page.click('[data-setup=pickClient]');
    await page.waitForSelector('[data-setup=signIn]');
    await page.click('[data-setup=signIn]');
    await page.waitForSelector('#sheetUrl');
    assert.match(await page.locator('.step.done').nth(1).innerText(), /owner@example.com/);
    await page.fill('#sheetUrl', 'https://example.com/nope');
    await page.click('[data-setup=setSheet]');
    await page.waitForFunction(() => /시트 주소가 아닙니다/.test(document.querySelector('#setupErr').textContent));
    await page.fill('#sheetUrl', `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=11`);
    await page.press('#sheetUrl', 'Enter');
    await page.waitForSelector('.kpis');
    assert.equal(await page.isVisible('nav'), true);
    assert.equal(store.get().spreadsheetId, ID);
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('요약: 숫자·차트·표', async () => {
    const { page, errors, shot, close } = await open(browser);
    // 운영체제가 밝은 모드여도 어두운 바탕
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(18, 18, 18)');
    assert.equal(await page.locator('.kpi .value').first().innerText(), '144,700,000원');
    assert.match(await page.locator('.kpi .sub').first().innerText(), /32건 · 평균 4,521,875원/);
    assert.equal(await page.locator('svg.chart path').count(), 23);
    await page.locator('svg.chart .hit[data-m="8"]').click();
    assert.match(await page.locator('#readout').innerText(), /8월 · 2026년 58,000,000원 \(4건\) · 2025년 8,000,000원 · \+625\.0%/);
    assert.match(await page.locator('tfoot').first().innerText(), /합계\s+32\s+144,700,000/);
    await shot('1-summary');
    // 연간 흐름판: 12달 × 5주, 칸의 합 = 연 매출, 누르면 그 주의 작업
    assert.equal(await page.locator('.flow .fc').count(), 60);
    const labels = await page.locator('.flow button.fc').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
    const totals = labels.map((l) => /(\d+)건 ([\d,]+)원/.exec(l)).reduce((a, m) => [a[0] + Number(m[1]), a[1] + Number(m[2].replace(/,/g, ''))], [0, 0]);
    assert.deepEqual(totals, [32, 144700000]);
    const cell = page.locator('.flow button.fc[aria-label^="8월"]').first();
    const n = Number(/(\d+)건/.exec(await cell.getAttribute('aria-label'))[1]);
    await cell.click();
    assert.equal(await page.locator('.flow button.fc.on').count(), 1);
    assert.equal(await page.locator('.flow ~ .list .item').count(), n);
    await page.locator('.flow').scrollIntoViewIfNeeded();
    await shot('49-flow');
    await page.locator('.flow ~ .list .item').first().click();
    await page.waitForSelector('.sheet'); await page.keyboard.press('Escape');
    await page.locator('.flow button.fc.on').click();
    assert.equal(await page.locator('.flow ~ .list').count(), 0);
    await page.selectOption('#year', '2025');
    assert.equal(await page.locator('.kpi .value').first().innerText(), '137,000,000원');
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('등록(메뉴 ⌘N) → 장부에 보이고 시트에 저장', async () => {
    const { page, errors, shot, close, google } = await open(browser);
    await page.evaluate(() => window.__menu('add'));
    await page.fill('#fDate', '2026-11-20');
    await page.fill('#fClient', '블루도트');
    await page.locator('#fClient').dispatchEvent('change');
    assert.notEqual(await page.inputValue('#fDirector'), '');
    await page.fill('#fTitle', '겨울 캠페인');
    await page.locator('#fAmount').pressSequentially('4500000');
    assert.equal(await page.inputValue('#fAmount'), '4,500,000');
    await shot('2-add');
    await page.click('[data-a=save]');
    await page.waitForSelector('.toast');
    assert.match(await page.locator('.item', { hasText: '겨울 캠페인' }).innerText(), /11\.20[\s\S]*블루도트[\s\S]*4,500,000[\s\S]*계산서 미발행/);
    const r = google.cells(google.rowOf('겨울 캠페인'));
    assert.deepEqual([serialToIso(r[0]), r[1], r[5], r[8], r[9]], ['2026-11-20', '블루도트', 4500000, '', '']);
    await shot('3-ledger');
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('미수금: 계산서 발행 → 되돌리기 → 일부 입금 → 전액 입금', async () => {
    const { page, errors, shot, close, google } = await open(browser);
    await page.evaluate(() => window.__menu('tab:unpaid'));
    const total = () => page.locator('.kpi .value').first().innerText();
    assert.equal(await total(), '79,200,000원');
    // 처음에는 최신순: 가장 최근에 납품한 미수금이 맨 위
    assert.equal(await page.locator('.chip.on[data-us]').innerText(), '최신순');
    const days = await page.locator('.item .day').allInnerTexts();
    assert.equal(days.length, 11);
    assert.deepEqual(days, [...days].sort().reverse());
    await shot('48-unpaid-newest');
    await page.click('[data-us=old]');
    // 월별로 접혀 있고 가장 오래된 달만 펼쳐 있음
    const heads = page.locator('.month-head');
    assert.equal(await heads.count(), 5); // 2024-12, 2026-08·09·10·11
    assert.match(await heads.first().innerText(), /2024년 12월[\s\S]*1건 · 3,000,000원 · 90일 넘음 1건/);
    assert.equal(await page.locator('.item').count(), 1);
    await shot('4-unpaid');
    await page.locator('.month-head', { hasText: '2026년 10월' }).click();
    assert.equal(await page.locator('.item').count(), 5);
    await page.click('[data-umonths=close]');
    assert.equal(await page.locator('.item').count(), 0);
    await page.click('[data-us=big]'); // 금액순은 접지 않고 전부
    assert.equal(await page.locator('.item').count(), 11);
    await page.click('[data-us=old]');
    await page.click('[data-umonths=open]');
    assert.equal(await page.locator('.item').count(), 11);
    const title = '26년 11월 작업 2';
    const row = () => page.locator('.item', { hasText: title });
    const cells = () => google.cells(google.rowOf(title));

    await row().locator('[data-act=invoice]').click();
    await page.waitForSelector('.toast');
    assert.equal(cells()[8], '완료');
    await page.click('.toast button');
    await page.waitForFunction(() => document.querySelector('.toast span').textContent === '되돌렸습니다');
    assert.equal(cells()[8], '');

    await row().locator('[data-act=pay]').click();
    await page.click('[data-mode=part]');
    await page.locator('#pAmt').pressSequentially('1000000');
    await page.fill('#pDate', '2026-11-25');
    await shot('5-pay');
    await page.click('[data-a=ok]');
    await done(page);
    assert.deepEqual([cells()[9], cells()[10], serialToIso(cells()[11])], ['', 1000000, '2026-11-25']);
    assert.equal(await total(), '78,200,000원');

    await row().locator('[data-act=pay]').click();
    await page.click('[data-a=ok]');
    await done(page);
    assert.deepEqual([cells()[9], serialToIso(cells()[11])], ['완료', '2026-11-17']);
    assert.equal(await row().count(), 0);
    assert.equal(await total(), '76,200,000원');
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('장부: 달마다 접고 펴기 (가장 최근 달만 펼친 채로 시작, 기억함)', async () => {
    const { page, errors, shot, close } = await open(browser);
    await page.click('nav [data-tab=ledger]');
    const heads = page.locator('.month-head');
    assert.equal(await heads.count(), 11); // 2026년 1~11월
    assert.match(await heads.first().innerText(), /11월[\s\S]*2건 · 4,000,000원 · 미수 4,000,000원/);
    assert.deepEqual(await page.locator('.month').evaluateAll((ms) => ms.map((m) => m.classList.contains('open'))).then((a) => a.filter(Boolean).length), 1);
    assert.equal(await page.locator('.item').count(), 2); // 11월 2건만 보임
    await shot('15-months');
    await page.locator('.month-head', { hasText: '8월' }).click();
    assert.equal(await page.locator('.item').count(), 6);
    await page.locator('.month-head', { hasText: '11월' }).click();
    assert.equal(await page.locator('.item').count(), 4);
    // 다른 탭에 갔다 와도 그대로
    await page.click('nav [data-tab=home]');
    await page.click('nav [data-tab=ledger]');
    assert.equal(await page.locator('.item').count(), 4);
    await page.click('[data-months=open]');
    assert.equal(await page.locator('.item').count(), 32);
    await page.click('[data-months=close]');
    assert.equal(await page.locator('.item').count(), 0);
    // 검색·미수 보기는 모두 펼쳐서
    await page.click('[data-lf=unpaid]');
    assert.equal(await page.locator('.month').count(), 0);
    assert.ok(await page.locator('.item').count() > 0);
    await page.click('[data-lf=all]');
    // 접힌 달에 등록하면 그 달이 펼쳐져 보임
    await page.click('#add');
    await page.fill('#fDate', '2026-03-20'); await page.fill('#fClient', 'A'); await page.fill('#fTitle', '3월 추가'); await page.fill('#fAmount', '1000');
    await page.click('[data-a=save]');
    await page.waitForSelector('.item:has-text("3월 추가")');
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('검색 → 수정 → 삭제', async () => {
    const { page, errors, close, google } = await open(browser);
    await page.click('nav [data-tab=ledger]');
    await page.locator('#q').pressSequentially('25년 3월');
    assert.equal(await page.locator('.item').count(), 2);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'q');
    await page.locator('.item', { hasText: '25년 3월 작업 2' }).click();
    await page.click('[data-a=edit]');
    await page.fill('#fTitle', '고친 제목');
    await page.fill('#fAmount', '5500000');
    await page.click('[data-a=save]');
    await done(page);
    const r = google.cells(google.rowOf('고친 제목'));
    assert.deepEqual([serialToIso(r[0]), r[5], r[8], r[9]], ['2025-03-12', 5500000, '완료', '완료']);
    await page.fill('#q', '고친');
    await page.locator('.item').click();
    await page.click('[data-a=edit]');
    await page.click('[data-a=del]');
    assert.ok(google.rowOf('고친 제목') > 0);
    await page.click('[data-a=del]');
    await done(page);
    assert.equal(google.rowOf('고친 제목'), 0);
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('비고만 고치면 음수·소수 금액이 그대로 남는다', async () => {
    const { page, errors, close, google } = await open(browser, { before: (g) => {
      const c = g.grid[g.rowOf('25년 3월 작업 2') - 1].v;
      c[5] = -500000; c[10] = 2727272.727; c[12] = 1234.5;
    } });
    const row = google.rowOf('25년 3월 작업 2');
    const before = google.cells(row).slice();
    await page.click('nav [data-tab=ledger]');
    await page.fill('#q', '25년 3월');
    const edit = async () => { await page.locator('.item', { hasText: '25년 3월 작업 2' }).click(); await page.click('[data-a=edit]'); };
    await edit();
    await page.fill('#fNote', '메모만 고침');
    await page.click('[data-a=save]');
    await done(page);
    const after = google.cells(row);
    assert.ok(after.includes('메모만 고침'));
    assert.deepEqual(after.filter((v) => typeof v === 'number'), before.filter((v) => typeof v === 'number'));
    // 직접 고칠 때: 소수점 아래는 버리고, 원래 음수였던 칸은 부호가 뒤집히지 않는다
    await edit();
    await page.locator('#fPaidAmount').press('End');
    await page.locator('#fPaidAmount').pressSequentially('1');
    assert.equal(await page.inputValue('#fPaidAmount'), '2,727,272');
    await page.fill('#fAmount', '-600000');
    assert.equal(await page.inputValue('#fAmount'), '-600,000');
    await page.click('[data-a=save]');
    await page.waitForFunction(() => /0 이상/.test(document.querySelector('.err').textContent));
    assert.equal(google.cells(row)[5], -500000);
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('로그인이 취소된 상태에서 저장하면 설정 화면으로', async () => {
    const { page, close, google } = await open(browser);
    google.refreshTokens.clear();
    google.expireTokens();
    await page.click('#add');
    await page.fill('#fDate', '2026-11-20');
    await page.fill('#fClient', 'A'); await page.fill('#fTitle', 'B'); await page.fill('#fAmount', '1');
    await page.click('[data-a=save]');
    await page.waitForSelector('.steps');
    assert.match(await page.locator('#setupErr').innerText(), /다시 로그인/);
    assert.equal(await page.locator('.step.now h2').innerText(), '구글 로그인');
    await close();
  });

  await t.test('설정 창: 계정·시트 표시', async () => {
    const { page, close, shot } = await open(browser);
    await page.click('#settings');
    await page.waitForSelector('.sheet .facts');
    assert.match(await page.locator('.sheet .facts').first().innerText(), /owner@example\.com[\s\S]*가짜 매출 장부/);
    await shot('6-settings');
    await close();
  });

  await t.test('부가세: 요약의 분기 표와 등록 창의 안내', async () => {
    const { page, errors, shot, close } = await open(browser);
    const rows = await page.locator('table.vat tbody tr').allInnerTexts();
    assert.match(rows[0], /1분기[\s\S]*23,000,000[\s\S]*2,300,000[\s\S]*25,300,000/);
    assert.match(rows[2], /1기 합계[\s\S]*46,000,000[\s\S]*4,600,000[\s\S]*50,600,000/);
    assert.match(rows[4], /4분기[\s\S]*19,000,000[\s\S]*1,900,000[\s\S]*20,900,000[\s\S]*6건[\s\S]*19,000,000/);
    assert.match(await page.locator('table.vat tfoot').innerText(), /연간[\s\S]*144,700,000[\s\S]*14,470,000[\s\S]*159,170,000/);
    await page.locator('table.vat').scrollIntoViewIfNeeded();
    await shot('8-vat');
    await page.click('#add');
    await page.locator('#fAmount').pressSequentially('3000000');
    assert.equal(await page.locator('#vatHint').innerText(), '공급가 3,000,000 · 부가세 300,000 · 합계 3,300,000');
    await page.keyboard.press('Escape');
    // 미수금 화면에 부가세 포함 금액
    await page.click('nav [data-tab=unpaid]');
    assert.match(await page.locator('.kpi .sub').first().innerText(), /11건 · 부가세 포함 87,120,000원/);
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('설정에서 부가세 기준을 바꾸면 시트와 화면이 함께 바뀜', async () => {
    const { page, close, google } = await open(browser);
    await page.click('#settings');
    await page.selectOption('#vatBasis', '부가세 포함');
    await page.waitForSelector('.toast');
    assert.equal(google.vatBasis, '부가세 포함');
    assert.match(await page.locator('table.vat tfoot').innerText(), /연간[\s\S]*131,545,456[\s\S]*13,154,544[\s\S]*144,700,000/);
    await close();
  });

  await t.test('장부 점검: 요약 알림 → 목록 → 자세히 → 문제없음', async () => {
    const { page, errors, shot, close, google } = await open(browser, { before: (g) => { g.grid[g.rowOf('26년 6월 작업 2') - 1].v[5] = ''; } });
    await page.waitForSelector('.banner');
    assert.match(await page.locator('.banner').innerText(), /장부 점검[\s\S]*1건/);
    await page.click('.banner');
    assert.equal(await page.locator('.chip.on').innerText(), '점검 1');
    assert.match(await page.locator('#ledgerList .group').innerText(), /견적금액이 비어 있음/);
    await shot('9-checks');
    await page.locator('#ledgerList .item').click();
    assert.match(await page.locator('.issue').innerText(), /견적금액이 비어 있음/);
    await page.click('.issue button');
    await page.waitForFunction(() => !document.querySelector('.issue'));
    await page.keyboard.press('Escape');
    assert.match(await page.locator('#ledgerList').innerText(), /확인할 항목이 없습니다[\s\S]*숨긴 항목 1건/);
    assert.equal(await page.isVisible('.banner'), false);
    assert.equal(google.grid[google.rowOf('26년 6월 작업 2') - 1].v[5], ''); // 시트는 그대로
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('설정의 「다음 해 묶음 지금 만들기」', async () => {
    const { page, close, google } = await open(browser);
    await page.click('#settings');
    await page.click('[data-a=nextYear]');
    await page.waitForFunction(() => /2028년 묶음을 만들었습니다/.test((document.querySelector('.toast span') || {}).textContent || ''));
    assert.ok(google.grid.some((r) => r.v[0] === '2028년'));
    await page.click('#settings');
    assert.match(await page.locator('[data-a=nextYear]').innerText(), /2029년/);
    await close();
  });

  await t.test('업데이트 창: 새 버전이면 한 번 저절로, 입력 중이면 끝난 뒤, 「나중에」·「지금 다시 시작」', async () => {
    const env = await open(browser);
    const { page, service, shot, close, errors } = env;
    let installed = null, quit = 0;
    const u = { state: { status: 'idle', current: '1.10.0', latest: '', notes: '', progress: 0, error: '' } };
    u.check = async () => { u.state = { ...u.state, status: 'none', latest: '1.10.0' }; return u.state; };
    u.install = (o) => { installed = o; u.state = { ...u.state, status: 'installing' }; return true; };
    service.o.updater = u;
    service.o.quit = () => { quit++; };
    const push = (patch) => page.evaluate((st) => window.__update(st), (u.state = { ...u.state, ...patch }));
    const dlg = page.locator('#upd .sheet');

    // 설정의 「업데이트 확인」: 같은 창에서 결과
    await page.click('#settings');
    await page.click('#updateBox [data-upd=check]');
    await page.waitForFunction(() => /최신 버전이에요/.test(document.querySelector('#upd').textContent));
    assert.match(await dlg.innerText(), /v1\.10\.0/);
    await page.keyboard.press('Escape');
    assert.equal(await dlg.count(), 0);
    assert.equal(await page.locator('.sheet').count(), 1, 'Esc 는 위의 업데이트 창만 닫음');
    await page.keyboard.press('Escape');
    // 메뉴 「업데이트 확인…」: 확인하지 못하면 「다시 확인」
    u.check = async () => { u.state = { ...u.state, status: 'error', error: '인터넷에 연결되어 있지 않습니다.' }; return u.state; };
    await page.evaluate(() => window.__menu('update'));
    await page.waitForFunction(() => /확인하지 못했어요/.test(document.querySelector('#upd').textContent));
    assert.equal(await page.locator('#upd [data-upd=check]').innerText(), '다시 확인');
    await shot('50-update-failed');
    await page.click('#upd [data-upd=later]');
    u.check = async () => u.state;

    // 입력 창이 열린 채로 새 버전을 찾음 → 닫은 뒤에 뜸
    assert.equal(await page.isVisible('#updBadge'), false);
    await page.click('#add'); await page.fill('#fTitle', '쓰는 중');
    await push({ status: 'downloading', latest: '1.11.0', notes: '- 연간 흐름판\n- 최신순', progress: 0 });
    await push({ progress: 40 });
    assert.equal(await dlg.count(), 0, '입력 중에 떠서는 안 됨');
    assert.equal(await page.isVisible('#updBadge'), true);
    await page.evaluate(() => { window.confirm = () => true; });
    await page.keyboard.press('Escape');
    await dlg.waitFor();
    const text = await dlg.innerText();
    assert.match(text, /새 버전이 있어요/);
    assert.match(text, /v1\.10\.0 → v1\.11\.0/);
    assert.match(text, /연간 흐름판/);
    assert.equal(await page.locator('#upd progress').getAttribute('value'), '40');
    assert.match(text, /40%/);
    assert.equal(await page.locator('#upd [data-upd=install]').isDisabled(), true);
    assert.equal(await page.locator('#upd h3 .upd-dot').evaluate((el) => getComputedStyle(el, '::before').color), 'rgb(91, 140, 255)');
    await shot('51-update-downloading');
    // 다 받음 → 「지금 다시 시작」 활성 + 안내
    await push({ status: 'ready', progress: 100 });
    assert.equal(await page.locator('#upd [data-upd=install]').isDisabled(), false);
    assert.match(await dlg.innerText(), /‘나중에’를 누르면 앱을 끌 때 저절로 설치돼요\./);
    await shot('52-update-ready');
    // 「나중에」: 창만 닫힘, 같은 버전으로는 다시 저절로 뜨지 않음(다시 불러와도)
    await page.click('#upd [data-upd=later]');
    assert.equal(await dlg.count(), 0);
    assert.equal(installed, null);
    await page.reload();
    await page.waitForSelector('.kpis');
    await page.evaluate((st) => window.__update(st), u.state);
    assert.equal(await dlg.count(), 0, '같은 버전으로 다시 뜸');
    assert.equal(await page.isVisible('#updBadge'), true);
    // 머리줄 표시로 다시 열기. 입력 창 위에서 열면(바뀐 내용 있음) 다시 시작은 막힘
    await page.click('#add'); await page.fill('#fTitle', '쓰는 중');
    await page.evaluate(() => window.__menu('update'));
    await dlg.waitFor();
    assert.equal(await page.locator('#upd [data-upd=install]').isDisabled(), true);
    assert.match(await dlg.innerText(), /입력을 마치면 다시 시작할 수 있어요\./);
    await page.mouse.click(5, 5); // 바깥 = 「나중에」
    assert.equal(await dlg.count(), 0);
    assert.equal(await page.inputValue('#fTitle'), '쓰는 중');
    await page.click('.sheet [data-a=close]');
    await page.click('#updBadge');
    await page.click('#upd [data-upd=install]');
    await page.waitForFunction(() => /설치하는 중/.test(document.querySelector('#upd').textContent));
    assert.deepEqual([installed, quit], [{ relaunch: true }, 1]);
    // 새 버전이 또 나오면 그 버전으로 한 번 더
    await page.click('#upd [data-upd=later]');
    await push({ status: 'ready', latest: '1.12.0' });
    await dlg.waitFor();
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('업데이트 창: 처음 설정 화면에서는 뜨지 않음', async () => {
    const { page, close } = await open(browser, { ready: false });
    await page.evaluate(() => window.__update({ status: 'ready', current: '1.10.0', latest: '1.11.0', notes: '', progress: 100, error: '' }));
    assert.equal(await page.locator('#upd .sheet').count(), 0);
    await close();
  });

  await t.test('인체공학: 큰 버튼, 가리지 않는 등록 버튼, 붙는 달 머리줄, 키보드, 탭 기억', async () => {
    const { page, errors, shot, close, google } = await open(browser);
    const h = (sel) => page.locator(sel).first().evaluate((el) => el.getBoundingClientRect().height);
    await page.click('nav [data-tab=ledger]');
    assert.ok(await h('.chip') >= 36 && await h('#refresh') >= 40 && await h('#q') >= 44);
    assert.equal(await page.locator('#refresh .lbl').isVisible(), true); // 넓은 창: 아이콘 옆 이름
    // 등록 버튼은 탭 줄 안(위쪽)에 있어 목록과 겹치지 않음
    const fab = await page.locator('#add').boundingBox();
    assert.ok(fab.y + fab.height <= 50, 'fab y=' + fab.y);
    // 긴 달을 스크롤해도 달 머리줄이 위에 붙어 있음
    await page.click('[data-months=open]');
    await page.evaluate(() => window.scrollTo(0, 500));
    const tops = await page.locator('.month-head').evaluateAll((hs) => hs.map((x) => Math.round(x.getBoundingClientRect().top)));
    assert.ok(tops.includes(114), '붙은 머리줄 없음: ' + tops.join());
    await shot('16-sticky-month');
    // ⌘F → 검색 칸, Enter → 저장
    await page.click('nav [data-tab=home]');
    await page.keyboard.press('Control+f');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'q');
    await page.click('#add');
    await page.fill('#fDate', '2026-11-21'); await page.fill('#fClient', 'A'); await page.fill('#fAmount', '5000');
    await page.fill('#fTitle', '엔터로 저장');
    await page.press('#fTitle', 'Enter');
    await page.waitForSelector('.item:has-text("엔터로 저장")');
    assert.ok(google.rowOf('엔터로 저장') > 0);
    // 긴 수정 창: 저장 버튼이 스크롤 없이 보임
    await page.setViewportSize({ width: 980, height: 560 });
    await page.locator('.item:has-text("엔터로 저장")').click();
    await page.click('[data-a=edit]');
    const save = await page.locator('[data-a=save]').boundingBox();
    assert.ok(save.y + save.height <= 560, '저장 버튼이 화면 밖: ' + save.y);
    await shot('17-sticky-save');
    await page.keyboard.press('Escape');
    // 마지막 탭 기억
    await page.click('nav [data-tab=unpaid]');
    await page.reload();
    await page.waitForSelector('.kpis');
    assert.equal(await page.locator('nav button.on').innerText().then((x) => x.replace(/\d+/, '').trim()), '미수금');
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('GRAY ZONE 디자인 규칙: 저작권 표기, 글꼴, 무채색(강조 아이콘만 색)', async () => {
    const { page, errors, shot, close } = await open(browser, { before: (g) => { g.grid[g.rowOf('26년 6월 작업 2') - 1].v[5] = ''; } });
    const ACCENTS = ['rgb(66, 211, 146)', 'rgb(242, 184, 75)', 'rgb(255, 107, 107)', 'rgb(91, 140, 255)'];
    const audit = () => page.evaluate((accents) => {
      const bad = [];
      const gray = (c) => { const m = c.match(/[\d.]+/g).map(Number); return m[0] === m[1] && m[1] === m[2]; };
      for (const el of document.querySelectorAll('body, body *')) {
        if (el.closest('svg') && el.tagName !== 'svg') { const f = getComputedStyle(el).fill; if (f !== 'none' && !gray(f)) bad.push('fill ' + f); continue; }
        const s = getComputedStyle(el);
        for (const p of ['color', 'backgroundColor', 'borderTopColor', 'outlineColor']) if (!gray(s[p])) bad.push(el.className + ' ' + p + ' ' + s[p]);
        for (const pe of ['::before', '::after']) { const c = getComputedStyle(el, pe); if (c.content !== 'none' && !gray(c.color) && !accents.includes(c.color)) bad.push(el.className + pe + ' ' + c.color); }
      }
      return bad;
    }, ACCENTS);
    for (const tab of ['home', 'ledger', 'unpaid']) {
      await page.click(`nav [data-tab=${tab}]`);
      if (tab === 'unpaid') await page.click('[data-us=old]');
      if (tab !== 'home') await page.locator('[data-months=open], [data-umonths=open]').first().click();
      assert.deepEqual(await audit(), [], tab + ' 화면에 유채색');
      // 저작권 표기: 실제 글자, 우상단 버튼 왼쪽, 늘 보임
      const c = page.locator('.copyright');
      assert.equal(await c.innerText(), '© GRAY ZONE');
      assert.deepEqual(await c.evaluate((el) => { const s = getComputedStyle(el); return [s.fontSize, s.fontWeight, s.letterSpacing, s.color]; }), ['11px', '500', '1.54px', 'rgb(138, 138, 138)']);
      const cb = await c.boundingBox(), yb = await page.locator('#year').boundingBox();
      assert.ok(cb.y >= 0 && cb.y + cb.height <= 860 && Math.abs(yb.x - (cb.x + cb.width) - 12) < 0.6, '표기 위치: ' + JSON.stringify([cb, yb.x]));
      assert.ok(Math.abs((cb.y + cb.height / 2) - (yb.y + yb.height / 2)) <= 1);
      await shot('30-rules-' + tab);
    }
    await page.evaluate(() => window.scrollTo(0, 2000)); // 스크롤해도 보임
    assert.ok((await page.locator('.copyright').boundingBox()).y >= 0);
    assert.equal(await page.locator('.copyright').evaluate((el) => { const r = el.getBoundingClientRect(); return document.elementFromPoint(r.x + 2, r.y + r.height / 2) === el; }), true);
    // 글꼴 Pretendard 내장, 배경 #121212
    assert.match(await page.evaluate(() => getComputedStyle(document.body).fontFamily), /^Pretendard/);
    assert.ok(await page.evaluate(() => [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Pretendard' && f.status === 'loaded')));
    // 상태는 기호와 함께: 완료 ✓, 주의 ⚠
    await page.click('nav [data-tab=ledger]');
    assert.equal(await page.locator('.tag.ok').first().evaluate((el) => getComputedStyle(el, '::before').content), '"✓ "');
    assert.equal(await page.locator('.tag.bad').first().evaluate((el) => getComputedStyle(el, '::before').content), '"⚠ "');
    // 입력 창과 오류 표시도 무채색 + ✕
    await page.click('#add'); await page.click('[data-a=save]');
    assert.equal(await page.locator('.sheet .err').evaluate((el) => getComputedStyle(el, '::before').content), '"✕ "');
    assert.deepEqual(await audit(), [], '등록 창에 유채색');
    await shot('31-rules-form');
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('사용성: 주 버튼 글자, 숨김, 알림 위치, 탭·삭제·닫기 확인', async () => {
    const rgbOf = (sel, prop) => page.locator(sel).first().evaluate((el, p) => getComputedStyle(el)[p], prop);
    const { page, shot, close, errors, google } = await open(browser);
    // 1. 대화상자의 주 버튼: 글자색 ≠ 바탕색
    await page.click('#add');
    assert.equal(await rgbOf('.sheet .btn.pri', 'backgroundColor'), 'rgb(224, 224, 224)');
    assert.equal(await rgbOf('.sheet .btn.pri', 'color'), 'rgb(18, 18, 18)');
    assert.equal(await rgbOf('#fTitle', 'color'), 'rgb(232, 232, 232)');
    await page.focus('#fDate');
    await shot('40-form-primary');
    // 6. 오류 줄은 버튼 줄과 한 묶음으로 아래에, 입력하면 지워짐
    await page.click('[data-a=save]');
    assert.notEqual(await page.locator('.sheet .err').innerText(), '');
    assert.equal(await page.evaluate(() => { const e = document.querySelector('.sheet .err').getBoundingClientRect(); return [...document.querySelectorAll('.sheet input')].some((i) => { const r = i.getBoundingClientRect(); return r.bottom > e.top && r.top < e.bottom && r.height > 0; }); }), false, '오류 줄이 입력 칸을 덮음');
    await shot('41-form-error');
    await page.fill('#fTitle', '쓰다 만 작업');
    assert.equal(await page.locator('.sheet .err').innerText(), '');
    // 20. 입력한 뒤: 바깥 클릭으로 닫히지 않고, Esc·취소는 한 번 물어봄
    await page.mouse.click(5, 300);
    assert.equal(await page.locator('.sheet').count(), 1);
    await page.evaluate(() => { window.__asked = []; window.confirm = (m) => { window.__asked.push(m); return window.__answer; }; window.__answer = false; });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.sheet').count(), 1);
    await page.evaluate(() => { window.__answer = true; });
    await page.click('.sheet [data-a=close]');
    assert.equal(await page.locator('.sheet').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.__asked), ['입력한 내용을 버릴까요?', '입력한 내용을 버릴까요?']);
    // 메뉴 단축키(⌘1~3, ⌘,)도 입력 중이면 물어봄
    await page.click('#add'); await page.fill('#fTitle', '쓰다 만 작업');
    await page.evaluate(() => { window.__answer = false; window.__menu('tab:ledger'); window.__menu('settings'); });
    assert.equal(await page.inputValue('#fTitle'), '쓰다 만 작업');
    assert.equal(await page.evaluate(() => window.__asked.length), 4);
    // 자동완성 목록이 있는 칸: 첫 Esc 는 목록 닫기, 창은 그대로
    await page.fill('#fClient', '오'); await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.__asked.length), 4);
    assert.equal(await page.locator('.sheet').count(), 1);
    await page.evaluate(() => { window.__answer = true; window.__menu('tab:home'); window.__asked.length = 2; });
    assert.equal(await page.locator('.sheet').count(), 0);
    // 바뀐 것이 없으면 묻지 않고 바로 닫힘
    await page.click('#add'); await page.keyboard.press('Escape');
    assert.equal(await page.locator('.sheet').count(), 0);
    await page.click('#add'); await page.mouse.click(5, 300);
    assert.equal(await page.locator('.sheet').count(), 0);
    assert.equal(await page.evaluate(() => window.__asked.length), 2);

    // 2. 전액 입금에서는 금액 칸이 숨겨지고, 미수금이 없으면 배지도 숨김
    await page.click('nav [data-tab=unpaid]');
    await page.locator('.item').first().click();
    await page.click('[data-a=pay]');
    await page.waitForSelector('#pAmtWrap', { state: 'attached' });
    assert.equal(await page.isVisible('#pAmtWrap'), false);
    await shot('42-pay-full');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('[hidden]')].every((el) => getComputedStyle(el).display === 'none')), true);

    // 3. 넓은 창의 알림은 머리줄 아래, 오류 알림은 ✕ + 굵게
    google.failNext = { status: 500, body: { error: { message: '서버 오류' } } };
    await page.click('#refresh');
    await page.waitForSelector('.toast.error');
    const top = await page.locator('.toast').evaluate((el) => el.getBoundingClientRect().top);
    const headBottom = await page.locator('nav').evaluate((el) => el.getBoundingClientRect().bottom);
    assert.ok(top >= headBottom, `알림(${top})이 머리줄(${headBottom})을 가림`);
    assert.equal(await page.locator('.toast span').evaluate((el) => getComputedStyle(el, '::before').content), '"✕ "');
    assert.equal(await page.locator('.toast span').evaluate((el) => getComputedStyle(el, '::before').color), 'rgb(255, 107, 107)');
    assert.deepEqual(await page.locator('.toast').evaluate((el) => { const s = getComputedStyle(el); return [s.backgroundColor, s.color, s.borderTopColor]; }), ['rgb(27, 27, 27)', 'rgb(232, 232, 232)', 'rgb(232, 232, 232)']);
    await shot('43-toast');

    // 10. 삭제: 첫 클릭에 무엇을 지우는지 알리고 0.6초 동안 버튼이 잠김
    await page.click('nav [data-tab=ledger]');
    const title = await page.locator('.item .t').first().innerText();
    await page.locator('.item').first().click();
    await page.click('[data-a=edit]');
    await page.click('[data-a=del]');
    assert.match(await page.locator('.confirm-note').innerText(), /^「.+」\(.+\)을 시트에서 지웁니다\. 되돌릴 수 없습니다\.$/);
    assert.equal(await page.locator('[data-a=del]').isDisabled(), true);
    await shot('44-delete-confirm');
    await page.waitForFunction(() => !document.querySelector('[data-a=del]').disabled);
    assert.equal(await page.locator('[data-a=del]').innerText(), '정말 삭제');
    assert.ok(google.grid.length > 0 && title);
    await page.evaluate(() => { window.confirm = () => true; });
    await page.click('.sheet [data-a=close]');
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('사용성: 불러오기 실패 안내는 탭을 눌러도 남음, 설정 화면 안내는 가려지지 않음', async () => {
    const { page, shot, close } = await open(browser, { wait: '.errbox', before: (g) => { g.failNext = { status: 500, body: { error: { message: '서버 오류' } } }; } });
    const text = await page.locator('.errbox').innerText();
    await shot('45-load-failed');
    await page.click('nav [data-tab=ledger]');
    await page.click('nav [data-tab=unpaid]');
    assert.equal(await page.locator('.errbox').innerText(), text);
    assert.equal(await page.locator('.empty', { hasText: '해당하는 작업이 없습니다' }).count(), 0);
    await close();

    const s = await open(browser, { ready: false });
    // 5. 설정 화면의 첫 안내가 머리줄에 가려지지 않음
    assert.equal(await s.page.evaluate(() => { const h = document.querySelector('header').getBoundingClientRect(); const f = document.querySelector('.steps').previousElementSibling || document.querySelector('.steps'); return f.getBoundingClientRect().top >= h.bottom - 1; }), true);
    await s.shot('46-setup');
    // 9. 로그인 대기 안내는 오류 줄이 아님
    await s.page.click('[data-setup=pickClient]');
    await s.page.waitForSelector('[data-setup=signIn]');
    assert.equal(await s.page.locator('#setupNote').count(), 1);
    assert.equal(await s.page.locator('#setupErr').innerText(), '');
    await s.close();
  });

  await t.test('견적서: 사업자 정보 먼저 → 직인 → 견적서 창(미리보기·항목) → PDF 저장하면 견적서 「완료」', async () => {
    const { page, errors, shot, close, google, service } = await open(browser);
    const saved = [];
    let printAnswer = false;
    service.o.savePdf = async (name) => {
      saved.push({ name, html: await page.evaluate(() => document.querySelector('#printArea').innerHTML) });
      return '/가상/폴더/' + name;
    };
    service.o.print = async () => printAnswer;
    const title = '26년 10월 작업 2';
    const row = google.rowOf(title);
    assert.equal(google.value(row, 7), '');
    const openJob = async () => {
      await page.click('nav [data-tab=ledger]');
      await page.fill('#q', title);
      await page.locator('.item', { hasText: title }).click();
    };

    // 1) 사업자 정보가 없으면 안내 → 입력 창
    await openJob();
    await page.click('[data-a=quote]');
    assert.match(await page.locator('.sheet').innerText(), /사업자 정보\(상호·사업자등록번호 등\)를 먼저 입력/);
    await page.click('[data-a=biz]');
    await page.click('[data-a=save]');
    assert.match(await page.locator('.sheet .err').innerText(), /상호를 입력/);
    await page.fill('#b_name', '예시 스튜디오');
    await page.fill('#b_owner', '홍길동');
    await page.fill('#b_regNo', '1234567890');
    await page.fill('#b_address', '서울시 가상구 예시로 12, 3층');
    await page.fill('#b_bizType', '서비스');
    await page.fill('#b_bizItem', '영상 후반작업');
    await page.fill('#b_phone', '02-000-0000');
    await page.fill('#b_email', 'studio@example.com');
    await page.fill('#b_account', '가상은행 000-000000-00 (예시 스튜디오)');
    await page.fill('#b_quoteNote', '유효기간: 견적일로부터 30일');
    // 직인: 큰 이미지를 골라도 셀 한 칸에 들어가게 줄어듦
    const png = Buffer.from(await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = c.height = 1200;
      const g = c.getContext('2d');
      g.strokeStyle = '#D03030'; g.lineWidth = 60; g.beginPath(); g.arc(600, 600, 520, 0, 7); g.stroke();
      for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(208,48,48,${Math.random()})`; g.fillRect(Math.random() * 1200, Math.random() * 1200, 9, 9); }
      g.fillStyle = '#D03030'; g.font = 'bold 300px sans-serif'; g.textAlign = 'center'; g.fillText('예시', 600, 700);
      return c.toDataURL('image/png').split(',')[1];
    }), 'base64');
    assert.ok(png.length > 49000);
    await page.setInputFiles('#stampFile', { name: 'stamp.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('#stampBox img');
    await page.setInputFiles('#stampFile', { name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') });
    assert.match(await page.locator('.sheet .err').innerText(), /PNG 또는 JPG/);
    await shot('40-biz');
    await page.click('[data-a=save]');

    // 2) 저장하면 시트 「사업자정보」 탭이 생기고 견적서 창이 이어서 열림
    await page.waitForSelector('.sheet.wide');
    assert.deepEqual(google.biz[3], ['사업자등록번호', '123-45-67890']);
    assert.match(google.biz[12][1], /^data:image\/png;base64,/);
    assert.ok(google.biz[12][1].length <= 49000);
    const prev = page.locator('#qPrev .qdoc');
    let text = await prev.innerText();
    assert.match(text, /견 적 서/);
    assert.match(text, /하늘 프로덕션\s*귀하/);
    assert.match(text, /123-45-67890/);
    assert.match(text, /합계금액 : 일금 이백이십만 원정 \(₩ 2,200,000\) \(부가세포함\)/);
    assert.match(text, /순번\s+품목명\s+규격\s+수량\s+단가\s+공급가액\s+세액\s+비고/);
    assert.match(text, /1\s+26년 10월 작업 2\s+1\s+2,000,000\s+2,000,000\s+200,000/);
    assert.match(text, /-이하여백-/);
    assert.match(text, /합계\s+2,000,000\s+200,000/);
    assert.match(text, /납기일자\s+2026년 10월 9일/);
    assert.match(text, /비 고\s+[^]*입금 계좌: 가상은행/);
    assert.equal(await page.locator('#qPrev .qstamp').count(), 1);
    assert.equal(await page.inputValue('#qNo'), '20261117-' + row);
    // 미리보기는 칸 너비에 맞게 줄어 보임
    const pb = await page.locator('#qPrev').boundingBox(), db = await prev.boundingBox();
    assert.ok(Math.abs(db.width - pb.width) <= 3, JSON.stringify([pb, db]));

    // 3) 항목 나누기: 합계가 장부와 다르면 알려 줌, 같으면 알림 없음
    await page.locator('.qline .qn').fill('색보정');
    await page.locator('.qline .qp').fill('1500000');
    assert.match(await page.locator('#qSum').innerText(), /장부 견적금액의 공급가\(2,000,000원\)와 다릅니다/);
    await page.click('[data-a=addLine]');
    await page.locator('.qline').nth(1).locator('.qn').fill('DI 마스터링');
    await page.locator('.qline').nth(1).locator('.qp').fill('250000');
    await page.locator('.qline').nth(1).locator('.qq').fill('2');
    assert.equal(await page.locator('.qline').nth(1).locator('.qp').inputValue(), '250,000');
    assert.equal(await page.locator('#qSum').innerText(), '공급가 2,000,000원 · 부가세 200,000원 · 합계 2,200,000원');
    text = await prev.innerText();
    await page.locator('.qline').nth(1).locator('.qs').fill('4K');
    await page.fill('#qPlace', '하늘 프로덕션 사무실');
    await page.fill('#qPay', '납품 후 현금');
    text = await prev.innerText();
    assert.match(text, /1\s+색보정\s+1\s+1,500,000\s+1,500,000\s+150,000/);
    assert.match(text, /2\s+DI 마스터링\s+4K\s+2\s+250,000\s+500,000\s+50,000/);
    assert.match(text, /납품장소\s+하늘 프로덕션 사무실/);
    assert.match(text, /결제조건\s+납품 후 현금/);
    await shot('41-quote');
    await page.setViewportSize({ width: 500, height: 860 }); // 좁은 창: 미리보기가 아래로
    assert.ok((await page.locator('#qPrev').boundingBox()).y > (await page.locator('#qNote').boundingBox()).y);
    assert.equal(await page.evaluate(() => document.querySelector('.sheet').scrollWidth <= document.querySelector('.sheet').clientWidth), true);
    await shot('42-quote-narrow');
    await page.setViewportSize({ width: 980, height: 860 });

    // 4) 인쇄 창에서 취소 → 창은 그대로, 장부도 그대로
    await page.click('[data-a=print]');
    await page.waitForFunction(() => !document.querySelector('[data-a=print]').disabled);
    assert.equal(await page.isVisible('.sheet.wide'), true);
    assert.equal(google.value(row, 7), '');
    assert.equal(await page.locator('#printArea').innerHTML(), '');

    // 5) PDF 저장 → 인쇄용 영역에 같은 견적서, 파일 이름, 장부 견적서 「완료」 + 되돌리기
    await page.click('[data-a=pdf]');
    await done(page);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].name, '견적서_하늘 프로덕션_26년 10월 작업 2_2026-11-17.pdf');
    assert.match(saved[0].html, /색보정[\s\S]*DI 마스터링/);
    assert.equal(google.value(row, 7), '완료');
    assert.match(await page.locator('.toast').innerText(), /견적서 PDF를 저장했습니다 · 견적 1차 · 장부 견적서 「완료」/);

    // 6) 이미 「완료」인 건: 인쇄하면 알림만
    printAnswer = true;
    await page.locator('.item', { hasText: title }).click();
    await page.click('[data-a=quote]');
    await page.click('[data-a=print]');
    await done(page);
    assert.match(await page.locator('.toast').innerText(), /견적서를 인쇄로 보냈습니다 · 견적 1차 다시 보냄/);

    // 7) 설정 창에 사업자 정보 요약, 고치기
    await page.click('#settings');
    assert.match(await page.locator('.sheet').innerText(), /예시 스튜디오 · 123-45-67890 · 직인 있음/);
    await page.click('[data-a=biz]');
    assert.equal(await page.inputValue('#b_regNo'), '123-45-67890');
    await page.click('[data-a=clearStamp]');
    await page.click('[data-a=save]');
    await done(page);
    assert.equal(google.biz[12][1], '');
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('견적서 메일: 「이메일 보내기」 → 권한 허용 → 받는 사람·제목·본문 → 보내기 → 견적서 「완료」, 다음엔 주소 자동', async () => {
    const { page, errors, shot, close, google, service } = await open(browser, { before: (g) => { g.biz = [['상호', '예시 스튜디오'], ['대표자', '홍길동'], ['전화', '02-000-0000']]; } });
    service.o.makePdf = async () => Buffer.from(await page.evaluate(() => document.querySelector('#printArea').innerHTML));
    const title = '26년 10월 작업 2';
    const row = google.rowOf(title);
    const openQuote = async () => {
      await page.click('nav [data-tab=ledger]');
      await page.fill('#q', title);
      await page.locator('.item', { hasText: title }).click();
      await page.click('[data-a=quote]');
    };
    await openQuote();
    // 견적서에는 「건명」 대신 「내용」
    assert.match(await page.locator('#qPrev .qdoc').innerText(), /내 용 : 26년 10월 작업 2/);
    assert.doesNotMatch(await page.locator('.sheet').innerText(), /건명/);

    await page.click('[data-a=mail]');
    assert.equal(await page.isVisible('.qform'), false);
    assert.equal(await page.isVisible('#qPrev'), true); // 미리보기는 그대로
    assert.equal(await page.inputValue('#mSubj'), '[예시 스튜디오] 26년 10월 작업 2 견적서');
    const body = await page.inputValue('#mBody');
    assert.match(body, /^안녕하세요\. 예시 스튜디오입니다\./);
    assert.doesNotMatch(body, /\d원|부가세/); // 금액은 메일에 적지 않음(첨부 견적서에)
    assert.match(body, /감사합니다\.\n\n예시 스튜디오\n담당자 홍길동$/);
    await page.waitForSelector('#mGrant:not([hidden])'); // 아직 Gmail 권한 없음
    assert.equal(await page.evaluate(() => document.activeElement.id), 'mTo');

    // 주소 없이 보내기 → 안내
    await page.click('[data-a=send]');
    assert.match(await page.locator('.sheet .err').innerText(), /받는 사람 메일 주소를 입력/);
    // 권한 없이 보내기 → 서버가 안내하고 권한 버튼이 보임
    await page.fill('#mTo', 'pd@example.com');
    await page.click('[data-a=send]');
    await page.waitForFunction(() => /Gmail 권한 허용/.test(document.querySelector('.sheet .err').textContent));
    await shot('44-mail-grant');
    await page.click('[data-a=grant]');
    await page.waitForSelector('#mGrant[hidden]', { state: 'attached' });
    assert.match(await page.locator('#mFrom').innerText(), /보내는 사람: owner@example.com/);
    await page.fill('#mCc', 'boss@example.com');
    await shot('45-mail');
    await page.click('[data-a=send]');
    await done(page);
    assert.equal(google.sent.length, 1);
    assert.match(google.sent[0], /^To: pd@example.com\r\nCc: boss@example.com\r\n/);
    assert.equal(google.value(row, 7), '완료');
    assert.match(await page.locator('.toast').innerText(), /견적서를 메일로 보냈습니다 \(pd@example.com\) · 견적 1차 · 장부 견적서 「완료」/);
    assert.deepEqual(google.mails[1], ['하늘 프로덕션', 'pd@example.com']);

    // 다음에는 주소가 채워져 있고 권한 안내도 없음. 「견적서 고치기」로 돌아가면 견적서 칸이 보임
    await page.waitForFunction(() => document.querySelector('.toast') !== null);
    await page.locator('.item', { hasText: title }).click();
    await page.click('[data-a=quote]');
    await page.click('[data-a=mail]');
    assert.equal(await page.inputValue('#mTo'), 'pd@example.com');
    await page.waitForFunction(() => document.querySelector('#mGrant').hidden);
    await page.click('[data-a=back]');
    assert.equal(await page.isVisible('.qform'), true);
    assert.equal(await page.isVisible('[data-a=pdf]'), true);
    assert.equal(await page.isVisible('[data-a=send]'), false);
    // 견적서 칸이 비어 있는 채로 보내려 하면 견적서 칸으로 돌아가 알려 줌
    await page.fill('#qTo', '');
    await page.click('[data-a=mail]');
    await page.click('[data-a=send]');
    assert.equal(await page.isVisible('.qform'), true);
    assert.match(await page.locator('.sheet .err').innerText(), /받는 곳을 입력/);
    assert.equal(google.sent.length, 1);
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('견적 이력: 1차 → 값 내려 2차 → 그대로 다시 보냄 → 비교·지난 견적서 열기·장부에 반영', async () => {
    const { page, errors, shot, close, google, service } = await open(browser, { before: (g) => { g.biz = [['상호', '예시 스튜디오'], ['대표자', '홍길동'], ['입금 계좌', '가상은행 1']]; } });
    const printed = [];
    service.o.savePdf = async (name) => { printed.push(await page.evaluate(() => document.querySelector('#printArea').innerText)); return '/가상/' + name; };
    const title = '26년 10월 작업 2', row = google.rowOf(title);
    const openJob = async () => { await page.click('nav [data-tab=ledger]'); await page.fill('#q', title); await page.locator('.item', { hasText: title }).click(); };

    await openJob();
    assert.equal(await page.locator('.qbox').count(), 0); // 보낸 적 없으면 안 보임
    await page.click('[data-a=quote]');
    await page.fill('#qPay', '납품 후 현금');
    await page.click('[data-a=pdf]');
    await done(page);

    // 2차: 지난 내용으로 채워지고, 번호·차액이 바로 보임
    await openJob();
    assert.match(await page.locator('.qbox').innerText(), /견적 1차 · 2,200,000원/);
    assert.doesNotMatch(await page.locator('.qbox').innerText(), /다릅니다|처음보다/);
    await page.click('[data-a=quote]');
    assert.equal(await page.inputValue('#qPay'), '납품 후 현금');
    assert.equal(await page.inputValue('#qNo'), '20261117-' + row);
    assert.match(await page.locator('#qSum').innerText(), /1차와 같은 내용입니다/);
    await page.locator('.qline .qp').fill('1800000');
    assert.equal(await page.inputValue('#qNo'), '20261117-' + row + '-2');
    assert.match(await page.locator('#qPrev').innerText(), new RegExp('NO : 20261117-' + row + '-2'));
    assert.match(await page.locator('#qSum').innerText(), /2차가 됩니다. 1차보다 −220,000 \(−10%\)/);
    await page.fill('#qMemo', '할인 요청');
    assert.doesNotMatch(await page.locator('#qPrev').innerText(), /할인 요청/);
    await shot('46-quote-rev2');
    await page.click('[data-a=pdf]');
    await done(page);
    assert.match(await page.locator('.toast').innerText(), /견적 2차/);

    // 그대로 다시 보냄
    await openJob();
    await page.click('[data-a=quote]');
    await page.click('[data-a=pdf]');
    await done(page);
    assert.match(await page.locator('.toast').innerText(), /견적 2차 다시 보냄/);
    assert.deepEqual(google.quotes.slice(1).map((r) => r[3]), [1, 2, 2]);

    // 상세 한 줄 → 이력
    await openJob();
    assert.match(await page.locator('.qbox').innerText(), /견적 2차 · 1,980,000원 처음보다 −220,000 \(−10%\)/);
    assert.match(await page.locator('.qbox').innerText(), /장부 견적금액\(2,000,000원\)이 마지막 견적\(1,800,000원, 부가세 별도\)과 다릅니다/);
    await shot('47-detail-quotes');
    await page.click('[data-a=quotes]');
    const log = await page.locator('.qlog').innerText();
    assert.match(log, /「26년 10월 작업 2」 단가 2,000,000 → 1,800,000/);
    assert.match(log, /메모: 할인 요청/);
    assert.match(log, /다시 보냄/);
    await shot('48-quotes');
    await page.setViewportSize({ width: 500, height: 560 });
    assert.equal(await page.evaluate(() => { const s = document.querySelector('.sheet'), t = document.querySelector('.qlog'); return s.scrollWidth <= s.clientWidth && t.getBoundingClientRect().right <= s.getBoundingClientRect().right; }), true);
    await shot('49-quotes-narrow');
    await page.setViewportSize({ width: 980, height: 860 });

    // 지난 견적서: 보낸 그대로. 다시 저장해도 이력은 늘지 않음
    google.biz[2][1] = '새은행 2';
    await page.locator('[data-open="0"]').click();
    assert.match(await page.locator('#qPrev').innerText(), /₩ 2,200,000[^]*가상은행 1/);
    await shot('50-old-quote');
    await page.click('[data-a=pdf]');
    await page.waitForFunction(() => /1차 견적서를 다시 저장/.test(document.querySelector('#toast').innerText));
    assert.match(printed[3], /₩ 2,200,000/);
    assert.equal(google.quotes.length, 4);
    // 1차 내용으로 새 견적서
    await page.click('[data-a=reuse]');
    assert.equal(await page.locator('.qline .qp').inputValue(), '2,000,000');
    assert.match(await page.locator('#qSum').innerText(), /3차가 됩니다. 2차보다 \+220,000 \(\+11.1%\)/);
    await page.click('[data-a=close]');

    // 장부에 반영
    await openJob();
    await page.click('[data-a=applyQuote]');
    await done(page);
    assert.equal(google.value(row, 5), 1800000);
    await openJob();
    assert.doesNotMatch(await page.locator('.qbox').innerText(), /다릅니다/);
    await page.click('[data-a=close]');

    // 시트에서 거래처를 직접 고치면 연결이 끊기고, 설정에 따로 모임
    for (const r of google.quotes.slice(1)) r[1] = '다른 이름';
    await page.click('#refresh');
    await page.waitForFunction(() => !document.body.classList.contains('busy'));
    await page.click('#settings');
    await page.click('[data-a=lostQuotes]');
    assert.match(await page.locator('.sheet').innerText(), /연결 안 된 견적[^]*다른 이름 · 26년 10월 작업 2/);
    await shot('51-lost');
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('견적 이력: 견적서는 나갔는데 기록에 실패하면 「다시 기록」', async () => {
    const { page, close, google, service } = await open(browser, { before: (g) => { g.biz = [['상호', '예시 스튜디오']]; } });
    service.o.savePdf = async (name) => { google.failNext = { status: 500, body: { error: { message: '잠깐 멈춤' } } }; return '/가상/' + name; };
    const title = '26년 10월 작업 2', row = google.rowOf(title);
    await page.click('nav [data-tab=ledger]'); await page.fill('#q', title); await page.locator('.item', { hasText: title }).click();
    await page.click('[data-a=quote]');
    await page.click('[data-a=pdf]');
    await done(page);
    assert.match(await page.locator('.toast').innerText(), /저장했습니다. 다만 견적 이력에 남기지 못했습니다/);
    assert.equal(google.quotes, null);
    assert.equal(google.value(row, 7), '');
    await page.locator('.toast button').click();
    await page.waitForFunction(() => /견적 1차/.test(document.querySelector('#toast').innerText));
    assert.equal(google.quotes.length, 2);
    assert.equal(google.value(row, 7), '완료');
    await close();
  });

  await t.test('견적서 창도 GRAY ZONE 무채색 (문서는 흰 종이·검은 글자)', async () => {
    const { page, errors, close, google } = await open(browser, { before: (g) => { g.biz = [['상호', '예시 스튜디오'], ['대표자', '홍길동']]; } });
    assert.ok(google.biz);
    await page.click('nav [data-tab=ledger]');
    await page.fill('#q', '26년 10월 작업 2');
    await page.locator('.item').first().click();
    await page.click('[data-a=quote]');
    await page.locator('.qline .qp').fill('1');
    const bad = await page.evaluate(() => {
      const out = [];
      const gray = (c) => { const m = c.match(/[\d.]+/g).map(Number); return m[0] === m[1] && m[1] === m[2]; };
      for (const el of document.querySelectorAll('.sheet, .sheet *')) {
        const s = getComputedStyle(el);
        for (const p of ['color', 'backgroundColor', 'borderTopColor']) if (!gray(s[p])) out.push(el.className + ' ' + p + ' ' + s[p]);
      }
      return out;
    });
    assert.deepEqual(bad, []);
    assert.match(await page.locator('.warn-line').evaluate((el) => getComputedStyle(el, '::before').content), /⚠/);
    // 인쇄 화면 흉내: 견적서만 보이고 나머지는 숨김
    await page.evaluate(() => { document.querySelector('#printArea').innerHTML = document.querySelector('#qPrev').innerHTML; });
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.isVisible('#printArea .qdoc'), true);
    assert.equal(await page.isVisible('.wrap'), false);
    assert.equal(await page.isVisible('#modal .sheet'), false);
    await page.emulateMedia({ media: 'screen' });
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('가장 작은 창(500)·다크 모드에서 넘침 없음', async () => {
    const { page, shot, close, errors } = await open(browser, { ctx: { viewport: { width: 500, height: 700 }, colorScheme: 'dark' } });
    // 새 버전 표시가 있어도 머리줄이 넘치지 않고, 업데이트 창이 화면 안에 들어옴
    await page.evaluate(() => window.__update({ status: 'ready', current: '1.10.0', latest: '1.11.0', notes: '- 바뀐 점', progress: 100, error: '' }));
    await page.waitForSelector('#upd .sheet');
    assert.equal(await page.isVisible('#updBadge'), true);
    assert.equal(await page.locator('#upd .sheet').evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth; }), true);
    await shot('53-update-narrow');
    await page.click('#upd [data-upd=later]');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.equal(await page.evaluate(() => { const h = document.querySelector('header'); const t = h.querySelector('h1'); return h.scrollWidth <= h.clientWidth && t.scrollWidth <= t.clientWidth && t.getBoundingClientRect().height < 30; }), true, '머리줄이 넘치거나 줄바꿈됨');
    await shot('7-narrow-dark');
    assert.deepEqual(errors, []);
    await close();
  });

  await t.test('Mac: 제목 띠 없음 — 신호등·앱 이름·버튼이 겹치지 않고, 빈 곳은 창 손잡이', async () => {
    // 신호등 단추 기본 자리(제목 띠 28pt 기준): 대략 x 7~72, y 4~24
    const LIGHTS = { x: 0, y: 0, w: 72, h: 28 };
    const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const box = async (page, sel) => { const b = await page.locator(sel).first().boundingBox(); return b && { x: b.x, y: b.y, w: b.width, h: b.height }; };
    const lights = (page) => page.evaluate(() => { // 캡처용 가짜 신호등
      if (document.getElementById('fakeLights')) return;
      const d = document.createElement('div'); d.id = 'fakeLights';
      d.style.cssText = 'position:fixed;left:0;top:0;z-index:99;display:flex;gap:8px;padding:8px 0 0 13px;pointer-events:none';
      for (const c of ['#FF5F57', '#FEBC2E', '#28C840']) { const i = document.createElement('i'); i.style.cssText = 'width:12px;height:12px;border-radius:50%;background:' + c; d.appendChild(i); }
      document.body.appendChild(d);
    });
    const check = async (page, name, fs) => {
      const h1 = await box(page, 'header h1');
      const head = ['header .copyright', '#year', '#sheetLink', '#refresh', '#settings'];
      const boxes = [];
      for (const s of head) { if (await page.locator(s).isVisible()) boxes.push([s, await box(page, s)]); }
      if (fs) { // 전체 화면: 덧붙인 여백 없이 본래 자리(좁은 창이면 16pt)
        const hb = await box(page, 'header');
        assert.equal(Math.round(h1.x), Math.round(hb.x), name + ': 전체 화면은 여백 없음');
        if (hb.x < 20) assert.equal(Math.round(h1.x), 16, name + ': 전체 화면 16pt');
      }
      else {
        const top = await page.evaluate(() => document.querySelector('header').getBoundingClientRect().top);
        if (top < 28) assert.ok(h1.x >= 78, name + ': 앱 이름 ' + h1.x + ' ≥ 78');
        assert.equal(hit(h1, LIGHTS), false, name + ': 앱 이름이 신호등과 겹침');
        for (const [s, b] of boxes) assert.equal(hit(b, LIGHTS), false, name + ': ' + s + ' 가 신호등과 겹침');
        for (const b of await page.locator('nav button').all()) if (await b.isVisible()) { const r = await b.boundingBox(); assert.equal(hit({ x: r.x, y: r.y, w: r.width, h: r.height }, LIGHTS), false, name + ': 탭이 신호등과 겹침'); }
      }
      const all = [['h1', h1], ...boxes];
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert.equal(hit(all[i][1], all[j][1]), false, name + ': ' + all[i][0] + ' ↔ ' + all[j][0] + ' 겹침');
      const vw = await page.evaluate(() => document.documentElement.clientWidth);
      for (const [s, b] of all) assert.ok(b.x + b.w <= vw + 0.5, name + ': ' + s + ' 가 창 밖');
      const region = await page.evaluate(() => ({
        head: getComputedStyle(document.querySelector('header')).webkitAppRegion || getComputedStyle(document.querySelector('header')).getPropertyValue('-webkit-app-region'),
        btn: getComputedStyle(document.querySelector('#settings')).getPropertyValue('-webkit-app-region'),
        sel: getComputedStyle(document.querySelector('#year')).getPropertyValue('-webkit-app-region'),
      }));
      assert.equal(region.head, 'drag', name + ': 머리줄 빈 곳은 끌기');
      assert.equal(region.btn, 'no-drag', name + ': 버튼은 눌림');
      assert.equal(region.sel, 'no-drag', name + ': 연도는 눌림');
      // Electron 처럼 끌기 영역을 문서 순서대로 겹쳐 계산(뒤에 오는 것이 이김)해, 눌러야 할 것의 가운데가 끌기가 아닌지 봅니다.
      const dragged = await page.evaluate(() => {
        const regs = [];
        for (const el of document.querySelectorAll('*')) {
          const v = getComputedStyle(el).getPropertyValue('-webkit-app-region');
          if (v !== 'drag' && v !== 'no-drag') continue;
          const r = el.getBoundingClientRect();
          if (r.width && r.height) regs.push([v, r]);
        }
        const isDrag = (x, y) => { let d = false; for (const [v, r] of regs) if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) d = v === 'drag'; return d; };
        const bad = [];
        for (const el of document.querySelectorAll('button, select, a, input')) {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
          if (isDrag(r.left + r.width / 2, r.top + r.height / 2)) bad.push(el.id || el.className || el.textContent.trim());
        }
        return bad;
      });
      assert.deepEqual(dragged, [], name + ': 끌기 영역에 덮여 눌리지 않는 것');
    };
    for (const [w, h] of [[500, 560], [719, 700], [980, 860]]) {
      const { page, errors, shot, close } = await open(browser, { platform: 'darwin', ctx: { viewport: { width: w, height: h } } });
      assert.equal(await page.evaluate(() => document.body.classList.contains('mac')), true);
      await lights(page);
      await check(page, w + '×' + h, false);
      await shot('mac-' + w);
      if (w === 500) { // 창(시트)이 떠 있으면 그 위는 눌림
        await page.click('#settings');
        await page.waitForSelector('.scrim');
        assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.scrim')).getPropertyValue('-webkit-app-region')), 'no-drag');
        await page.keyboard.press('Escape');
        await done(page);
      }
      await page.evaluate(() => window.__fs(true));
      await page.evaluate(() => document.getElementById('fakeLights').remove());
      await check(page, w + '×' + h + ' 전체 화면', true);
      await shot('mac-' + w + '-fs');
      await page.evaluate(() => window.__fs(false));
      await check(page, w + '×' + h + ' 다시 창', false);
      assert.deepEqual(errors, []);
      await close();
    }
    for (const w of [500, 760, 980]) { // 처음 설정 화면(탭 없음, 머리줄이 맨 위)
      const { page, shot, close } = await open(browser, { platform: 'darwin', ready: false, ctx: { viewport: { width: w, height: 600 } } });
      await lights(page);
      const h1 = await box(page, 'header h1');
      assert.ok(h1.x >= 78, '설정 ' + w + ': 앱 이름 ' + h1.x);
      await shot('mac-setup-' + w);
      await close();
    }
    // Mac 이 아니면 그대로
    const { page, close } = await open(browser, { ctx: { viewport: { width: 500, height: 560 } } });
    assert.equal(Math.round((await box(page, 'header h1')).x), 16);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('header')).getPropertyValue('-webkit-app-region')), 'none');
    await close();
  });
});
