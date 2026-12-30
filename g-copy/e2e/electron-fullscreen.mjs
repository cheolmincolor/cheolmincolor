import pw from './pw.mjs';
import path from 'node:path';
import fs from 'node:fs';
const S = process.argv[2], DESK = path.resolve(import.meta.dirname, '../desktop');
const W = path.join(S, 'w-fs'); fs.rmSync(W, { recursive: true, force: true }); fs.mkdirSync(W, { recursive: true });
let pass = 0, fail = 0;
const check = (n, ok, i = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (i ? '  — ' + i : '')); };
const app = await pw._electron.launch({ executablePath: path.join(DESK, 'node_modules/.bin/electron'), args: [DESK, '--no-sandbox'],
  env: { ...process.env, GCOPY_ENGINE: path.join(S, 'bin/gcopy'), GCOPY_CONFIG_DIR: path.join(W, 'cfg'), HOME: W, XDG_CONFIG_HOME: path.join(W, 'xdg'), GCOPY_UPDATE_FEED: 'http://127.0.0.1:9/none' } });
let main;
for (let i = 0; i < 100 && !main; i++) { main = app.windows().find((w) => w.url().startsWith('http://127.0.0.1')); if (!main) await new Promise((r) => setTimeout(r, 200)); }
await main.waitForSelector('#app');
const st = () => main.evaluate(() => ({ mac: document.documentElement.classList.contains('mac-chrome'), fs: document.documentElement.hasAttribute('data-fullscreen'), logo: document.querySelector('.brand .logo').getBoundingClientRect().left, title: document.title }));
let s = await st();
check('Linux: no Mac chrome, not full screen', !s.mac && !s.fs, JSON.stringify(s));
const titleBar = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return w.getTitle(); });
check('window title is kept (for the Window menu)', /G-Copy/.test(titleBar), titleBar);
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(true));
await main.waitForFunction(() => document.documentElement.hasAttribute('data-fullscreen'), null, { timeout: 8000 }).catch(() => {});
s = await st(); check('entering full screen reaches the page', s.fs, JSON.stringify(s));
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(false));
await main.waitForFunction(() => !document.documentElement.hasAttribute('data-fullscreen'), null, { timeout: 8000 }).catch(() => {});
s = await st(); check('leaving full screen reaches the page', !s.fs, JSON.stringify(s));
await main.reload(); await main.waitForSelector('#app'); await new Promise((r) => setTimeout(r, 500));
s = await st(); check('after a reload the state is sent again (not full screen)', !s.fs, JSON.stringify(s));
await app.close();
console.log(pass + '/' + (pass + fail) + ' checks passed');
