'use strict';

// Everything G-Download does with yt-dlp. Plain Node (no Electron), so it can
// be tested on its own.
//
// Tools: yt-dlp downloads, ffmpeg joins the picture and the sound (needed
// above 720p, where YouTube keeps them apart), and a JavaScript runtime
// answers YouTube's challenges. The runtime is this app itself: Electron
// runs as plain Node when ELECTRON_RUN_AS_NODE=1 is set.

const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// ── pure helpers (tested) ────────────────────────────────────────────────

// listHeights: the picture heights a video offers, highest first.
function listHeights(info) {
  const set = new Set();
  for (const f of (info && info.formats) || []) {
    if (f && f.height && f.vcodec && f.vcodec !== 'none') set.add(f.height);
  }
  return [...set].sort((a, b) => b - a);
}

// buildFormat: the yt-dlp format choice for a height (null = best).
// With ffmpeg: best picture and best sound, joined. Without: only files
// that already hold both (YouTube offers those up to 360p or 720p).
function buildFormat(height, hasFfmpeg) {
  const limit = height ? `[height<=${height}]` : '';
  if (hasFfmpeg) return `bestvideo${limit}+bestaudio/best${limit}`;
  return `best${limit}[acodec!=none][vcodec!=none]/best${limit}`;
}

// buildSort: of the formats allowed, take the tallest picture, and at that
// height H.264 and AAC first. YouTube offers H.264 up to 1080p: those are
// only repacked into .mov. Above that only VP9/AV1 exist, which G-Download
// turns into H.264 (QuickTime on most Macs shows no picture for AV1).
function buildSort(height) {
  return (height ? `res:${height}` : 'res') + ',vcodec:h264,acodec:aac';
}

// ── making the .mov (H.264 + AAC, what QuickTime and editing apps open) ──

// mediaInfo: codecs, size and length, read from "ffmpeg -i" output.
function mediaInfo(text) {
  const s = String(text);
  const v = s.match(/Stream #\d+:\d+[^:]*: Video: (\w+)[^\n]*?, (\d{2,5})x(\d{2,5})/);
  const a = s.match(/Stream #\d+:\d+[^:]*: Audio: (\w+)/);
  const d = s.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  return {
    video: v ? v[1] : '',
    width: v ? Number(v[2]) : 0,
    height: v ? Number(v[3]) : 0,
    audio: a ? a[1] : '',
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
  };
}

// videoBitrate: for hardware encoding, generous enough to keep the detail.
function videoBitrate(height) {
  if (height >= 2160) return '60M';
  if (height >= 1440) return '30M';
  if (height >= 1080) return '16M';
  if (height >= 720) return '10M';
  return '5M';
}

// movArgs: the ffmpeg arguments that turn src into an H.264 + AAC .mov.
// H.264 and AAC are copied as they are; anything else is converted.
function movArgs(src, dst, info, encoder) {
  const args = ['-hide_banner', '-nostdin', '-y', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-dn', '-sn'];
  if (info.video === 'h264') args.push('-c:v', 'copy');
  else if (encoder === 'h264_videotoolbox') args.push('-c:v', 'h264_videotoolbox', '-b:v', videoBitrate(info.height), '-profile:v', 'high', '-pix_fmt', 'yuv420p');
  else args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p');
  if (info.audio === 'aac') args.push('-c:a', 'copy');
  else args.push('-c:a', 'aac', '-b:a', '320k');
  args.push('-tag:v', 'avc1', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-f', 'mov', dst);
  return args;
}

// movName: the final name for a downloaded file ("….gdownload.mkv" → "….mov"),
// not taking the place of a file already there.
function movName(file, exists = fs.existsSync) {
  const tmp = /\.gdownload\.[^./\\]+$/;
  const base = tmp.test(file) ? file.replace(tmp, '') : file.replace(/\.[^./\\]+$/, '');
  let out = base + '.mov', n = 2;
  while (exists(out)) out = `${base} ${n++}.mov`;
  return out;
}

// partName: what the .mov is called while it is being made. Only a finished
// one gets the final name, so a cut-off video never looks like a saved one.
function partName(dst) { return dst.replace(/\.mov$/, '.gdownload-making.mov'); }

// The line yt-dlp prints for each progress step (see --progress-template).
const MARK = 'GDOWNLOAD:';
const PROGRESS_TEMPLATE = 'download:' + MARK + '{"d":%(progress.downloaded_bytes)j,"t":%(progress.total_bytes)j,"e":%(progress.total_bytes_estimate)j,"s":%(progress.speed)j,"st":%(progress.status)j,"f":%(info.format_id)j,"v":%(info.vcodec)j,"tmp":%(progress.tmpfilename)j,"file":%(progress.filename)j}';
const FILE_MARK = 'GDOWNLOADFILE:';
const FORMAT_MARK = 'GDOWNLOADFORMAT:';

// parseLine turns one line of yt-dlp output into an event, or null.
function parseLine(line) {
  line = String(line).trim();
  if (line.startsWith(MARK)) {
    try {
      const p = JSON.parse(line.slice(MARK.length));
      const total = num(p.t) || num(p.e);
      return {
        type: 'progress',
        format: p.f == null ? '' : String(p.f),
        audio: p.v === 'none',
        done: num(p.d),
        total,
        fraction: total ? Math.min(1, num(p.d) / total) : 0,
        speed: num(p.s),
        finished: p.st === 'finished',
        tmp: typeof p.tmp === 'string' ? p.tmp : '',
        file: typeof p.file === 'string' ? p.file : '',
      };
    } catch { return null; }
  }
  if (line.startsWith(FILE_MARK)) return { type: 'file', path: line.slice(FILE_MARK.length) };
  if (line.startsWith(FORMAT_MARK)) {
    const ids = line.slice(FORMAT_MARK.length).split('+').filter(Boolean);
    return { type: 'format', streams: Math.max(1, ids.length) };
  }
  if (/^\[Merger\]/.test(line)) return { type: 'stage', stage: 'merging' };
  if (/^\[(FixupM3u8|FixupM4a|VideoConvertor|FFmpeg)/.test(line)) return { type: 'stage', stage: 'finishing' };
  return null;
}

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

// Overall progress across the streams of one download (picture, then sound).
class Progress {
  constructor(streams) { this.streams = Math.max(1, streams || 1); this.order = []; this.last = 0; }
  update(ev) {
    let i = this.order.indexOf(ev.format);
    if (i < 0) { this.order.push(ev.format); i = this.order.length - 1; }
    const f = Math.min(this.streams, i + ev.fraction) / this.streams;
    this.last = Math.max(this.last, Math.min(1, f)); // never goes back
    return { fraction: this.last, stream: Math.min(i + 1, this.streams), streams: this.streams };
  }
}

// errorText: one short line for the person, from yt-dlp's error output.
function errorText(stderr) {
  const s = String(stderr || '');
  if (/Sign in to confirm you.re not a bot/i.test(s)) return 'YouTube가 이 연결을 막았습니다. 잠시 뒤에 다시 해 보세요.';
  if (/Private video/i.test(s)) return '비공개 영상이라 받을 수 없습니다.';
  if (/confirm your age/i.test(s)) return '연령 제한 영상이라 받을 수 없습니다.';
  if (/members-only|Join this channel/i.test(s)) return '채널 멤버 전용 영상이라 받을 수 없습니다.';
  if (/Video unavailable|This video is unavailable|has been removed/i.test(s)) return '없거나 내려간 영상입니다.';
  if (/is not a valid URL|Unsupported URL/i.test(s)) return '영상 주소가 아닙니다. 주소를 확인하세요.';
  if (/Requested format is not available/i.test(s)) return '고른 화질을 받을 수 없습니다. 다른 화질을 고르세요.';
  if (/No space left on device/i.test(s)) return '저장할 디스크에 공간이 모자랍니다.';
  if (/Permission denied|Operation not permitted/i.test(s)) return '저장 폴더에 쓸 권한이 없습니다. 다른 폴더를 고르세요.';
  if (/HTTP Error 403/i.test(s)) return 'YouTube가 다운로드를 거절했습니다. 잠시 뒤에 다시 해 보세요.';
  if (/Unable to download|timed out|getaddrinfo|Connection|Network is unreachable/i.test(s)) return '인터넷 연결을 확인하세요. YouTube에 연결하지 못했습니다.';
  return '영상을 받지 못했습니다. 주소를 확인하고 다시 해 보세요.';
}

// isVideoUrl: a quick check before asking yt-dlp (it decides for real).
function isVideoUrl(text) {
  try {
    const u = new URL(String(text).trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch { return false; }
}

// folderProblem: why videos cannot be saved in a folder, or '' if they can.
function folderProblem(folder) {
  if (!folder) return '저장 폴더가 정해지지 않았습니다. ‘바꾸기’를 눌러 고르세요.';
  try {
    if (!fs.statSync(folder).isDirectory()) return '저장 폴더가 폴더가 아닙니다. ‘바꾸기’를 눌러 다시 고르세요.';
  } catch {
    return '저장 폴더가 없습니다. 외장 디스크가 빠졌다면 다시 연결하거나 ‘바꾸기’를 눌러 다른 폴더를 고르세요.';
  }
  try { fs.accessSync(folder, fs.constants.W_OK); } catch {
    return '저장 폴더에 쓸 권한이 없습니다. ‘바꾸기’를 눌러 다른 폴더를 고르세요.';
  }
  return '';
}

// ── tools ────────────────────────────────────────────────────────────────

// findTools: where yt-dlp and ffmpeg are. The app carries its own copies
// in <resources>/tools; GDOWNLOAD_TOOLS points elsewhere (tests); otherwise
// the system's (development).
function findTools({ toolsDir, nodePath, env = process.env } = {}) {
  const dir = env.GDOWNLOAD_TOOLS || toolsDir;
  const pick = (name) => {
    if (dir) {
      const p = path.join(dir, name);
      if (exists(p)) return p;
    }
    return onPath(name, env);
  };
  return {
    ytdlp: pick('yt-dlp'),
    ffmpeg: pick('ffmpeg'),
    node: nodePath || '',       // the JavaScript runtime for yt-dlp
  };
}

function exists(p) { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } }

function onPath(name, env) {
  for (const d of String(env.PATH || '').split(path.delimiter)) {
    if (d && exists(path.join(d, name))) return path.join(d, name);
  }
  return '';
}

// ── running yt-dlp ───────────────────────────────────────────────────────

function baseArgs(tools) {
  const args = ['--ignore-config', '--no-playlist', '--no-warnings'];
  if (tools.node) args.push('--js-runtimes', 'node:' + tools.node);
  if (tools.ffmpeg) args.push('--ffmpeg-location', tools.ffmpeg);
  return args;
}

function childEnv() {
  // Electron as Node, for yt-dlp's JavaScript runtime.
  return { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
}

// version: yt-dlp's version, or throws (used by the launch screen).
function version(tools) {
  return new Promise((resolve, reject) => {
    if (!tools.ytdlp) return reject(new Error('yt-dlp not found'));
    execFile(tools.ytdlp, ['--version'], { env: childEnv(tools), timeout: 30000 }, (err, out) => (err ? reject(err) : resolve(String(out).trim())));
  });
}

// probe: what a link holds — title, length, channel and picture heights.
function probe(tools, url, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const args = [...baseArgs(tools), '--dump-single-json', '--', url];
    execFile(tools.ytdlp, args, { env: childEnv(tools), timeout: timeoutMs, maxBuffer: 64 << 20 }, (err, out, errOut) => {
      if (err) { const e = new Error(errorText(errOut || err.message)); e.detail = String(errOut || err.message); return reject(e); }
      try {
        const info = JSON.parse(out);
        resolve({
          url: info.webpage_url || url,
          title: info.title || '',
          channel: info.channel || info.uploader || '',
          duration: num(info.duration),
          heights: listHeights(info),
        });
      } catch (e) { reject(Object.assign(new Error('영상 정보를 읽지 못했습니다.'), { detail: e.message })); }
    });
  });
}

// h264Encoder: the fastest H.264 encoder this ffmpeg has that works (the
// Mac's hardware one), else libx264. Resolves with its name or ''.
function h264Encoder(ffmpeg) {
  const tryOne = (enc) => new Promise((resolve) => {
    execFile(ffmpeg, ['-hide_banner', '-nostdin', '-f', 'lavfi', '-i', 'testsrc=size=256x144:duration=0.2', '-c:v', enc, '-f', 'null', '-'],
      { timeout: 20000 }, (err) => resolve(!err));
  });
  return (async () => {
    if (!ffmpeg) return '';
    if (process.platform === 'darwin' && await tryOne('h264_videotoolbox')) return 'h264_videotoolbox';
    if (await tryOne('libx264')) return 'libx264';
    return '';
  })();
}

function readInfo(ffmpeg, file) {
  return new Promise((resolve) => {
    execFile(ffmpeg, ['-hide_banner', '-nostdin', '-i', file], { timeout: 30000 }, (_err, _out, errOut) => resolve(mediaInfo(errOut)));
  });
}

// toMov: makes the .mov. Returns { promise, cancel }; onEvent gets
// { type:'stage', stage:'converting'|'packing' } and progress 0…1.
function toMov(tools, src, dst, onEvent = () => {}) {
  let child = null, cancelled = false;
  const part = partName(dst);
  const run = (info, encoder) => new Promise((resolve, reject) => {
    child = spawn(tools.ffmpeg, movArgs(src, part, info, encoder), { stdio: ['ignore', 'pipe', 'pipe'] });
    let errOut = '', buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const m = buf.slice(0, i).match(/^out_time_us=(\d+)/);
        buf = buf.slice(i + 1);
        if (m && info.duration) onEvent({ type: 'progress', fraction: Math.min(1, Number(m[1]) / 1e6 / info.duration) });
      }
    });
    child.stderr.on('data', (d) => { errOut = (errOut + d).slice(-20000); });
    child.once('error', reject);
    child.once('close', (code) => (code === 0 ? resolve() : reject(Object.assign(new Error('ffmpeg ' + code), { detail: errOut.trim().split('\n').slice(-5).join('\n') }))));
  });
  const promise = (async () => {
    const info = await readInfo(tools.ffmpeg, src);
    if (!info.video) throw Object.assign(new Error('받은 파일에 영상이 없습니다. 다른 화질을 고르세요.'), { detail: 'no video stream in ' + src });
    if (cancelled) throw new Error('cancelled');
    const convert = info.video !== 'h264';
    onEvent({ type: 'stage', stage: convert ? 'converting' : 'packing', from: info.video });
    try {
      await run(info, tools.h264 || 'libx264');
    } catch (e) {
      if (cancelled) throw e;
      // the hardware encoder can refuse some sizes: do it in software
      if (convert && tools.h264 === 'h264_videotoolbox') await run(info, 'libx264');
      else throw e;
    }
  })();
  const done = promise.then(() => {
    const out = fs.existsSync(dst) ? movName(src) : dst; // the name was taken meanwhile
    fs.renameSync(part, out);
    fs.rmSync(src, { force: true });
    return out;
  }).catch((e) => {
    fs.rmSync(part, { force: true });
    if (cancelled) throw Object.assign(new Error('취소했습니다.'), { cancelled: true });
    if (!e.detail) e.detail = e.message;
    e.message = /영상이 없습니다/.test(e.message) ? e.message : 'H.264 MOV로 만들지 못했습니다. 다시 시도하세요.';
    throw e;
  });
  return {
    promise: done,
    // Cleans up at once: when the app quits, nothing after this runs.
    cancel() {
      cancelled = true;
      if (child && child.exitCode === null) child.kill('SIGTERM');
      for (const f of [part, src]) { try { fs.rmSync(f, { force: true }); } catch { /* still open: removed when it ends */ } }
    },
  };
}

// download: saves one video as an H.264 + AAC .mov. Returns { promise, cancel }.
// onEvent gets { type:'progress', fraction, stream, streams, speed } and
// { type:'stage', stage:'merging'|'finishing'|'converting'|'packing' }; after
// the stage 'converting' or 'packing', progress counts that step from 0.
// The promise resolves with the saved file's path.
function download(tools, { url, height, folder }, onEvent = () => {}) {
  const hasFfmpeg = !!tools.ffmpeg;
  const args = [
    ...baseArgs(tools),
    '--format', buildFormat(height, hasFfmpeg),
    '--format-sort', buildSort(height),
    '--paths', folder,
    '--output', hasFfmpeg ? '%(title).150B%(height& [{}p]|)s.gdownload.%(ext)s' : '%(title).150B%(height& [{}p]|)s.%(ext)s',
    '--no-mtime', '--no-part', '--newline', '--progress',
    '--progress-template', PROGRESS_TEMPLATE,
    '--print', 'before_dl:' + FORMAT_MARK + '%(format_id)s',
    '--print', 'after_move:' + FILE_MARK + '%(filepath)s',
  ];
  if (hasFfmpeg) args.push('--merge-output-format', 'mkv'); // takes any codec; the .mov is made next
  args.push('--', url);

  const child = spawn(tools.ytdlp, args, { env: childEnv(tools), stdio: ['ignore', 'pipe', 'pipe'] });
  const parts = new Set();    // files being written, removed if cancelled
  const progress = new Progress(hasFfmpeg ? 2 : 1);
  let cancelled = false, saved = '', errOut = '', buf = '';

  const handle = (line) => {
    const ev = parseLine(line);
    if (!ev) return;
    if (ev.type === 'progress') {
      if (ev.tmp) parts.add(ev.tmp);
      if (ev.file) parts.add(ev.file);
      onEvent({ type: 'progress', ...progress.update(ev), speed: ev.speed });
    } else if (ev.type === 'format') progress.streams = ev.streams; // picture and sound apart, or one file
    else if (ev.type === 'file') saved = ev.path;
    else onEvent(ev);
  };

  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); }
  });
  child.stderr.on('data', (d) => { errOut += d; if (errOut.length > 200000) errOut = errOut.slice(-100000); });

  let mov = null; // the .mov step, once it runs
  const fetched = new Promise((resolve, reject) => {
    child.once('error', (e) => reject(Object.assign(new Error('다운로드 도구를 실행하지 못했습니다. G-Download를 다시 설치하세요.'), { detail: e.message })));
    child.once('close', (code) => {
      if (buf) handle(buf);
      if (cancelled) {
        for (const p of parts) if (p !== saved) fs.rm(p, { force: true }, () => {});
        return reject(Object.assign(new Error('취소했습니다.'), { cancelled: true }));
      }
      if (code === 0 && saved) return resolve(saved);
      const e = new Error(errorText(errOut));
      e.detail = errOut.trim().split('\n').slice(-5).join('\n');
      reject(e);
    });
  });

  const promise = fetched.then((file) => {
    if (!hasFfmpeg) return file;
    if (cancelled) { fs.rmSync(file, { force: true }); throw Object.assign(new Error('취소했습니다.'), { cancelled: true }); }
    mov = toMov(tools, file, movName(file), onEvent);
    return mov.promise;
  });

  return {
    promise,
    cancel() {
      cancelled = true;
      if (child.exitCode === null) child.kill('SIGTERM');
      if (mov) mov.cancel();
      else for (const p of parts) if (p !== saved) { try { fs.rmSync(p, { force: true }); } catch { /* removed when the tool ends */ } }
    },
  };
}

module.exports = { folderProblem, listHeights, buildFormat, buildSort, mediaInfo, movArgs, movName, partName, videoBitrate, h264Encoder, toMov, parseLine, Progress, errorText, isVideoUrl, findTools, version, probe, download, PROGRESS_TEMPLATE };
