/* 견적서: 금액 계산과 문서(인쇄용 HTML). 화면(app.js)과 테스트(node)가 함께 씁니다. */
(function (root) {
'use strict';

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function won(n) { return (Number(n) || 0).toLocaleString('ko-KR'); }
function int(v) { var n = Number(String(v == null ? '' : v).replace(/[^\d.-]/g, '')); return isFinite(n) ? n : 0; }

var DIGITS = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
var SMALL = ['', '십', '백', '천'];
var BIG = ['', '만', '억', '조'];

/** 3300000 → '삼백삼십만'. 문서 관례대로 십·백·천 앞의 '일'도 씁니다(1,100,000 → 일백일십만). */
function koreanAmount(n) {
  n = Math.floor(Math.abs(Number(n) || 0));
  if (n === 0) return '영';
  var out = '', group = 0;
  while (n > 0 && group < BIG.length) {
    var part = n % 10000, s = '';
    for (var i = 0; i < 4; i++) {
      var d = Math.floor(part / Math.pow(10, i)) % 10;
      if (d) s = DIGITS[d] + SMALL[i] + s;
    }
    if (s) out = s + BIG[group] + out;
    n = Math.floor(n / 10000); group++;
  }
  return out;
}

/** 항목 합계. vatFixed 는 장부의 부가세(포함 기준일 때 1원 차이를 맞추려고)이며, 공급가가 같을 때만 씁니다. */
function totals(items, ledger) {
  var supply = 0;
  (items || []).forEach(function (it) { supply += Math.round(int(it.qty) * int(it.price)); });
  var vat = ledger && ledger.supply === supply ? ledger.vat : Math.floor(supply / 10);
  return { supply: supply, vat: vat, total: supply + vat };
}

function longDate(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? Number(m[1]) + '년 ' + Number(m[2]) + '월 ' + Number(m[3]) + '일' : esc(iso);
}

var ROWS = 18; // 품목 표의 줄 수(빈 줄 포함). A4 한 장에 맞춤

/** 줄마다 세액(10%, 원 미만 버림). 줄 세액의 합이 합계 세액과 같도록 차이는 금액이 가장 큰 줄에 붙입니다. */
function lineVats(amounts, vat) {
  var v = amounts.map(function (a) { return Math.floor(a / 10); });
  var sum = v.reduce(function (x, y) { return x + y; }, 0);
  if (v.length && sum !== vat) {
    var big = 0;
    amounts.forEach(function (a, i) { if (a > amounts[big]) big = i; });
    v[big] += vat - sum;
  }
  return v;
}

/**
 * 인쇄용 견적서 한 장.
 * q: { no, date, to, title, items: [{ name, spec, qty, price }], due, place, valid, pay, note }
 * biz: 사업자 정보 (src/core.js BIZ_FIELDS)
 */
function html(q, biz, ledger) {
  biz = biz || {};
  var t = totals(q.items, ledger);
  var rows = (q.items || []).filter(function (it) { return String(it.name || '').trim() || int(it.price); });
  var amts = rows.map(function (it) { return Math.round(int(it.qty) * int(it.price)); });
  var vats = lineVats(amts, t.vat);
  var body = rows.map(function (it, i) {
    return '<tr><td class="c">' + (i + 1) + '</td><td class="l">' + esc(it.name) + '</td><td class="c">' + esc(it.spec) + '</td><td>' + won(int(it.qty)) + '</td>' +
      '<td>' + won(int(it.price)) + '</td><td>' + won(amts[i]) + '</td><td>' + won(vats[i]) + '</td><td></td></tr>';
  });
  var blank = '<td></td><td></td><td></td><td></td><td></td><td></td><td></td>';
  if (rows.length < ROWS) body.push('<tr class="blank"><td></td><td class="l qend">-이하여백-</td>' + blank.slice(9) + '</tr>');
  while (body.length < ROWS) body.push('<tr class="blank"><td></td>' + blank + '</tr>');
  var note = [q.note, biz.account ? '입금 계좌: ' + biz.account : ''].filter(function (s) { return String(s || '').trim(); }).join('\n');
  var spread = function (s) { return esc(s).split('').join(' '); }; // 상 호, 주 소 처럼 띄어 씀
  var cellPair = function (l1, v1, l2, v2) {
    return '<th>' + l1 + '</th><td>' + v1 + '</td><th class="qk2">' + l2 + '</th><td>' + v2 + '</td>';
  };
  return '<article class="qdoc">' +
    '<h1><span>견 적 서</span></h1>' +
    '<div class="qno">NO : ' + esc(q.no) + '</div>' +
    '<div class="qframe"><table class="qhd">' +
      '<colgroup><col class="qcl"><col class="qcv"><col class="qck"><col><col class="qck2"><col class="qcv2"></colgroup>' +
      '<tr><td class="qto" rowspan="5">' +
          '<p class="qname"><span>' + esc(q.to) + '</span> 귀하</p>' +
          '<p>견적일자 : ' + longDate(q.date) + '</p>' +
          '<p>' + spread('내용') + ' : ' + esc(q.title) + '</p>' +
          '<p class="qsay">견적요청에 감사드리며 아래와 같이 견적합니다.</p></td>' +
        '<th class="qv" rowspan="5">공<br>급<br>자</th>' +
        '<th>등록번호</th><td colspan="3">' + esc(biz.regNo) + '</td></tr>' +
      '<tr>' + cellPair(spread('상호'), esc(biz.name), '성 명', esc(biz.owner) + ' <span class="qin">(인)' +
          (biz.stamp ? '<img class="qstamp" alt="" src="' + esc(biz.stamp) + '">' : '') + '</span>') + '</tr>' +
      '<tr><th>' + spread('주소') + '</th><td colspan="3">' + esc(biz.address) + '</td></tr>' +
      '<tr>' + cellPair(spread('업태'), esc(biz.bizType), spread('종목'), esc(biz.bizItem)) + '</tr>' +
      '<tr>' + (biz.fax || !biz.email ? cellPair('전화번호', esc(biz.phone), '팩스번호', esc(biz.fax)) : cellPair('전화번호', esc(biz.phone), '이메일', esc(biz.email))) + '</tr>' +
      '<tr class="qsum"><td colspan="6">합계금액 : 일금 ' + koreanAmount(t.total) + ' 원정 (₩ ' + won(t.total) + ') (부가세포함)</td></tr>' +
    '</table></div>' +
    '<div class="qframe"><table class="qitems">' +
      '<colgroup><col class="qc1"><col><col class="qc3"><col class="qc4"><col class="qc5"><col class="qc6"><col class="qc7"><col class="qc8"></colgroup>' +
      '<thead><tr><th>순번</th><th>품목명</th><th>규격</th><th>수량</th><th>단가</th><th>공급가액</th><th>세액</th><th>비고</th></tr></thead>' +
      '<tbody>' + body.join('') + '</tbody>' +
      '<tfoot><tr><th colspan="3">합계</th><td colspan="2"></td><td>' + won(t.supply) + '</td><td>' + won(t.vat) + '</td><td></td></tr></tfoot></table></div>' +
    '<div class="qframe"><table class="qbot">' +
      '<colgroup><col class="qck"><col><col class="qck"><col></colgroup>' +
      '<tr>' + cellPair('납기일자', longDate(q.due), '납품장소', esc(q.place)) + '</tr>' +
      '<tr>' + cellPair('유효일자', esc(q.valid), '결제조건', esc(q.pay)) + '</tr>' +
      '<tr class="qnote"><th>' + spread('비고') + '</th><td colspan="3">' + esc(note) + '</td></tr>' +
    '</table></div>' +
  '</article>';
}

/** 두 견적의 내용이 같은지. 견적일과 번호는 보지 않습니다(같은 내용을 다른 날 다시 보낸 것은 같은 차수). */
function same(a, b) {
  var key = function (q) {
    return JSON.stringify([['to', 'title', 'due', 'place', 'valid', 'pay', 'note'].map(function (k) { return String(q[k] || '').trim(); }),
      filled(q).map(function (it) { return [String(it.name || '').trim(), String(it.spec || '').trim(), int(it.qty), int(it.price)]; })]);
  };
  return !!a && !!b && key(a) === key(b);
}
function filled(q) { return ((q && q.items) || []).filter(function (it) { return String(it.name || '').trim() || int(it.price); }); }

/** a 에서 b 로 바뀐 점을 문장으로. 품목은 이름으로 짝을 맞춥니다. */
function changes(a, b) {
  if (!a || !b) return [];
  var out = [], left = filled(a).slice();
  var show = function (v) { return String(v || '').trim() ? String(v).trim().replace(/\s+/g, ' ') : '없음'; };
  filled(b).forEach(function (it) {
    var i = left.findIndex(function (x) { return x.name === it.name && x.spec === it.spec; });
    if (i < 0) i = left.findIndex(function (x) { return x.name === it.name; });
    var name = '「' + (it.name || '이름 없음') + '」';
    if (i < 0) { out.push(name + ' 추가 ' + won(int(it.qty) * int(it.price)) + '원'); return; }
    var old = left.splice(i, 1)[0];
    if (int(old.price) !== int(it.price)) out.push(name + ' 단가 ' + won(int(old.price)) + ' → ' + won(int(it.price)));
    if (int(old.qty) !== int(it.qty)) out.push(name + ' 수량 ' + won(int(old.qty)) + ' → ' + won(int(it.qty)));
    if ((old.spec || '') !== (it.spec || '')) out.push(name + ' 규격 ' + show(old.spec) + ' → ' + show(it.spec));
  });
  left.forEach(function (it) { out.push('「' + (it.name || '이름 없음') + '」 뺌 ' + won(int(it.qty) * int(it.price)) + '원'); });
  [['to', '받는 곳'], ['title', '내용'], ['due', '납기일자'], ['place', '납품장소'], ['valid', '유효일자'], ['pay', '결제조건']].forEach(function (f) {
    if (show(a[f[0]]) !== show(b[f[0]])) out.push(f[1] + ' ' + show(a[f[0]]) + ' → ' + show(b[f[0]]));
  });
  if (show(a.note) !== show(b.note)) out.push('비고 바뀜');
  return out;
}

/** 금액 변동: −550,000 (−10%). 같으면 '0'. */
function diffText(from, to) {
  var d = to - from, sign = d < 0 ? '−' : '+';
  if (!d) return '0';
  var pct = from ? Math.round(Math.abs(d) / Math.abs(from) * 1000) / 10 : 0;
  return sign + won(Math.abs(d)) + (pct ? ' (' + sign + pct.toLocaleString('ko-KR') + '%)' : '');
}

var api = { koreanAmount: koreanAmount, totals: totals, lineVats: lineVats, html: html, int: int, same: same, changes: changes, diffText: diffText };
if (typeof module === 'object' && module.exports) module.exports = api; else root.Quote = api;
})(this);
