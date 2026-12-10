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

var MIN_ROWS = 8;

/**
 * 인쇄용 견적서 한 장.
 * q: { no, date, to, title, items: [{ name, qty, price }], note }
 * biz: 사업자 정보 (src/core.js BIZ_FIELDS)
 */
function html(q, biz, ledger) {
  biz = biz || {};
  var t = totals(q.items, ledger);
  var rows = (q.items || []).filter(function (it) { return String(it.name || '').trim() || int(it.price); });
  var body = rows.map(function (it, i) {
    var amt = Math.round(int(it.qty) * int(it.price));
    return '<tr><td class="c">' + (i + 1) + '</td><td class="l">' + esc(it.name) + '</td><td>' + won(int(it.qty)) + '</td><td>' + won(int(it.price)) + '</td><td>' + won(amt) + '</td></tr>';
  });
  for (var k = rows.length; k < MIN_ROWS; k++) body.push('<tr class="blank"><td></td><td></td><td></td><td></td><td></td></tr>');
  var line = function (label, value, extra) { return '<tr><th>' + label + '</th><td' + (extra || '') + '>' + value + '</td></tr>'; };
  var note = [q.note, biz.account ? '입금 계좌: ' + biz.account : ''].filter(function (s) { return String(s || '').trim(); }).join('\n');
  return '<article class="qdoc">' +
    '<h1>견 적 서</h1>' +
    '<div class="qmeta"><span>견적번호 ' + esc(q.no) + '</span><span>견적일 ' + longDate(q.date) + '</span></div>' +
    '<div class="qtop">' +
      '<div class="qto"><p class="qname">' + esc(q.to) + ' <small>귀하</small></p>' +
        (q.title ? '<p><b>내용</b> ' + esc(q.title) + '</p>' : '') +
        '<p class="qsay">아래와 같이 견적합니다.</p></div>' +
      '<table class="qfrom"><caption>공급자</caption>' +
        line('등록번호', esc(biz.regNo)) +
        line('상호', esc(biz.name)) +
        line('대표자', esc(biz.owner) + ' <span class="qin">(인)' +
          (biz.stamp ? '<img class="qstamp" alt="" src="' + esc(biz.stamp) + '">' : '') + '</span>') +
        line('주소', esc(biz.address)) +
        line('업태 · 종목', esc([biz.bizType, biz.bizItem].filter(Boolean).join(' · '))) +
        line('연락처', esc([biz.phone, biz.email].filter(Boolean).join(' · '))) +
      '</table>' +
    '</div>' +
    '<div class="qsum"><span>합계 금액 <small>(부가세 포함)</small></span><b>일금 ' + koreanAmount(t.total) + '원정</b><span class="qnum">₩' + won(t.total) + '</span></div>' +
    '<table class="qitems"><thead><tr><th class="c">No</th><th class="l">품목</th><th>수량</th><th>단가</th><th>금액</th></tr></thead>' +
      '<tbody>' + body.join('') + '</tbody>' +
      '<tfoot><tr><th colspan="4">공급가액 (부가세 별도)</th><td>' + won(t.supply) + '</td></tr>' +
      '<tr><th colspan="4">부가세 (10%)</th><td>' + won(t.vat) + '</td></tr>' +
      '<tr class="qtotal"><th colspan="4">합계 (부가세 포함)</th><td>' + won(t.total) + '</td></tr></tfoot></table>' +
    '<p class="qvat">※ 단가·금액은 부가세 별도이며, 부가세(10%)를 더해 청구합니다.</p>' +
    (note ? '<div class="qnote"><b>안내</b><p>' + esc(note) + '</p></div>' : '') +
  '</article>';
}

var api = { koreanAmount: koreanAmount, totals: totals, html: html, int: int };
if (typeof module === 'object' && module.exports) module.exports = api; else root.Quote = api;
})(this);
