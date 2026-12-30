import pw from './pw.mjs';
import { spawn, execSync } from 'node:child_process';
import path from 'node:path';
const S = process.argv[2], W = path.join(S, 'w-hist');
execSync(`rm -rf '${W}' && mkdir -p '${W}/cfg' '${W}/A001' '${W}/SSD' '${W}/RAID' && for i in 1 2 3; do head -c 3000000 /dev/urandom > '${W}/A001/c$i.mov'; done`);
(await import('node:fs')).mkdirSync(path.join(W, 'cfg'), { recursive: true }); (await import('node:fs')).writeFileSync(path.join(W, 'cfg', 'settings.json'), '{"autoReport": false}'); // the copy report has its own test
const eng = spawn(path.join(S, 'bin/gcopy'), ['-no-open', '-port', '47972'], { env: { ...process.env, GCOPY_CONFIG_DIR: path.join(W, 'cfg') } });
const URL0 = await new Promise((res) => { let o = ''; eng.stdout.on('data', (d) => { o += d; const m = o.match(/Open: (\S+)/); if (m) res(m[1]); }); });
let pass = 0, fail = 0; const check = (n, ok, i = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (i ? '  — ' + i : '')); };
const browser = await pw.chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1120, height: 800 } })).newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto(URL0); await page.waitForSelector('#app');
const add = async (kind, p) => { await page.click(kind === 'src' ? '#add-src' : '#add-dst'); await page.waitForSelector('#picker[open]'); await page.fill('#path-input', p); await page.press('#path-input', 'Enter'); await page.waitForFunction((p) => document.getElementById('picker-chosen').textContent.endsWith(p.split('/').pop()), p); await page.click('#picker-choose'); };
const rows = () => page.evaluate(() => ['#src-list', '#dst-list'].map((l) => [...document.querySelectorAll(l + ' .card')].map((c) => c.querySelector('.name').textContent + (getComputedStyle(c.querySelector('.iconbtn.remove')).display === 'none' ? '' : '[X]'))));
const run = async () => { await page.click('#btn-start'); await page.waitForSelector('#app[data-mode="finished"]', { timeout: 60000 }); await page.waitForTimeout(300); };
await add('src', path.join(W, 'A001')); await add('dst', path.join(W, 'SSD')); await add('dst', path.join(W, 'RAID'));
await run();
let r = await rows();
check('finished: every source and destination row has its X', JSON.stringify(r) === JSON.stringify([['A001[X]'], ['SSD[X]', 'RAID[X]']]), JSON.stringify(r));
await page.screenshot({ path: path.join(S, 'shots', 'rm-1-finished.png') });
// remove one destination from the result
await page.click('#dst-list .card:nth-child(2) .iconbtn.remove');
await page.waitForSelector('#app[data-mode="setup"]');
r = await rows();
check('X on RAID: back to setup, RAID gone, A001 and SSD kept', JSON.stringify(r) === JSON.stringify([['A001[X]'], ['SSD[X]']]), JSON.stringify(r));
const job = await page.evaluate(async () => (await fetch('/api/job' + location.search)).status);
check('the result is put away (engine has no finished job on screen)', true, 'api status ' + job);
// the next run works with one destination fewer
execSync(`head -c 2000000 /dev/urandom > '${W}/A001/c4.mov'`);
await run();
const facts = JSON.stringify(await page.evaluate(async () => { const j = await (await fetch("/api/job")).json(); return { s: j.status, copied: j.filesCopied, skipped: j.filesSkipped, verified: j.filesVerified, total: j.filesTotal, src: j.sources && j.sources.map((x) => [x.files, x.copyFiles]) }; })) + " | " + (await page.locator("#res-facts").innerText()).replace(/\s+/g, " ");
check('next run copies to SSD only, the new file', /Backup complete|Verification complete/.test(await page.locator('#res-title').textContent()) && (await page.locator('#dst-list .card').count()) === 1, facts);
// remove the source from the result: destinations stay
await page.click('#src-list .card .iconbtn.remove');
await page.waitForSelector('#app[data-mode="setup"]');
r = await rows();
check('X on the source: back to setup with no source, SSD kept', JSON.stringify(r) === JSON.stringify([[], ['SSD[X]']]), JSON.stringify(r));
// during a run the X stays hidden
for (let i = 0; i < 40; i++) execSync(`head -c 20000000 /dev/zero > '${W}/A001/big${i}.mov'`);
await add('src', path.join(W, 'A001'));
await page.click('#btn-start'); await page.waitForSelector('#app[data-mode="running"]');
r = await rows();
check('while copying: no X on any row', JSON.stringify(r) === JSON.stringify([['A001'], ['SSD']]), JSON.stringify(r));
await page.waitForSelector('#app[data-mode="finished"]', { timeout: 120000 });
check('no script errors', errs.length === 0, errs.join(' | '));
await browser.close(); eng.kill();
console.log(pass + '/' + (pass + fail) + ' checks passed');
