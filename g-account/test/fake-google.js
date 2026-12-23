'use strict';
/**
 * 테스트용 가짜 구글: Sheets API 와 OAuth 토큰 주소를 메모리 안에서 흉내 냅니다. 데이터는 모두 지어낸 것입니다.
 *
 * 행 묶음(그룹)은 실제 Google Sheets 에서 확인한 대로 움직입니다:
 * 묶음의 마지막 행 바로 아래(startIndex = 묶음 끝)에 행을 넣으면 그 묶음과 바깥 묶음이 함께 늘어나고,
 * inheritFromBefore 로 넣은 행은 바로 위 행의 서식·드롭다운을 물려받습니다.
 */

const crypto = require('crypto');
const { isoToSerial } = require('../src/core');

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets/';
const COLS = 19;
const ID = 'FAKE_SPREADSHEET_ID_0123456789';
const SHEET_ID = 11;
const VAT_ID = 15;
const BIZ_ID = 21;
const MAIL_ID = 22;
const QUOTE_ID = 23;
const GMAIL_SEND = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

const clone = (x) => JSON.parse(JSON.stringify(x));
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

class FakeGoogle {
  constructor({ rows, groups, extraRows = 40 }) {
    this.grid = rows.map((r) => ({ v: pad(r.v), f: r.f || {} }));
    // 실제 장부처럼 마지막 묶음 아래의 빈 행에도 작업 행 서식·드롭다운이 미리 깔려 있습니다.
    for (let i = 0; i < extraRows; i++) this.grid.push({ v: pad([]), f: { 0: 'yyyy-mm-dd', 11: 'yyyy-mm-dd', validation: 'job' } });
    this.groups = groups;
    this.calls = [];
    this.tokenSeq = 0;
    this.valid = new Set();
    this.refreshTokens = new Set();
    this.codes = new Map();
    this.failNext = null;
    this.vatBasis = '부가세 별도'; // 「부가세」 탭 B5. null 이면 탭이 없는 시트
    this.biz = null; // 「사업자정보」 탭의 값(행 배열). null 이면 탭이 없는 시트
    this.mails = null; // 「거래처 이메일」 탭의 값(행 배열). null 이면 탭 없음
    this.quotes = null; // 「견적 이력」 탭의 값(행 배열). null 이면 탭 없음
    this.sent = []; // Gmail 로 보낸 메일(raw 를 푼 MIME 문자열)
    this.scopeOf = new Map(); // 토큰 → 허용된 권한
    this.denyGmail = false; // 동의 화면에서 Gmail 항목을 빼고 허용한 경우
    this.gmailOff = false; // 콘솔에서 Gmail API 를 켜지 않은 경우
    this.sheetId = SHEET_ID;
    this.grantScope = 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/spreadsheets';
    this.fetch = this.fetch.bind(this);
  }

  // ----- 조회 도우미 -----
  rowOf(title) { return this.grid.findIndex((r) => r.v[4] === title) + 1; }
  cells(row) { return this.grid[row - 1].v; }
  depth(row) { return this.groups.filter((g) => g.start <= row - 1 && row - 1 < g.end).length; }
  value(row, col) { const v = this.grid[row - 1].v[col]; return v && v.formula ? v.formula : v; }
  expireTokens() { this.valid.clear(); }

  // ----- fetch -----
  async fetch(url, init = {}) {
    const method = init.method || 'GET';
    this.calls.push({ method, url });
    if (url === 'https://oauth2.googleapis.com/token') return this.token(new URLSearchParams(init.body));
    if (url === 'https://oauth2.googleapis.com/revoke') { this.refreshTokens.delete(new URLSearchParams(init.body).get('token')); return res(200, {}); }
    if (url === GMAIL_SEND) return this.gmail(init);
    if (!url.startsWith(SHEETS)) throw new Error('가짜 구글이 모르는 주소: ' + url);
    if (this.failNext) { const f = this.failNext; this.failNext = null; return res(f.status, f.body); }

    const auth = (init.headers || {}).Authorization || '';
    if (!this.valid.has(auth.replace('Bearer ', ''))) return res(401, { error: { code: 401, message: 'Request had invalid authentication credentials.' } });
    const rest = url.slice(SHEETS.length);
    const [idPart, query = ''] = rest.split('?');
    const id = decodeURIComponent(idPart.split(/[/:]/)[0]);
    if (id !== ID) return res(404, { error: { code: 404, message: 'Requested entity was not found.' } });

    if (method === 'GET' && idPart === encodeURIComponent(ID)) {
      return res(200, {
        properties: { title: '가짜 매출 장부' },
        sheets: [
          { properties: { sheetId: 10, title: '요약', gridProperties: { rowCount: 200, columnCount: 16 } } },
          {
            properties: { sheetId: SHEET_ID, title: this.sheetTitle || '장부', gridProperties: { rowCount: this.grid.length, columnCount: COLS } },
            rowGroups: this.groups.map((g) => ({ range: { sheetId: SHEET_ID, dimension: 'ROWS', startIndex: g.start, endIndex: g.end }, depth: g.depth })),
          },
          ...(this.vatBasis === null ? [] : [{ properties: { sheetId: VAT_ID, title: '부가세', gridProperties: { rowCount: 30, columnCount: 9 } } }]),
          ...(this.biz === null ? [] : [{ properties: { sheetId: BIZ_ID, title: '사업자정보', gridProperties: { rowCount: 40, columnCount: 2 } } }]),
          ...(this.mails === null ? [] : [{ properties: { sheetId: MAIL_ID, title: '거래처 이메일', gridProperties: { rowCount: 1000, columnCount: 2 } } }]),
          ...(this.quotes === null ? [] : [{ properties: { sheetId: QUOTE_ID, title: '견적 이력', gridProperties: { rowCount: 200, columnCount: 14 } } }]),
        ],
      });
    }
    if (method === 'GET' && idPart.endsWith('/values:batchGet')) {
      const p = new URLSearchParams(query);
      const formula = p.get('valueRenderOption') === 'FORMULA';
      if (!formula && p.get('valueRenderOption') !== 'UNFORMATTED_VALUE') return res(400, { error: { message: 'expected unformatted values' } });
      const valueRanges = [];
      for (const range of p.getAll('ranges')) {
        if (range === "'부가세'!B5") {
          if (this.vatBasis === null) return res(400, { error: { message: 'Unable to parse range: ' + range } });
          valueRanges.push({ range, values: [[this.vatBasis]] });
          continue;
        }
        if (range === "'견적 이력'!A1:N") {
          if (this.quotes === null) return res(400, { error: { message: 'Unable to parse range: ' + range } });
          valueRanges.push({ range, values: this.quotes.map((r) => trimRow(r || [])) });
          continue;
        }
        if (range === "'거래처 이메일'!A1:B1000") {
          if (this.mails === null) return res(400, { error: { message: 'Unable to parse range: ' + range } });
          const values = this.mails.map((r) => trimRow((r || []).slice(0, 2)));
          while (values.length && !values[values.length - 1].length) values.pop();
          valueRanges.push({ range, values });
          continue;
        }
        if (range === "'사업자정보'!A1:B40") {
          if (this.biz === null) return res(400, { error: { message: 'Unable to parse range: ' + range } });
          const values = this.biz.map((r) => trimRow(r.slice(0, 2)));
          while (values.length && !values[values.length - 1].length) values.pop();
          valueRanges.push({ range, values });
          continue;
        }
        const m = range.match(/^'장부'!A(\d+):P(\d+)$/);
        if (!m) return res(400, { error: { message: 'unexpected range ' + range } });
        const values = this.grid.slice(Number(m[1]) - 1, Number(m[2])).map((r) => trimRow(r.v.slice(0, 16).map((v) => (v && v.formula ? (formula ? v.formula : '(수식 결과)') : v))));
        while (values.length && !values[values.length - 1].length) values.pop();
        valueRanges.push({ range, values });
      }
      return res(200, { valueRanges });
    }
    if (method === 'GET' && idPart.includes('/values/')) {
      const range = decodeURIComponent(idPart.split('/values/')[1]);
      const m = range.match(/^'장부'!A1:P(\d+)$/);
      if (!m) return res(400, { error: { message: 'unexpected range ' + range } });
      if (!/valueRenderOption=UNFORMATTED_VALUE/.test(query)) return res(400, { error: { message: 'expected unformatted values' } });
      const values = this.grid.slice(0, Number(m[1])).map((r) => trimRow(r.v.slice(0, 16)));
      while (values.length && !values[values.length - 1].length) values.pop();
      return res(200, { range, values });
    }
    if (method === 'POST' && idPart.endsWith(':batchUpdate')) {
      const { requests } = JSON.parse(init.body);
      const saved = clone({ grid: this.grid, groups: this.groups });
      try {
        requests.forEach((r) => this.apply(r));
      } catch (e) {
        this.grid = saved.grid; this.groups = saved.groups; // 하나라도 실패하면 아무것도 바뀌지 않습니다.
        return res(400, { error: { code: 400, message: e.message } });
      }
      this.batches = (this.batches || 0) + 1;
      return res(200, { replies: requests.map((r) => (r.addSheet ? { addSheet: { properties: { sheetId: r.addSheet.properties.title === '사업자정보' ? BIZ_ID : r.addSheet.properties.title === '견적 이력' ? QUOTE_ID : MAIL_ID, title: r.addSheet.properties.title } } } : {})) });
    }
    return res(400, { error: { message: `unexpected ${method} ${url}` } });
  }

  apply(r) {
    const [kind] = Object.keys(r);
    const q = r[kind];
    if (kind === 'insertDimension') {
      const { sheetId, dimension, startIndex: s, endIndex: e } = q.range;
      if (sheetId !== SHEET_ID || dimension !== 'ROWS') throw new Error('bad insert');
      const n = e - s;
      const from = q.inheritFromBefore && s > 0 ? this.grid[s - 1].f : {};
      for (let i = 0; i < n; i++) this.grid.splice(s, 0, { v: pad([]), f: clone(from) });
      for (const g of this.groups) {
        if (s <= g.start) { g.start += n; g.end += n; } else if (s <= g.end) g.end += n;
      }
      return;
    }
    if (kind === 'appendDimension') {
      if (q.sheetId !== SHEET_ID || q.dimension !== 'ROWS') throw new Error('bad append');
      for (let i = 0; i < q.length; i++) this.grid.push({ v: pad([]), f: {} });
      return;
    }
    if (kind === 'copyPaste') {
      if (q.pasteType !== 'PASTE_FORMAT') throw new Error('unexpected paste ' + q.pasteType);
      const { source: a, destination: b } = q;
      if (a.endRowIndex - a.startRowIndex !== 1 || a.sheetId !== SHEET_ID || b.sheetId !== SHEET_ID) throw new Error('bad copyPaste');
      if (b.endRowIndex > this.grid.length) throw new Error('copyPaste beyond the grid');
      // 실제 Sheets: 서식은 덮어쓰지만, 원본에 드롭다운(데이터 확인)이 없으면 대상의 드롭다운은 그대로 남습니다.
      const src = this.grid[a.startRowIndex].f;
      for (let r = b.startRowIndex; r < b.endRowIndex; r++) {
        const keep = this.grid[r].f.validation;
        this.grid[r].f = clone(src);
        if (!('validation' in src) && keep) this.grid[r].f.validation = keep;
      }
      return;
    }
    if (kind === 'setDataValidation') {
      const g = q.range;
      if (g.sheetId !== SHEET_ID || q.rule) throw new Error('unexpected validation');
      for (let r = g.startRowIndex; r < g.endRowIndex; r++) delete this.grid[r].f.validation;
      return;
    }
    if (kind === 'addDimensionGroup') {
      const { sheetId, dimension, startIndex: s, endIndex: e } = q.range;
      if (sheetId !== SHEET_ID || dimension !== 'ROWS' || e > this.grid.length) throw new Error('bad group');
      // 실제 Sheets 규칙: 새 묶음은 자기를 감싸는 묶음보다 한 단계 깊고, 자기 안에 든 묶음은 한 단계 깊어집니다.
      for (const g of this.groups) if (s <= g.start && g.end <= e && !(g.start === s && g.end === e)) g.depth++;
      const outer = this.groups.filter((g) => g.start <= s && e <= g.end).length;
      this.groups.push({ start: s, end: e, depth: outer + 1 });
      return;
    }
    if (kind === 'addSheet') {
      const t = q.properties.title;
      if (t === '사업자정보' && this.biz === null) { this.biz = []; return; }
      if (t === '거래처 이메일' && this.mails === null) { this.mails = []; return; }
      if (t === '견적 이력' && this.quotes === null) { this.quotes = []; return; }
      throw new Error('unexpected addSheet ' + t);
    }
    if (kind === 'updateDimensionProperties') {
      if (q.range.sheetId !== QUOTE_ID || q.range.dimension !== 'COLUMNS') throw new Error('unexpected column change');
      return;
    }
    if (kind === 'appendCells' || (kind === 'updateCells' && q.start && q.start.sheetId === QUOTE_ID)) {
      if (this.quotes === null || (q.sheetId || q.start.sheetId) !== QUOTE_ID) throw new Error('no such sheet');
      const at = q.start || { rowIndex: this.quotes.length, columnIndex: 0 }; // appendCells: 값이 있는 마지막 행 다음
      q.rows.forEach((row, i) => {
        const line = this.quotes[at.rowIndex + i] = (this.quotes[at.rowIndex + i] || []).slice();
        row.values.forEach((c, k) => {
          const u = c.userEnteredValue;
          if (u && u.stringValue && u.stringValue.length > 50000) throw new Error('cell too long');
          line[at.columnIndex + k] = !u ? '' : 'numberValue' in u ? u.numberValue : u.stringValue;
        });
      });
      return;
    }
    if (kind === 'updateCells' && q.start && q.start.sheetId === MAIL_ID) {
      if (this.mails === null) throw new Error('no such sheet');
      if (q.fields !== 'userEnteredValue' || q.start.columnIndex !== 0) throw new Error('unexpected 거래처 이메일 cells');
      q.rows.forEach((row, i) => { this.mails[q.start.rowIndex + i] = row.values.map((c) => c.userEnteredValue.stringValue); });
      for (let i = 0; i < this.mails.length; i++) if (!this.mails[i]) this.mails[i] = [];
      return;
    }
    if (kind === 'updateCells' && q.start && q.start.sheetId === BIZ_ID) {
      if (this.biz === null) throw new Error('no such sheet');
      if (q.fields !== 'userEnteredValue' || q.start.rowIndex !== 0 || q.start.columnIndex !== 0) throw new Error('unexpected 사업자정보 cells');
      q.rows.forEach((row, i) => {
        if (row.values.some((c) => c.userEnteredValue.stringValue.length > 50000)) throw new Error('Your input contains more than the maximum of 50000 characters in a single cell.');
        this.biz[i] = row.values.map((c) => c.userEnteredValue.stringValue);
      });
      return;
    }
    if (kind === 'updateCells' && q.start && q.start.sheetId === VAT_ID) {
      if (this.vatBasis === null) throw new Error('no such sheet');
      if (q.start.rowIndex !== 4 || q.start.columnIndex !== 1) throw new Error('unexpected 부가세 cell');
      this.vatBasis = q.rows[0].values[0].userEnteredValue.stringValue;
      return;
    }
    if (kind === 'updateCells') {
      if (q.fields !== 'userEnteredValue') throw new Error('unexpected fields ' + q.fields);
      if (q.range) {
        const g = q.range;
        if (g.sheetId !== SHEET_ID || q.rows) throw new Error('bad clear');
        checkCols(g.startColumnIndex, g.endColumnIndex);
        for (let row = g.startRowIndex; row < g.endRowIndex; row++) for (let c = g.startColumnIndex; c < g.endColumnIndex; c++) this.grid[row].v[c] = '';
        return;
      }
      const { sheetId, rowIndex, columnIndex } = q.start;
      if (sheetId !== SHEET_ID) throw new Error('bad sheet');
      q.rows.forEach((row, i) => {
        checkCols(columnIndex, columnIndex + row.values.length);
        row.values.forEach((cell, k) => {
          const u = cell.userEnteredValue;
          this.grid[rowIndex + i].v[columnIndex + k] = !u ? '' : 'formulaValue' in u ? { formula: u.formulaValue } : 'numberValue' in u ? u.numberValue : u.stringValue;
        });
      });
      return;
    }
    if (kind === 'repeatCell') {
      if (q.fields !== 'userEnteredFormat.numberFormat') throw new Error('unexpected fields ' + q.fields);
      const g = q.range;
      checkCols(g.startColumnIndex, g.endColumnIndex);
      for (let row = g.startRowIndex; row < g.endRowIndex; row++) for (let c = g.startColumnIndex; c < g.endColumnIndex; c++) {
        this.grid[row].f[c] = q.cell.userEnteredFormat.numberFormat.pattern;
      }
      return;
    }
    throw new Error('가짜 구글이 모르는 요청: ' + kind);
  }

  // ----- OAuth -----
  /** 사용자가 브라우저에서 로그인·허용한 것처럼 리디렉트 주소로 코드를 보냅니다. */
  async approve(authUrl, { deny = false } = {}) {
    const u = new URL(authUrl);
    const p = u.searchParams;
    if (p.get('code_challenge_method') !== 'S256' || p.get('response_type') !== 'code') throw new Error('bad auth url');
    const redirect = new URL(p.get('redirect_uri'));
    if (redirect.hostname !== '127.0.0.1') throw new Error('redirect must be loopback');
    const back = new URL(p.get('redirect_uri'));
    back.searchParams.set('state', p.get('state'));
    if (deny) back.searchParams.set('error', 'access_denied');
    else {
      const code = 'code-' + crypto.randomBytes(4).toString('hex');
      this.codes.set(code, { challenge: p.get('code_challenge'), redirect: p.get('redirect_uri'), client: p.get('client_id'), scope: p.get('scope').split(' ') });
      back.searchParams.set('code', code);
    }
    const r = await fetch(back);
    return r.text();
  }

  token(p) {
    if (p.get('client_secret') !== 'fake-secret') return res(401, { error: 'invalid_client' });
    if (p.get('grant_type') === 'authorization_code') {
      const c = this.codes.get(p.get('code'));
      this.codes.delete(p.get('code'));
      if (!c || c.redirect !== p.get('redirect_uri')) return res(400, { error: 'invalid_grant' });
      const challenge = b64url(crypto.createHash('sha256').update(p.get('code_verifier') || '').digest());
      if (challenge !== c.challenge) return res(400, { error: 'invalid_grant', error_description: 'PKCE mismatch' });
      const refresh = 'refresh-' + crypto.randomBytes(4).toString('hex');
      this.refreshTokens.add(refresh);
      const idToken = ['x', Buffer.from(JSON.stringify({ email: 'owner@example.com' })).toString('base64url'), 'y'].join('.');
      const scope = this.grantScope + (c.scope.includes(GMAIL_SCOPE) && !this.denyGmail ? ' ' + GMAIL_SCOPE : '');
      this.scopeOf.set(refresh, scope);
      const a = this.access(); this.scopeOf.set(a.access_token, scope);
      return res(200, { ...a, refresh_token: refresh, id_token: idToken, scope });
    }
    if (p.get('grant_type') === 'refresh_token') {
      if (!this.refreshTokens.has(p.get('refresh_token'))) return res(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
      const a = this.access(); this.scopeOf.set(a.access_token, this.scopeOf.get(p.get('refresh_token')) || this.grantScope);
      return res(200, a);
    }
    return res(400, { error: 'unsupported_grant_type' });
  }

  gmail(init) {
    const token = ((init.headers || {}).Authorization || '').replace('Bearer ', '');
    if (!this.valid.has(token)) return res(401, { error: { code: 401, message: 'Request had invalid authentication credentials.' } });
    if (this.gmailOff) return res(403, { error: { code: 403, message: 'Gmail API has not been used in project 123 before or it is disabled.' } });
    if (!String(this.scopeOf.get(token) || '').split(' ').includes(GMAIL_SCOPE)) return res(403, { error: { code: 403, message: 'Request had insufficient authentication scopes.' } });
    const raw = JSON.parse(init.body).raw;
    this.sent.push(Buffer.from(raw, 'base64url').toString('utf8'));
    return res(200, { id: 'msg-' + this.sent.length, threadId: 't' });
  }

  access() {
    const t = 'access-' + ++this.tokenSeq;
    this.valid.add(t);
    return { access_token: t, expires_in: 3599, token_type: 'Bearer' };
  }
}

function pad(v) { const r = v.slice(); while (r.length < COLS) r.push(''); return r; }
function trimRow(r) { const x = r.slice(); while (x.length && (x[x.length - 1] === '' || x[x.length - 1] == null)) x.pop(); return x; }
function checkCols(a, b) { if (a < 0 || b > 16) throw new Error('자동 계산 열(Q~S) 또는 범위 밖에 쓰려고 했습니다'); }
function res(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body), json: async () => body };
}

/**
 * 지어낸 장부. 실제 장부와 같은 모양: 연도 머리줄 → 월 머리줄 → 작업 행, 월마다 행 묶음.
 * 2025년: 빈 행 없음 / 2026년: 1월은 작업 1건뿐(빈 행 없음), 2~11월은 빈 행 2개 / 2027년: 빈 행만.
 */
function fixture() {
  const rows = [];
  const groups = [];
  const DATE = 'yyyy-mm-dd';
  const push = (v, f) => rows.push({ v, f: f || {} });
  const job = (date, client, director, pd, title, amount, o = {}) => push([
    isoToSerial(date), client, director, pd, title, amount, o.type || '', o.quote || '', o.invoice || '', o.paid || '',
    o.paidAmount ?? '', o.paidDate ? isoToSerial(o.paidDate) : '', '', o.note || '', '', o.attrYear ?? ''], { 0: DATE, 11: DATE, validation: 'job' });
  const emptyJobRow = () => push([], { 0: DATE, 11: DATE, validation: 'job' });
  const done = { invoice: '완료', paid: '완료' };
  const clients = ['오로라 필름', '모노 스튜디오', '하늘 프로덕션', '블루도트'];
  let yearStart = null;
  let Y = null;
  const openYear = (label) => {
    closeYear();
    Y = Number(label.slice(0, 4));
    push([label, '', { formula: `=IFERROR(VLOOKUP(${Y},'요약'!$H$10:$L$40,2,FALSE)&"건","")` }], { kind: 'yearHeader' });
    yearStart = rows.length;
  };
  const closeYear = () => { if (yearStart !== null) groups.push({ start: yearStart, end: rows.length, depth: 1 }); yearStart = null; };
  const month = (label, fill) => {
    push([label, '', { formula: `=LET(n,COUNTIFS($Q$2:$Q,${Y},$R$2:$R,"${label}"),IF(n=0,"",n&"건"))` }], { kind: 'monthHeader' });
    const s = rows.length;
    fill();
    if (rows.length > s) groups.push({ start: s, end: rows.length, depth: 2 });
  };

  push(['납품일', '거래처', '감독', 'PD', '내용', '견적금액', '구분', '견적서', '계산서', '지급', '입금액', '입금일', '인센티브', '비고', '원본 추가정보', '귀속연도(필요시)']);

  openYear('2025년');
  month('기타 (2024 납품)', () => job('2024-12-20', '오로라 필름', '한지우', '', '브랜드 필름', 3000000, { attrYear: 2025 }));
  const y25 = [[4, 5, 3], [6, 2, 4, 3], [5, 5], [3, 4, 6], [2, 8], [7, 3], [4, 4, 2], [5, 3], [6, 6], [3, 5, 4], [8, 2], [5, 4, 3]];
  y25.forEach((amts, m) => month(`${m + 1}월`, () => amts.forEach((a, k) => job(
    `2025-${String(m + 1).padStart(2, '0')}-${String(5 + k * 7).padStart(2, '0')}`,
    clients[(m + k) % 4], '감독' + ((m + k) % 3 + 1), '', `25년 ${m + 1}월 작업 ${k + 1}`, a * 1000000, done))));

  openYear('2026년');
  const y26 = [[2], [8, 4, 2.5], [2, 3, 1.5], [1.5, 4, 2.5, 0], [3, 1, 2], [3, 4, 2], [5, 1.5], [36, 6, 12, 4], [8, 6, 1.2], [3, 2, 4, 6], [1, 3]];
  y26.forEach((amts, m) => month(`${m + 1}월`, () => {
    amts.forEach((a, k) => {
      const date = `2026-${String(m + 1).padStart(2, '0')}-${String(3 + k * 6).padStart(2, '0')}`;
      const o = a === 0 ? { type: '서비스', ...done }
        : m >= 9 ? {}
        : m >= 7 && k % 2 === 0 ? { invoice: '완료' }
        : done;
      job(date, clients[(m + k) % 4], '감독' + ((m + k) % 3 + 1), k % 2 ? '피디' + (k + 1) : '', `26년 ${m + 1}월 작업 ${k + 1}`, a * 1000000, o);
    });
    if (m > 0) { emptyJobRow(); emptyJobRow(); }
  }));
  month('12월', () => { emptyJobRow(); emptyJobRow(); });

  openYear('2027년');
  for (let m = 1; m <= 12; m++) month(`${m}월`, () => emptyJobRow());
  closeYear();
  return new FakeGoogle({ rows, groups });
}

const CLIENT_JSON = JSON.stringify({ installed: { client_id: 'fake-client.apps.googleusercontent.com', client_secret: 'fake-secret', redirect_uris: ['http://localhost'] } });

/** 메모리 저장소(Store 와 같은 모양). */
function memoryStore(init = {}) {
  let config = { ...init };
  let token = init.token || null;
  return {
    get: () => config,
    set: (p) => { config = { ...config, ...p }; },
    getToken: () => token,
    setToken: (t) => { token = t || null; },
  };
}

module.exports = { FakeGoogle, fixture, memoryStore, CLIENT_JSON, ID, SHEET_ID, VAT_ID };
