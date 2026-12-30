import pw from './pw.mjs';
import path from 'node:path';
import fs from 'node:fs';
const S = process.argv[2], DESK = path.resolve(import.meta.dirname, '../desktop');
const W = path.join(S, 'w-snd'); fs.rmSync(W, { recursive: true, force: true }); fs.mkdirSync(W, { recursive: true });
let pass = 0, fail = 0;
const check = (n, ok, i = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (i ? '  — ' + i : '')); };
const app = await pw._electron.launch({ executablePath: path.join(DESK, 'node_modules/.bin/electron'), args: [DESK, '--no-sandbox'],
  env: { ...process.env, GCOPY_ENGINE: path.join(S, 'bin/gcopy'), GCOPY_CONFIG_DIR: path.join(W, 'cfg'), HOME: W, XDG_CONFIG_HOME: path.join(W, 'xdg'), GCOPY_UPDATE_FEED: 'http://127.0.0.1:9/none' } });
let main;
for (let i = 0; i < 100 && !main; i++) { main = app.windows().find((w) => w.url().startsWith('http://127.0.0.1')); if (!main) await new Promise((r) => setTimeout(r, 200)); }
await main.waitForSelector('#app');
const menu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((m) => [m.label, (m.submenu ? m.submenu.items : []).map((x) => x.label + (x.type === 'checkbox' ? '=' + x.checked : ''))]));
const backup = menu.find((m) => m[0] === 'Backup');
check('menu: Backup > Sound When Finished, on by default', !!backup && backup[1].includes('Sound When Finished=true'), JSON.stringify(menu.map((m) => m[0])));
check('the page has the bridge for it', await main.evaluate(() => typeof window.gcopyNative.finished === 'function'));
await main.evaluate(() => window.gcopyNative.finished('bad'));
await new Promise((r) => setTimeout(r, 300));
check('a finish signal does not break the app', app.windows().length >= 1 && (await main.evaluate(() => !!document.getElementById('app'))));
await app.evaluate(({ Menu }) => { const it = Menu.getApplicationMenu().items.find((m) => m.label === 'Backup').submenu.items[0]; it.click(); });
await new Promise((r) => setTimeout(r, 300));
const ud = await app.evaluate(({ app }) => app.getPath('userData'));
const prefs = JSON.parse(fs.readFileSync(path.join(ud, 'desktop-prefs.json'), 'utf8'));
check('turning it off is saved', prefs.sound === false, JSON.stringify(prefs));
await app.close();
console.log(pass + '/' + (pass + fail) + ' checks passed');
