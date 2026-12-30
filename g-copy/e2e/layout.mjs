import pw from './pw.mjs';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const S = process.argv[2], W = path.join(S, 'w-s3');
const sh = (c) => execSync(c, { stdio: 'pipe' }).toString();
try { sh("umount '" + W + "/TINY' 2>/dev/null || true"); } catch { /* not mounted */ }
fs.rmSync(W, { recursive: true, force: true });
for (const d of ['cfg', 'A001', 'B001', 'BIG', 'SSD', 'RAID', 'TINY', 'NAS1', 'NAS2']) fs.mkdirSync(path.join(W, d), { recursive: true });
fs.writeFileSync(path.join(W, 'cfg', 'settings.json'), '{"autoReport": false}');
sh("mount -t tmpfs -o size=1m tmpfs '" + W + "/TINY'");
// A001: today's card. SSD/A001 already holds yesterday's card of the same name.
for (let i = 1; i <= 3; i++) {
  sh("head -c " + (400000 + i) + " /dev/urandom > '" + W + "/A001/C000" + i + ".MP4'");
  fs.mkdirSync(path.join(W, 'SSD/A001'), { recursive: true });
  sh("head -c " + (300000 + i) + " /dev/urandom > '" + W + "/SSD/A001/C000" + i + ".MP4'");
}
const yesterday = fs.readdirSync(path.join(W, 'SSD/A001')).map((f) => fs.readFileSync(path.join(W, 'SSD/A001', f)).toString('hex').slice(0, 40)).join();
sh("head -c 3000000 /dev/urandom > '" + W + "/B001/clip.mov'"); // 3 MB: does not fit TINY (1 MB)
sh("head -c 1500000000 /dev/zero > '" + W + "/BIG/big.mov'");
const eng = spawn(path.join(S, 'bin/gcopy'), ['-no-open', '-port', '47964'], { env: { ...process.env, GCOPY_CONFIG_DIR: path.join(W, 'cfg') } });
const URL0 = await new Promise((res) => { let o = ''; eng.stdout.on('data', (d) => { o += d; const m = o.match(/Open: (\S+)/); if (m) res(m[1]); }); });
let pass = 0, fail = 0; const check = (n, ok, i = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (i ? '  — ' + i : '')); };
const browser = await pw.chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1120, height: 800 } })).newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto(URL0); await page.waitForSelector('#app');
const add = async (kind, p) => { await page.click(kind === 'src' ? '#add-src' : '#add-dst'); await page.waitForSelector('#picker[open]'); await page.fill('#path-input', p); await page.press('#path-input', 'Enter'); await page.waitForFunction((p) => document.getElementById('picker-chosen').textContent.endsWith(p.split('/').pop()), p); await page.click('#picker-choose'); };
const fresh = async () => { if (await page.isVisible('#btn-new')) { await page.click('#btn-new'); await page.waitForSelector('#app[data-mode="setup"]'); } await page.evaluate(() => { state.sources = []; state.dests = []; saveDests(); renderSetup(); }); };
const dests = () => page.$$eval('#dst-list .card', (x) => x.map((c) => [c.querySelector('.tally').dataset.tone, c.querySelector('.meta').textContent]));
const inView = (sel) => page.evaluate((sel) => { const el = document.querySelector(sel); const r = el.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight + 1; }, sel);

// ── B3: one destination is full ──
await add('src', path.join(W, 'B001')); await add('dst', path.join(W, 'TINY')); await add('dst', path.join(W, 'RAID'));
await page.click('#btn-start');
await page.waitForSelector('#app[data-mode="finished"]', { timeout: 30000 });
let ds = await dests();
check('B3: the full one says "Not enough space" (red)', ds[0][0] === 'bad' && ds[0][1] === 'Not enough space', JSON.stringify(ds[0]));
check('B3: the one with room says "Not started" (hollow), not Failed', ds[1][0] === 'idle' && ds[1][1] === 'Not started', JSON.stringify(ds[1]));
const rw = await page.evaluate(() => { const b = document.getElementById('btn-run-without'); return [b.hidden, b.textContent, b.classList.contains('primary')]; });
check('B3: "Run Without TINY" is offered, as the main button', !rw[0] && rw[1] === 'Run Without TINY' && rw[2], JSON.stringify(rw));
await page.waitForTimeout(400);
const nb = await page.evaluate(() => { const b = document.getElementById('btn-new'); return [b.className, b.disabled, getComputedStyle(b).backgroundColor]; });
check('B3: New Backup is a plain button there (not dimmed)', !nb[1] && /ghost/.test(nb[0]) && !/primary/.test(nb[0]), JSON.stringify(nb));
const sl = await page.textContent('#session-list li .q-scan');
check('B3: This session names only the full disk', /on TINY ·/.test(sl) && !/RAID/.test(sl), sl);
await page.screenshot({ path: path.join(S, 'shots', 's3-1-no-space.png') });
await page.click('#btn-run-without');
await page.waitForSelector('#app[data-mode="finished"]', { timeout: 30000 });
await page.waitForFunction(() => document.getElementById('res-title').textContent === 'Backup complete', null, { timeout: 30000 }).catch(() => {});
ds = await dests();
check('B3: it runs to RAID only and completes', (await page.textContent('#res-title')) === 'Backup complete' && ds.length === 1 && fs.existsSync(path.join(W, 'RAID/B001/clip.mov')), (await page.textContent('#res-title')) + ' ' + JSON.stringify(ds));

// ── A5: another card with the same name ──
await fresh();
await add('src', path.join(W, 'A001')); await add('dst', path.join(W, 'SSD'));
await page.click('#btn-start');
await page.waitForSelector('#app[data-mode="confirm"]', { timeout: 30000 });
await page.waitForTimeout(300);
const cf = await page.evaluate(() => ({ t: document.getElementById('cf-title').textContent, s: document.getElementById('cf-sub').textContent,
  keep: [document.getElementById('cf-keep').textContent, document.getElementById('cf-keep').classList.contains('primary'), document.getElementById('cf-keep').hidden],
  move: document.getElementById('cf-move').textContent, dest: document.querySelector('.cf-dest').textContent }));
check('A5: it stops and says this may be a different card', /different card: 3 files with the same name are already there/.test(cf.t), cf.t);
check('A5: "Copy to A001-2" is the main answer, Replace says the old ones are kept', cf.keep[0] === 'Copy to A001-2' && cf.keep[1] && !cf.keep[2] && cf.move === 'Replace (Old Files Kept)', JSON.stringify(cf));
check('A5: the destination row shows the folder and where it would go', /A001\s+→\s+.*A001-2/.test(cf.dest), cf.dest);
await page.screenshot({ path: path.join(S, 'shots', 's3-2-clash.png') });
await page.click('#cf-keep');
await page.waitForSelector('#app[data-mode="finished"]', { timeout: 30000 });
const now = fs.readdirSync(path.join(W, 'SSD/A001')).filter((f) => f.endsWith('.MP4')).map((f) => fs.readFileSync(path.join(W, 'SSD/A001', f)).toString('hex').slice(0, 40)).join();
check('A5: today\'s card is in A001-2, yesterday\'s untouched', fs.readdirSync(path.join(W, 'SSD/A001-2')).filter((f) => f.endsWith('.MP4')).length === 3 && now === yesterday && !fs.existsSync(path.join(W, 'SSD/_G-Copy_Replaced')));
check('A5: verdict is complete', (await page.textContent('#res-title')) === 'Backup complete', await page.textContent('#res-title'));
// the new folder gone, asked again, and this time Replace
fs.rmSync(path.join(W, 'SSD/A001-2'), { recursive: true });
await fresh(); await add('src', path.join(W, 'A001')); await add('dst', path.join(W, 'SSD')); await page.click('#btn-start');
await page.waitForSelector('#app[data-mode="confirm"]', { timeout: 30000 });
check('A5: asked again without that folder', (await page.textContent('#cf-keep')) === 'Copy to A001-2', await page.textContent('#cf-keep'));
await page.click('#cf-move');
await page.waitForSelector('#app[data-mode="finished"]', { timeout: 30000 });
const ex = await page.textContent('#dst-list .card .extra');
check('A5: replaced is marked, and says the old ones are kept', /3 files replaced \(same name as another card\) · old ones kept in _G-Copy_Replaced/.test(ex), ex);
const warnIco = await page.evaluate(() => { const i = document.querySelector('#dst-list .card .extra .warnc .ico'); return i && getComputedStyle(i).color; });
check('A5: …with an amber icon (text stays white)', warnIco === 'rgb(216, 162, 78)', String(warnIco));
await page.screenshot({ path: path.join(S, 'shots', 's3-3-replaced.png') });

// ── B2: controls in view ──
await fresh();
await add('src', path.join(W, 'BIG')); await add('dst', path.join(W, 'NAS1')); await add('dst', path.join(W, 'NAS2'));
await page.click('#btn-start');
await page.waitForSelector('#app[data-mode="running"]');
await page.waitForTimeout(400);
check('B2: Pause and Cancel are in view while copying (1120×800, two destinations)', await inView('#run-bar > .run-foot'));
await page.screenshot({ path: path.join(S, 'shots', 's3-4-running.png') });
await page.setViewportSize({ width: 420, height: 520 }); await page.waitForTimeout(200);
check('B2: …and at 420×520', await inView('#run-bar > .run-foot'));
await page.setViewportSize({ width: 1120, height: 800 });
await page.waitForSelector('#app[data-mode="finished"]', { timeout: 120000 });
await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(200);
check('B2: the verdict and its buttons are in view when finished', await inView('#result > .verdict'));
await page.screenshot({ path: path.join(S, 'shots', 's3-5-finished.png') });
await page.setViewportSize({ width: 420, height: 520 }); await page.waitForTimeout(200);
check('B2: …and at 420×520', await inView('#result > .verdict'));
await page.screenshot({ path: path.join(S, 'shots', 's3-6-finished-420.png') });
await page.evaluate(() => scrollTo(0, document.body.scrollHeight)); await page.waitForTimeout(200);
const order = await page.evaluate(() => { const v = document.querySelector('#result > .verdict').getBoundingClientRect(), f = document.getElementById('res-facts').getBoundingClientRect(); return v.bottom <= f.top + 1; });
check('B2: scrolled to the end, the verdict sits in its place above the figures', order);
check('no script errors', errs.length === 0, errs.join(' | '));
await browser.close(); eng.kill();
sh("umount '" + W + "/TINY'");
fs.rmSync(path.join(W, 'BIG'), { recursive: true, force: true }); fs.rmSync(path.join(W, 'NAS1'), { recursive: true, force: true }); fs.rmSync(path.join(W, 'NAS2'), { recursive: true, force: true });
console.log(pass + '/' + (pass + fail) + ' checks passed');
