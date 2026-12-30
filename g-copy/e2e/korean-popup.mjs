import pw from './pw.mjs';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const S = process.argv[2], W = path.join(S, 'w-ko');
const sh = (c) => execSync(c, { stdio: 'pipe' }).toString();
fs.rmSync(W, { recursive: true, force: true });
fs.mkdirSync(path.join(W, 'cfg'), { recursive: true }); fs.mkdirSync(path.join(W, 'SSD')); fs.writeFileSync(path.join(W, 'cfg', 'settings.json'), '{"lang":"ko"}');
for (const c of ['A001', 'B002', 'C003']) { fs.mkdirSync(path.join(W, c)); for (let i = 1; i <= 3; i++) sh("head -c 300000 /dev/urandom > '" + W + '/' + c + '/' + c + '_' + i + ".mov'"); }
fs.writeFileSync(path.join(W, 'SSD', 'B002'), 'a file where the B002 folder should go'); // B002 fails
const eng = spawn(path.join(S, 'bin/gcopy'), ['-no-open', '-port', '47971'], { env: { ...process.env, GCOPY_CONFIG_DIR: path.join(W, 'cfg') } });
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

// Three queued backups in a row, the middle one fails: they run back to back,
await page.evaluate(async (W) => {
  for (const c of ['B002']) await fetch('/api/queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sources: [W + '/' + c], destinations: [W + '/SSD'], subfolder: true }) });
}, W);
await page.waitForSelector('#report[open]', { timeout: 30000 });
await page.waitForTimeout(500);
const r = await page.evaluate(() => ({ t: document.getElementById('rp-title').textContent, b: document.getElementById('rp-body').innerText, full: document.getElementById('rp-full').textContent }));
console.log(JSON.stringify(r, null, 1));
check('Korean brief title', r.t === '카피 결과 — B002', r.t);
check('Korean destination label', /실패/.test(r.b), r.b);
check('Korean Full Report button', r.full === '전체 리포트');
check('no script errors', errs.length === 0, errs.join(' | '));
await page.screenshot({ path: path.join(S, 'shots', 'rp-ko-brief.png') });
await browser.close(); eng.kill();
console.log(pass + '/' + (pass + fail) + ' checks passed'); process.exit(fail ? 1 : 0);
