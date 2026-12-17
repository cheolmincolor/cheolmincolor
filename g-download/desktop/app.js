'use strict';
// G-Download main window. It shows what the app tells it and passes on what
// the person picks; the downloading itself happens in the app (main.js).

const api = window.gdownload;
const $ = (id) => document.getElementById(id);
const BEST = 0; // "최고 화질"

// Tally dot: 8px, coloured only for done / running / caution / failed, and
// always next to words that say the same (the dot itself is not read out).
function dot(kind) {
  const d = document.createElement('span');
  d.className = 'dot ' + kind;
  d.setAttribute('aria-hidden', 'true');
  return d;
}

// Zone wedge: 11 cells; as the work goes on each cell fills with its own
// zone grey (0 black … X white). G-Download is zone I, so that cell's edge
// is light. failed: the filled part is hatched.
const ZONES = ['#000000', '#1B1B1B', '#303030', '#474747', '#5E5E5E', '#777777', '#919191', '#ABABAB', '#C6C6C6', '#E0E0E0', '#FFFFFF'];
const MY_ZONE = 1;
function drawWedge(w, fraction, { failed = false, mine = false } = {}) {
  if (w.children.length !== 11) {
    w.textContent = '';
    ZONES.forEach((c, i) => { const cell = document.createElement('i'); cell.className = 'z' + i; const b = document.createElement('b'); b.style.background = c; cell.append(b); w.append(cell); });
  }
  const f = Math.max(0, Math.min(1, fraction || 0)) * 11;
  [...w.children].forEach((cell, i) => {
    const part = Math.max(0, Math.min(1, f - i));
    cell.firstChild.style.width = 'calc(' + (part * 100) + '% + 2px)';
    cell.firstChild.style.display = part ? 'block' : 'none';
    cell.classList.toggle('full', part === 1);
    cell.classList.toggle('mine', mine && i === MY_ZONE);
  });
  w.classList.toggle('failed', failed);
}
function wedge(fraction, opts) { const w = document.createElement('div'); w.className = 'wedge'; w.setAttribute('aria-hidden', 'true'); drawWedge(w, fraction, opts); return w; }

// a readout cell: name small above, value below
function cell(name, value) {
  const c = el('div', 'cell');
  c.append(el('div', 'label', name), el('div', 'value', value));
  return c;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function duration(sec) {
  sec = Math.round(sec || 0);
  if (!sec) return '';
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
}

function speedText(bps) {
  if (!bps) return '';
  if (bps >= 1 << 20) return (bps / (1 << 20)).toFixed(1) + ' MB/s';
  return Math.round(bps / 1024) + ' KB/s';
}

// ── state ────────────────────────────────────────────────────────────────

let info = { folder: '', quality: 1080, hasFfmpeg: true, askEachTime: false };
let video = null;     // what the last link holds
let chosen = BEST;
let jobs = [];
let probing = false;

function setStatus(now, hint) {
  $('now').textContent = now;
  $('hint').textContent = hint || '';
}

// ── 1. the link ──────────────────────────────────────────────────────────

async function load() {
  const url = $('url').value.trim();
  $('probe-error').hidden = true;
  if (!url) { $('url').focus(); return; }
  probing = true;
  $('load').disabled = true;
  $('load').textContent = '불러오는 중…';
  setStatus('영상 정보를 불러오는 중…', 'YouTube에서 제목과 화질을 받아 옵니다.');
  const res = await api.probe(url);
  probing = false;
  $('load').disabled = false;
  $('load').textContent = '불러오기';
  if (res.error) {
    video = null;
    $('video').hidden = true;
    $('probe-error-text').textContent = res.error;
    $('probe-error').hidden = false;
    setStatus('영상을 불러오지 못했습니다.', '주소를 확인하고 다시 ‘불러오기’를 누르세요.');
    return;
  }
  video = { ...res, url };
  showVideo();
  setStatus('화질을 고르세요.', '‘저장’을 누르면 저장 폴더에 받습니다.');
}

function showVideo() {
  $('v-title').textContent = video.title || video.url;
  $('v-title').title = video.title || '';
  const meta = $('v-meta'); meta.textContent = '';
  if (video.channel) meta.append(cell('채널', video.channel));
  if (duration(video.duration)) meta.append(cell('길이', duration(video.duration)));
  meta.hidden = !meta.children.length;
  // the last quality used, or the nearest one below it
  const pref = info.quality || BEST;
  chosen = pref === BEST ? BEST : (video.heights.find((h) => h <= pref) || BEST);
  const box = $('qualities');
  box.textContent = '';
  for (const h of [BEST, ...video.heights]) {
    const b = el('button', 'choice', h === BEST ? '최고 화질' : h + 'p');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.dataset.h = String(h);
    b.addEventListener('click', () => { chosen = h; markChoice(); });
    box.append(b);
  }
  markChoice();
  $('no-ffmpeg').hidden = info.hasFfmpeg || !video.heights.some((h) => h > 720);
  $('video').hidden = false;
}

function markChoice() {
  for (const b of $('qualities').children) b.setAttribute('aria-checked', String(Number(b.dataset.h) === chosen));
}

// Arrow keys move the choice, as in any radio group.
$('qualities').addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const list = [...$('qualities').children];
  let i = list.findIndex((b) => Number(b.dataset.h) === chosen);
  i = Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
  chosen = Number(list[i].dataset.h);
  markChoice();
  list[i].focus();
});

$('url-form').addEventListener('submit', (e) => { e.preventDefault(); if (!probing) load(); });
// Pasting a link loads it straight away.
$('url').addEventListener('paste', () => setTimeout(() => { if (!probing && /^https?:\/\//.test($('url').value.trim())) load(); }, 0));

$('save').addEventListener('click', async () => {
  if (!video) return;
  const res = await api.add({ url: video.url, title: video.title, channel: video.channel, height: chosen });
  if (res && res.cancelled) return; // closed the folder dialog: nothing saved, the video stays
  if (res && res.error) {
    $('probe-error-text').textContent = res.error;
    $('probe-error').hidden = false;
    setStatus('저장 폴더를 쓸 수 없습니다.', '‘바꾸기’를 눌러 다른 폴더를 고르세요.');
    return;
  }
  $('probe-error').hidden = true;
  if (res && res.folder) { info.folder = res.folder; showFolder(); }
  info.quality = chosen;
  $('video').hidden = true;
  $('url').value = '';
  video = null;
  $('url').focus();
});

$('pick-folder').addEventListener('click', async () => {
  const f = await api.pickFolder();
  if (f) { info.folder = f; showFolder(); $('probe-error').hidden = true; }
});
$('open-folder').addEventListener('click', () => api.openFolder());
$('ask-each').addEventListener('change', (e) => { info.askEachTime = e.target.checked; api.setAskEachTime(e.target.checked); showFolder(); });
$('clear').addEventListener('click', () => api.clearFinished());

function showFolder() {
  $('folder').textContent = info.folder;
  $('folder').title = info.folder;
  $('ask-each').checked = !!info.askEachTime;
  $('save-to').textContent = info.askEachTime ? '저장을 누르면 폴더를 고릅니다.' : '저장 위치: ' + info.folder;
  $('save-to').title = info.askEachTime ? '' : info.folder;
}

// ── 2. the list ──────────────────────────────────────────────────────────

const STATE = {
  waiting: '대기',
  cancelled: '취소함',
  done: '저장함',
  failed: '오류 — 저장 실패',
};
const STAGE = {
  picture: '받는 중 — 영상',
  sound: '받는 중 — 소리',
  downloading: '받는 중',
  merging: '영상과 소리를 합치는 중',
  finishing: '마무리하는 중',
  converting: 'H.264로 바꾸는 중',
  packing: 'MOV로 저장하는 중',
};

function renderJobs(list) {
  jobs = list;
  const body = $('jobs');
  body.textContent = '';
  for (const j of [...list].reverse()) { // newest first
    const failed = j.state === 'failed';
    const tr = el('tr', failed ? 'error top' : '');
    const kind = { done: 'done', failed: 'failed', downloading: 'running', waiting: 'waiting', cancelled: 'cancelled' }[j.state];
    const ic = el('td', 'icon'); ic.append(dot(kind)); tr.append(ic);

    const name = el('td');
    name.append(el('span', 'fname', j.title || j.url));
    name.append(el('span', 'sub', j.file || j.folder));
    name.title = j.title || j.url;
    tr.append(name);

    tr.append(el('td', 'num' + (j.state === 'done' ? ' muted' : ''), j.height ? j.height + 'p' : '최고'));

    const pct = Math.round((j.fraction || 0) * 100);
    const prog = el('td');
    const p = el('div', 'prog');
    p.append(wedge(j.fraction, { failed }), el('span', 'pct', pct + '%')); prog.append(p);
    tr.append(prog);

    const state = j.state === 'downloading' ? (STAGE[j.stage] || '받는 중') : STATE[j.state];
    tr.append(el('td', 'state' + (j.state === 'done' || j.state === 'cancelled' ? ' muted' : ''), state));

    const act = el('td', 'act');
    const button = (label, action) => {
      const b = el('button', 'btn small', label); b.type = 'button';
      b.addEventListener('click', () => api.job(j.id, action));
      act.append(b);
    };
    if (j.state === 'downloading' || j.state === 'waiting') button('취소', 'cancel');
    if (j.state === 'done') button('Finder에서 보기', 'reveal');
    if (j.state === 'cancelled') button('다시 받기', 'retry');
    tr.append(act);
    body.append(tr);

    if (failed) {
      const d = el('tr', 'error detail');
      d.append(el('td'));
      const td = el('td'); td.colSpan = 4;
      td.append(el('span', '', j.error || '영상을 받지 못했습니다.'));
      d.append(td);
      const a = el('td', 'act');
      const retry = el('button', 'btn small', '다시 시도'); retry.type = 'button';
      retry.addEventListener('click', () => api.job(j.id, 'retry'));
      a.append(retry);
      d.append(a);
      body.append(d);
    }
  }
  $('empty').hidden = list.length > 0;
  $('clear').disabled = !list.some((j) => j.state === 'done' || j.state === 'cancelled');

  const count = (s) => list.filter((j) => j.state === s).length;
  const counts = $('counts'); counts.textContent = '';
  for (const [name, s] of [['대기', 'waiting'], ['저장', 'done'], ['오류', 'failed']]) {
    if (!count(s)) continue;
    const c = el('span', '', name); c.append(el('b', '', String(count(s)))); counts.append(c);
  }

  // the download now running, large
  const now = list.find((j) => j.state === 'downloading');
  $('current').hidden = !now;
  if (now) {
    $('cur-stage').textContent = STAGE[now.stage] || '받는 중';
    $('cur-title').textContent = now.title || now.url;
    $('cur-title').title = now.title || now.url;
    drawWedge($('cur-wedge'), now.fraction, { mine: true });
    $('cur-pct').textContent = Math.round((now.fraction || 0) * 100) + '%';
    $('cur-q').textContent = now.height ? now.height + 'p' : '최고 화질';
    const moving = now.speed && ['picture', 'sound', 'downloading'].includes(now.stage);
    $('cur-speed').textContent = moving ? speedText(now.speed) : '—';
    $('cur-wait').textContent = count('waiting') + '개';
  }

  if (probing || video) return; // the link part is talking
  const cur = list.find((j) => j.state === 'downloading');
  if (cur) setStatus((STAGE[cur.stage] || '받는 중') + ', ' + Math.round(cur.fraction * 100) + '%', count('waiting') ? '다음 영상 ' + count('waiting') + '개가 기다립니다.' : '다른 주소를 넣어 이어서 받을 수 있습니다.');
  else if (count('failed')) setStatus('저장하지 못한 영상이 있습니다.', '목록의 ‘다시 시도’를 누르면 다시 받습니다.');
  else if (count('done')) setStatus('모두 저장했습니다.', '‘Finder에서 보기’를 누르면 저장한 파일이 보입니다.');
  else setStatus('준비됨', '주소를 붙여 넣으면 받을 수 있는 화질이 나옵니다.');
}

api.onJobs(renderJobs);

// ── 3. updates ───────────────────────────────────────────────────────────

let update = {};
let dialogOpen = false;
let shownFor = '';   // the version the dialog opened by itself for

function renderUpdate(s) {
  update = s || {};
  const has = ['available', 'downloading', 'ready'].includes(update.status);
  $('update-note').hidden = !has;
  if (has) $('update-note-text').textContent = '새 버전 ' + update.version;
  // A new version opens the dialog by itself, once.
  if (has && update.version !== shownFor && !jobs.some((j) => j.state === 'downloading')) { shownFor = update.version; openDialog(); }
  if (dialogOpen) drawDialog();
}

function drawDialog() {
  const s = update;
  const ic = $('u-icon'); ic.textContent = '';
  const act = $('u-action');
  act.hidden = true;
  $('u-prog').hidden = true;
  $('u-notes').hidden = true;
  let title = '업데이트', text = '';
  if (s.status === 'checking') { text = '새 버전이 있는지 확인하는 중…'; }
  else if (s.status === 'uptodate') { ic.append(dot('done')); title = '최신 버전입니다'; text = 'G-Download ' + (s.current || '') + '이 가장 새 버전입니다.'; }
  else if (s.status === 'error' || s.status === 'unavailable') { ic.append(dot('caution')); title = '업데이트를 확인하지 못했습니다'; text = s.message || ''; }
  else if (['available', 'downloading', 'ready'].includes(s.status)) {
    ic.append(dot('new'));
    title = '새 버전 ' + s.version;
    if (s.notes) { $('u-notes').textContent = s.notes; $('u-notes').hidden = false; }
    if (s.status === 'available') { text = '지금 버전은 ' + (s.current || '') + '입니다. ‘받기’를 누르면 새 버전을 받습니다.'; act.textContent = '받기'; act.hidden = false; act.onclick = () => api.downloadUpdate().then(renderUpdate); }
    if (s.status === 'downloading') {
      text = '새 버전을 받는 중입니다. 받는 동안 G-Download를 그대로 쓸 수 있습니다.';
      const pct = Math.round((s.progress || 0) * 100);
      drawWedge($('u-bar'), s.progress); $('u-pct').textContent = pct + '%'; $('u-prog').hidden = false;
    }
    if (s.status === 'ready') {
      text = jobs.some((j) => j.state === 'downloading' || j.state === 'waiting')
        ? '새 버전을 받았습니다. 영상을 다 받은 뒤에 ‘다시 시작해서 업데이트’를 누르세요.'
        : '새 버전을 받았습니다. ‘다시 시작해서 업데이트’를 누르면 G-Download가 다시 열립니다.';
      act.textContent = '다시 시작해서 업데이트'; act.hidden = false;
      act.onclick = async () => { const r = await api.installUpdate(); if (r && r.message) $('u-text').textContent = r.message; };
    }
  }
  $('u-title').textContent = title;
  $('u-text').textContent = text;
  $('u-later').textContent = act.hidden ? '닫기' : '나중에';
}

function openDialog() { dialogOpen = true; $('update-dialog').hidden = false; drawDialog(); $('u-later').focus(); }
function closeDialog() { dialogOpen = false; $('update-dialog').hidden = true; }

$('u-later').addEventListener('click', closeDialog);
$('update-note').addEventListener('click', openDialog);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && dialogOpen) closeDialog(); });
api.onUpdate(renderUpdate);
api.onCheckRequest(async () => {
  openDialog();
  if (['available', 'downloading', 'ready'].includes(update.status)) return;
  renderUpdate({ ...update, status: 'checking' });
  renderUpdate(await api.checkUpdate());
});

// ── the Mac window frame ─────────────────────────────────────────────────
// No title bar on a Mac: the top bar leaves room for the traffic lights,
// except in full screen, where there are none.
if (api.platform === 'darwin') document.body.classList.add('mac');
api.onFullScreen((on) => document.body.classList.toggle('full-screen', on));

// ── start ────────────────────────────────────────────────────────────────

(async () => {
  info = await api.info();
  showFolder();
  renderJobs([]);
  renderUpdate(await api.getUpdate());
  $('url').focus();
})();
