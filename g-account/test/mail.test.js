'use strict';
// 견적서 메일 보내기: Gmail 권한, MIME(한글 제목·본문·첨부), 거래처 메일 기억. 가짜 구글과 지어낸 데이터만 씁니다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeService, ok } = require('./helpers');
const { buildMime, parseAddresses } = require('../src/gmail');

const PDF = Buffer.from('%PDF-1.4 가짜 견적서');
const mail = (o = {}) => ({ client: '하늘 프로덕션', to: 'pd@example.com', subject: '[예시 스튜디오] 가상 광고 견적서', body: '안녕하세요.\n견적서를 보내 드립니다.', fileName: '견적서_하늘 프로덕션_가상 광고_2026-11-17', ...o });

/** MIME 에서 머리글·본문·첨부를 꺼냅니다(테스트용으로 단순하게). */
function parse(mime) {
  const head = mime.split('\r\n\r\n')[0];
  const boundary = head.match(/boundary="([^"]+)"/)[1];
  const parts = mime.split('--' + boundary).slice(1, -1).map((p) => {
    const [h, ...b] = p.replace(/^\r\n/, '').split('\r\n\r\n');
    return { h, data: Buffer.from(b.join('').replace(/\s+/g, ''), 'base64') };
  });
  const word = (s) => s.replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, x) => Buffer.from(x, 'base64').toString('utf8'));
  return {
    to: head.match(/^To: (.*)$/m)[1],
    cc: (head.match(/^Cc: (.*)$/m) || [])[1],
    subject: word(head.match(/^Subject: (.*)$/m)[1]),
    body: parts[0].data.toString('utf8'),
    fileName: word(parts[1].h.match(/filename="([^"]+)"/)[1]),
    pdf: parts[1].data,
  };
}

test('MIME: 한글 제목·본문·첨부 이름, 76자 줄바꿈', () => {
  const m = parse(buildMime({ to: ['a@example.com', 'b@example.com'], cc: ['c@example.com'], subject: '견적서 — 가상 광고', body: '첫 줄\n둘째 줄', fileName: '견적서_가상.pdf', pdf: PDF }));
  assert.deepEqual([m.to, m.cc, m.subject, m.body, m.fileName], ['a@example.com, b@example.com', 'c@example.com', '견적서 — 가상 광고', '첫 줄\r\n둘째 줄', '견적서_가상.pdf']);
  assert.ok(m.pdf.equals(PDF));
  assert.ok(buildMime({ to: ['a@example.com'], subject: 'x', body: 'y'.repeat(500), fileName: 'f.pdf', pdf: PDF }).split('\r\n').every((l) => l.length <= 998));
  assert.deepEqual(parseAddresses('a@example.com, b@example.com; c@example.com'), ['a@example.com', 'b@example.com', 'c@example.com']);
  assert.throws(() => parseAddresses(''), /메일 주소를 입력/);
  assert.throws(() => parseAddresses('a@example.com, 없는주소'), /올바르지 않습니다: 없는주소/);
});

test('메일: 권한 없으면 안내 → 「Gmail 권한 허용」 → 보내기 → 거래처 메일 기억', async () => {
  const { service, google, opened } = makeService();
  service.o.makePdf = async () => PDF;
  assert.equal((await ok(service, 'status')).canSendMail, false);

  // 1) 처음 로그인 때 받은 권한에는 Gmail 이 없음 → 안내(code)
  let r = await service.run('quote:mail', [mail()]);
  assert.equal(r.code, 'gmail-scope');
  assert.match(r.err, /Gmail 권한 허용/);
  assert.equal(google.sent.length, 0);

  // 2) 동의 화면에서 Gmail 항목을 빼고 허용하면 다시 안내
  google.denyGmail = true;
  r = await service.run('mail:grant');
  assert.match(r.err, /Gmail 보내기 권한이 허용되지 않았습니다/);
  google.denyGmail = false;

  // 3) 허용 → 시트 권한도 그대로
  const st = await ok(service, 'mail:grant');
  assert.equal(st.canSendMail, true);
  assert.equal(st.signedIn, true);
  const scope = new URL(opened[opened.length - 1]).searchParams.get('scope').split(' ');
  assert.ok(scope.includes('https://www.googleapis.com/auth/spreadsheets') && scope.includes('https://www.googleapis.com/auth/gmail.send'));

  // 4) 잘못된 주소는 보내지 않음
  r = await service.run('quote:mail', [mail({ to: 'pd@example.com, 엉터리' })]);
  assert.match(r.err, /올바르지 않습니다: 엉터리/);
  r = await service.run('quote:mail', [mail({ subject: ' ' })]);
  assert.match(r.err, /제목을 입력/);
  assert.equal(google.sent.length, 0);

  // 5) 보내기
  r = await ok(service, 'quote:mail', [mail({ cc: 'boss@example.com' })]);
  assert.deepEqual([r.id, r.to, r.remembered], ['msg-1', ['pd@example.com'], true]);
  const m = parse(google.sent[0]);
  assert.deepEqual([m.to, m.cc, m.subject, m.fileName], ['pd@example.com', 'boss@example.com', '[예시 스튜디오] 가상 광고 견적서', '견적서_하늘 프로덕션_가상 광고_2026-11-17.pdf']);
  assert.equal(m.body, '안녕하세요.\r\n견적서를 보내 드립니다.');
  assert.ok(m.pdf.equals(PDF));
  assert.deepEqual(google.mails, [['거래처', '이메일'], ['하늘 프로덕션', 'pd@example.com']]);
  assert.deepEqual((await ok(service, 'getData')).mails, { '하늘 프로덕션': 'pd@example.com' });

  // 6) 같은 거래처는 그 줄을 고치고, 다른 거래처는 아래에 붙임
  await ok(service, 'quote:mail', [mail({ to: 'pd2@example.com, ceo@example.com' })]);
  await ok(service, 'quote:mail', [mail({ client: '블루도트', to: 'hello@example.com' })]);
  assert.deepEqual(google.mails, [['거래처', '이메일'], ['하늘 프로덕션', 'pd2@example.com, ceo@example.com'], ['블루도트', 'hello@example.com']]);
  const batches = google.batches;
  await ok(service, 'quote:mail', [mail({ client: '블루도트', to: 'hello@example.com' })]);
  assert.equal(google.batches, batches); // 같은 주소면 시트를 건드리지 않음
  assert.equal(google.sent.length, 4);

  // 7) 설정에서 다시 로그인해도 Gmail 권한은 유지(함께 요청), 로그아웃하면 지워짐
  assert.equal((await ok(service, 'signIn')).canSendMail, true);
  assert.ok(new URL(opened[opened.length - 1]).searchParams.get('scope').includes('gmail.send'));
  await ok(service, 'signOut');
  assert.equal((await ok(service, 'status')).canSendMail, false);
});

test('메일: Gmail API 가 꺼져 있으면 콘솔에서 켜라는 안내, 기억 실패는 보내기를 막지 않음', async () => {
  const { service, google } = makeService();
  service.o.makePdf = async () => PDF;
  await ok(service, 'mail:grant');
  google.gmailOff = true;
  let r = await service.run('quote:mail', [mail()]);
  assert.match(r.err, /Gmail API가 꺼져 있습니다.*「사용」/);
  google.gmailOff = false;
  // 시트에 쓰기가 실패해도 메일은 이미 나갔으므로 성공으로 알리고, 기억 못 했다고 표시
  const realSet = service.getLedger().setMail;
  service.getLedger().setMail = async () => { throw new Error('가짜 시트 오류'); };
  r = await ok(service, 'quote:mail', [mail()]);
  assert.deepEqual([r.to, r.remembered], [['pd@example.com'], false]);
  service.getLedger().setMail = realSet;
  assert.equal(google.sent.length, 1);
});
