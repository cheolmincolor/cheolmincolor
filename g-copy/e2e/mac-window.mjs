// Mac window chrome check in Chromium, with the desktop bridge stubbed as a Mac.
import pw from './pw.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const S = process.argv[2], SHOTS = path.join(S, 'shots'), W = path.join(S, 'w-chrome');
fs.rmSync(W, { recursive: true, force: true }); fs.mkdirSync(path.join(W, 'cfg'), { recursive: true });
const port = 47911;
const eng = spawn(path.join(S, 'bin/gcopy'), ['-no-open', '-port', String(port)], { env: { ...process.env, GCOPY_CONFIG_DIR: path.join(W, 'cfg') } });
const URL0 = await new Promise((res) => { let out = ''; eng.stdout.on('data', (d) => { out += d; const m = out.match(/Open: (\S+)/); if (m) res(m[1]); }); });
let pass = 0, fail = 0;
const check = (name, ok, info = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  — ' + info : '')); };
const { chromium } = pw; const browser = await chromium.launch();
const stub = (platform) => `(() => {
  const noop = () => {};
  const base = { platform: ${JSON.stringify(platform)},
    onFullScreen: (fn) => { window.__fs = fn; }, onUpdate: (fn) => { window.__upd = fn; }, onCheckRequest: noop,
    getUpdate: async () => ({ status: 'idle', current: '0.8.8' }), checkUpdate: async () => ({ status: 'idle' }),
    getLoginItem: async () => false, setLoginItem: async () => false, pickFolder: async () => null, pathForFile: () => '' };
  window.gcopyNative = new Proxy(base, { get: (t, k) => (k in t ? t[k] : noop) });
})()`;
const open = async (w, h, platform = 'darwin') => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  await ctx.addInitScript(stub(platform));
  const page = await ctx.newPage();
  await page.goto(URL0); await page.waitForSelector('#app');
  await page.waitForTimeout(500);
  return page;
};
const measure = (page) => page.evaluate(() => {
  const r = (s) => { const e = document.querySelector(s); if (!e || e.hidden || !e.offsetParent) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left * 10) / 10, r: Math.round(b.right * 10) / 10, t: b.top, b: b.bottom }; };
  const region = (s) => { const e = document.querySelector(s); return e && getComputedStyle(e).getPropertyValue('-webkit-app-region') || getComputedStyle(e).webkitAppRegion || getComputedStyle(e).appRegion; };
  return { mac: document.documentElement.classList.contains('mac-chrome'), fs: document.documentElement.hasAttribute('data-fullscreen'),
    logo: r('.brand .logo'), h1: r('.brand h1'), pill: r('#update-pill'), mark: r('.gz-mark'), sched: r('#btn-schedules'), hist: r('#btn-history'),
    top: r('.top'), docW: document.documentElement.scrollWidth,
    rTop: region('.top'), rBtn: region('#btn-history'), rPill: region('#update-pill'), rDlg: region('#history') };
});
const noOverlap = (m) => { const xs = [m.h1, m.pill, m.mark, m.sched, m.hist].filter(Boolean); for (let i = 1; i < xs.length; i++) if (xs[i].l < xs[i - 1].r) return false; return true; };
const showPill = (page) => page.evaluate(() => { const p = document.getElementById('update-pill'); p.hidden = false; });

// 1. normal Mac window, default size
let page = await open(1120, 800);
await showPill(page);
let m = await measure(page);
check('Mac: page knows it is a Mac window without a title bar', m.mac && !m.fs);
check('Mac 1120: top bar at the very top of the window', m.top.t === 0, JSON.stringify(m.top));
check('Mac 1120: app icon starts 78 from the left edge (room for the traffic lights)', m.logo.l === 78, 'logo left ' + m.logo.l);
check('Mac: the top bar drags the window; buttons do not', m.rTop === 'drag' && m.rBtn === 'no-drag' && m.rPill === 'no-drag', [m.rTop, m.rBtn, m.rPill].join(' / '));
check('Mac 1120: name, update mark, © GRAY ZONE, buttons in a row without overlap', noOverlap(m), JSON.stringify([m.h1, m.pill, m.mark, m.hist]));
await page.screenshot({ path: path.join(SHOTS, 'mac-1120.png'), clip: { x: 0, y: 0, width: 1120, height: 120 } });
// full screen
await page.evaluate(() => window.__fs(true)); await page.waitForTimeout(150);
m = await measure(page);
check('Mac full screen: icon back at the normal edge (28 at this width)', m.fs && m.logo.l === 28, 'logo left ' + m.logo.l);
await page.screenshot({ path: path.join(SHOTS, 'mac-1120-fullscreen.png'), clip: { x: 0, y: 0, width: 1120, height: 120 } });
await page.evaluate(() => window.__fs(false)); await page.waitForTimeout(150);
m = await measure(page);
check('leaving full screen: back to 78', !m.fs && m.logo.l === 78, 'logo left ' + m.logo.l);
// a dialog over the bar must stay clickable
await page.click('#btn-history'); await page.waitForSelector('#history[open]');
m = await measure(page);
check('Mac: an open dialog is not a drag area', m.rDlg === 'no-drag', m.rDlg);
await page.keyboard.press('Escape');
// wide window: centred layout already further than 78
await page.setViewportSize({ width: 1600, height: 900 }); await page.waitForTimeout(150);
m = await measure(page);
check('Mac 1600: centred layout keeps its own edge (> 78)', m.logo.l === 268, 'logo left ' + m.logo.l);
await page.context().close();

// 2. smallest window
page = await open(420, 520);
await showPill(page);
m = await measure(page);
check('Mac 420: icon at 78, nothing overlaps, no sideways scroll', m.logo.l === 78 && noOverlap(m) && m.docW <= 420 && m.hist.r <= 420, JSON.stringify({ logo: m.logo.l, h1: m.h1, pill: m.pill, mark: m.mark, hist: m.hist, docW: m.docW }));
await page.screenshot({ path: path.join(SHOTS, 'mac-420.png'), clip: { x: 0, y: 0, width: 420, height: 120 } });
await page.evaluate(() => window.__fs(true)); await page.waitForTimeout(150);
m = await measure(page);
check('Mac 420 full screen: icon at 16', m.logo.l === 16 && noOverlap(m), 'logo left ' + m.logo.l);
await page.context().close();

// 3. not a Mac: unchanged
page = await open(1120, 800, 'win32');
m = await measure(page);
check('Windows: no Mac chrome, icon at the normal 28, no drag area', !m.mac && m.logo.l === 28 && m.rTop !== 'drag', 'logo ' + m.logo.l + ' region ' + m.rTop);
await page.context().close();
// plain browser
const ctx = await browser.newContext({ viewport: { width: 1120, height: 800 } }); page = await ctx.newPage();
await page.goto(URL0); await page.waitForSelector('#app');
m = await measure(page);
check('plain browser: unchanged', !m.mac && m.logo.l === 28, 'logo ' + m.logo.l);
await browser.close(); eng.kill();
console.log(`${pass}/${pass + fail} checks passed`);
