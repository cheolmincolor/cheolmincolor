'use strict';

// The words of the desktop shell, in English and Korean.
//
// Everything the shell itself says — menu items, the menu bar tooltip,
// notifications, dialogs — comes from here. The engine's pages (app.js,
// tray.js) carry their own dictionary; the launch screen stays English (a
// GRAY ZONE-wide rule). This module needs no Electron so it can be tested
// with plain node (strings.test.js).

const LANGUAGES = ['system', 'en', 'ko'];

const STR = {
  en: {
    // notifications
    backgroundNote: 'G-Care keeps running in the menu bar.',
    alertDisk: '{name} is {pct}% full',
    alertMemoryWarning: 'Memory pressure is high',
    alertMemoryCritical: 'Memory pressure is critical',

    // menu bar icon
    menuOpen: 'Open G-Care',
    menuScan: 'Scan Now',
    menuQuit: 'Quit G-Care',
    tipStarting: 'G-Care — starting',
    tipDisk: 'Disk {v}',
    tipMemory: 'Memory {v}',
    pressureNormal: 'normal',
    pressureWarning: 'warning',
    pressureCritical: 'critical',

    // application menu
    menuCheckUpdates: 'Check for Updates…',
    menuAutoUpdates: 'Check for Updates Automatically',
    menuHelp: 'Help',

    // dialogs
    stopCleanKeep: 'Keep Cleaning',
    stopCleanQuit: 'Quit Anyway',
    stopCleanMessage: 'A cleanup is in progress. Quit anyway?',
    stopCleanDetail: 'Quitting now stops the cleanup. Items already moved to the Trash stay there; the rest is left as it was.',
    engineStopped: 'The engine stopped unexpectedly (code {code}).\nPlease open G-Care again. Items already moved to the Trash stay there.',
    couldNotStart: 'G-Care could not start',
    engineNoAnswer: 'The engine did not respond. Open G-Care again.',
    engineCannotStart: 'The engine could not be started: {detail}',
    engineExitedEarly: 'The engine stopped while starting (code {code}). Open G-Care again.',
    interfaceNotLoaded: 'The G-Care window could not be loaded. Open G-Care again.',
    upToDate: 'G-Care is up to date',
    upToDateDetail: 'Version {version} is the latest.',
    updateCheckFailed: 'Could not check for updates',
    updateUnreachable: 'The update server could not be reached. Check the internet connection, then try again.',

    // answers to the page
    updatesUnavailable: 'Updates are not available in this build.',
    waitForClean: 'Wait until the cleanup has finished.',
  },
  ko: {
    backgroundNote: 'G-Care는 메뉴 막대에서 계속 실행됩니다.',
    alertDisk: '{name} {pct}% 사용 중',
    alertMemoryWarning: '메모리 압박이 높습니다',
    alertMemoryCritical: '메모리 압박이 위험 수준입니다',

    menuOpen: 'G-Care 열기',
    menuScan: '지금 스캔',
    menuQuit: 'G-Care 종료',
    tipStarting: 'G-Care — 시작 중',
    tipDisk: '디스크 {v}',
    tipMemory: '메모리 {v}',
    pressureNormal: '정상',
    pressureWarning: '주의',
    pressureCritical: '위험',

    menuCheckUpdates: '업데이트 확인…',
    menuAutoUpdates: '자동으로 업데이트 확인',
    menuHelp: '도움말',

    stopCleanKeep: '계속 정리',
    stopCleanQuit: '그래도 종료',
    stopCleanMessage: '정리가 진행 중입니다. 그래도 종료하시겠습니까?',
    stopCleanDetail: '지금 종료하면 정리가 중단됩니다. 이미 휴지통으로 이동한 항목은 그대로 남고, 나머지는 원래 상태로 유지됩니다.',
    engineStopped: '엔진이 예기치 않게 중지되었습니다 (코드 {code}).\nG-Care를 다시 실행하십시오. 이미 휴지통으로 이동한 항목은 그대로 남아 있습니다.',
    couldNotStart: 'G-Care를 시작할 수 없습니다',
    engineNoAnswer: '엔진이 응답하지 않습니다. G-Care를 다시 실행하십시오.',
    engineCannotStart: '엔진을 시작할 수 없습니다: {detail}',
    engineExitedEarly: '엔진이 시작 중에 중지되었습니다 (코드 {code}). G-Care를 다시 실행하십시오.',
    interfaceNotLoaded: 'G-Care 창을 불러올 수 없습니다. G-Care를 다시 실행하십시오.',
    upToDate: 'G-Care가 최신 버전입니다',
    upToDateDetail: '최신 버전은 {version}입니다.',
    updateCheckFailed: '업데이트를 확인할 수 없습니다',
    updateUnreachable: '업데이트 서버에 연결할 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도하십시오.',

    updatesUnavailable: '이 빌드에서는 업데이트를 사용할 수 없습니다.',
    waitForClean: '정리가 끝날 때까지 기다리십시오.',
  },
};

// resolveLanguage turns the Language setting ("system" | "en" | "ko") and
// the system locale (app.getLocale(), e.g. "ko-KR") into "en" or "ko".
// Anything unknown or missing counts as "system".
function resolveLanguage(setting, locale) {
  const s = typeof setting === 'string' ? setting.toLowerCase() : '';
  if (s === 'ko' || s === 'en') return s;
  return /^ko/i.test(String(locale || '')) ? 'ko' : 'en';
}

// tr looks a key up in the given language, filling {name}-style
// placeholders from vars. A key missing in Korean falls back to English; a
// key missing altogether comes back as the key itself, so a typo is
// visible rather than blank.
function tr(lang, key, vars) {
  const dict = STR[lang] || STR.en;
  let s = dict[key];
  if (typeof s !== 'string') s = STR.en[key];
  if (typeof s !== 'string') return String(key);
  if (vars && typeof vars === 'object') {
    s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars && vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
  }
  return s;
}

// alertText words one engine alert ({kind, name, pct, level, text}) in
// the given language. The engine's alert levels are "warn" and "bad"
// (sys.LevelWarn / sys.LevelBad); "critical" is taken as "bad" too. Without
// the structured fields (an older engine) the engine's English text is
// used as it is.
function alertText(lang, a) {
  if (!a || typeof a !== 'object') return '';
  const pct = Number(a.pct);
  if (a.kind === 'disk' && typeof a.name === 'string' && a.name && Number.isFinite(pct)) {
    return tr(lang, 'alertDisk', { name: a.name, pct: Math.round(pct) });
  }
  if (a.kind === 'memory') {
    const lvl = String(a.level).toLowerCase();
    return tr(lang, lvl === 'bad' || lvl === 'critical' ? 'alertMemoryCritical' : 'alertMemoryWarning');
  }
  return String(a.text || '');
}

// pressureText words a memory pressure level as the engine reports it
// ("normal" | "warn" | "critical", see sys.Pressure; "warning" is taken
// too); any other word is shown as it came.
function pressureText(lang, word) {
  const w = String(word || '').toLowerCase();
  if (w === 'normal') return tr(lang, 'pressureNormal');
  if (w === 'warn' || w === 'warning') return tr(lang, 'pressureWarning');
  if (w === 'critical') return tr(lang, 'pressureCritical');
  return w;
}

module.exports = { STR, LANGUAGES, resolveLanguage, tr, alertText, pressureText };
