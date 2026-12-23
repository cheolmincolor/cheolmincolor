'use strict';
// 견적 이력: 시트 「견적 이력」 탭에 쌓기·차수·장부와 잇기. 가짜 구글과 지어낸 데이터만 씁니다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeService, ok, expectOf, TODAY } = require('./helpers');
const core = require('../src/core');
const Quote = require('../app/quote');

const TITLE = '26년 10월 작업 2';
const doc = (o = {}) => ({ date: TODAY, no: 'N-1', to: '하늘 프로덕션', title: TITLE, items: [{ name: '색보정', spec: '', qty: 1, price: 3000000 }], due: '', place: '', valid: '', pay: '', note: '', ...o });
const entry = (j, q, o = {}) => { const t = Quote.totals(q.items); return { row: j.row, job: expectOf(j), q, supply: t.supply, vat: t.vat, how: 'pdf', ...o }; };
const jobOf = (d, title = TITLE) => d.jobs.find((j) => j.title === title);

test('비교: 같은 내용·바뀐 점·변동 표시', () => {
  const a = doc(), b = doc({ items: [{ name: '색보정', spec: '4K', qty: 2, price: 2700000 }, { name: 'DI', spec: '', qty: 1, price: 500000 }], pay: '현금' });
  assert.equal(Quote.same(a, doc({ date: '2026-12-01', no: 'N-9' })), true); // 날짜·번호만 다르면 같은 내용
  assert.equal(Quote.same(a, b), false);
  assert.equal(Quote.same(null, a), false);
  assert.deepEqual(Quote.changes(a, b), ['「색보정」 단가 3,000,000 → 2,700,000', '「색보정」 수량 1 → 2', '「색보정」 규격 없음 → 4K', '「DI」 추가 500,000원', '결제조건 없음 → 현금']);
  assert.deepEqual(Quote.changes(b, a).slice(-2), ['「DI」 뺌 500,000원', '결제조건 현금 → 없음']);
  assert.deepEqual(Quote.changes(null, a), []);
  assert.equal(Quote.diffText(5500000, 4950000), '−550,000 (−10%)');
  assert.equal(Quote.diffText(4950000, 5280000), '+330,000 (+6.7%)');
  assert.equal(Quote.diffText(100, 100), '0');
});

test('이력: 탭 만들기 → 차수·변동 → 다시 보냄 → 장부 「완료」는 한 번만', async () => {
  const { service, google } = makeService();
  google.biz = [['상호', '예시 스튜디오'], ['직인 이미지', 'data:image/png;base64,AAAA']];
  let j = jobOf(await ok(service, 'getData'));
  let d = await ok(service, 'addQuote', [entry(j, doc())]);
  assert.deepEqual(d.savedQuote, { rev: 1, resent: false, marked: true });
  assert.equal(google.value(j.row, 7), '완료');
  assert.deepEqual(google.quotes[0], core.QUOTE_HEAD);
  j = jobOf(d);
  d = await ok(service, 'addQuote', [entry(j, doc({ items: [{ name: '색보정', spec: '', qty: 1, price: 2700000 }] }), { how: 'mail', to: 'pd@example.com', memo: '=할인' })]);
  assert.deepEqual(d.savedQuote, { rev: 2, resent: false, marked: false });
  d = await ok(service, 'addQuote', [entry(j, doc({ no: 'N-2', items: [{ name: '색보정', spec: '', qty: 1, price: 2700000 }] }), { how: 'print' })]);
  assert.deepEqual(d.savedQuote, { rev: 2, resent: true, marked: false });
  assert.deepEqual(google.quotes.slice(1).map((r) => r.slice(3, 11)), [
    [1, 3000000, 300000, 3300000, '', 'PDF', '', ''],
    [2, 2700000, 270000, 2970000, -330000, '메일', 'pd@example.com', '=할인'],
    [2, 2700000, 270000, 2970000, '', '인쇄', '', ''],
  ]);
  const e = d.quotes[0];
  assert.deepEqual([e.jobRows, e.date, e.q.items[0].price, e.biz.name], [[j.row], TODAY, 3000000, '예시 스튜디오']);
  assert.ok(!('stamp' in e.biz)); // 직인은 이력에 복사하지 않음
});

test('이력: 앱에서 거래처·내용·납품일(다른 달로)을 고치면 따라가고, 작업을 지우면 이력은 남음', async () => {
  const { service, google } = makeService();
  let d = await ok(service, 'getData');
  let j = jobOf(d);
  d = await ok(service, 'addQuote', [entry(j, doc())]);
  j = jobOf(d);
  d = await ok(service, 'updateJob', [j.row, expectOf(j), { client: '새 거래처', title: '새 이름', date: '2026-09-03' }]);
  j = jobOf(d, '새 이름');
  assert.deepEqual(d.quotes.map((e) => [e.client, e.title, e.jobDate, e.jobRows]), [['새 거래처', '새 이름', '2026-09-03', [j.row]]]);
  assert.equal(google.quotes[1][3], 1); // 차수·금액은 그대로
  d = await ok(service, 'deleteJob', [j.row, expectOf(j)]);
  assert.deepEqual(d.quotes.map((e) => e.jobRows), [[]]);
});

test('이력: 똑같은 작업이 둘이면 한쪽 이름을 바꿔도 이력을 옮기지 않음', async () => {
  const { service } = makeService();
  let j = jobOf(await ok(service, 'getData'));
  await ok(service, 'addJob', [{ date: j.date, client: j.client, title: j.title, amount: 1 }]);
  let d = await ok(service, 'addQuote', [entry(j, doc())]);
  assert.equal(d.quotes[0].jobRows.length, 2);
  j = d.jobs.find((x) => x.title === TITLE && x.amount !== 1);
  d = await ok(service, 'updateJob', [j.row, expectOf(j), { title: '바꾼 이름' }]);
  assert.equal(d.quotes[0].title, TITLE);
  assert.equal(d.quotes[0].jobRows.length, 1);
});

test('이력: 시트에 손으로 적은 줄도 읽고, 그다음 차수로 이어 씀', async () => {
  const { service, google } = makeService();
  google.quotes = [core.QUOTE_HEAD, ['2026-10-01', '하늘 프로덕션', TITLE, '', '', '', '5,500,000원'], ['', '', ''], ['2026-10-02', '하늘 프로덕션', TITLE, '', 4500000], ['메모만 있는 줄']];
  let d = await ok(service, 'getData');
  const j = jobOf(d);
  assert.deepEqual(d.quotes.map((e) => [e.rev, e.supply, e.vat, e.total, e.q, e.jobRows]), [[1, 5000000, 500000, 5500000, null, [j.row]], [2, 4500000, 450000, 4950000, null, [j.row]]]);
  d = await ok(service, 'addQuote', [entry(j, doc())]);
  assert.equal(d.savedQuote.rev, 3);
  assert.equal(google.quotes[5][7], 3300000 - 4950000);
});

test('이력: 장부 행이 그사이 바뀌었으면 장부는 두고 이력만, 잘못된 값은 거절', async () => {
  const { service, google } = makeService();
  const j = jobOf(await ok(service, 'getData'));
  const d = await ok(service, 'addQuote', [entry(j, doc(), { row: j.row + 1 })]);
  assert.equal(d.savedQuote.marked, false);
  assert.equal(google.value(j.row, 7), '');
  assert.match((await service.run('addQuote', [entry(j, doc(), { how: '팩스' })])).err, /방법/);
  assert.match((await service.run('addQuote', [entry(j, doc({ date: '' }))])).err, /견적일/);
  assert.match((await service.run('addQuote', [entry(j, doc({ items: Array(100).fill({ name: '가'.repeat(500), qty: 1, price: 1 }) }))])).err, /너무 길어/);
  assert.equal(google.quotes.length, 2);
});
