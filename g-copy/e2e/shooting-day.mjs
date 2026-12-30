// The day folder, "can this card be formatted?", and checking a backup
// without its card.
import fs from 'node:fs';
import path from 'node:path';
import { open, counter, files, disk, undisk } from './lib.mjs';
const S = process.argv[2], V = path.join(S, 'vols');
const { check, end } = counter();
const D = (n) => path.join(V, n);
for (const n of ['A001', 'SSD', 'NAS']) undisk(D(n));
for (const n of ['A001', 'SSD', 'NAS']) disk(D(n), 32);
files(D('A001'), ['C1.mov', 'C2.mov', 'CLIPS/C3.mov'], 400000, 1.76e9);

const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const a = await open(S, 47986, { volumes: V, settings: { day: { on: true, folder: '영화/Day03', at: yesterday } } });
const { page } = a;
const field = () => page.inputValue('#day-folder');

// ── the day folder ──
check('the folder of last time is still there', (await field()) === '영화/Day03');
check('a new day is pointed out, nothing changes by itself', (await a.text('#day-note')).includes(yesterday), await a.text('#day-note'));
for (const [from, to] of [['Day03', 'Day04'], ['영화/Day09', '영화/Day10'], ['Day', 'Day 2'], ['X/2026-12-31', 'X/2027-01-01'], ['20260228', '20260301'], ['3일차', '4일차'], ['A7/', 'A7/Day01'], ['99', '100']]) {
  await page.fill('#day-folder', from); await page.click('#day-next');
  check('Next Day: ' + from + ' → ' + to, (await field()) === to, await field());
}
await page.fill('#day-folder', '영화/Day03');
await a.add('src', D('A001')); await a.add('dst', D('SSD'));
const goes = await page.textContent('#dst-list .goes');
check('the row shows the whole way', goes === '→ SSD/영화/Day03/A001', goes);
check('nothing but that on the row', (await page.$$eval('#dst-list .extra', (l) => l.map((e) => e.textContent))).join() === '→ SSD/영화/Day03/A001', await a.text('#dst-list .extra'));
await a.shot('day-1-setup');
await page.click('#btn-start'); await a.mode('finished');
check('copied into the day folder', fs.existsSync(D('SSD/영화/Day03/A001/CLIPS/C3.mov')));
check('the session names the real folder', (await a.text('#session-list .q-name')) === 'A001 → SSD (영화/Day03/A001)', await a.text('#session-list .q-name'));

// ── the card's verdict ──
const card = () => page.evaluate(() => { const c = document.querySelector('#res-cards .cardline'); return c && [c.querySelector('.tally').dataset.tone, c.querySelector('strong').textContent, c.querySelector('p').textContent]; });
let c = await card();
check('on one disk of the two needed: do not format', c && c[0] === 'warn' && c[1] === 'Do not format yet' && /1 more disk is needed/.test(c[2]), JSON.stringify(c));
await a.shot('day-2-one-copy', { fullPage: true });
await page.click('#btn-new'); await a.mode('setup');
check('starting a backup confirmed the day', await page.isHidden('#day-note'));

// second run, to the NAS only, but one file cannot be copied
fs.mkdirSync(D('NAS/영화/Day03/A001/C2.mov'), { recursive: true });
await page.click('#dst-list .iconbtn.remove');
await a.add('src', D('A001')); await a.add('dst', D('NAS'));
await page.waitForSelector('#src-list .cardline');
check('the card shows its state before anything runs', /Do not format yet.*SSD/s.test(await a.text('#src-list .cardline')), await a.text('#src-list .cardline'));
await page.click('#btn-start'); await a.mode('finished');
c = await card();
check('one file missing on the NAS: still not', c[1] === 'Do not format yet' && /NAS has 2 of 3 files/.test(c[2]), c[2]);
fs.rmdirSync(D('NAS/영화/Day03/A001/C2.mov'));
await page.click('#btn-retry'); await page.waitForFunction(() => document.getElementById('res-title').textContent === 'Backup complete');
c = await card();
check('three runs added up: safe to format', c[0] === 'ok' && c[1] === 'Safe to format' && /All 3 files verified on 2 disks/.test(c[2]) && /SSD/.test(c[2]) && /NAS/.test(c[2]), c[2]);
await a.shot('day-3-safe', { fullPage: true });
await page.click('#btn-new'); await a.mode('setup');
await a.add('src', D('A001')); await page.waitForSelector('#src-list .cardline');
check('…and on the setup screen', /Safe to format/.test(await a.text('#src-list .cardline')));
await a.shot('day-4-setup-safe');
await page.selectOption('#opt-copies', '3');
check('three copies wanted: not any more', /Do not format yet/.test(await a.text('#src-list .cardline')));
await page.selectOption('#opt-copies', '2');
files(D('A001'), ['C9.mov'], 1000);
await page.click('#src-list .iconbtn.remove'); await a.add('src', D('A001')); await page.waitForSelector('#src-list .cardline');
check('one more clip on the card: not safe', /Do not format yet/.test(await a.text('#src-list .cardline')), await a.text('#src-list .cardline'));

// ── checking a backup without its card ──
undisk(D('A001'));
await page.click('#btn-audit'); await a.pick(D('SSD'));
await page.waitForSelector('#au-body h4');
check('an untouched backup', (await a.text('#au-body h4')) === 'Nothing has changed since the backup', await a.text('#au-body'));
await page.waitForTimeout(400); await a.shot('audit-1-good');
const p = D('SSD/영화/Day03/A001/C1.mov'), t = fs.statSync(p), b = fs.readFileSync(p);
b[1234] ^= 1; fs.writeFileSync(p, b); fs.utimesSync(p, t.atime, t.mtime);
fs.rmSync(D('SSD/영화/Day03/A001/CLIPS/C3.mov'));
await page.click('#au-again'); await a.pick(D('SSD'));
await page.waitForFunction(() => /not as they were/.test((document.querySelector('#au-body h4') || {}).textContent || ''));
const found = await page.$$eval('#au-body .rp-problems li', (l) => l.map((x) => x.querySelector('.where').textContent + ' | ' + x.querySelector('.why').textContent));
check('one file changed, one deleted: exactly those two', found.length === 2 && found[0].startsWith('영화/Day03/A001/C1.mov | Its content') && found[1].startsWith('영화/Day03/A001/CLIPS/C3.mov | It is not there'), found.join(' ; '));
await page.waitForTimeout(400); await a.shot('audit-2-bad');
await page.click('#audit-dlg [data-close].primary');
fs.mkdirSync(D('SSD/empty'));
await page.click('#btn-audit'); await a.pick(D('SSD/empty')); await page.waitForSelector('#au-body h4');
check('nothing to compare with is said, not called good', (await a.text('#au-body h4')) === 'The check could not run', await a.text('#au-body'));
await page.setViewportSize({ width: 480, height: 640 }); await page.waitForTimeout(400); await a.shot('audit-3-small');
check('no script errors', !a.errs.length, a.errs.join(' | '));
await a.close();
for (const n of ['SSD', 'NAS']) undisk(D(n));
process.exit(end() ? 1 : 0);
