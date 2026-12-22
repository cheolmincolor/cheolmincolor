'use strict';
const test = require('node:test');
const assert = require('node:assert');
const d = require('../downloader');

test('listHeights: picture heights only, highest first, no repeats', () => {
  const info = { formats: [
    { height: 360, vcodec: 'avc1' }, { height: 1080, vcodec: 'vp9' }, { height: 1080, vcodec: 'avc1' },
    { height: null, vcodec: 'none' }, { height: 720, vcodec: 'none' },
  ] };
  assert.deepStrictEqual(d.listHeights(info), [1080, 360]);
  assert.deepStrictEqual(d.listHeights({}), []);
});

test('buildFormat: joins picture and sound with ffmpeg, single files without', () => {
  assert.strictEqual(d.buildFormat(1080, true), 'bestvideo[height<=1080]+bestaudio/best[height<=1080]');
  assert.strictEqual(d.buildFormat(null, true), 'bestvideo+bestaudio/best');
  assert.strictEqual(d.buildFormat(720, false), 'best[height<=720][acodec!=none][vcodec!=none]/best[height<=720]');
});

test('parseLine: progress, chosen format, saved file and stages', () => {
  const p = d.parseLine('GDOWNLOAD:{"d":50,"t":200,"e":null,"s":1000,"st":"downloading","f":"137","v":"avc1","tmp":"/x/a.part","file":"/x/a"}');
  assert.strictEqual(p.type, 'progress');
  assert.strictEqual(p.fraction, 0.25);
  assert.strictEqual(p.audio, false);
  assert.strictEqual(p.tmp, '/x/a.part');
  const est = d.parseLine('GDOWNLOAD:{"d":50,"t":null,"e":100,"s":null,"st":"downloading","f":"140","v":"none","tmp":null,"file":null}');
  assert.strictEqual(est.fraction, 0.5);
  assert.strictEqual(est.audio, true);
  assert.deepStrictEqual(d.parseLine('GDOWNLOADFORMAT:137+140'), { type: 'format', streams: 2 });
  assert.deepStrictEqual(d.parseLine('GDOWNLOADFORMAT:18'), { type: 'format', streams: 1 });
  assert.deepStrictEqual(d.parseLine('GDOWNLOADFILE:/Users/a/제목 [1080p].mp4'), { type: 'file', path: '/Users/a/제목 [1080p].mp4' });
  assert.deepStrictEqual(d.parseLine('[Merger] Merging formats into "x.mp4"'), { type: 'stage', stage: 'merging' });
  assert.strictEqual(d.parseLine('[youtube] abc: Downloading webpage'), null);
  assert.strictEqual(d.parseLine('GDOWNLOAD:{broken'), null);
});

test('Progress: two streams add up, and never go back', () => {
  const p = new d.Progress(2);
  assert.strictEqual(p.update({ format: '137', fraction: 0.5 }).fraction, 0.25);
  assert.strictEqual(p.update({ format: '137', fraction: 1 }).fraction, 0.5);
  const s = p.update({ format: '140', fraction: 0.5 });
  assert.strictEqual(s.fraction, 0.75);
  assert.strictEqual(s.stream, 2);
  assert.strictEqual(p.update({ format: '140', fraction: 0.1 }).fraction, 0.75);
});

test('errorText: one short line for known problems', () => {
  assert.match(d.errorText('ERROR: [youtube] x: Private video. Sign in'), /비공개/);
  assert.match(d.errorText("ERROR: Sign in to confirm you're not a bot"), /막았습니다/);
  assert.match(d.errorText('ERROR: Unsupported URL: https://example.com'), /주소/);
  assert.match(d.errorText('ERROR: [Errno 28] No space left on device'), /공간/);
  assert.match(d.errorText('something else'), /받지 못했습니다/);
});

test('isVideoUrl', () => {
  assert.ok(d.isVideoUrl('https://www.youtube.com/watch?v=abc'));
  assert.ok(d.isVideoUrl('  https://youtu.be/abc  '));
  assert.ok(!d.isVideoUrl('hello'));
  assert.ok(!d.isVideoUrl('file:///etc/passwd'));
});

test('folderProblem: missing, not a folder, read-only, fine', (t) => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gdownload-'));
  t.after(() => { fs.chmodSync(path.join(dir, 'ro'), 0o755); fs.rmSync(dir, { recursive: true, force: true }); });
  assert.strictEqual(d.folderProblem(dir), '');
  assert.match(d.folderProblem(''), /정해지지/);
  assert.match(d.folderProblem(path.join(dir, 'gone')), /없습니다/);
  fs.writeFileSync(path.join(dir, 'file'), 'x');
  assert.match(d.folderProblem(path.join(dir, 'file')), /폴더가 아닙니다/);
  fs.mkdirSync(path.join(dir, 'ro'), { mode: 0o555 });
  if (process.getuid && process.getuid() !== 0) assert.match(d.folderProblem(path.join(dir, 'ro')), /권한/); // root may write anywhere
});

test('buildSort: tallest allowed picture, H.264 and AAC first', () => {
  assert.strictEqual(d.buildSort(1080), 'res:1080,vcodec:h264,acodec:aac');
  assert.strictEqual(d.buildSort(null), 'res,vcodec:h264,acodec:aac');
});

test('mediaInfo: codecs, size and length from ffmpeg -i', () => {
  const i = d.mediaInfo(`Input #0, matroska,webm, from 'a.mkv':
  Duration: 00:01:02.50, start: 0.000000, bitrate: 900 kb/s
  Stream #0:0(eng): Video: av1 (libdav1d) (Main), yuv420p(tv, bt709), 3840x2160, SAR 1:1 DAR 16:9, 25 fps
  Stream #0:1(eng): Audio: opus, 48000 Hz, stereo, fltp (default)`);
  assert.deepStrictEqual(i, { video: 'av1', width: 3840, height: 2160, audio: 'opus', duration: 62.5 });
  assert.strictEqual(d.mediaInfo('nothing').video, '');
});

test('movArgs: copies H.264/AAC, converts the rest, always a .mov', () => {
  const copy = d.movArgs('in.mkv', 'out.mov', { video: 'h264', audio: 'aac', height: 1080 }, 'libx264').join(' ');
  assert.match(copy, /-c:v copy/);
  assert.match(copy, /-c:a copy/);
  assert.match(copy, /-f mov out\.mov$/);
  const hw = d.movArgs('in.mkv', 'out.mov', { video: 'av1', audio: 'opus', height: 2160 }, 'h264_videotoolbox').join(' ');
  assert.match(hw, /-c:v h264_videotoolbox -b:v 60M/);
  assert.match(hw, /-c:a aac -b:a 320k/);
  assert.match(hw, /-pix_fmt yuv420p/);
  const sw = d.movArgs('in.mkv', 'out.mov', { video: 'vp9', audio: 'aac', height: 1440 }, 'libx264').join(' ');
  assert.match(sw, /-c:v libx264 -preset medium -crf 18/);
});

test('movName: the .mov name, never over an existing file', () => {
  assert.strictEqual(d.movName('/a/제목 [2160p].gdownload.mkv', () => false), '/a/제목 [2160p].mov');
  const taken = new Set(['/a/x [1080p].mov', '/a/x [1080p] 2.mov']);
  assert.strictEqual(d.movName('/a/x [1080p].gdownload.mkv', (p) => taken.has(p)), '/a/x [1080p] 3.mov');
  assert.strictEqual(d.movName('/a/v1.2 [720p].webm', () => false), '/a/v1.2 [720p].mov');
});

test('toMov: AV1 and VP9 with Opus become H.264 + AAC .mov; H.264 is only repacked', async (t) => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const ffmpeg = d.findTools().ffmpeg;
  if (!ffmpeg) return t.skip('no ffmpeg');
  const enc = await d.h264Encoder(ffmpeg);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gdownload-mov-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const info = (f) => new Promise((r) => require('node:child_process').execFile(ffmpeg, ['-hide_banner', '-i', f], (_e, _o, err) => r(d.mediaInfo(err))));
  for (const name of ['av1-opus.webm', 'vp9-opus.webm']) {
    const src = path.join(dir, name.replace('.webm', '.gdownload.webm'));
    fs.copyFileSync(path.join(__dirname, 'fixtures', name), src);
    const stages = [];
    const out = await d.toMov({ ffmpeg, h264: enc }, src, d.movName(src), (e) => { if (e.type === 'stage') stages.push(e.stage); }).promise;
    assert.match(out, /\.mov$/);
    assert.ok(!fs.existsSync(src), 'the downloaded file is removed');
    const i = await info(out);
    assert.strictEqual(i.video, 'h264', name);
    assert.strictEqual(i.audio, 'aac', name);
    assert.deepStrictEqual(stages, ['converting']);
    // and once more from the H.264 file: only repacked
    const again = path.join(dir, 'again.gdownload.mp4');
    fs.copyFileSync(out, again);
    const st2 = [];
    const out2 = await d.toMov({ ffmpeg, h264: enc }, again, d.movName(again), (e) => { if (e.type === 'stage') st2.push(e.stage); }).promise;
    assert.deepStrictEqual(st2, ['packing']);
    assert.strictEqual((await info(out2)).video, 'h264');
  }
});

test('toMov: the final name appears only when the video is complete', async (t) => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  if (process.platform === 'win32') return t.skip('needs sh');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gdownload-part-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // a stand-in ffmpeg: tells about the file, or writes half a video and goes on until stopped
  const ffmpeg = path.join(dir, 'ffmpeg');
  fs.writeFileSync(ffmpeg, `#!/bin/sh
for a; do last=$a; done
case "$*" in *-progress*) ;; *) echo '  Duration: 00:01:00.00, start: 0' >&2; echo '  Stream #0:0: Video: vp9, yuv420p, 1920x1080, 25 fps' >&2; exit 1;; esac
echo half > "$last"
[ -e "${dir}/fail" ] && exit 1
exec sleep 30
`, { mode: 0o755 });
  const src = path.join(dir, 'clip.gdownload.mkv'), dst = path.join(dir, 'clip.mov');
  const left = () => fs.readdirSync(dir).filter((f) => f.startsWith('clip')).sort();
  const wait = async (f) => { for (let i = 0; i < 200 && !fs.existsSync(f); i++) await new Promise((r) => setTimeout(r, 25)); };

  fs.writeFileSync(src, 'x');
  const job = d.toMov({ ffmpeg, h264: 'libx264' }, src, dst);
  await wait(d.partName(dst));
  assert.deepStrictEqual(left(), ['clip.gdownload-making.mov', 'clip.gdownload.mkv']);
  job.cancel(); // what quitting does: nothing may be left even if the app ends right here
  assert.deepStrictEqual(left(), []);
  await assert.rejects(job.promise, (e) => e.cancelled === true);

  fs.writeFileSync(src, 'x');
  fs.writeFileSync(path.join(dir, 'fail'), '');
  await assert.rejects(d.toMov({ ffmpeg, h264: 'libx264' }, src, dst).promise);
  assert.deepStrictEqual(left(), ['clip.gdownload.mkv']);
});
