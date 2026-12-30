import pw from './pw.mjs';
import { spawn, execSync } from 'node:child_process';
import path from 'node:path';
const S = process.argv[2], W = path.join(S, 'w-s1'), V = path.join(S, 'vols1');
const sh = (c) => execSync(c, { stdio: 'pipe' }).toString();
try { sh("umount '" + V + "/CARD_A' 2>/dev/null; umount '" + V + "/EMPTY' 2>/dev/null"); } catch {}
sh("rm -rf '" + W + "' '" + V + "' && mkdir -p '" + W + "/cfg' '" + W + "/SSD' '" + W + "/RAID' '" + V + "/CARD_A' '" + V + "/EMPTY'");
sh("mount -t tmpfs -o size=64m tmpfs '" + V + "/CARD_A' && mount -t tmpfs -o size=8m tmpfs '" + V + "/EMPTY'");
for (let i = 1; i <= 3; i++) sh("head -c 2000000 /dev/urandom > '" + V + "/CARD_A/c" + i + ".mov'");
(await import('node:fs')).mkdirSync(path.join(W, 'cfg'), { recursive: true }); (await import('node:fs')).writeFileSync(path.join(W, 'cfg', 'settings.json'), '{"autoReport": false}'); // the copy report has its own test
const eng = spawn(path.join(S, 'bin/gcopy'), ['-no-open', '-port', '47961', '-volumes', V], { env: { ...process.env, GCOPY_CONFIG_DIR: path.join(W, 'cfg') } });
const URL0 = await new Promise((res) => { let o = ''; eng.stdout.on('data', (d) => { o += d; const m = o.match(/Open: (\S+)/); if (m) res(m[1]); }); });
let pass = 0, fail = 0; const check = (n, ok, i = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (i ? '  — ' + i : '')); };
const browser = await pw.chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1120, height: 900 } })).newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto(URL0); await page.waitForSelector('#app');
const add = async (kind, p) => { await page.click(kind === 'src' ? '#add-src' : '#add-dst'); await page.waitForSelector('#picker[open]'); await page.fill('#path-input', p); await page.press('#path-input', 'Enter'); await page.waitForFunction((p) => document.getElementById('picker-chosen').textContent.endsWith(p.split('/').pop()), p); await page.click('#picker-choose'); };
const fin = () => page.waitForSelector('#app[data-mode="finished"]', { timeout: 60000 }).then(() => page.waitForTimeout(400));
const res = () => page.evaluate(() => ({ tone: document.getElementById('result').dataset.tone, title: document.getElementById('res-title').textContent, sub: document.getElementById('res-sub').textContent, va: !document.getElementById('btn-verify-again').hidden, rows: [...document.querySelectorAll('#dst-list .card')].map((c) => c.querySelector('.meta').textContent + ' / ' + c.querySelector('.tally').dataset.tone + ' / ' + c.querySelector('.extra').innerText.split('\n')[0]), doc: document.title }));
const newBackup = async () => { await page.click('#btn-new'); await page.waitForSelector('#app[data-mode="setup"]'); };
const banner = () => page.evaluate(() => { const b = document.getElementById('eject-banner'); return b.hidden ? '' : b.dataset.tone + ': ' + document.getElementById('eb-text').textContent; });

// A3 — an empty card
await add('src', path.join(V, 'EMPTY')); await add('dst', path.join(W, 'SSD'));
await page.click('#btn-start'); await fin();
let r = await res();
check('A3: empty source is not a success — amber "Nothing found in the source"', r.tone === 'warn' && r.title === 'Nothing found in the source' && /EMPTY has no files/.test(r.sub) && /Nothing copied \/ warn/.test(r.rows[0]) && r.doc.startsWith('Nothing found'), JSON.stringify(r));
await page.screenshot({ path: path.join(S, 'shots', 's1-empty.png') });
// A2 — ejecting the empty card: refused once, then ejected on the second press
await page.click('#src-list .card .iconbtn.eject');
await page.waitForFunction(() => !document.getElementById('eject-banner').hidden && /not fully backed up/.test(document.getElementById('eb-text').textContent));
let b = await banner();
check('A2: first Eject of a card whose last backup found nothing is refused with the reason', /^bad: EMPTY is not fully backed up: its last backup found no files on it\. Press Eject again/.test(b), b);
check('A2: …and the card is still mounted', sh("mountpoint -q '" + V + "/EMPTY' && echo yes || echo no").trim() === 'yes');
await page.screenshot({ path: path.join(S, 'shots', 's1-eject-refused.png') });
await page.click('#src-list .card .iconbtn.eject');
await page.waitForFunction(() => /was ejected/.test(document.getElementById('eb-text').textContent));
b = await banner();
check('A2: second press ejects it, and says the backup is not complete', /^warn: EMPTY was ejected\. Its last backup is not complete/.test(b) && sh("mountpoint -q '" + V + "/EMPTY' && echo yes || echo no").trim() === 'no', b);
await newBackup();
// first real backup of CARD_A, then ejecting it says it is safe — do that after A4
await add('src', path.join(V, 'CARD_A'));
await page.click('#btn-start'); await fin();
r = await res();
check('normal backup: green "Backup complete", rows Verified', r.tone === 'ok' && r.title === 'Backup complete' && r.rows.every((x) => /Verified \/ ok/.test(x)), JSON.stringify(r));
// A4 — the same card again: only compared by size and date
await page.click('#btn-retry').catch(() => {});
await newBackup().catch(() => {});
await add('src', path.join(V, 'CARD_A'));
await page.click('#btn-start'); await fin();
r = await res();
check('A4: run again — "Already up to date" with a hollow dot, rows "Up to date" (not "Verified"), Verify Again offered', r.tone === 'idle' && r.title === 'Already up to date' && /not read again/.test(r.sub) && r.va && r.rows.every((x) => /Up to date \/ idle \/ Up to date · size and date match, not read again/.test(x)), JSON.stringify(r));
const badge = await page.evaluate(() => { const s = getComputedStyle(document.getElementById('res-badge')); return [s.backgroundColor, s.borderTopColor, s.borderTopWidth].join(' '); });
check('A4: the verdict mark is a hollow grey ring', /rgba\(0, 0, 0, 0\) rgb\(138, 138, 138\) 1(\.5)?px/ .test(badge), badge);
await page.screenshot({ path: path.join(S, 'shots', 's1-uptodate.png') });
await page.click('#btn-verify-again'); await fin();
r = await res();
check('A4: Verify Again reads every copy back — "Verification complete", rows Verified', r.tone === 'ok' && r.title === 'Verification complete' && r.rows.every((x) => /Verified \/ ok/.test(x)), JSON.stringify(r));
// A2 — a verified card ejects with a reassuring line
await page.click('#src-list .card .iconbtn.eject');
await page.waitForFunction(() => /was ejected/.test(document.getElementById('eb-text').textContent));
b = await banner();
check('A2: a verified card ejects at once and says so', /^ok: CARD_A was ejected\. All 3 files are on 1 destination, verified\. You can unplug it now\./.test(b), b);
await newBackup();
// A6 — verification off needs two clicks; and is back on after a reload
sh("mount -t tmpfs -o size=64m tmpfs '" + V + "/CARD_A' && head -c 1000000 /dev/urandom > '" + V + "/CARD_A/d1.mov'");
await page.waitForTimeout(5500);
await add('src', path.join(V, 'CARD_A'));
await page.click('label:has(#opt-verify)').catch(async () => { await page.click('#opt-verify', { force: true }); });
let st = await page.evaluate(() => ({ v: document.getElementById('opt-verify').checked, btn: document.getElementById('btn-start').textContent }));
check('A6: with verification off the button says "Start Without Verify"', !st.v && st.btn === 'Start Without Verify', JSON.stringify(st));
await page.click('#btn-start'); await page.waitForTimeout(300);
st = await page.evaluate(() => ({ mode: document.getElementById('app').dataset.mode, btn: document.getElementById('btn-start').textContent }));
check('A6: first click only asks — nothing starts', st.mode === 'setup' && st.btn === 'Click Again to Copy Without Verifying', JSON.stringify(st));
await page.screenshot({ path: path.join(S, 'shots', 's1-noverify-armed.png') });
await page.waitForTimeout(3300);
st = await page.evaluate(() => document.getElementById('btn-start').textContent);
check('A6: after 3 seconds the button goes back', st === 'Start Without Verify', st);
await page.click('#btn-start'); await page.click('#btn-start'); await page.waitForSelector('#app[data-mode="confirm"]'); check('another CARD_A with other file names: asks', (await page.textContent('#cf-move')) === 'Use the Same Folder'); await page.click('#cf-move'); await fin();
r = await res();
check('A6: two clicks copy without verifying', r.title === 'Copied, not verified', r.title);
await page.reload(); await page.waitForSelector('#app');
await page.waitForTimeout(600);
st = await page.evaluate(() => ({ v: document.getElementById('opt-verify').checked, btn: document.getElementById('btn-start').textContent }));
check('A6: after reopening, verification is on again', st.v && !/Without/.test(st.btn), JSON.stringify(st));
check('no script errors', errs.length === 0, errs.join(' | '));
await browser.close(); eng.kill();
try { sh("umount '" + V + "/CARD_A' 2>/dev/null"); } catch {}
console.log(pass + '/' + (pass + fail) + ' checks passed');
