// Screen checks: every script here drives the real engine and its page in a
// browser. Several run at the same time (E2E_JOBS; three to a processor core
// if not set), each in a folder of its own.
//
//   node run.mjs                 all but the desktop app's
//   node run.mjs --electron      the desktop app's too (needs a display, or xvfb-run)
//   node run.mjs field report    only these
//
// Linux only, as root (some checks mount small memory disks as cards).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = import.meta.dirname;
const out = path.resolve(process.env.E2E_OUT || path.join(here, 'out'));
const args = process.argv.slice(2);
const names = args.filter((a) => !a.startsWith('--'));
const all = fs.readdirSync(here).filter((f) => f.endsWith('.mjs') && !['run.mjs', 'pw.mjs', 'lib.mjs'].includes(f)).map((f) => f.slice(0, -4));
const todo = names.length ? names : all.filter((n) => args.includes('--electron') || !n.startsWith('electron-'));

const bin = path.join(out, 'gcopy');
fs.mkdirSync(out, { recursive: true });
execFileSync('go', ['build', '-buildvcs=false', '-o', bin, '.'], { cwd: path.dirname(here), stdio: 'inherit' });

const started = Date.now();
const LIMIT = 240000;
let bad = 0, total = 0;
const one = (name) => new Promise((done) => {
  const dir = path.join(out, name);
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
  fs.copyFileSync(bin, path.join(dir, 'bin/gcopy'));
  const p = spawn('node', [path.join(here, name + '.mjs'), dir], { detached: true });
  let log = '';
  p.stdout.on('data', (d) => { log += d; });
  p.stderr.on('data', (d) => { log += d; });
  const stop = () => { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* it has ended */ } };
  const timer = setTimeout(() => { log += '\nFAIL timed out\n'; stop(); }, LIMIT);
  p.on('exit', (code) => {
    clearTimeout(timer);
    stop(); // its engine, if a crash left it running
    const m = log.match(/(\d+)\/(\d+) checks passed/);
    const ok = m && m[1] === m[2] && code === 0 && !/^FAIL /m.test(log);
    total += m ? Number(m[1]) : 0;
    if (!ok) bad++;
    console.log((ok ? 'ok    ' : 'FAIL  ') + name.padEnd(22) + (m ? m[0] : 'did not finish') + ' · ' + Math.round((Date.now() - started) / 1000) + 's');
    if (!ok) console.log(log.split('\n').filter((l) => !l.startsWith('PASS ')).join('\n').slice(-3000));
    fs.writeFileSync(path.join(dir, 'log.txt'), log);
    done();
  });
});
const queue = [...todo], jobs = Number(process.env.E2E_JOBS) || 3 * os.availableParallelism();
await Promise.all(Array.from({ length: jobs }, async () => { while (queue.length) await one(queue.shift()); }));
console.log(bad ? bad + ' of ' + todo.length + ' failed' : 'all ' + todo.length + ' passed, ' + total + ' checks');
process.exit(bad ? 1 : 0);
