import pw from './pw.mjs';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const S = process.argv[2], W = path.join(S, 'w-rp');
const sh = (c) => execSync(c, { stdio: 'pipe' }).toString();
sh("rm -rf '" + W + "' && mkdir -p '" + W + "/cfg' '" + W + "/A001_C001/CLIPS' '" + W + "/SSD' '" + W + "/RAID' '" + W + "/RO'");
for (let i = 1; i <= 4; i++) sh("head -c " + (i * 700000) + " /dev/urandom > '" + W + "/A001_C001/CLIPS/A001C00" + i + ".mov'");
const eng = spawn(path.join(S, 'bin/gcopy'), ['-no-open', '-port', '47962'], { env: { ...process.env, GCOPY_CONFIG_DIR: path.join(W, 'cfg') } });
const URL0 = await new Promise((res) => { let o = ''; eng.stdout.on('data', (d) => { o += d; const m = o.match(/Open: (\S+)/); if (m) res(m[1]); }); });
let pass = 0, fail = 0; const check = (n, ok, i = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (i ? '  — ' + i : '')); };
const browser = await pw.chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1120, height: 820 } })).newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto(URL0); await page.waitForSelector('#app');
const add = async (kind, p) => { await page.click(kind === 'src' ? '#add-src' : '#add-dst'); await page.waitForSelector('#picker[open]'); await page.fill('#path-input', p); await page.press('#path-input', 'Enter'); await page.waitForFunction((p) => document.getElementById('picker-chosen').textContent.endsWith(p.split('/').pop()), p); await page.click('#picker-choose'); };
await add('src', path.join(W, 'A001_C001')); await add('dst', path.join(W, 'SSD')); await add('dst', path.join(W, 'RAID'));
await page.click('#btn-start');
await page.waitForSelector('#report[open]', { timeout: 60000 });
await page.waitForTimeout(300);
const br = await page.evaluate(() => ({ title: document.getElementById('rp-title').textContent, verdict: document.querySelector('.rp-verdict h4').textContent,
  facts: document.querySelector('.rp-facts')?.textContent || '', dests: [...document.querySelectorAll('.rp-brief li')].map((li) => li.querySelector('.rn').textContent + ':' + li.querySelector('.rv strong').textContent),
  secs: document.querySelectorAll('#rp-body .rp-sec, #rp-body .rp-table').length, full: !document.getElementById('rp-full').hidden, w: document.getElementById('report').getBoundingClientRect().width }));
check('brief popup: verdict and title', br.verdict === 'Backup complete' && br.title === 'Copy Result — A001_C001', br.title + ' / ' + br.verdict);
check('brief popup: one line of figures', /Files copied4/.test(br.facts) && /xxHash64/.test(br.facts), br.facts);
check('brief popup: one line per destination', JSON.stringify(br.dests) === JSON.stringify(['SSD:Verified', 'RAID:Verified']), JSON.stringify(br.dests));
check('brief popup: no file list, Full Report button, narrow', br.secs === 0 && br.full && br.w <= 600, br.secs + ' ' + br.full + ' ' + br.w);
await page.screenshot({ path: path.join(S, 'shots', 'rp-0-brief.png') });
await page.click('#rp-full');
await page.waitForSelector('.rp-table');
const rp = await page.evaluate(() => ({ title: document.getElementById('rp-title').textContent, verdict: document.querySelector('.rp-verdict h4').textContent,
  rows: [...document.querySelectorAll('.rp-sec')].map((x) => x.querySelector('h5').textContent),
  dests: [...document.querySelectorAll('.rp-sec:nth-of-type(2) .rp-rows li .rn, .rp-sec .rp-rows li .rv')].map((x) => x.textContent),
  files: [...document.querySelectorAll('.rp-table tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent)),
  gz: getComputedStyle(document.querySelector('#report .rp-mark')).display !== 'none' && document.querySelector('#report .rp-mark').textContent }));
check('Full Report shows the whole record', rp.verdict === 'Backup complete' && rp.title === 'Copy Report — A001_C001', rp.title + ' / ' + rp.verdict);
check('report has © GRAY ZONE at its top right', rp.gz === '© GRAY ZONE');
check('sections: source, destinations, files', JSON.stringify(rp.rows) === JSON.stringify(['Source', 'Destinations', 'Where every file is', 'Files read back and verified (4)']), JSON.stringify(rp.rows));
// checksums match the MHL on disk
const mhl = fs.readdirSync(path.join(W, 'SSD/A001_C001')).find((f) => f.endsWith('.mhl'));
const xml = fs.readFileSync(path.join(W, 'SSD/A001_C001', mhl), 'utf8');
const want = [...xml.matchAll(/<file>(.*?)<\/file>[\s\S]*?<xxhash64be>(.*?)<\/xxhash64be>/g)].map((m) => m[1] + ' ' + m[2]).sort();
const got = rp.files.map((f) => f[0] + ' ' + f[2]).sort();
check('every file and checksum in the report matches the MHL file', JSON.stringify(want) === JSON.stringify(got) && want.length === 4, got.join(' | '));
check('each file is listed as verified on both destinations', rp.files.every((f) => f[3] === 'SSD, RAID'), rp.files.map((f) => f[3]).join(' | '));
await page.screenshot({ path: path.join(S, 'shots', 'rp-1-report.png') });
// print / PDF
await page.evaluate(() => document.body.classList.add('printing'));
await page.emulateMedia({ media: 'print' });
const pr = await page.evaluate(() => ({ bg: getComputedStyle(document.body).backgroundColor, main: getComputedStyle(document.getElementById('app')).display, text: getComputedStyle(document.querySelector('.rp-verdict h4')).color }));
check('printing: white page, only the report, dark text', pr.bg === 'rgb(255, 255, 255)' && pr.main === 'none' && pr.text === 'rgb(26, 26, 26)', JSON.stringify(pr));
await page.pdf({ path: path.join(S, 'shots', 'rp-report.pdf'), format: 'A4' });
await page.emulateMedia({ media: 'screen' }); await page.evaluate(() => document.body.classList.remove('printing'));
check('PDF written', fs.statSync(path.join(S, 'shots', 'rp-report.pdf')).size > 10000);
// close, reopen by hand
await page.click('#rp-close'); await page.waitForTimeout(200);
await page.click('#btn-report'); await page.waitForSelector('#report[open]');
check('View Report opens it again', true);
// turn off auto, next backup does not pop up
await page.click('label:has(#rp-auto)');
await page.click('#rp-close');
await page.click('#btn-new'); await page.waitForSelector('#app[data-mode="setup"]');
await add('src', path.join(W, 'A001_C001'));
await page.click('#btn-start'); await page.waitForSelector('#app[data-mode="finished"]', { timeout: 60000 });
await page.waitForTimeout(1500);
check('with "Open this report…" off, the report does not pop up', !(await page.evaluate(() => document.getElementById('report').open)));
await page.reload(); await page.waitForSelector('#app'); await page.waitForTimeout(500);
check('…and that choice is remembered', !(await page.evaluate(() => document.getElementById('rp-auto').checked)));
check('no script errors', errs.length === 0, errs.join(' | '));
await browser.close(); eng.kill();
console.log(pass + '/' + (pass + fail) + ' checks passed');
