// 한국어 mode: walks the screens and lists every English word left on them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { open, counter, files, disk, undisk } from './lib.mjs';
const S = process.argv[2], V = path.join(S, 'vols'), W = path.join(S, 'w');
const { check, end } = counter();
const D = (n) => path.join(V, n), F = (n) => path.join(W, n);
for (const n of ['A001', 'SSD', 'NAS', 'TINY', 'C001']) undisk(D(n));
fs.rmSync(V, { recursive: true, force: true }); fs.rmSync(W, { recursive: true, force: true });
for (const [n, mb] of [['A001', 260], ['SSD', 600], ['NAS', 600], ['TINY', 1]]) disk(D(n), mb);
files(D('A001'), ['C1.mov', 'C2.mov', 'C3.mov'], 80000000, 1.76e9);
files(F('A001'), ['C1.mov', 'C2.mov', 'C3.mov', 'C4.mov'], 90000, 1.77e9); // another card of that name
files(F('B001'), ['B1.mov'], 90000, 1.77e9);
fs.mkdirSync(F('EMPTY')); fs.mkdirSync(F('LOCK/B001/B1.mov'), { recursive: true });

const a = await open(S, 47988, { volumes: V, settings: { lang: 'ko' } });
const { page } = a;
// What may stay: names of things, units, and terms of the trade.
const OK = 'G-Copy|GRAY ZONE|NAS|DAS|SSD|TINY|LOCK|EMPTY|xxHash64|MHL|MB|KB|GB|TB|B|PDF|Return|Esc|Finder|Mac|_G-Copy_Removed|_G-Copy_Replaced|\\.DS_Store|Day\\d+|[ABC]001(?:-\\d)?|C\\d\\.mov|B1\\.mov|I{1,3}|IV|VI{0,3}|IX|X|EN|English|Volumes|Project|source name|mov|examples|public|python|v?\\d+(?:\\.\\d+)+|' + os.hostname().replace(/\.local$/, ''); // the report names the computer
const left = {};
async function look(where, shot) {
  const words = await page.evaluate((ok) => {
    const out = [], re = new RegExp('(?<![A-Za-z])(?:' + ok + ')(?![A-Za-z])', 'g');
    const raw = KO_RAW + ',input,option.names';
    const say = (t, el) => { const s = t.replace(/\/[^\s]+/g, '').replace(re, ''); if (/[A-Za-z]{2,}/.test(s)) out.push((el.id ? '#' + el.id : el.className || el.tagName) + ': ' + t.trim()); };
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest(raw) || !el.getClientRects().length) continue;
      for (const n of el.childNodes) if (n.nodeType === 3 && n.data.trim()) say(n.data, el);
      for (const at of KO_ATTRS) if (el.hasAttribute(at)) say(el.getAttribute(at), el);
    }
    say(document.title, document.documentElement);
    return out;
  }, OK);
  if (words.length) left[where] = [...new Set(words)];
  if (shot) await a.shot(shot, { fullPage: true });
}
const fresh = async () => { if (await page.isVisible('#btn-new')) { await page.click('#btn-new'); await a.mode('setup'); } while (await page.locator('.card .iconbtn.remove:visible').count()) await page.locator('.card .iconbtn.remove:visible').first().click(); };
const esc = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(100); };

await look('empty start');
await page.click('#add-dst'); await page.waitForSelector('#vol-list li'); await page.waitForTimeout(300); await page.click('#btn-mkdir'); await look('picker', 'ko-1-picker'); await esc();
await a.add('src', D('A001')); await a.add('dst', D('SSD')); await a.add('dst', D('NAS'));
await page.check('#opt-first'); await page.selectOption('#first-dest', D('SSD')); await page.check('#opt-day'); await page.check('#opt-mirror'); await page.click('label.verify'); await page.waitForTimeout(300);
await look('setup, all options', 'ko-2-setup');
await page.click('label.verify'); await page.uncheck('#opt-mirror');
await page.click('#btn-schedules'); await look('no schedules'); await page.click('#sched-add'); await page.click('input[value="weekly"] + span'); await look('schedule editor', 'ko-3-schedule'); await page.click('#se-save'); await page.waitForSelector('#sched-list .sched'); await look('schedules'); await esc();

a.slow(0.03);
await page.click('#btn-start'); await a.mode('running'); await look('running');
await page.waitForFunction(() => !document.getElementById('btn-pause').hidden); await look('copying the card', 'ko-4-running');
await page.waitForSelector('#free-card .cardline', { timeout: 60000 }); await look('card free', 'ko-5-free');
await page.click('#btn-add-job'); await a.mode('setup'); await look('banner');
a.slow(1); await a.add('src', F('EMPTY'));
await page.waitForFunction(() => state.finished.length === 1, null, { timeout: 60000 }); await page.waitForTimeout(500);
await look('banner of a finished one', 'ko-6-session');
const notes = await page.evaluate(() => window.__notes);
check('notifications are Korean', notes.length >= 2 && notes.every((n) => /[가-힣]/.test(n)), notes.join(' ; '));
await page.click('#btn-start'); await a.mode('finished'); await look('empty source');

await fresh(); await a.add('src', F('A001')); await a.add('dst', D('SSD')); await page.click('#btn-start'); await a.mode('confirm'); await look('another card', 'ko-7-clash');
await page.click('#cf-keep'); await a.mode('finished'); await look('done in A001-2', 'ko-8-done');
await page.click('#btn-report'); await page.waitForSelector('.rp-table'); await look('full report', 'ko-9-report'); await esc();
await page.click('#btn-new'); await a.mode('setup'); await a.add('src', F('A001')); await page.click('#btn-start'); await a.mode('finished'); await look('up to date');
await page.click('#btn-new'); await a.mode('setup'); await page.check('#opt-mirror'); await a.add('src', F('A001')); await page.click('#btn-start'); await a.mode('finished'); await look('sync, nothing to clean up');
fs.rmSync(F('A001/C4.mov'));
await page.click('#btn-new'); await a.mode('setup'); await a.add('src', F('A001')); await page.click('#btn-start'); await a.mode('confirm'); await look('sync question'); await page.click('#cf-move'); await a.mode('finished'); await look('synced');
await fresh(); await page.uncheck('#opt-mirror'); await page.uncheck('#opt-day'); await a.add('src', F('B001')); await a.add('dst', F('LOCK')); await page.click('#btn-start'); await a.mode('finished'); await look('failed', 'ko-10-failed');
check('the error is Korean', /[가-힣]/.test(await a.text('#res-errors .why')), await a.text('#res-errors .why'));
await fresh(); await a.add('src', D('A001')); await a.add('dst', D('TINY')); await a.add('dst', D('NAS')); await page.waitForTimeout(500); await look('too small'); await page.click('#btn-start'); await a.mode('finished'); await look('no room');
await fresh(); await a.add('src', D('A001')); await a.add('dst', D('NAS')); await page.click('label.verify'); await page.click('#btn-start'); await look('start without verifying, armed'); await page.click('#btn-start'); await a.mode('finished'); await look('unverified', 'ko-11-unverified');
await page.click('#btn-history'); await page.waitForSelector('#hist-list .acts'); await look('history', 'ko-12-history'); await esc();
await fresh(); await page.click('#btn-audit'); await look('audit picker'); await a.pick(D('SSD')); await page.waitForSelector('#au-body h4'); await look('audit', 'ko-13-audit'); await esc();
await page.click('#btn-audit'); await a.pick(F('EMPTY')); await page.waitForSelector('#au-body h4'); await look('audit without reports'); await esc();

// queue rows, while something runs
await a.add('src', D('A001')); await a.add('dst', D('SSD')); await page.click('label.verify'); a.slow(0.03); await page.click('#btn-start'); await a.mode('running');
await page.evaluate(async (l) => { for (const [s, d] of l) await fetch('/api/queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sources: [s], destinations: [d], subfolder: true, folder: 'Day03' }) }); }, [[F('B001'), D('NAS')], [D('A001'), D('TINY')]]);
await page.waitForFunction(() => document.querySelectorAll('#queue-list li').length === 2); await look('queue', 'ko-14-queue');
await page.click('#btn-cancel'); await look('cancel asked'); await page.click('#btn-cancel'); a.slow(1);
await page.waitForFunction(() => state.finished.some((j) => j.status === 'cancelled'), null, { timeout: 30000 }); await page.waitForTimeout(800); await look('cancelled');

// messages of the engine that are hard to bring about here
const msgs = await page.evaluate((l) => l.map((m) => [m, tr(m)]), [
  '/V/NAS: 1 file copied earlier without verification differed from the source and was copied again. The differing file was kept in _G-Copy_Replaced.',
  '/V/NAS: 3 files on this destination no longer matched the source (same size and date, different content) and were copied again from the source. The differing files were kept in _G-Copy_Replaced — if the source could be the damaged one, compare them before deleting anything.',
  '/V/NAS: an earlier run was interrupted before it wrote its report. The report for the 12 files it had verified was recovered: A001_2026.mhl',
  'Stopped using this destination: The disk is full (no space left on device). The remaining files were not copied here.',
  'Checksum mismatch — the copy was discarded (source ab12, destination cd34)', 'Write error: I/O error — possibly a problem with the disk or cable (input/output error)',
  'Source folder not found: /V/A001. Check that its disk or NAS is connected.', 'Cannot write to /V/NAS (read-only file system). Check that the disk is not read-only and that you may write to this folder.',
  'NAS is in use by a backup waiting in the queue (B001 → NAS). Remove that backup from the queue first, or eject the disk after it has run.',
  'A001 is in use by the backup that is running. Eject it when the backup has finished.', 'A001 is not fully backed up: its last backup is missing files on NAS. Press Eject again to eject it anyway.',
  'A001 was ejected. All 8 files are on 2 destinations, verified. You can unplug it now.', 'NAS could not be ejected because another app is using it. Close files and Finder windows on it, then try again.',
  'The copy on SSD has gone bad and the card is not connected — connect the card and run again', 'Update 1.2.3 available', 'Version 0.9.0 is the latest.', 'Last run yesterday 02:00 · skipped — the disk was not connected',
  '3 files on the destination had the same name as files in the source but other content — this may be another card with the same name. They were replaced; the old ones are kept in _G-Copy_Replaced.',
  '/V/SSD: A001 holds another card, so this one continues in A001-2, where it was copied before.', '2 files are not as they were backed up', '3m 5s · Wed, Dec 30 14:05', 'Cannot open the folder (permission denied): /V/NAS. Allow G-Copy to use it in System Settings › Privacy & Security, or choose another folder.',
]);
const en = msgs.filter(([, k]) => !/[가-힣]/.test(k) || /\b(the|was|were|not|and|is|are|it)\b/i.test(k));
check('messages of the engine', !en.length, en.map((x) => x[1]).join('\n      '));

const n = Object.values(left).flat().length;
check('no English left on ' + 'any screen', n === 0, n ? '\n' + Object.entries(left).map(([w, l]) => '  [' + w + ']\n    ' + l.join('\n    ')).join('\n') : '');
await fresh();
await page.click('#btn-lang'); await page.waitForTimeout(300);
const hangul = await page.evaluate(() => { const o = []; for (const el of document.querySelectorAll('body *:not(script)')) { if (!el.getClientRects().length || el.closest('#btn-lang')) continue; for (const c of el.childNodes) if (c.nodeType === 3 && /[가-힣]/.test(c.data)) o.push(c.data); for (const at of KO_ATTRS) if (/[가-힣]/.test(el.getAttribute(at) || '')) o.push(el.getAttribute(at)); } return [...new Set(o)]; });
check('back to English: no Korean left', !hangul.length, hangul.join(' | '));
await page.setViewportSize({ width: 480, height: 640 }); await page.click('#btn-lang', { force: true, timeout: 1000 }).catch(() => page.evaluate(() => document.getElementById('btn-lang').click()));
await a.shot('ko-15-small');
check('no script errors', !a.errs.length, a.errs.join(' | '));
await a.close();
for (const x of ['A001', 'SSD', 'NAS', 'TINY']) undisk(D(x));
process.exit(end() ? 1 : 0);
