'use strict';

// node --test desktop/strings.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const { STR, LANGUAGES, resolveLanguage, tr, alertText, pressureText } = require('./strings');

test('both dictionaries hold the same keys and no empty text', () => {
  const en = Object.keys(STR.en).sort(), ko = Object.keys(STR.ko).sort();
  assert.deepEqual(ko, en);
  for (const k of en) {
    assert.ok(STR.en[k].length > 0, 'en ' + k);
    assert.ok(STR.ko[k].length > 0, 'ko ' + k);
    assert.notEqual(STR.en[k], STR.ko[k], 'ko ' + k + ' is a translation');
    const ph = (s) => (s.match(/\{\w+\}/g) || []).sort();
    assert.deepEqual(ph(STR.ko[k]), ph(STR.en[k]), 'placeholders of ' + k + ' agree');
  }
  assert.deepEqual(LANGUAGES, ['system', 'en', 'ko']);
});

test('resolveLanguage: setting wins, system follows the locale', () => {
  assert.equal(resolveLanguage('ko', 'en-US'), 'ko');
  assert.equal(resolveLanguage('en', 'ko-KR'), 'en');
  assert.equal(resolveLanguage('system', 'ko-KR'), 'ko');
  assert.equal(resolveLanguage('system', 'ko'), 'ko');
  assert.equal(resolveLanguage('system', 'en-US'), 'en');
  assert.equal(resolveLanguage('system', 'ja-JP'), 'en');
  assert.equal(resolveLanguage(undefined, 'ko-KR'), 'ko'); // older engine: no setting
  assert.equal(resolveLanguage('', 'fr'), 'en');
  assert.equal(resolveLanguage('xx', 'ko-KR'), 'ko');       // unknown value counts as system
  assert.equal(resolveLanguage('KO', ''), 'ko');
  assert.equal(resolveLanguage('system', undefined), 'en');
});

test('tr: lookup, placeholders, fallbacks', () => {
  assert.equal(tr('en', 'menuOpen'), 'Open G-Care');
  assert.equal(tr('ko', 'menuOpen'), 'G-Care 열기');
  assert.equal(tr('ko', 'menuScan'), '지금 스캔');
  assert.equal(tr('ko', 'menuQuit'), 'G-Care 종료');
  assert.equal(tr('en', 'alertDisk', { name: 'Macintosh HD', pct: 91 }), 'Macintosh HD is 91% full');
  assert.equal(tr('ko', 'alertDisk', { name: 'Macintosh HD', pct: 91 }), 'Macintosh HD 91% 사용 중');
  assert.equal(tr('ko', 'engineStopped', { code: 2 }).includes('(코드 2)'), true);
  assert.equal(tr('en', 'upToDateDetail', { version: '0.1.0' }), 'Version 0.1.0 is the latest.');
  assert.equal(tr('ko', 'upToDateDetail', { version: '0.1.0' }), '최신 버전은 0.1.0입니다.');
  assert.equal(tr('en', 'tipDisk', {}), 'Disk {v}');          // a missing var is left visible
  assert.equal(tr('fr', 'menuHelp'), 'Help');                  // unknown language: English
  assert.equal(tr('ko', 'noSuchKey'), 'noSuchKey');            // unknown key: the key
});

test('alertText: structured alerts in both languages, old text as fallback', () => {
  // the engine's shape: level is "warn" | "bad" (sys.LevelWarn / sys.LevelBad)
  const disk = { id: 'a1', level: 'bad', kind: 'disk', name: 'Macintosh HD', pct: 91, text: 'Macintosh HD is 91% full' };
  assert.equal(alertText('en', disk), 'Macintosh HD is 91% full');
  assert.equal(alertText('ko', disk), 'Macintosh HD 91% 사용 중');
  assert.equal(alertText('ko', { ...disk, pct: 90.6 }), 'Macintosh HD 91% 사용 중');
  const warn = { id: 'm1', level: 'warn', kind: 'memory', name: '', pct: 0, text: 'Memory pressure is high' };
  assert.equal(alertText('en', warn), 'Memory pressure is high');
  assert.equal(alertText('ko', warn), '메모리 압박이 높습니다');
  const bad = { ...warn, level: 'bad', text: 'Memory pressure is critical' };
  assert.equal(alertText('en', bad), 'Memory pressure is critical');
  assert.equal(alertText('ko', bad), '메모리 압박이 위험 수준입니다');
  assert.equal(alertText('ko', { ...bad, level: 'critical' }), '메모리 압박이 위험 수준입니다'); // taken as bad too
  // an older engine: no kind/name/pct
  assert.equal(alertText('ko', { id: 'x', level: 'bad', text: 'Macintosh HD is 91% full' }), 'Macintosh HD is 91% full');
  assert.equal(alertText('ko', { id: 'x', kind: 'disk', text: 'Data is 95% full' }), 'Data is 95% full'); // kind without name/pct
  assert.equal(alertText('ko', null), '');
});

test('pressureText: the engine\'s words (normal | warn | critical)', () => {
  assert.equal(pressureText('en', 'normal'), 'normal');
  assert.equal(pressureText('ko', 'normal'), '정상');
  assert.equal(pressureText('en', 'warn'), 'warning');
  assert.equal(pressureText('ko', 'warn'), '주의');
  assert.equal(pressureText('ko', 'WARNING'), '주의');
  assert.equal(pressureText('ko', 'critical'), '위험');
  assert.equal(pressureText('ko', ''), '');
  assert.equal(pressureText('ko', 'odd'), 'odd');
});
