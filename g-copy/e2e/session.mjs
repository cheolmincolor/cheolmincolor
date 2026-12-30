import pw from './pw.mjs';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const S = process.argv[2], W = path.join(S, 'w-ss');
const sh = (c) => execSync(c, { stdio: 'pipe' }).toString();
fs.rmSync(W, { recursive: true, force: true });
fs.mkdirSync(path.join(W, 'cfg'), { recursive: true }); fs.mkdirSync(path.join(W, 'SSD'));
for (const c of ['A001', 'B002', 'C003']) { fs.mkdirSync(path.join(W, c)); for (let i = 1; i <= 3; i++) sh("head -c 300000 /dev/urandom > '" + W + '/' + c + '/' + c + '_' + i + ".mov'"); }
fs.writeFileSync(path.join(W, 'SSD', 'B002'), 'a file where the B002 folder should go'); // B002 fails
const eng = spawn(path.join(S, 'bin/gcopy'), ['-no-open', '-port', '47963'], { env: { ...process.env, GCOPY_CONFIG_DIR: path.join(W, 'cfg') } });
const URL0 = await new Promise((res) => { let o = ''; eng.stdout.on('data', (d) => { o += d; const m = o.match(/Open: (\S+)/); if (m) res(m[1]); }); });
let pass = 0, fail = 0; const check = (n, ok, i = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (i ? '  — ' + i : '')); };
const browser = await pw.chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1120, height: 900 } });
// The desktop bridge, recording notifications.
await ctx.addInitScript(() => {
  window.__notes = [];
  window.gcopyNative = new Proxy({ platform: 'linux', getUpdate: () => Promise.resolve({ status: 'idle' }), onUpdate: () => {}, notify: (t, b) => window.__notes.push(t + ' | ' + b) }, { get: (o, k) => (k in o ? o[k] : () => Promise.resolve(null)) });
});
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto(URL0); await page.waitForSelector('#app'); await page.waitForTimeout(800);
check('no "This session" panel before anything has run', await page.isHidden('#session-panel'));

// Three queued backups in a row, the middle one fails: they run back to back,
// faster than the screen asks.
await page.evaluate(async (W) => {
  for (const c of ['A001', 'B002', 'C003']) await fetch('/api/queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sources: [W + '/' + c], destinations: [W + '/SSD'], subfolder: true }) });
}, W);
await page.waitForFunction(() => document.querySelectorAll('#session-list li').length === 3, null, { timeout: 30000 });
await page.waitForSelector('#report[open]', { timeout: 5000 }).catch(() => {});
await page.waitForTimeout(500);
const ss = await page.evaluate(() => ({ sub: document.getElementById('session-sub').textContent,
  rows: [...document.querySelectorAll('#session-list li')].map((li) => [li.querySelector('.tally').dataset.tone, li.querySelector('.q-name').textContent, li.querySelector('.q-scan').textContent]),
  report: document.getElementById('report').open && document.getElementById('rp-title').textContent, notes: window.__notes }));
console.log(JSON.stringify(ss, null, 1));
check('all three are listed, newest first', ss.rows.map((r) => r[1].split(' ')[0]).join() === 'C003,B002,A001');
check('the failed one is red and says where', ss.rows[1][0] === 'bad' && /SSD/.test(ss.rows[1][2]), ss.rows[1].join(' / '));
check('the good ones are green', ss.rows[0][0] === 'ok' && ss.rows[2][0] === 'ok');
check('summary: "3 backups finished · 1 needs a look"', ss.sub === '3 backups finished · 1 needs a look', ss.sub);
check('one notification names the one that needs a look', ss.notes.length === 1 && /3 backups finished/.test(ss.notes[0]) && /B002/.test(ss.notes[0]), ss.notes.join(' || '));
check('the report of the failed one opens by itself', ss.report === 'Copy Result — B002', String(ss.report));
await page.screenshot({ path: path.join(S, 'shots', 'ss-0-report.png') });
const bn = await page.evaluate(() => ({ t: document.getElementById('sb-text').textContent, tone: document.getElementById('sched-banner').dataset.tone, hidden: document.getElementById('sched-banner').hidden }));
check('the banner does not show green over a failure in the queue', bn.hidden || (bn.tone === 'bad' && /1 needs a look \(B002\)/.test(bn.t)), JSON.stringify(bn));
await page.click('#rp-close');
await page.screenshot({ path: path.join(S, 'shots', 'ss-1-session.png'), fullPage: true });

// Clear Finished keeps the failed one.
await page.click('#btn-clear-finished'); await page.waitForTimeout(300);
let names = await page.$$eval('#session-list li .q-name', (x) => x.map((e) => e.textContent.split(' ')[0]));
check('Clear Finished keeps only the one that needs a look', names.join() === 'B002', names.join());
check('…and hides itself', await page.isHidden('#btn-clear-finished'));
// Clear needs two clicks on a failed one.
await page.click('#session-list li .q-acts button:last-child');
const armedText = await page.textContent('#session-list li .q-acts button:last-child');
check('first Clear on a failed run asks again', armedText === 'Click Again to Clear' && (await page.$$('#session-list li')).length === 1, armedText);
await page.click('#session-list li .q-acts button:last-child'); await page.waitForTimeout(300);
check('second Clear removes it, and the panel goes', await page.isHidden('#session-panel'));
await page.waitForTimeout(3500);
check('still gone after the next refresh (kept by the engine)', await page.isHidden('#session-panel'));
await page.reload(); await page.waitForSelector('#app'); await page.waitForTimeout(800);
check('no report pops up again after a reload', !(await page.evaluate(() => document.getElementById('report').open)));

// History: every row has Report and View; Remove; Clear History with two clicks.
await page.click('#btn-history'); await page.waitForSelector('#hist-list li .acts');
let hist = await page.$$eval('#hist-list li:not(.hist-head)', (x) => x.map((li) => [li.querySelector('.what').textContent, [...li.querySelectorAll('.acts button')].map((b) => b.textContent).join('/')]));
check('History rows: Report / View / Remove on every row', hist.length === 3 && hist.every((r) => /^Report\/View( Problems)?\/Remove$/.test(r[1])), JSON.stringify(hist));
await page.screenshot({ path: path.join(S, 'shots', 'ss-2-history.png') });
await page.click('#hist-list li:nth-child(2) .acts button:nth-child(2)'); // View a run that went well
await page.waitForSelector('#app[data-mode="finished"]');
const rt = await page.textContent('#res-title').catch(() => '');
check('a run that went well opens again from History', /complete/i.test(rt), rt);
await page.click('#btn-history'); await page.waitForSelector('#hist-list li .acts');
await page.click('#hist-list li:nth-child(3) .acts button:nth-child(3)'); await page.waitForTimeout(300);
hist = await page.$$eval('#hist-list li .what', (x) => x.map((e) => e.textContent));
check('Remove takes one row out', hist.length === 2 && !hist.some((t) => t.startsWith('B002')), hist.join(' | '));
await page.click('#btn-hist-clear');
check('Clear History asks again first', (await page.textContent('#btn-hist-clear')) === 'Click Again to Clear the History' && (await page.$$('#hist-list li .acts')).length === 2);
await page.click('#btn-hist-clear'); await page.waitForTimeout(300);
check('second click empties it', (await page.textContent('#hist-list')).includes('No history yet'));
check('the backups on the disk are untouched', fs.existsSync(path.join(W, 'SSD/A001/A001_1.mov')) && fs.existsSync(path.join(W, 'SSD/C003/C003_3.mov')));
check('no script errors', errs.length === 0, errs.join(' | '));
await browser.close(); eng.kill();
console.log(pass + '/' + (pass + fail) + ' checks passed');
