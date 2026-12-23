'use strict';
/**
 * 장부 시트의 규칙. 입출력 없이 값만 다룹니다.
 *
 * 앱은 「장부」 시트의 A~P열(사람이 입력하는 칸)만 읽고 씁니다. Q~S열(연도·월·미수금)과
 * 요약·미수금·거래처별 시트는 시트 수식이 계산하므로 건드리지 않습니다.
 * 행 번호(row)는 시트에 보이는 번호(1부터)입니다.
 */

const Quote = require('../app/quote'); // 금액 계산·비교 규칙은 화면과 같은 것을 씁니다

const SHEET_TITLE = '장부';
const INPUT_COLS = 16; // A~P
const FIELDS = ['date', 'client', 'director', 'pd', 'title', 'amount', 'type', 'quote',
  'invoice', 'paid', 'paidAmount', 'paidDate', 'incentive', 'note', 'extra', 'attrYear'];
const DATE_FIELDS = new Set(['date', 'paidDate']);
const NUMBER_FIELDS = new Set(['amount', 'paidAmount', 'incentive', 'attrYear']);
const CHOICES = {
  type: ['', '서비스'],
  quote: ['', '완료', 'X'],
  invoice: ['', '완료', 'X', '*'],
  paid: ['', '완료', 'X'],
};
const DATE_FORMAT = { type: 'DATE', pattern: 'yyyy-mm-dd' };

class UserError extends Error {}

// ---------- 날짜 ----------
// 시트의 날짜는 1899-12-30부터 센 일수(serial)입니다. 날짜만 다루므로 시간대와 무관합니다.
const EPOCH = Date.UTC(1899, 11, 30);
function serialToIso(n) {
  return new Date(EPOCH + Math.floor(n) * 86400000).toISOString().slice(0, 10);
}
function isoToSerial(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return (Date.UTC(y, m - 1, d) - EPOCH) / 86400000;
}
function isIsoDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return serialToIso(isoToSerial(s)) === s; // 2026-02-31 같은 날짜를 거릅니다.
}
function localToday(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const blank = (v) => v === '' || v === null || v === undefined;

// ---------- 읽기 ----------

/** 행의 종류: 'year'(2026년), 'month'(1월·기타), 'job', 'empty', 'other' */
function rowKind(r) {
  const a = r[0];
  if (typeof a === 'number' || !blank(r[1]) || !blank(r[4]) || !blank(r[5])) return 'job';
  if (typeof a === 'string' && a.trim() !== '') {
    const t = a.trim();
    if (/^\d{4}년$/.test(t)) return 'year';
    if (/^\d{1,2}월$/.test(t) || /^기타/.test(t)) return 'month';
    return 'other';
  }
  for (let i = 0; i < INPUT_COLS; i++) if (!blank(r[i])) return 'other';
  return 'empty';
}

/**
 * 시트 값(A~P, 1행 머리줄 포함)을 작업 목록과 연도·월 묶음으로 풉니다.
 * rowCount 는 시트 전체 행 수로, 값 목록 끝에서 잘린 빈 행을 마지막 묶음에 붙이는 데 씁니다.
 * 연도·월·미수금은 시트 Q~S열 수식과 같은 규칙으로 계산합니다.
 */
function parseSheet(values, rowCount = values.length) {
  const jobs = [];
  const blocks = [];
  const years = [];
  const kinds = [];
  let year = null;
  let block = null;
  const total = Math.max(values.length, rowCount);
  for (let i = 1; i < total; i++) {
    const r = values[i] || [];
    const row = i + 1;
    const kind = rowKind(r);
    kinds[row] = kind;
    if (kind === 'year') {
      year = Number(r[0].trim().slice(0, 4));
      years.push({ year, header: row });
      block = null;
    } else if (kind === 'month') {
      const t = r[0].trim();
      block = { year, month: /^기타/.test(t) ? 0 : Number(t.replace('월', '')), header: row, first: row + 1, last: row };
      blocks.push(block);
    } else {
      if (block) block.last = row;
      if (kind === 'job') {
        const j = parseJob(r, row);
        if (block) { j.blockYear = block.year; j.blockMonth = block.month; }
        jobs.push(j);
      }
    }
  }
  return { jobs, blocks, years, kinds };
}

function parseJob(r, row) {
  const j = { row };
  FIELDS.forEach((f, i) => {
    const v = r[i];
    if (DATE_FIELDS.has(f)) j[f] = typeof v === 'number' ? serialToIso(v) : blank(v) ? '' : String(v);
    else if (NUMBER_FIELDS.has(f)) j[f] = typeof v === 'number' ? v : blank(v) ? '' : String(v);
    else j[f] = blank(v) ? '' : String(v);
  });
  const dated = isIsoDate(j.date);
  const dateYear = dated ? Number(j.date.slice(0, 4)) : null;
  j.year = j.attrYear !== '' && !isNaN(Number(j.attrYear)) ? Number(j.attrYear) : dateYear;
  j.month = dated && dateYear === j.year ? Number(j.date.slice(5, 7)) : 0; // 0 = 기타
  const amount = typeof j.amount === 'number' ? j.amount : 0;
  const got = typeof j.paidAmount === 'number' ? j.paidAmount : 0;
  j.unpaid = j.paid === '완료' ? 0 : Math.max(0, amount - got);
  return j;
}

function fingerprint(j) {
  return [j.date, j.client, j.title, blank(j.amount) ? '' : Number(j.amount)].join('|');
}

/** 앱이 보던 행(expect)이 지금도 그 자리에 있는지 확인합니다. */
function findJob(parsed, row, expect) {
  const found = parsed.jobs.find((j) => j.row === row);
  if (!found || !expect || fingerprint(found) !== fingerprint(expect)) {
    throw new UserError('장부가 그 사이에 바뀌었습니다. 새로 고친 뒤 다시 해 주세요.');
  }
  return found;
}

// ---------- 입력 검사 ----------

/** 앱에서 온 값을 검사하고 정리합니다. full=true 면 모든 항목을 채워 돌려줍니다. */
function cleanJob(input, full) {
  if (!input || typeof input !== 'object') throw new UserError('입력 내용이 없습니다.');
  const out = {};
  for (const f of FIELDS) {
    if (!(f in input)) {
      if (full) out[f] = '';
      continue;
    }
    const v = input[f];
    if (blank(v)) { out[f] = ''; continue; }
    if (DATE_FIELDS.has(f)) {
      if (!isIsoDate(v)) throw new UserError('날짜 형식이 올바르지 않습니다: ' + v);
      out[f] = v;
    } else if (NUMBER_FIELDS.has(f)) {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) throw new UserError('금액은 0 이상의 숫자여야 합니다: ' + v);
      out[f] = n;
    } else {
      const s = String(v).trim();
      if (CHOICES[f] && !CHOICES[f].includes(s)) throw new UserError('선택할 수 없는 값입니다: ' + s);
      out[f] = s;
    }
  }
  if (full && (!out.date || !out.client || !out.title)) {
    throw new UserError('납품일·거래처·내용은 꼭 입력해야 합니다.');
  }
  return out;
}

// ---------- 쓰기 계획 ----------

function findBlock(parsed, iso) {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const b = parsed.blocks.find((x) => x.year === y && x.month === m);
  if (!b) throw new UserError(`장부에 ${y}년 ${m}월 묶음이 없습니다. 시트에 그 달 묶음을 먼저 만들어 주세요.`);
  return b;
}

/**
 * 새 작업이 들어갈 자리. 그 달 묶음 안의 첫 빈 행, 없으면 묶음의 마지막 행 바로 아래에 행을 삽입합니다.
 * 마지막 행 바로 아래에 삽입하면 시트가 월·연도 묶음을 함께 늘리고, 바로 위 행의 서식과
 * 드롭다운을 물려받습니다(실제 Google Sheets 에서 확인한 동작).
 */
function planSlot(parsed, iso) {
  const b = findBlock(parsed, iso);
  for (let row = b.first; row <= b.last; row++) {
    if (parsed.kinds[row] === 'empty') return { row, insert: false };
  }
  if (b.last < b.first) {
    throw new UserError(`${b.year}년 ${b.month}월 묶음에 행이 하나도 없습니다. 시트에서 그 달 아래에 빈 행을 하나 만들어 주세요.`);
  }
  return { row: b.last + 1, insert: true };
}

// Sheets API batchUpdate 요청을 만듭니다. 문자열은 stringValue 로 보내므로 수식으로 해석되지 않습니다.
function cellOf(field, v) {
  if (blank(v)) return {};
  if (DATE_FIELDS.has(field) && isIsoDate(v)) return { userEnteredValue: { numberValue: isoToSerial(v) } };
  if (typeof v === 'number') return { userEnteredValue: { numberValue: v } };
  return { userEnteredValue: { stringValue: String(v) } };
}

function insertRowRequest(sheetId, row) {
  return { insertDimension: { range: { sheetId, dimension: 'ROWS', startIndex: row - 1, endIndex: row }, inheritFromBefore: true } };
}

/** 한 행의 A~P 를 job 값으로 덮어씁니다(빠진 항목은 비웁니다). 날짜 칸에는 날짜 서식도 겁니다. */
function writeRowRequests(sheetId, row, job) {
  const reqs = [{
    updateCells: {
      start: { sheetId, rowIndex: row - 1, columnIndex: 0 },
      rows: [{ values: FIELDS.map((f) => cellOf(f, job[f])) }],
      fields: 'userEnteredValue',
    },
  }];
  FIELDS.forEach((f, i) => {
    if (DATE_FIELDS.has(f) && isIsoDate(job[f])) reqs.push(dateFormatRequest(sheetId, row, i));
  });
  return reqs;
}

/** 한 행에서 patch 에 있는 칸만 고칩니다. */
function patchCellsRequests(sheetId, row, patch) {
  const reqs = [];
  FIELDS.forEach((f, i) => {
    if (!(f in patch)) return;
    reqs.push({
      updateCells: {
        start: { sheetId, rowIndex: row - 1, columnIndex: i },
        rows: [{ values: [cellOf(f, patch[f])] }],
        fields: 'userEnteredValue',
      },
    });
    if (DATE_FIELDS.has(f) && isIsoDate(patch[f])) reqs.push(dateFormatRequest(sheetId, row, i));
  });
  return reqs;
}

function clearRowRequest(sheetId, row) {
  return {
    updateCells: {
      range: { sheetId, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: 0, endColumnIndex: INPUT_COLS },
      fields: 'userEnteredValue',
    },
  };
}

function dateFormatRequest(sheetId, row, col) {
  return {
    repeatCell: {
      range: { sheetId, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: col, endColumnIndex: col + 1 },
      cell: { userEnteredFormat: { numberFormat: DATE_FORMAT } },
      fields: 'userEnteredFormat.numberFormat',
    },
  };
}

// ---------- 부가세 ----------
// 시트 「장부」 T~V열 수식과 같은 규칙입니다.
//   부가세 별도: 공급가 = 견적금액, 부가세 = 견적금액×10% (원 미만 버림)
//   부가세 포함: 공급가 = 견적금액÷1.1 (반올림), 부가세 = 견적금액 − 공급가
const VAT_SHEET_TITLE = '부가세';
const VAT_BASIS_CELL = 'B5';
const VAT_INCLUDED = '부가세 포함';
const VAT_EXCLUDED = '부가세 별도';

function vatOf(amount, basis) {
  if (typeof amount !== 'number') return { supply: 0, vat: 0, total: 0 };
  if (basis === VAT_INCLUDED) {
    const supply = Math.round(amount / 1.1);
    return { supply, vat: amount - supply, total: amount };
  }
  const vat = Math.floor(amount / 10);
  return { supply: amount, vat, total: amount + vat };
}

/** 분기별 공급가·부가세 (납품일 기준). 시트 「부가세」 탭과 같은 표입니다. */
function vatQuarters(jobs, year, basis) {
  const q = [1, 2, 3, 4].map((n) => ({ quarter: n, count: 0, supply: 0, vat: 0, total: 0, noInvoice: 0, noInvoiceSupply: 0 }));
  for (const j of jobs) {
    if (!isIsoDate(j.date) || Number(j.date.slice(0, 4)) !== year) continue;
    const r = q[Math.floor((Number(j.date.slice(5, 7)) - 1) / 3)];
    const v = vatOf(j.amount, basis);
    r.count++; r.supply += v.supply; r.vat += v.vat; r.total += v.total;
    if (j.invoice !== '완료') {
      if (typeof j.amount === 'number' && j.amount > 0) r.noInvoice++;
      r.noInvoiceSupply += v.supply;
    }
  }
  return q;
}

// ---------- 장부 점검 ----------
// 고칠 만한 행을 찾아 알려 줍니다. 시트는 바꾸지 않습니다.
const CHECKS = {
  noAmount: '견적금액이 비어 있음',
  zeroNotService: '견적금액이 0인데 「서비스」가 아님',
  overpaid: '입금액이 견적금액보다 많음',
  paidDateOnly: '입금일은 있는데 지급 완료도 입금액도 없음',
  notDate: '납품일이 날짜 형식이 아님',
  wrongBlock: '납품일과 들어 있는 달 묶음이 다름',
  noClient: '거래처가 비어 있음',
  noTitle: '내용이 비어 있음',
  farFuture: '납품일이 오늘보다 60일 넘게 뒤',
  duplicate: '같은 날·거래처·내용·금액·비고가 똑같은 행이 또 있음',
};

function checkKey(type, j) { return type + '|' + fingerprint(j); }

/** 점검 결과: [{ type, label, row, key }] (행 순서) */
function checkLedger(jobs, today) {
  const out = [];
  const add = (type, j) => out.push({ type, label: CHECKS[type], row: j.row, key: checkKey(type, j) });
  const seen = new Map();
  const limit = isIsoDate(today) ? isoToSerial(today) + 60 : Infinity;
  for (const j of jobs) {
    const dated = isIsoDate(j.date);
    const amount = typeof j.amount === 'number' ? j.amount : null;
    if (blank(j.amount) && j.type !== '서비스') add('noAmount', j);
    if (amount === 0 && j.type !== '서비스') add('zeroNotService', j);
    if (typeof j.paidAmount === 'number' && amount !== null && j.paidAmount > amount) add('overpaid', j);
    if (j.paidDate && j.paid !== '완료' && blank(j.paidAmount)) add('paidDateOnly', j);
    if (!dated && !blank(j.date)) add('notDate', j);
    if (dated && j.blockMonth && j.attrYear === '' &&
      (Number(j.date.slice(0, 4)) !== j.blockYear || Number(j.date.slice(5, 7)) !== j.blockMonth)) add('wrongBlock', j);
    if (blank(j.client)) add('noClient', j);
    if (blank(j.title)) add('noTitle', j);
    if (dated && isoToSerial(j.date) > limit) add('farFuture', j);
    if (dated && j.client && j.title) {
      // 계약금·잔금처럼 비고나 금액이 다르면 따로 본 건입니다.
      const k = [j.date, j.client.trim(), j.title.trim(), j.amount, String(j.note).trim()].join('|');
      if (seen.has(k)) { add('duplicate', j); } else seen.set(k, j);
    }
  }
  return out.sort((a, b) => a.row - b.row);
}

// ---------- 다음 해 묶음 ----------
const MONTH_ROWS = (m) => (m === 12 ? 22 : 15); // 기존 장부와 같은 빈 행 수

/**
 * 새 연도 묶음을 만드는 요청. 마지막 연도 묶음(templates)의 서식·드롭다운·머리줄 수식을 그대로 본뜹니다.
 * @param {object} o
 * @param {number} o.sheetId
 * @param {number} o.year         만들 연도
 * @param {number} o.fromYear     본뜰 연도(마지막 연도)
 * @param {number} o.start        새 연도 머리줄이 들어갈 행(1부터). 그 아래 행들은 비어 있어야 합니다.
 * @param {number} o.rowCount     시트의 행 수
 * @param {number} o.columnCount  시트의 열 수
 * @param {{ yearRow: number, monthRow: number, jobRow: number, yearCells: any[], monthCells: any[] }} o.templates
 *        yearRow·monthRow·jobRow: 본뜰 행 번호, yearCells·monthCells: 그 머리줄의 A~P 값/수식
 * @returns {{ requests: object[], rows: number }}
 */
function yearBlockRequests(o) {
  const { sheetId, year, fromYear, start, rowCount, columnCount, templates: t } = o;
  const layout = [];
  let row = start + 1;
  for (let m = 1; m <= 12; m++) { layout.push({ m, header: row, n: MONTH_ROWS(m) }); row += 1 + MONTH_ROWS(m); }
  const last = row - 1;
  const reqs = [];
  if (last > rowCount) reqs.push({ appendDimension: { sheetId, dimension: 'ROWS', length: last - rowCount } });

  const range = (r1, r2) => ({ sheetId, startRowIndex: r1 - 1, endRowIndex: r2, startColumnIndex: 0, endColumnIndex: columnCount });
  const paste = (from, r1, r2) => ({ copyPaste: { source: range(from, from), destination: range(r1, r2), pasteType: 'PASTE_FORMAT' } });
  // 작업 행 서식(날짜 서식·드롭다운)은 작업 행에만. 머리줄에 붙이면 「1월」 같은 글자에 날짜 검사 경고가 뜹니다.
  for (const b of layout) {
    reqs.push(paste(t.monthRow, b.header, b.header));
    reqs.push(paste(t.jobRow, b.header + 1, b.header + b.n));
  }
  reqs.push(paste(t.yearRow, start, start));
  // 머리줄의 드롭다운·날짜 검사는 지웁니다(기존 빈 행에 남아 있으면 「1월」 같은 글자에 경고 표시가 뜹니다).
  for (const r of [start, ...layout.map((x) => x.header)]) reqs.push({ setDataValidation: { range: range(r, r) } });

  const yearRe = new RegExp(`(?<![0-9])${fromYear}(?![0-9])`, 'g');
  const fill = (cells, m) => cells.slice(0, INPUT_COLS).map((v) => {
    if (blank(v)) return {};
    let s = String(v).replace(yearRe, String(year));
    if (m) s = s.split('"1월"').join(`"${m}월"`).replace(/^1월$/, `${m}월`);
    if (s.startsWith('=')) return { userEnteredValue: { formulaValue: s } };
    return typeof v === 'number' && s === String(v) ? { userEnteredValue: { numberValue: v } } : { userEnteredValue: { stringValue: s } };
  });
  const rows = [{ values: fill(t.yearCells, 0) }];
  for (const b of layout) {
    rows.push({ values: fill(t.monthCells, b.m) });
    for (let i = 0; i < b.n; i++) rows.push({ values: [] });
  }
  reqs.push({ updateCells: { start: { sheetId, rowIndex: start - 1, columnIndex: 0 }, rows, fields: 'userEnteredValue' } });

  // 묶음: 연도(첫 월 머리줄~끝) 먼저, 그 안에 달마다 작업 행
  reqs.push({ addDimensionGroup: { range: { sheetId, dimension: 'ROWS', startIndex: start, endIndex: last } } });
  for (const b of layout) {
    reqs.push({ addDimensionGroup: { range: { sheetId, dimension: 'ROWS', startIndex: b.header, endIndex: b.header + b.n } } });
  }
  return { requests: reqs, rows: last - start + 1 };
}

// ---------- 사업자 정보 (시트 「사업자정보」 탭) ----------
// A열 항목 이름, B열 내용. 앱은 A열 이름으로 찾아 읽으므로 사람이 순서를 바꿔도 됩니다.
const BIZ_SHEET_TITLE = '사업자정보';
const BIZ_FIELDS = [
  ['name', '상호'], ['owner', '대표자'], ['regNo', '사업자등록번호'], ['address', '사업장 주소'],
  ['bizType', '업태'], ['bizItem', '종목'], ['phone', '전화'], ['fax', '팩스'], ['email', '이메일'],
  ['account', '입금 계좌'], ['quoteNote', '견적서 안내 문구'], ['stamp', '직인 이미지'],
];
const STAMP_MAX = 49000; // 셀 한 칸에 50,000자까지 들어갑니다.

function emptyBiz() {
  const b = {};
  for (const [k] of BIZ_FIELDS) b[k] = '';
  return b;
}

/** 탭의 값(A1:B…)을 { name, owner, … } 로 바꿉니다. */
function parseBiz(values) {
  const b = emptyBiz();
  const byLabel = new Map(BIZ_FIELDS.map(([k, l]) => [l, k]));
  for (const r of values || []) {
    const k = byLabel.get(String(r[0] == null ? '' : r[0]).trim());
    if (k && !b[k]) b[k] = String(r[1] == null ? '' : r[1]).trim();
  }
  return b;
}

/** 사업자등록번호: 숫자 10자리를 000-00-00000 으로. 비우면 ''. */
function formatRegNo(s) {
  const d = String(s || '').replace(/[^\d]/g, '');
  if (!d) return '';
  if (d.length !== 10) throw new UserError('사업자등록번호는 숫자 10자리입니다 (예: 123-45-67890).');
  return `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`;
}

function cleanBiz(input) {
  const b = emptyBiz();
  for (const [k] of BIZ_FIELDS) {
    const v = input && input[k];
    b[k] = typeof v === 'string' ? (k === 'quoteNote' ? v.trim() : v.replace(/\s+/g, ' ').trim()) : '';
  }
  if (!b.name) throw new UserError('상호를 입력해 주세요.');
  b.regNo = formatRegNo(b.regNo);
  if (b.stamp && !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(b.stamp)) throw new UserError('직인 이미지 형식이 올바르지 않습니다. PNG 또는 JPG 파일을 다시 골라 주세요.');
  if (b.stamp.length > STAMP_MAX) throw new UserError('직인 이미지가 너무 큽니다. 더 작은 파일을 골라 주세요.');
  return b;
}

/** 탭 전체(머리줄 + 항목)를 다시 씁니다. 줄이 줄어든 경우에 대비해 그 아래 몇 줄은 비웁니다. */
function bizRequests(sheetId, biz) {
  const cell = (v) => ({ userEnteredValue: { stringValue: v } });
  const rows = [{ values: [cell('항목'), cell('내용')] }];
  for (const [k, l] of BIZ_FIELDS) rows.push({ values: [cell(l), cell(biz[k] || '')] });
  for (let i = 0; i < 5; i++) rows.push({ values: [cell(''), cell('')] });
  return [{ updateCells: { start: { sheetId, rowIndex: 0, columnIndex: 0 }, rows, fields: 'userEnteredValue' } }];
}

// ---------- 거래처 이메일 (시트 「거래처 이메일」 탭) ----------
// 견적서를 메일로 보낼 때 받는 사람을 기억합니다. A열 거래처, B열 이메일(여럿이면 쉼표).
const MAIL_SHEET_TITLE = '거래처 이메일';
const MAIL_RANGE = 'A1:B1000';

function parseMails(values) {
  const out = {};
  for (const r of (values || []).slice(1)) {
    const c = String(r[0] == null ? '' : r[0]).trim(), m = String(r[1] == null ? '' : r[1]).trim();
    if (c && m && !(c in out)) out[c] = m;
  }
  return out;
}

/** 거래처 한 줄을 고치거나(있으면) 아래에 붙입니다(없으면). 탭이 막 만들어졌으면 머리줄도 씁니다. */
function mailRequests(sheetId, values, client, email) {
  const cell = (v) => ({ userEnteredValue: { stringValue: v } });
  const rows = values || [];
  let i = rows.findIndex((r, k) => k > 0 && String(r[0] == null ? '' : r[0]).trim() === client);
  const reqs = [];
  if (!rows.length) reqs.push({ updateCells: { start: { sheetId, rowIndex: 0, columnIndex: 0 }, rows: [{ values: [cell('거래처'), cell('이메일')] }], fields: 'userEnteredValue' } });
  if (i < 0) i = Math.max(1, rows.length);
  reqs.push({ updateCells: { start: { sheetId, rowIndex: i, columnIndex: 0 }, rows: [{ values: [cell(client), cell(email)] }], fields: 'userEnteredValue' } });
  return reqs;
}

// ---------- 견적 이력 (시트 「견적 이력」 탭) ----------
// 견적서를 내보낼 때마다 한 줄씩 아래에 붙입니다. 있던 줄은 고치지 않습니다(작업의 거래처·내용·납품일이 앱에서 바뀔 때 그 세 칸만 따라 고침).
// 장부와는 거래처 + 내용 + 납품일로 이어집니다. 「자료」 칸(숨긴 열)에는 견적서를 그대로 다시 그릴 내용이 들어 있습니다.
const QUOTE_SHEET_TITLE = '견적 이력';
const QUOTE_HEAD = ['보낸 날', '거래처', '내용', '차수', '공급가', '부가세', '합계', '변동', '방법', '받는 사람', '메모', '견적번호', '납품일', '자료'];
const QUOTE_RANGE = 'A1:N';
const QUOTE_WIDTHS = [90, 170, 220, 50, 100, 90, 110, 100, 60, 180, 200, 130, 90, 60];
const QUOTE_HOW = { pdf: 'PDF', mail: '메일', print: '인쇄' };
const QUOTE_TEXT = ['date', 'no', 'to', 'title', 'due', 'place', 'valid', 'pay', 'note'];
const QUOTE_DATA_MAX = 49000;

const text = (v) => String(v == null ? '' : v).trim();
const dateText = (v) => (typeof v === 'number' ? serialToIso(v) : text(v));
const sameJob = (e, j) => e.client === text(j.client) && e.title === text(j.title);

/** 탭의 값을 이력 목록으로. 사람이 손으로 적은 줄(자료·차수·공급가가 빈 줄)도 읽습니다. */
function parseQuotes(values) {
  const out = [];
  const last = new Map();
  (values || []).forEach((r, i) => {
    if (i === 0) return;
    const num = (k) => (typeof r[k] === 'number' ? r[k] : text(r[k]) === '' ? null : Number(text(r[k]).replace(/[,원\s]/g, '')));
    const client = text(r[1]), title = text(r[2]), jobDate = dateText(r[12]);
    let supply = num(4), vat = num(5), total = num(6);
    if (!Number.isFinite(total) && Number.isFinite(supply)) total = supply + (Number.isFinite(vat) ? vat : Math.floor(supply / 10));
    if (!client || !title || total === null || !Number.isFinite(total)) return;
    if (supply === null || !Number.isFinite(supply)) supply = Math.round(total / 1.1);
    vat = total - supply;
    const key = JSON.stringify([client, title, jobDate]);
    let rev = num(3);
    if (!Number.isInteger(rev) || rev < 1) rev = (last.get(key) || 0) + 1;
    last.set(key, Math.max(rev, last.get(key) || 0));
    let q = null, biz = null;
    try {
      const d = JSON.parse(text(r[13]));
      if (d && d.q && Array.isArray(d.q.items)) { q = cleanQuoteDoc(d.q); biz = d.biz || null; }
    } catch { /* 손으로 적은 줄 */ }
    out.push({ row: i + 1, date: dateText(r[0]), client, title, rev, supply, vat, total, how: text(r[8]), to: text(r[9]), memo: text(r[10]), no: text(r[11]), jobDate, q, biz });
  });
  return out.sort((a, b) => a.rev - b.rev || a.row - b.row);
}

/** 이력 한 줄이 이어지는 작업들. 납품일을 비워 둔 줄은 거래처·내용이 같은 작업이 하나뿐일 때만 잇습니다. */
function quoteJobs(entry, jobs) {
  const same = jobs.filter((j) => sameJob(entry, j));
  if (entry.jobDate) return same.filter((j) => text(j.date) === entry.jobDate);
  return same.length === 1 ? same : [];
}

function cleanQuoteDoc(q) {
  const o = {};
  for (const k of QUOTE_TEXT) o[k] = String((q && q[k]) || '').slice(0, 2000);
  o.items = ((q && Array.isArray(q.items) && q.items) || []).slice(0, 100).map((it) => ({
    name: text(it && it.name).slice(0, 500), spec: text(it && it.spec).slice(0, 200), qty: Number(it && it.qty) || 0, price: Number(it && it.price) || 0,
  }));
  return o;
}

/**
 * 이력에 붙일 한 줄을 만듭니다. 내용이 마지막 차수와 같으면 차수를 올리지 않습니다(다시 보냄).
 * @param {object} o  { job: {date,client,title}, q, supply, vat, how, to, memo }
 * @param {object[]} before  같은 작업의 이력(차수 순)
 */
function newQuote(o, before, biz) {
  const job = (o && o.job) || {};
  const client = text(job.client), title = text(job.title);
  if (!client || !title) throw new UserError('견적 이력을 남기려면 장부에 거래처와 내용이 있어야 합니다.');
  if (!QUOTE_HOW[o.how]) throw new UserError('견적서를 내보낸 방법을 알 수 없습니다.');
  const q = cleanQuoteDoc(o.q);
  if (!isIsoDate(q.date)) throw new UserError('견적일을 입력해 주세요.');
  if (!Number.isFinite(o.supply) || !Number.isFinite(o.vat)) throw new UserError('견적 금액을 알 수 없습니다.');
  const prev = before[before.length - 1];
  const total = o.supply + o.vat;
  const resent = !!prev && prev.total === total && Quote.same(prev.q, q);
  const keep = {};
  for (const [k] of BIZ_FIELDS) if (k !== 'stamp' && k !== 'quoteNote') keep[k] = (biz && biz[k]) || '';
  const data = JSON.stringify({ v: 1, q, biz: keep });
  if (data.length > QUOTE_DATA_MAX) throw new UserError('견적서 내용이 너무 길어 이력에 남기지 못했습니다.');
  return {
    client, title, jobDate: text(job.date), rev: prev ? prev.rev + (resent ? 0 : 1) : 1, resent,
    supply: o.supply, vat: o.vat, total, diff: prev && !resent ? total - prev.total : null,
    how: QUOTE_HOW[o.how], to: text(o.to), memo: text(o.memo).slice(0, 500), no: q.no, data,
  };
}

const dateCell = (iso) => (isIsoDate(iso)
  ? { userEnteredValue: { numberValue: isoToSerial(iso) }, userEnteredFormat: { numberFormat: DATE_FORMAT } }
  : { userEnteredValue: { stringValue: iso } });

/** 이력 한 줄을 탭의 맨 아래에 붙입니다. 탭이 비어 있으면 머리줄부터 씁니다. sent = 보낸 날(오늘). */
function quoteRequests(sheetId, values, e, sent) {
  const s = (v) => ({ userEnteredValue: { stringValue: v } });
  const n = (v) => (v === null ? {} : { userEnteredValue: { numberValue: v }, userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: '#,##0' } } });
  const reqs = [];
  if (!(values || []).length) {
    reqs.push({ updateCells: { start: { sheetId, rowIndex: 0, columnIndex: 0 }, rows: [{ values: QUOTE_HEAD.map((h) => ({ ...s(h), userEnteredFormat: { textFormat: { bold: true } } })) }], fields: 'userEnteredValue,userEnteredFormat.textFormat' } });
    QUOTE_WIDTHS.forEach((w, i) => reqs.push({
      updateDimensionProperties: {
        range: { sheetId, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 },
        properties: { pixelSize: w, ...(i === QUOTE_HEAD.length - 1 ? { hiddenByUser: true } : {}) },
        fields: i === QUOTE_HEAD.length - 1 ? 'pixelSize,hiddenByUser' : 'pixelSize',
      },
    }));
  }
  reqs.push({
    appendCells: {
      sheetId,
      rows: [{ values: [dateCell(sent), s(e.client), s(e.title), n(e.rev), n(e.supply), n(e.vat), n(e.total), n(e.diff), s(e.how), s(e.to), s(e.memo), s(e.no), dateCell(e.jobDate), s(e.data)] }],
      fields: 'userEnteredValue,userEnteredFormat.numberFormat',
    },
  });
  return reqs;
}

/** 작업의 거래처·내용·납품일이 바뀌면 이어진 이력도 따라가게 그 세 칸을 고칩니다. */
function moveQuoteRequests(sheetId, entries, job) {
  const s = (v) => ({ userEnteredValue: { stringValue: v } });
  const reqs = [];
  for (const e of entries) {
    reqs.push({ updateCells: { start: { sheetId, rowIndex: e.row - 1, columnIndex: 1 }, rows: [{ values: [s(text(job.client)), s(text(job.title))] }], fields: 'userEnteredValue' } });
    reqs.push({ updateCells: { start: { sheetId, rowIndex: e.row - 1, columnIndex: 12 }, rows: [{ values: [dateCell(text(job.date))] }], fields: 'userEnteredValue,userEnteredFormat.numberFormat' } });
  }
  return reqs;
}

module.exports = {
  QUOTE_SHEET_TITLE, QUOTE_HEAD, QUOTE_RANGE, parseQuotes, quoteJobs, newQuote, quoteRequests, moveQuoteRequests,
  MAIL_SHEET_TITLE, MAIL_RANGE, parseMails, mailRequests,
  BIZ_SHEET_TITLE, BIZ_FIELDS, STAMP_MAX, emptyBiz, parseBiz, formatRegNo, cleanBiz, bizRequests,
  VAT_SHEET_TITLE, VAT_BASIS_CELL, VAT_INCLUDED, VAT_EXCLUDED, vatOf, vatQuarters,
  CHECKS, checkLedger, yearBlockRequests, MONTH_ROWS,
  SHEET_TITLE, INPUT_COLS, FIELDS, UserError,
  serialToIso, isoToSerial, isIsoDate, localToday,
  rowKind, parseSheet, fingerprint, findJob, cleanJob, findBlock, planSlot,
  insertRowRequest, writeRowRequests, patchCellsRequests, clearRowRequest,
};
