'use strict';
/** Gmail API(v1)로 메일 한 통을 보냅니다. 권한은 「보내기」(gmail.send)만 씁니다. */

const crypto = require('crypto');
const { UserError } = require('./core');

const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

/** 화면에 「Gmail 권한 허용」 버튼을 보여 주라는 뜻의 오류. */
class GmailScopeError extends UserError {
  constructor(msg) { super(msg); this.code = 'gmail-scope'; }
}

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

/** '가@a.com, 나@b.com' → ['가@a.com', '나@b.com']. 잘못된 주소가 있으면 오류. */
function parseAddresses(text, label = '받는 사람') {
  const list = String(text || '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
  if (!list.length) throw new UserError(`${label} 메일 주소를 입력해 주세요.`);
  const bad = list.filter((a) => !EMAIL.test(a));
  if (bad.length) throw new UserError(`${label} 메일 주소가 올바르지 않습니다: ${bad.join(', ')}`);
  if (list.length > 20) throw new UserError(`${label}은 20명까지 넣을 수 있습니다.`);
  return list;
}

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const word = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`); // 머리글의 한글(RFC 2047)
const wrap = (s) => s.replace(/.{1,76}/g, '$&\r\n');

/** 첨부 하나가 있는 메일(MIME). 본문은 평문 UTF-8. */
function buildMime({ to, cc, subject, body, fileName, pdf }) {
  const boundary = 'gz-' + crypto.randomBytes(12).toString('hex');
  const safeName = String(fileName).replace(/["\r\n]/g, ' ');
  const lines = [
    `To: ${to.join(', ')}`,
    ...(cc && cc.length ? [`Cc: ${cc.join(', ')}`] : []),
    `Subject: ${word(subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrap(b64(String(body).replace(/\r?\n/g, '\r\n'))),
    `--${boundary}`,
    `Content-Type: application/pdf; name="${word(safeName)}"`,
    `Content-Disposition: attachment; filename="${word(safeName)}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    'Content-Transfer-Encoding: base64',
    '',
    wrap(pdf.toString('base64')),
    `--${boundary}--`,
    '',
  ];
  return lines.join('\r\n');
}

/**
 * @param {object} o
 * @param {(force?: boolean) => Promise<string>} o.getToken
 * @param {typeof fetch} [o.fetch]
 * @returns {Promise<string>} 보낸 메일의 id
 */
async function sendMail({ getToken, fetch: f = fetch }, mail) {
  const raw = Buffer.from(buildMime(mail), 'utf8').toString('base64url');
  let res;
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getToken(attempt > 0);
    try {
      res = await f(SEND_URL, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw }),
        signal: AbortSignal.timeout(60000),
      });
    } catch {
      throw new UserError('Gmail에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.');
    }
    if (res.status !== 401) break;
  }
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { /* 상태 코드로 처리 */ }
  if (res.ok) return data.id || '';
  const msg = (data.error && data.error.message) || text.slice(0, 200);
  if (res.status === 403 && /insufficient|scope/i.test(msg)) throw new GmailScopeError('Gmail로 보내려면 권한이 필요합니다. 「Gmail 권한 허용」을 눌러 구글 로그인을 한 번 더 해 주세요.');
  if (res.status === 403 && /has not been used|disabled|accessNotConfigured/i.test(msg)) throw new UserError('Gmail API가 꺼져 있습니다. 구글 클라우드 콘솔(GRAYZONE 장부 프로젝트)에서 「Gmail API」를 찾아 「사용」을 눌러 주세요.');
  if (res.status === 401) throw new GmailScopeError('구글 로그인이 만료되었습니다. 「Gmail 권한 허용」을 눌러 다시 로그인해 주세요.');
  if (res.status === 429) throw new UserError('잠시 메일을 너무 많이 보냈습니다. 조금 뒤에 다시 보내 주세요.');
  throw new UserError(`메일을 보내지 못했습니다 (${res.status}): ${msg}`);
}

module.exports = { sendMail, buildMime, parseAddresses, GmailScopeError, SEND_URL };
