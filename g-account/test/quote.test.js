'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Q = require('../app/quote.js');

test('견적서: 한글 금액', () => {
  assert.equal(Q.koreanAmount(1100000), '일백일십만');
  assert.equal(Q.koreanAmount(2200000), '이백이십만');
  assert.equal(Q.koreanAmount(0), '영');
});

test('견적서: 줄 세액의 합은 합계 부가세와 같음', () => {
  assert.deepEqual(Q.lineVats([1500000, 500000], 200000), [150000, 50000]);
  // 줄마다 버리면 1원 모자람 → 금액이 가장 큰 줄에 붙임
  assert.deepEqual(Q.lineVats([15, 15, 30], 6), [1, 1, 4]);
  // 장부가 부가세 포함 기준이라 반올림이 다를 때도 합계를 따름
  assert.deepEqual(Q.lineVats([909091], 90909), [90909]);
  assert.deepEqual(Q.lineVats([], 0), []);
});

test('견적서: 문서에 합계금액(부가세포함)·세액·이하여백', () => {
  const h = Q.html({ no: '1', date: '2026-12-10', to: '예시 프로덕션', title: '광고', due: '2026-12-20', items: [{ name: '색보정', spec: '1편', qty: 1, price: 1000000 }] },
    { name: '예시 스튜디오', fax: '02-111-1111', email: 'a@example.com', account: '가상은행 1' });
  assert.match(h, /합계금액 : 일금 일백일십만 원정 \(₩ 1,100,000\) \(부가세포함\)/);
  assert.match(h, /<td>1,000,000<\/td><td>100,000<\/td>/);
  assert.match(h, /-이하여백-/);
  assert.match(h, /팩스번호<\/th><td>02-111-1111/);
  assert.match(h, /2026년 12월 20일/);
  assert.match(h, /입금 계좌: 가상은행 1/);
  assert.equal((h.match(/<tr/g) || []).length, 6 + 1 + 18 + 1 + 3); // 위 6줄, 표 머리, 18줄, 합계, 아래 3줄
});
