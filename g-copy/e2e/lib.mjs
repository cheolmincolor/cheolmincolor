// What the newer checks share: an engine with its own settings, a page with a
// recording desktop bridge, and shorthands for the setup screen.
import pw from './pw.mjs';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const sh = (c) => execSync(c, { stdio: 'pipe' }).toString();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function counter() {
  let pass = 0, fail = 0;
  const check = (n, ok, i = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (i !== '' ? '  — ' + i : '')); };
  return { check, end: () => { console.log(pass + '/' + (pass + fail) + ' checks passed'); return fail; } };
}
export function files(dir, names, bytes, at) {
  fs.mkdirSync(dir, { recursive: true });
  names.forEach((n, i) => {
    const p = path.join(dir, n);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    sh(`head -c ${bytes} /dev/urandom > '${p}'`);
    if (at) fs.utimesSync(p, at + i, at + i);
  });
}
// disk: a small memory disk, so that each is a disk of its own
export function disk(dir, mb) { fs.mkdirSync(dir, { recursive: true }); sh(`mount -t tmpfs -o size=${mb}m tmpfs '${dir}'`); }
export function undisk(dir) { try { sh(`umount -l '${dir}' 2>/dev/null`); } catch { /* not mounted */ } }

export async function open(S, port, { settings = {}, volumes, size = { width: 1120, height: 900 } } = {}) {
  const cfg = path.join(S, 'cfg');
  fs.rmSync(cfg, { recursive: true, force: true });
  fs.mkdirSync(cfg, { recursive: true });
  fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify({ autoReport: false, ...settings }));
  const eng = spawn(path.join(S, 'bin/gcopy'), ['-no-open', '-port', String(port), ...(volumes ? ['-volumes', volumes] : [])], { env: { ...process.env, GCOPY_CONFIG_DIR: cfg } });
  const url = await new Promise((res) => { let o = ''; eng.stdout.on('data', (d) => { o += d; const m = o.match(/Open: (\S+)/); if (m) res(m[1]); }); });
  const browser = await pw.chromium.launch();
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => {
    window.__notes = []; window.__sounds = [];
    window.gcopyNative = new Proxy({ platform: 'linux', getUpdate: () => Promise.resolve({ status: 'idle' }), onUpdate: () => {}, pickFolder: () => Promise.resolve(null), getLoginItem: () => Promise.resolve(false),
      notify: (t, b) => window.__notes.push(t + ' | ' + b), finished: (o) => window.__sounds.push(o) }, { get: (o, k) => (k in o ? o[k] : () => Promise.resolve(null)) });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(url);
  await page.waitForSelector('#app');
  await page.waitForTimeout(600);
  const pick = async (p) => {
    await page.waitForSelector('#picker[open]');
    await page.fill('#path-input', p);
    await page.press('#path-input', 'Enter');
    await page.waitForFunction((x) => document.getElementById('picker-chosen').textContent.endsWith(x), p);
    await page.click('#picker-choose');
  };
  // slow: let the engine work only a part of the time (1 = all of it), so
  // that a copy between memory disks lasts long enough to be looked at
  let beat = 0;
  const slow = (share) => {
    clearInterval(beat); eng.kill('SIGCONT');
    if (share < 1) beat = setInterval(() => { eng.kill('SIGCONT'); setTimeout(() => { if (beat) eng.kill('SIGSTOP'); }, 100 * share); }, 100);
    else beat = 0;
  };
  return {
    page, errs, pick, slow,
    add: async (kind, p) => { await page.click('#add-' + kind); await pick(p); },
    mode: (m, ms = 15000) => page.waitForSelector(`#app[data-mode="${m}"]`, { timeout: ms }),
    text: (sel) => page.textContent(sel),
    shot: (name, o) => page.screenshot({ path: path.join(S, 'shots', name + '.png'), ...o }),
    close: async () => { slow(1); await browser.close(); eng.kill(); },
  };
}
