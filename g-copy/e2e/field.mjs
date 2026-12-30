import pw from './pw.mjs';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const S = process.argv[2], W = path.join(S, 'w-s4'), V = path.join(S, 'vols4');
const sh = (c) => execSync(c, { stdio: 'pipe' }).toString();
for (const m of ['CARD_A', 'CARD_B', 'CARD_C']) { try { sh("umount '" + V + '/' + m + "' 2>/dev/null"); } catch { /* not mounted */ } }
fs.rmSync(W, { recursive: true, force: true }); fs.rmSync(V, { recursive: true, force: true });
for (const d of ['cfg', 'SSD', 'RAID', 'BIG', 'NAS', 'LOCKED/A001', 'LOCKOUT']) fs.mkdirSync(path.join(W, d), { recursive: true });
fs.mkdirSync(path.join(V, 'CARD_A'), { recursive: true });
fs.writeFileSync(path.join(W, 'cfg', 'settings.json'), '{"autoReport": false}');
sh("mount -t tmpfs -o size=64m tmpfs '" + V + "/CARD_A'");
for (let i = 1; i <= 4; i++) sh("head -c 1000000 /dev/urandom > '" + V + "/CARD_A/A00" + i + ".mov'");
// B8: four files of one card meet four folders of the same names on LOCKOUT
fs.mkdirSync(path.join(W, 'A001'));
for (let i = 1; i <= 4; i++) { sh("head -c 50000 /dev/urandom > '" + W + "/A001/c" + i + ".mov'"); fs.mkdirSync(path.join(W, 'LOCKOUT/A001/c' + i + '.mov'), { recursive: true }); }
sh("head -c 1500000000 /dev/zero > '" + W + "/BIG/big.mov'");
const eng = spawn(path.join(S, 'bin/gcopy'), ['-no-open', '-port', '47965', '-volumes', V], { env: { ...process.env, GCOPY_CONFIG_DIR: path.join(W, 'cfg') } });
const URL0 = await new Promise((res) => { let o = ''; eng.stdout.on('data', (d) => { o += d; const m = o.match(/Open: (\S+)/); if (m) res(m[1]); }); });
let pass = 0, fail = 0; const check = (n, ok, i = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (i ? '  — ' + i : '')); };
const browser = await pw.chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1120, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
await ctx.addInitScript(() => {
  window.__fin = []; window.__notes = [];
  window.gcopyNative = new Proxy({ platform: 'linux', getUpdate: () => Promise.resolve({ status: 'idle' }), onUpdate: () => {}, pickFolder: () => Promise.resolve(null),
    notify: (t, b) => window.__notes.push(t), finished: (o) => window.__fin.push(o) }, { get: (o, k) => (k in o ? o[k] : () => Promise.resolve(null)) });
});
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto(URL0); await page.waitForSelector('#app'); await page.waitForTimeout(600);
const add = async (kind, p) => { await page.click(kind === 'src' ? '#add-src' : '#add-dst'); await page.waitForSelector('#picker[open]'); await page.fill('#path-input', p); await page.press('#path-input', 'Enter'); await page.waitForFunction((p) => document.getElementById('picker-chosen').textContent.endsWith(p.split('/').pop()), p); await page.click('#picker-choose'); };
const fresh = async () => { if (await page.isVisible('#btn-new')) { await page.click('#btn-new'); await page.waitForSelector('#app[data-mode="setup"]'); } await page.evaluate(() => { state.sources = []; state.dests = []; saveDests(); renderSetup(); }); };
const finished = () => page.waitForSelector('#app[data-mode="finished"]', { timeout: 120000 });

// ── B9: where the files go ──
await add('src', path.join(V, 'CARD_A')); await add('dst', path.join(W, 'SSD')); await add('dst', path.join(W, 'RAID'));
const goes = await page.$$eval('#dst-list .card .goes', (x) => x.map((e) => e.textContent));
check('B9: each destination row says where the files go', goes.join() === '→ SSD/CARD_A,→ RAID/CARD_A', goes.join());
// ── B11: Return starts ──
await page.evaluate(() => document.activeElement && document.activeElement.blur()); await page.keyboard.press('Enter');
await finished();
check('B11: Return starts the backup', (await page.textContent('#res-title')) === 'Backup complete');
let fin = await page.evaluate(() => window.__fin);
check('B6: a finished backup asks the desktop app for its sound ("ok")', fin.join() === 'ok', fin.join());
// ── B12: 한국어 ──
await page.click('#btn-lang');
const k = await page.evaluate(() => ({ t: document.getElementById('res-title').textContent, s: document.getElementById('res-sub').textContent, ring: [...document.querySelectorAll('#dst-list .meta')].map((e) => e.textContent).join(), btn: document.getElementById('btn-lang').textContent, lang: document.documentElement.lang }));
check('B12: 한국어 — verdict', k.t === '백업 완료' && /원본과 일치합니다/.test(k.s), k.t + ' / ' + k.s);
check('B12: 한국어 — destination status', k.ring === '검증됨,검증됨', k.ring);
check('B12: the switch offers English back', k.btn === 'EnglishEN' && k.lang === 'ko');
await page.screenshot({ path: path.join(S, 'shots', 's4-1-korean.png') });
await page.waitForTimeout(400); await page.reload(); await page.waitForSelector('#app'); await page.waitForTimeout(600);
check('B12: the language is remembered', (await page.textContent('#btn-lang .long')) === 'English');
await page.click('#btn-lang'); // back to English for the rest
// ── B11: Escape puts the result away; B9: from last time ──
await page.evaluate(() => scrollTo(0, 0));
if (await page.isVisible('#btn-new')) { await page.evaluate(() => document.activeElement && document.activeElement.blur()); await page.keyboard.press('Escape'); await page.waitForSelector('#app[data-mode="setup"]'); }
check('B11: Escape puts the result away (sources cleared, destinations kept)', (await page.$$('#src-list .card, #lane-src .card')).length === 0 && (await page.$$('#dst-list .card')).length === 2);
await page.waitForTimeout(400); await page.reload(); await page.waitForSelector('#app'); await page.waitForTimeout(800);
const fl = await page.$$eval('#dst-list .card .from-last', (x) => x.length);
check('B9: destinations brought back at start-up say "from last time"', fl === 2, String(fl));

// ── B5: a card is connected ──
fs.mkdirSync(path.join(V, 'CARD_B')); sh("mount -t tmpfs -o size=16m tmpfs '" + V + "/CARD_B'"); sh("head -c 300000 /dev/urandom > '" + V + "/CARD_B/b.mov'");
await page.waitForSelector('#disk-banner:not([hidden])', { timeout: 15000 }).catch(() => {});
const db = await page.evaluate(() => [document.getElementById('disk-banner').hidden, document.getElementById('db-text').textContent, document.getElementById('db-add').textContent]);
check('B5: a new card shows "CARD_B connected" with Add as Source', !db[0] && /^CARD_B connected/.test(db[1]) && db[2] === 'Add as Source', JSON.stringify(db));
await page.screenshot({ path: path.join(S, 'shots', 's4-2-new-card.png') });
await page.click('#db-add'); await page.waitForTimeout(500);
const srcs = await page.evaluate(() => state.sources.map((x) => x.path));
check('B5: one click makes it the source', srcs.length === 1 && srcs[0].endsWith('/CARD_B') && (await page.isHidden('#disk-banner')), srcs.join());
// ── B11: Cmd/Ctrl+E ejects the source ──
await page.evaluate(() => document.activeElement && document.activeElement.blur()); await page.keyboard.press('Control+e');
await page.waitForFunction(() => !document.getElementById('eject-banner').hidden && /ejected/i.test(document.getElementById('eb-text').textContent), null, { timeout: 15000 }).catch(() => {});
const eb = await page.textContent('#eb-text');
check('B11: Ctrl+E ejects the source card', /CARD_B was ejected/.test(eb), eb);

// ── B10 + B5 while copying + B11 Space ──
await fresh();
await add('src', path.join(W, 'BIG')); await add('dst', path.join(W, 'NAS'));
await page.click('#btn-start'); await page.waitForSelector('#btn-pause:not([hidden])');
await page.evaluate(() => document.activeElement && document.activeElement.blur()); await page.keyboard.press(' ');
await page.waitForFunction(() => document.getElementById('pause-text').textContent === 'Resume', null, { timeout: 5000 }).catch(() => {});
check('B11: Space pauses', (await page.textContent('#pause-text')) === 'Resume', await page.textContent('#pause-text'));
fs.mkdirSync(path.join(V, 'CARD_C')); sh("mount -t tmpfs -o size=16m tmpfs '" + V + "/CARD_C'"); sh("head -c 200000 /dev/urandom > '" + V + "/CARD_C/c.mov'");
await page.waitForFunction(() => !document.getElementById('disk-banner').hidden && /CARD_C/.test(document.getElementById('db-text').textContent), null, { timeout: 15000 }).catch(() => {});
check('B5: while copying it offers to queue the card to the same destinations', (await page.textContent('#db-add')) === 'Add to Queue with the Same Destinations');
await page.click('#db-add');
await page.waitForFunction(() => document.querySelectorAll('#queue-list li').length === 1, null, { timeout: 5000 }).catch(() => {});
await page.waitForFunction(() => /Fits/.test(document.getElementById('queue-list').textContent), null, { timeout: 15000 }).catch(() => {});
const q = await page.evaluate(() => ({ name: document.querySelector('#queue-list .q-name') && document.querySelector('#queue-list .q-name').textContent, text: document.getElementById('queue-list').textContent }));
check('B5: …and it is queued to NAS', /^CARD_C → NAS/.test(q.name || ''), q.name);
check('B10: a queued backup that fits just says "NAS: Fits"', /NAS: Fits/.test(q.text) && !/free when its turn comes/.test(q.text), q.text);
await page.screenshot({ path: path.join(S, 'shots', 's4-3-queue.png') });
await page.evaluate(() => document.activeElement && document.activeElement.blur()); await page.keyboard.press(' '); // resume
await page.waitForFunction(() => document.querySelectorAll('#session-list li').length >= 2, null, { timeout: 120000 });
await page.waitForTimeout(500);

// ── B8: one cause, many files ──
await fresh();
if (await page.isVisible('#btn-new')) { await page.click('#btn-new'); }
await page.evaluate(() => { state.sources = []; state.dests = []; saveDests(); renderSetup(); });
await add('src', path.join(W, 'A001')); await add('dst', path.join(W, 'LOCKOUT'));
await page.click('#btn-start'); await finished();
const errsShown = await page.$$eval('#res-errors > li', (x) => x.map((li) => li.querySelector('.why').textContent));
check('B8: four files with one cause are one line', errsShown.length === 1 && /— 4 files on LOCKOUT$/.test(errsShown[0]), errsShown.join(' | '));
await page.click('#res-errors details summary');
const listed = await page.$$eval('#res-errors details li', (x) => x.length);
check('B8: …and "Show files" lists them', listed === 4, String(listed));
await page.screenshot({ path: path.join(S, 'shots', 's4-4-errors.png'), fullPage: true });
fin = await page.evaluate(() => window.__fin);
check('B6: a failed backup asks for the other sound ("bad")', fin[fin.length - 1] === 'bad', fin.join());

// ── B4: History as a slate ──
await page.click('#btn-history'); await page.waitForSelector('#hist-list li .acts');
const rows = await page.$$eval('#hist-list li:not(.hist-head)', (x) => x.map((li) => [li.querySelector('.res').textContent, ...[...li.querySelectorAll('.n')].map((e) => e.textContent)]));
console.log(JSON.stringify(rows));
check('B4: History rows have columns: result, files, size, time, when', rows.length >= 4 && rows.every((r) => r.length === 5), JSON.stringify(rows[0]));
check('B4: a good backup to two destinations says "Verified ×2"', rows.some((r) => r[0] === 'Verified ×2' && r[1] === '4'), JSON.stringify(rows));
check('B4: the failed one says "Failed · 4"', rows[0][0] === 'Failed · 4', rows[0][0]);
await page.screenshot({ path: path.join(S, 'shots', 's4-5-history.png') });
await page.click('#btn-hist-copy'); await page.waitForTimeout(200);
const clip = await page.evaluate(() => navigator.clipboard.readText());
console.log(clip);
check('B4: Copy Summary copies today\'s backups as text', /^G-Copy — \d{4}-\d\d-\d\d\n/.test(clip) && /CARD_A → SSD, RAID  ·  Verified ×2  ·  4 files/.test(clip) && /need(s)? a look/.test(clip), clip.split('\n')[0]);
check('no script errors', errs.length === 0, errs.join(' | '));
await browser.close(); eng.kill();
for (const m of ['CARD_A', 'CARD_B', 'CARD_C']) { try { sh("umount '" + V + '/' + m + "' 2>/dev/null"); } catch { /* already out */ } }
fs.rmSync(path.join(W, 'BIG'), { recursive: true, force: true }); fs.rmSync(path.join(W, 'NAS'), { recursive: true, force: true });
console.log(pass + '/' + (pass + fail) + ' checks passed');
