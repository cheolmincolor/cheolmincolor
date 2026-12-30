// To the fast disk first: the card comes out early, the next one starts at
// once, and the slow copy goes on behind it.
import path from 'node:path';
import { open, counter, files, disk, undisk, sh, sleep } from './lib.mjs';
const S = process.argv[2], V = path.join(S, 'vols');
const { check, end } = counter();
const D = (n) => path.join(V, n);
const cards = ['A001', 'B001', 'C001'];
for (const n of [...cards, 'SSD', 'NAS']) undisk(D(n));
for (const n of cards) { disk(D(n), 300); files(D(n), ['C1.mov', 'C2.mov', 'C3.mov', 'C4.mov'], 60000000, 1.76e9 + cards.indexOf(n) * 1000); }
disk(D('SSD'), 900); disk(D('NAS'), 900);

const a = await open(S, 47987, { volumes: V });
const { page } = a;
await a.add('src', D('A001')); await a.add('dst', D('NAS'));
check('one destination: nothing to choose', await page.isHidden('#first-row'));
await a.add('dst', D('SSD'));
await page.check('#opt-first'); await page.selectOption('#first-dest', D('SSD'));
await a.shot('first-1-setup');

// Slowed down, and paused at the moment the card is free, so that the copy to
// the "NAS" is held up while the next card starts.
a.slow(0.05);
await page.click('#btn-start');
const seen = [];
let free = false;
for (let i = 0; i < 400 && !free; i++) {
  const s = await page.evaluate(() => ({ phase: document.getElementById('run-phase').textContent, left: document.getElementById('m-left-lab').textContent, files: document.getElementById('m-files').textContent, free: document.getElementById('free-card').textContent, mode: state.mode }));
  if (s.mode === 'running') seen.push(s);
  free = !!s.free;
  if (free) await page.click('#btn-pause').catch(() => {});
  await sleep(10);
}
check('while the card is needed it says so', seen.some((s) => s.phase === 'Copying the card to SSD and verifying' && s.left === 'Until the card is free'), seen.map((s) => s.phase).filter((x, i, l) => x !== l[i - 1]).join(' → '));
check('files count up during that part', seen.some((s) => /^[1-4] \/ 4$/.test(s.files)), [...new Set(seen.map((s) => s.files))].join(' '));
check('then: the card can come out', /A001 can come out/.test(await a.text('#free-card')), await a.text('#free-card'));
check('with a button for that card', (await a.text('#free-card button')) === 'Eject A001');
const notes = await page.evaluate(() => [window.__notes, window.__sounds]);
check('…a notification and a sound', notes[0].some((n) => /A001 can come out/.test(n)) && notes[1].includes('ok'), notes[0].join(' ; '));
a.slow(1);
await page.waitForFunction(() => document.getElementById('pause-text').textContent === 'Resume', null, { timeout: 3000 }).catch(() => {});
const paused = await a.text('#pause-text');
await a.shot('first-2-free');
check('all of the card is on the SSD, not yet on the NAS', ['C1', 'C2', 'C3', 'C4'].every((n) => sh(`cmp '${D('A001')}/${n}.mov' '${D('SSD')}/A001/${n}.mov' && echo same`).includes('same')) && paused === 'Resume', paused);

// the next card, while the NAS copy of the first one is held up
await page.click('#btn-add-job'); await a.mode('setup');
await a.add('src', D('B001'));
check('it starts at once, it is not queued', (await a.text('#btn-start')) === 'Start Backup', await a.text('#btn-start'));
await page.click('#btn-start');
await page.waitForFunction(() => document.querySelectorAll('#tails-list li').length === 1);
check('the first goes on behind it', /^A001 → NAS, SSD/.test(await a.text('#tails-list .q-name')) && (await a.text('#run-name')) === 'B001', await a.text('#tails-list'));
await page.waitForTimeout(200); await a.shot('first-3-next-card');
// …and a third, added to the queue while the second runs, starts by itself
await page.evaluate(async (o) => { await fetch('/api/queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o) }); }, { sources: [D('C001')], destinations: [D('NAS'), D('SSD')], subfolder: true, first: D('SSD') });
await page.waitForFunction(() => document.getElementById('run-name').textContent === 'C001' || document.querySelectorAll('#tails-list li').length >= 2, null, { timeout: 30000 }).catch(() => {});
check('the third started when the second was free', (await page.evaluate(() => state.queue.length)) === 0);

// cancel takes two clicks; here it ends the one that was paused
const names = await page.$$eval('#tails-list .q-name', (l) => l.map((x) => x.textContent));
const at = names.findIndex((n) => n.startsWith('A001'));
await page.locator('#tails-list li').nth(at).locator('button').click();
check('cancelling asks once more', (await page.locator('#tails-list li').nth(at).locator('button').textContent()) === 'Click Again to Cancel');
await page.locator('#tails-list li').nth(at).locator('button').click();
await page.waitForFunction(() => state.finished.length === 3 && !state.tails.length, null, { timeout: 60000 });
const ends = await page.evaluate(() => state.finished.map((j) => [j.options.sources[0].split('/').pop(), j.status]).sort());
check('the others finished', JSON.stringify(ends) === JSON.stringify([['A001', 'cancelled'], ['B001', 'done'], ['C001', 'done']]), JSON.stringify(ends));
check('B001 and C001 are the same on the NAS', ['B001', 'C001'].every((n) => !sh(`diff -rq '${D(n)}' '${D('NAS')}/${n}' | grep -v 'Only in .*NAS' || true`).trim()));
await page.waitForTimeout(600);
await a.shot('first-4-end', { fullPage: true });
check('no script errors', !a.errs.length, a.errs.join(' | '));
await a.close();
for (const n of [...cards, 'SSD', 'NAS']) undisk(D(n));
process.exit(end() ? 1 : 0);
