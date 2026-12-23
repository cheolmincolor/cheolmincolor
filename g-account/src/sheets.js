'use strict';
/** Google Sheets API(v4) 를 직접 부르는 작은 클라이언트. */

const { UserError } = require('./core');

const API = 'https://sheets.googleapis.com/v4/spreadsheets/';

/** 로그인이 필요하다는 뜻의 오류. 화면은 이 오류를 받으면 로그인 단계를 보여 줍니다. */
class AuthError extends UserError {}

/** 시트 주소나 ID 에서 ID 만 꺼냅니다. */
function parseSpreadsheetId(text) {
  const s = String(text || '').trim();
  const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(s)) return s;
  return null;
}

class SheetsClient {
  /**
   * @param {object} o
   * @param {string} o.spreadsheetId
   * @param {(force?: boolean) => Promise<string>} o.getToken  액세스 토큰. force=true 면 새로 받습니다.
   * @param {typeof fetch} [o.fetch]
   */
  constructor({ spreadsheetId, getToken, fetch: f }) {
    this.id = spreadsheetId;
    this.getToken = getToken;
    this.fetch = f || fetch;
  }

  async request(method, path, body) {
    let res;
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.getToken(attempt > 0);
      try {
        res = await this.fetch(API + encodeURIComponent(this.id) + path, {
          method,
          headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(30000), // 응답이 없으면 30초 뒤 포기
        });
      } catch (e) {
        throw new UserError('구글 시트에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.');
      }
      if (res.status !== 401) break; // 토큰이 만료됐으면 한 번 새로 받아 다시 시도합니다.
    }
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { /* 아래에서 상태 코드로 처리 */ }
    if (res.ok) return data;

    const msg = (data.error && data.error.message) || text.slice(0, 200);
    if (res.status === 401) throw new AuthError('구글 로그인이 만료되었습니다. 다시 로그인해 주세요.');
    if (res.status === 403 && /scope/i.test(msg)) throw new AuthError('시트 접근 권한이 없습니다. 다시 로그인하면서 「스프레드시트 보기·수정」을 허용해 주세요.');
    if (res.status === 403) throw new UserError('이 시트를 열 권한이 없습니다. 로그인한 구글 계정이 시트의 소유자 또는 편집자인지 확인해 주세요.');
    if (res.status === 404) throw new UserError('시트를 찾을 수 없습니다. 설정에서 시트 주소를 확인해 주세요.');
    if (res.status === 429) throw new UserError('요청이 너무 많습니다. 잠시 후 다시 해 주세요.');
    throw new UserError(`구글 시트 오류 (${res.status}): ${msg}`);
  }

  /** 스프레드시트 제목, 「장부」 시트의 ID·크기·행 묶음, 「부가세」·「사업자정보」·「거래처 이메일」·「견적 이력」 탭 ID(없으면 null). */
  async meta(title, vatTitle = '부가세', bizTitle = '사업자정보', mailTitle = '거래처 이메일', quoteTitle = '견적 이력') {
    const fields = 'properties.title,sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)),rowGroups)';
    const d = await this.request('GET', '?fields=' + encodeURIComponent(fields));
    const sheets = d.sheets || [];
    const sheet = sheets.find((s) => s.properties.title === title);
    if (!sheet) throw new UserError(`「${d.properties.title}」에 「${title}」 시트가 없습니다. 매출 장부 시트 주소인지 확인해 주세요.`);
    const vat = sheets.find((s) => s.properties.title === vatTitle);
    const biz = sheets.find((s) => s.properties.title === bizTitle);
    const mail = sheets.find((s) => s.properties.title === mailTitle);
    const quote = sheets.find((s) => s.properties.title === quoteTitle);
    const p = sheet.properties;
    return {
      title: d.properties.title,
      sheetId: p.sheetId,
      rowCount: p.gridProperties.rowCount,
      columnCount: p.gridProperties.columnCount,
      rowGroups: (sheet.rowGroups || []).map((g) => ({ start: g.range.startIndex || 0, end: g.range.endIndex, depth: g.depth })),
      vatSheetId: vat ? vat.properties.sheetId : null,
      bizSheetId: biz ? biz.properties.sheetId : null,
      mailSheetId: mail ? mail.properties.sheetId : null,
      quoteSheetId: quote ? quote.properties.sheetId : null,
    };
  }

  /** 여러 범위를 한 번에 읽습니다. render: UNFORMATTED_VALUE(값) 또는 FORMULA(수식). 날짜는 일수(serial). */
  async valuesBatch(ranges, render = 'UNFORMATTED_VALUE') {
    const q = new URLSearchParams({ valueRenderOption: render, dateTimeRenderOption: 'SERIAL_NUMBER', majorDimension: 'ROWS' });
    for (const r of ranges) q.append('ranges', r);
    const d = await this.request('GET', '/values:batchGet?' + q.toString());
    return (d.valueRanges || []).map((v) => v.values || []);
  }

  /** 여러 변경을 한 번에 적용합니다. 하나라도 실패하면 아무것도 바뀌지 않습니다. */
  batchUpdate(requests) {
    return this.request('POST', ':batchUpdate', { requests });
  }
}

module.exports = { SheetsClient, AuthError, parseSpreadsheetId };
