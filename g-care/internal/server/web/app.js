'use strict';

// ── small helpers ───────────────────────────────────────────────────────

const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';

// h builds DOM nodes. Strings always become text nodes, so file and folder
// names can never be interpreted as markup.
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

function icon(name, cls) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'ico' + (cls ? ' ' + cls : ''));
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

// ── zone wedges, readouts and tally dots (GRAY ZONE "surround and edge") ─
//
// A zone wedge shows a share or a progress as 11 cells, zone 0 → X: the
// filled cells in their own zone grey, the cell in progress filled from the
// left by its fraction, the empty ones outlined (style.css .wedge). It is
// grey only: a warning level is told by a tally dot and words next to it.
// A readout is a row of cells, the name above (12px) and the value below.

const ZONES = 11;
const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

// wedgeCells gives an empty .wedge box its 11 cells (once).
function wedgeCells(el) {
  if (el && !el.children.length) for (let i = 0; i < ZONES; i++) el.append(h('i', {}, h('b')));
  return el;
}
// wedge(kind) builds one: '' (14px), 'big' (28px) or 'slim' (8px, in list rows).
const wedge = (kind) => wedgeCells(h('div', { class: 'wedge' + (kind ? ' ' + kind : ''), 'aria-hidden': 'true' }));

// setWedge fills it to frac (0–1); failed hatches the filled cells.
// Only the cells whose fill changed are written, so nothing flickers.
function setWedge(el, frac, failed) {
  if (!el) return;
  wedgeCells(el);
  const f = Math.max(0, Math.min(1, Number(frac) || 0)) * ZONES;
  el.classList.toggle('failed', !!failed);
  [...el.children].forEach((cell, i) => {
    const part = Math.max(0, Math.min(1, f - i));
    const w = Math.round(part * 1000) / 10 + '%';
    if (cell.firstChild.style.width !== w) cell.firstChild.style.width = w;
    cell.classList.toggle('on', part >= 1);
  });
}

// ro(cells) builds a readout; a cell is [name, value, { big, sep, id }],
// null cells are left out. The value may be a node or an array of nodes.
function ro(cells, cls) {
  return h('dl', { class: 'ro' + (cls ? ' ' + cls : '') }, cells.filter(Boolean).map(([name, value, o]) => {
    o = o || {};
    return h('div', { class: [o.big ? 'big' : '', o.sep ? 'sep' : ''].filter(Boolean).join(' ') || null, id: o.id || null }, h('dt', {}, name), h('dd', {}, value));
  }));
}

// tally(tone, text): an 8px dot (ok | now | warn | bad, or '' for the
// hollow grey circle) next to the words that say what it means.
const tally = (tone, text) => h('span', { class: 'tally', 'data-tone': tone || 'idle' }, h('i', { class: 'td' + (tone ? ' ' + tone : ''), 'aria-hidden': 'true' }), h('span', {}, text));
const setDot = (el, tone) => { if (el) el.className = 'td' + (tone ? ' ' + tone : ''); };

// ── language ────────────────────────────────────────────────────────────
//
// Every user-visible string lives here. A value is either a string with
// {placeholders}, or {one, other} for an English plural (Korean has no
// plural forms: "{n}개 항목"). Module names, descriptions and item notes
// come from the engine in English and are localized by id / by matching
// the note; the engine text is the fallback.

const STRINGS = {
  en: {
    'tagline': 'Watch · Clean · Keep the Mac tidy',
    'nav.screens': 'Screens',
    'nav.dashboard': 'Dashboard',
    'nav.monitor': 'Monitor',
    'nav.clean': 'Clean',
    'nav.apps': 'Apps',
    'nav.history': 'History',
    'nav.settings': 'Settings',
    'scanNow': 'Scan Now',
    'update.ready': 'Update ready',
    'update.readyV': 'Update {v} ready',
    'update.availableV': 'Update {v} available',
    'update.clickDownload': 'Click to download it',
    'update.downloadingV': 'Downloading {v}',
    'update.downloadingPct': 'Downloading {v}, {pct}%',

    'health.waiting': 'Waiting for the first reading',
    'health.fine': 'Everything looks fine',
    'health.more': '+{n} more',
    'alert.disk': '{name} is {pct}% full',
    'alert.memWarn': 'Memory pressure is high',
    'alert.memBad': 'Memory pressure is critical',
    'sampled': 'sampled {ago}',
    'since': 'since {when}',
    'ago.s': '{n} s ago',
    'ago.min': '{n} min ago',
    'ago.h': '{n} h ago',
    'ago.d': '{n} d ago',
    'uptime.dh': '{d} d {h} h',
    'uptime.hm': '{h} h {m} m',
    'uptime.m': '{m} m',
    'dur.s': '{s}s',
    'dur.ms': '{m}m {s}s',
    'dur.hm': '{h}h {m}m',

    'fda.text': 'Some folders could not be read. Allow G-Care in System Settings › Privacy & Security › Full Disk Access to include them.',
    'fda.open': 'Open System Settings',

    'card.system': 'System',
    'card.external': 'External',
    'card.nas': 'NAS',
    'card.notConnected': 'Not connected',
    'card.lastSeen': 'Last seen',
    'card.levelOk': 'Normal',
    'card.levelWarn': 'Running low',
    'card.levelBad': 'Almost full',
    'card.forget': 'Forget',
    'card.used': 'used',
    'card.usedOf': 'used of {total}',
    'card.ofTotal': '{used} of {total}',
    'card.disks': 'Disks',
    'card.memory': 'Memory',
    'card.pressureBad': 'Pressure critical',
    'card.pressureWarn': 'Pressure high',
    'card.pressureOK': 'Pressure normal',
    'card.cpu': 'CPU load',
    'card.cpuUsage': 'CPU usage',
    'card.now': 'now',
    'card.oneMin': '1 min',
    'card.uptime': 'Uptime',
    'card.lastClean': 'Last cleanup',
    'card.noneYet': 'None yet',
    'card.view': 'View',
    'card.nothingCleaned': 'Nothing has been cleaned up on this Mac yet.',
    'ro.used': 'Used',
    'ro.free': 'Free',
    'ro.user': 'User',
    'ro.system': 'System',
    'ro.load1': 'Load, 1 min',
    'ro.since': 'Running since',
    'ro.items': 'Items',
    'ro.files': 'Files',
    'ro.when': 'When',
    'ro.modules': 'Modules',
    'ro.found': 'Found',
    'ro.progress': 'Progress',
    'ro.done': 'Done',
    'ro.size': 'Size',
    'ro.canGo': 'Can go',
    'results.scannedAt': 'Scanned {when}',
    'ro.selected': 'Selected',
    'ro.finished': 'Finished',
    'ro.bundleId': 'Bundle ID',
    'ro.version': 'Version',
    'ro.inAll': 'In all',
    'dash.scan': 'Scan for Junk',
    'dash.hint': 'Nothing is removed without showing you the list first. Items go to the Trash.',

    'bar.cleaning': 'Cleaning up',
    'bar.progress': '{done} of {total}',
    'bar.scanningPath': 'Scanning {path}…',
    'bar.scanning': 'Scanning…',
    'bar.connecting': 'Connecting…',
    'bar.watchingWait': 'Waiting for the first reading',
    'bar.watching': 'Watching',
    'bar.sampled': 'Sampled {ago}',
    'bar.disk': 'Disk',
    'bar.memory': 'Memory',
    'bar.cpu': 'CPU',

    'mon.sub': 'Updated every {n}, showing the last {span}',
    'mon.cpu': 'CPU usage',
    'mon.user': 'user',
    'mon.sys': 'sys',
    'mon.idle': 'idle',
    'mon.memory': 'Memory',
    'mon.app': 'App memory',
    'mon.wired': 'Wired',
    'mon.compressed': 'Compressed',
    'mon.free': 'Free',
    'mon.swapIn': 'Swap in',
    'mon.swapOut': 'Swap out',
    'mon.network': 'Network',
    'mon.down': 'Download',
    'mon.up': 'Upload',
    'mon.sessionDown': 'Downloaded this session',
    'mon.sessionUp': 'Uploaded this session',
    'mon.diskio': 'Disk I/O',
    'mon.read': 'Read',
    'mon.write': 'Write',
    'mon.battery': 'Battery',
    'mon.bat.charging': 'Charging',
    'mon.bat.discharging': 'On battery',
    'mon.bat.charged': 'Charged',
    'mon.bat.ac': 'On power',
    'mon.bat.finishing': 'Finishing charge',
    'mon.timeLeftL': 'Time remaining',
    'mon.timeToFullL': 'Time to full',
    'mon.batLow': 'Battery low',
    'mon.batVeryLow': 'Battery very low',
    'mon.calculating': 'calculating…',
    'mon.cycles': 'Cycles',
    'mon.health': 'Health',
    'mon.procs': 'Top processes',
    'mon.proc': 'Process',
    'mon.procCpu': 'CPU',
    'mon.procScale': 'Each wedge is CPU against the busiest process listed',
    'mon.procMem': 'Memory',
    'mon.peak': 'peak {v}',
    'mon.load1': '1 min',
    'mon.load5': '5 min',
    'mon.load15': '15 min',
    'mon.loadAvg1': 'Load, 1 min',
    'mon.iface': 'Interface',
    'mon.disk': 'Disk',
    'mon.cpuHistory': 'CPU usage over time',
    'mon.memHistory': 'Memory use over time',
    'mon.netHistory': 'Network traffic over time',
    'mon.diskHistory': 'Disk activity over time',
    'mon.batHistory': 'Battery level over time',
    // v0.6 GPU
    'mon.gpu': 'GPU usage',
    'mon.gpuHistory': 'GPU usage over time',
    'gpu.title': 'GPU',
    'gpu.renderer': 'Renderer',
    'gpu.tiler': 'Tiler',
    'gpu.memory': 'GPU memory',
    'gpu.coresL': 'Cores',
    'gpu.cores': { one: '{n} core', other: '{n} cores' },
    'legend.user': 'User',
    'legend.sys': 'System',
    'legend.idle': 'Idle',
    'legend.app': 'App',
    'legend.wired': 'Wired',
    'legend.compressed': 'Compressed',
    'legend.free': 'Available',
    'legend.down': 'Download',
    'legend.up': 'Upload',
    'legend.read': 'Read',
    'legend.write': 'Write',
    'legend.level': 'Level',
    'axis.ago': '{n} min ago',
    'axis.mid': '{n} min ago',
    'axis.now': 'now',

    // v0.5: the apps using the most memory, and quitting one of them
    'mem.apps': 'Apps using the most memory',
    'mem.about': '~{bytes}',
    'mem.quit': 'Quit',
    'mem.quitAria': 'Quit {name}',
    'mem.reason.system': 'System app',
    'mem.reason.self': 'G-Care',
    'mem.reason.noid': 'No bundle ID',
    'mem.reason.unsupported': 'macOS only',
    'mem.note': 'Each figure adds up all of an app’s processes. Memory they share can be counted twice, so Activity Monitor may show less.',
    'mem.loading': 'Listing the running apps…',
    'mem.none': 'No apps found',
    'mem.confirmTitle': 'Quit the app?',
    'mem.confirmQ': "G-Care asks '{name}' to quit.",
    'mem.confirmNote': 'If it has unsaved documents, the app asks you first.',
    'mem.confirmMem': 'Memory',
    'mem.confirmProcs': 'Processes',
    'mem.quitting': "Quitting '{name}'…",
    'mem.freed': "'{name}' quit, about {bytes} freed",
    'mem.freedNone': "'{name}' quit",
    'mem.stillRunning': "'{name}' is still running — check the app’s save dialog",
    'mem.denied': 'Automation permission is needed',
    'mem.deniedHow': 'Allow G-Care in System Settings › Privacy & Security › Automation.',
    'mem.openSettings': 'Open Settings',
    'mem.failed': "'{name}' could not be quit: {error}",
    'mem.notListed': 'The app is no longer in the list. The list has been read again.',
    'mem.busy': 'Another app is being quit.',
    'mem.otherCopy': "Another copy of '{name}' is running, so G-Care cannot tell which one to quit. Quit it from the app itself.",
    'mem.cannot': 'This app cannot be quit: {reason}',
    'dash.memApps': '{name} {bytes} and {n} more',
    'dash.memApp': '{name} {bytes}',
    'dash.cleanUp': 'Clean up',

    'mod.caches': 'App caches',
    'mod.caches.desc': "Contents of each app's cache folder. Apps rebuild them as needed.",
    'mod.logs': 'Logs',
    'mod.logs.desc': 'Log files and folders written by apps.',
    'mod.installers': 'Old installers',
    'mod.installers.desc': 'Disk images, packages and archives in Downloads older than the set number of days.',
    'mod.devcaches': 'Developer caches',
    'mod.devcaches.desc': 'Xcode DerivedData, simulator caches and the Homebrew, npm, Yarn, pnpm, pip, Go and Cargo caches.',
    'mod.trash': 'Trash',
    'mod.trash.desc': 'What is in the Trash. Emptying it cannot be undone.',
    'note.contents': 'Contents only; the folder is kept',
    'note.contentsShort': 'contents only',
    'note.trash': 'Emptied, not moved, by the Finder, together with the Trash of every other volume. This cannot be undone.',
    'note.trashShort': 'emptied',
    'note.recent': 'recent',
    'note.recentWhy': 'Changed in the last day: an app may still be using it',

    'modules.title': 'Modules',
    'modules.aria': 'Cleanup modules',
    'modules.included': 'Included in the next scan',
    'modules.notScanned': 'Not scanned',
    'modules.scanAria': 'Scan {name}',
    'modules.nothing': 'nothing',
    'modules.permWhy': 'Deleted permanently (see Settings)',
    'modules.perm': 'permanent',
    'modules.emptyTrash': 'Empty Trash',
    'modules.inTrash': '{bytes} in the Trash',
    'modules.trashEmpty': 'The Trash is empty',
    'modules.sizeAfterScan': 'Size known after a scan',
    'modules.denied': '{folders} could not be read',

    'idle.title': 'Find what can go',
    'idle.text': 'G-Care lists every item before anything is moved. Switch modules on or off on the left.',
    'idle.scan': 'Scan',
    'scan.failed': 'The scan failed.',
    'scan.phase': 'Scanning…',
    'scan.cancel': 'Cancel',

    'results.canGo': '{bytes} can go',
    'results.nothing': 'Nothing to clean up',
    'results.nothingSub': 'The modules switched on found nothing to remove. Scanned {when}.',
    'results.selectSafe': 'Select safe items',
    'results.scanAgain': 'Scan Again',
    'results.selectAllIn': 'Select all in {name}',
    'results.notReadable': '{folders} not readable',
    'results.select': 'Select {name}',
    'results.nothingReadable': 'Nothing readable was found.',
    'results.nothingFound': 'Nothing found.',
    'results.problems': '{problems} while reading: {err}',
    'results.noneSelected': 'Nothing selected',
    'results.deletePermN': 'Delete {items} permanently',
    'results.moveToTrash': 'Move to Trash',

    'confirm.deleteQ': 'Delete {items} permanently?',
    'confirm.moveQ': 'Move {items} to the Trash?',
    'confirm.title': 'Move to the Trash?',
    'confirm.deletedPerm': 'deleted permanently',
    'confirm.noteAllPerm': 'They are deleted at once and cannot be put back.',
    'confirm.noteSomePerm': 'Items from {names} are deleted permanently. The rest go to the Trash, where you can put them back.',
    'confirm.noteTrash': 'Items go to the Trash. You can put them back.',
    'confirm.deletePerm': 'Delete Permanently',
    'dlg.cancel': 'Cancel',
    'dlg.close': 'Close',

    'apply.deleting': 'Deleting…',
    'apply.moving': 'Moving to the Trash…',
    'applied.stopped': 'Cleanup stopped',
    'applied.nothing': 'Nothing could be removed',
    'applied.deleted': 'Deleted {items}',
    'applied.moved': 'Moved {items} to the Trash',
    'applied.cleaned': 'Cleaned up {items}',
    'applied.failedPart': '{items} could not be removed. ',
    'applied.freed': '{bytes} freed',
    'applied.onceEmptied': ' once the Trash is emptied',
    'applied.factTrashed': 'Moved to Trash',
    'applied.factDeleted': 'Deleted',
    'applied.factFailed': 'Failed',
    'applied.factFreed': 'Freed',
    'applied.errorsTitle': '{items} could not be removed',
    'applied.unknownError': 'Unknown error',
    'applied.reveal': 'Reveal',
    'applied.done': 'Done',

    'trash.title': 'Empty the Trash?',
    'trash.all': 'Everything in the Trash is deleted.',
    'trash.inTrash': '{bytes} in this Mac’s Trash',
    'trash.empty': 'The Trash is empty.',
    'trash.note': 'This also empties the Trash of every connected disk, such as external drives. Everything in them is deleted for good. This cannot be undone.',
    'trash.go': 'Empty Trash',
    'trash.emptied': 'Emptied the Trash, {bytes} freed',

    'history.sub': 'Every cleanup G-Care has done, newest first.',
    'history.empty': 'No history yet. Finished cleanups appear here.',
    'history.trash': 'Emptied the Trash',
    'history.deletedPerm': '{items} deleted permanently',
    'history.cleaned': 'Cleaned {modules}',
    'history.nothingRemoved': 'nothing removed',
    'history.failedPart': '{items} failed',
    'history.noDetails': 'No details were kept.',
    'history.uninstalled': "Uninstalled '{app}'",

    'apps.sub': 'Move an app and the files it left in your Library to the Trash.',
    'apps.listAria': 'Installed apps',
    'apps.search': 'Search apps',
    'apps.refresh': 'Refresh',
    'apps.count': '{apps}, listed {ago}',
    'apps.loading': 'Listing apps…',
    'apps.none': 'No apps found',
    'apps.noMatch': 'No app matches',
    'apps.store': 'App Store',
    'apps.reason.apple': 'macOS app',
    'apps.reason.self': 'G-Care itself',
    'apps.reason.running': 'Running — quit it first',
    'apps.reason.volume': 'On an external volume',
    'apps.reason.noid': 'No bundle id',
    'apps.nameOnly': 'name only',
    'apps.nameOnlyWhy': 'Found by the app\'s name alone: it may belong to another app',
    'apps.idleTitle': 'Choose an app',
    'apps.idleText': 'G-Care lists the app and the files it keeps in your Library before anything is moved. Nothing outside your home folder is touched.',
    'apps.finding': 'Looking for the app’s files…',
    'apps.cannotRemove': 'This app cannot be removed: {reason}',
    'apps.files': 'App and related files',
    'apps.selectAll': 'Select all files',
    'apps.select': 'Select {name}',
    'apps.uninstall': 'Uninstall',
    'apps.confirmTitle': 'Uninstall the app?',
    'apps.confirmQ': "Move '{name}' and {files} ({bytes}) to the Trash?",
    'apps.confirmFilesQ': "Move {files} of '{name}' ({bytes}) to the Trash?",
    'apps.removed': "Uninstalled '{name}'",
    'apps.removedPart': "'{name}' was only partly removed",
    'apps.notRemoved': "'{name}' could not be removed",
    'apps.running': 'The app is open. Quit it first.',
    'cat.app': 'App',
    'cat.support': 'Support files',
    'cat.cache': 'Cache',
    'cat.prefs': 'Preferences',
    'cat.container': 'Container',
    'cat.logs': 'Logs',
    'cat.state': 'Saved state',
    'cat.login': 'Login item',
    'cat.other': 'Other',

    'settings.sub': 'Saved as you change them.',
    'settings.general': 'General',
    'settings.language': 'Language',
    'settings.languageWhy': 'The language of G-Care’s screens, menus and notifications.',
    'lang.system': 'System (follows macOS)',
    'lang.en': 'English',
    'lang.ko': '한국어',
    'settings.watching': 'Watching',
    'settings.diskWarn': 'Disk warning level',
    'settings.diskWarnWhy': 'A volume this full shows a warning and a notification.',
    'settings.diskBad': 'Disk critical level',
    'settings.diskBadWhy': 'Above the warning level. Alerts clear again 3 points below each level.',
    'settings.watchNetwork': 'Watch network volumes (NAS)',
    'settings.watchNetworkWhy': 'Alerts for mounted NAS shares. Disconnected ones are only shown.',
    'settings.memoryAlerts': 'Memory pressure alerts',
    'settings.memoryAlertsWhy': 'Notify when macOS reports memory pressure.',
    'settings.sampleSec': 'Sample interval',
    'settings.sampleSecWhy': 'How often disk, memory and CPU are read.',
    'settings.liveSec': 'Refresh interval',
    'settings.liveSecWhy': 'How often the Monitor, the popover and the menu bar figures update. 1 second costs the most CPU.',
    'settings.menuBarItems': 'Menu bar items',
    'settings.menuBarItemsWhy': 'Each item switched on gets its own place in the menu bar: a mini graph, its figure, or both, as set below.',
    'settings.menuBarGraphs': 'Mini graphs',
    'settings.menuBarGraphsWhy': 'Each item shows a small colour graph of its recent readings in place of its icon.',
    'settings.menuBarText': 'Figures next to the graph',
    'settings.menuBarTextWhy': 'The figure, such as 23% or ↓1.2M ↑80K, next to each item. With both off, the menu bar shows the icons only.',
    'mbi.storage': 'Storage',
    'mbi.cpu': 'CPU',
    'mbi.gpu': 'GPU',
    'mbi.memory': 'Memory',
    'mbi.network': 'Network',
    'mbi.diskio': 'Disk I/O',
    'mbi.battery': 'Battery',
    'settings.menuBar': 'Storage item shows',
    'settings.menuBarWhy': 'The figure the storage item shows in the menu bar.',
    'menuBar.disk': 'Disk used (fullest volume)',
    'menuBar.cpu': 'CPU usage',
    'menuBar.memory': 'Memory used',
    'menuBar.none': 'None',
    'settings.popoverMode': 'When you click a menu bar item, show',
    'settings.popoverModeWhy': 'That item’s details under it, or every reading at once as in earlier versions.',
    'popoverMode.item': 'That item only',
    'popoverMode.all': 'Everything',
    'settings.login': 'Open G-Care at login',
    'settings.loginWhy': 'Starts quietly in the menu bar.',
    'settings.cleaning': 'Cleaning',
    'settings.installerDays': 'Installer age',
    'settings.installerDaysWhy': 'Disk images, packages and archives in Downloads older than this are listed.',
    'settings.pctUsed': '{n}% used',
    'settings.permanent': 'Delete permanently instead of moving to the Trash',
    'settings.permanentWhy': 'Off, items go to the Trash and can be put back. On, they are gone at once: faster, and nothing to empty later.',
    'settings.permAria': 'Delete {name} permanently',
    'settings.updates': 'Updates',
    'settings.autoUpdate': 'Check for updates automatically',
    'settings.autoUpdateWhy': 'New versions are downloaded in the background and installed when you quit.',
    'settings.checkNow': 'Check Now',
    'settings.noUpdates': 'Updates are not available in this build.',
    'settings.autoInMenu': 'Switched on or off in the G-Care menu: Check for Updates Automatically.',

    'up.title': 'A new version is available',
    'up.later': 'Later',
    'up.restart': 'Restart to Update',
    'up.checking': 'Checking for updates…',
    'up.upToDate': 'G-Care is up to date',
    'up.latest': 'Version {v} is the latest.',
    'up.ok': 'OK',
    'up.cannotCheck': 'Could not check for updates',
    'up.unreachable': 'The update server could not be reached. Check the internet connection, then Try Again.',
    'up.tryAgain': 'Try Again',
    'up.download': 'Download',
    'up.autoOff': 'Automatic updates are off, so it has not been downloaded yet.',
    'up.downloading': 'Downloading and checking the update…',
    'up.waitCleanup': 'Wait until the cleanup has finished',
    'up.hintBusy': 'A cleanup is running — it will be installed after you quit G-Care.',
    'up.hintLater': 'Choose Later and it installs when you quit G-Care.',
    'up.installFailed': 'The update could not be installed.',
    'up.restarting': 'Restarting…',

    'err.lost': 'Lost the connection to G-Care. Check that the app is running — this screen comes back by itself when it reconnects.',
    'err.expired': 'Session expired.',
    'err.generic': 'Something went wrong ({code})',

    'n.items': { one: '{n} item', other: '{n} items' },
    'n.files': { one: '{n} file', other: '{n} files' },
    'n.apps': { one: '{n} app', other: '{n} apps' },
    'n.adminFiles': { one: '{n} system-wide file needs admin rights and is left alone', other: '{n} system-wide files need admin rights and are left alone' },
    'n.modules': { one: '{n} module', other: '{n} modules' },
    'n.folders': { one: '{n} folder', other: '{n} folders' },
    'n.cores': { one: '{n} core', other: '{n} cores' },
    'n.procs': { one: '{n} process', other: '{n} processes' },
    'n.problems': { one: '{n} problem', other: '{n} problems' },
    'n.seconds': { one: '{n} second', other: '{n} seconds' },
    'n.minutes': { one: '{n} minute', other: '{n} minutes' },
    'n.days': { one: '{n} day', other: '{n} days' },
    'n.oneYear': '1 year',
  },
  ko: {
    'tagline': '감시 · 정리 · Mac을 깔끔하게',
    'nav.screens': '화면',
    'nav.dashboard': '대시보드',
    'nav.monitor': '모니터',
    'nav.clean': '정리',
    'nav.apps': '앱 삭제',
    'nav.history': '기록',
    'nav.settings': '설정',
    'scanNow': '지금 스캔',
    'update.ready': '업데이트 준비됨',
    'update.readyV': '업데이트 {v} 준비됨',
    'update.availableV': '업데이트 {v} 사용 가능',
    'update.clickDownload': '클릭하여 다운로드',
    'update.downloadingV': '{v} 다운로드 중',
    'update.downloadingPct': '{v} 다운로드 중 {pct}%',

    'health.waiting': '첫 측정을 기다리는 중',
    'health.fine': '모두 정상',
    'health.more': '외 {n}개',
    'alert.disk': '{name} {pct}% 사용 중',
    'alert.memWarn': '메모리 압박 주의',
    'alert.memBad': '메모리 압박 위험',
    'sampled': '{ago} 측정',
    'since': '{when}부터',
    'ago.s': '{n}초 전',
    'ago.min': '{n}분 전',
    'ago.h': '{n}시간 전',
    'ago.d': '{n}일 전',
    'uptime.dh': '{d}일 {h}시간',
    'uptime.hm': '{h}시간 {m}분',
    'uptime.m': '{m}분',
    'dur.s': '{s}초',
    'dur.ms': '{m}분 {s}초',
    'dur.hm': '{h}시간 {m}분',

    'fda.text': '일부 폴더를 읽을 수 없습니다. 시스템 설정 › 개인정보 보호 및 보안 › 전체 디스크 접근 권한에서 G-Care를 허용하면 포함됩니다.',
    'fda.open': '시스템 설정 열기',

    'card.system': '시스템',
    'card.external': '외장',
    'card.nas': 'NAS',
    'card.notConnected': '연결 안 됨',
    'card.lastSeen': '마지막 확인',
    'card.levelOk': '정상',
    'card.levelWarn': '공간 부족',
    'card.levelBad': '거의 가득 참',
    'card.forget': '목록에서 지우기',
    'card.used': '사용',
    'card.usedOf': '{total} 중 사용',
    'card.ofTotal': '{total} 중 {used}',
    'card.disks': '디스크',
    'card.memory': '메모리',
    'card.pressureBad': '압박 위험',
    'card.pressureWarn': '압박 주의',
    'card.pressureOK': '압박 정상',
    'card.cpu': 'CPU 부하',
    'card.cpuUsage': 'CPU 사용률',
    'card.now': '현재',
    'card.oneMin': '1분',
    'card.uptime': '가동 시간',
    'card.lastClean': '마지막 정리',
    'card.noneYet': '아직 없음',
    'card.view': '보기',
    'card.nothingCleaned': '이 Mac에서 아직 정리한 항목이 없습니다.',
    'ro.used': '사용',
    'ro.free': '남음',
    'ro.user': '사용자',
    'ro.system': '시스템',
    'ro.load1': '부하 1분',
    'ro.since': '시작 시각',
    'ro.items': '항목',
    'ro.files': '파일',
    'ro.when': '날짜',
    'ro.modules': '모듈',
    'ro.found': '찾은 크기',
    'ro.progress': '진행률',
    'ro.done': '처리',
    'ro.size': '크기',
    'ro.canGo': '정리 가능',
    'results.scannedAt': '{when} 스캔',
    'ro.selected': '선택',
    'ro.finished': '끝난 시각',
    'ro.bundleId': '번들 ID',
    'ro.version': '버전',
    'ro.inAll': '전체 크기',
    'dash.scan': '쓸모없는 파일 찾기',
    'dash.hint': '목록을 먼저 보여 드린 뒤에만 제거합니다. 항목은 휴지통으로 이동합니다.',

    'bar.cleaning': '정리 중',
    'bar.progress': '{total}개 중 {done}개',
    'bar.scanningPath': '{path} 스캔 중…',
    'bar.scanning': '스캔 중…',
    'bar.connecting': '연결 중…',
    'bar.watchingWait': '첫 측정 대기',
    'bar.watching': '감시 중',
    'bar.sampled': '{ago} 측정',
    'bar.disk': '디스크',
    'bar.memory': '메모리',
    'bar.cpu': 'CPU',

    'mon.sub': '{n}마다 갱신, 최근 {span} 표시',
    'mon.cpu': 'CPU 사용률',
    'mon.user': '사용자',
    'mon.sys': '시스템',
    'mon.idle': '유휴',
    'mon.memory': '메모리',
    'mon.app': '앱 메모리',
    'mon.wired': '와이어드',
    'mon.compressed': '압축됨',
    'mon.free': '사용 가능',
    'mon.swapIn': '스왑 인',
    'mon.swapOut': '스왑 아웃',
    'mon.network': '네트워크',
    'mon.down': '다운로드',
    'mon.up': '업로드',
    'mon.sessionDown': '이번 세션 다운로드',
    'mon.sessionUp': '이번 세션 업로드',
    'mon.diskio': '디스크 I/O',
    'mon.read': '읽기',
    'mon.write': '쓰기',
    'mon.battery': '배터리',
    'mon.bat.charging': '충전 중',
    'mon.bat.discharging': '배터리 사용 중',
    'mon.bat.charged': '충전 완료',
    'mon.bat.ac': '전원 연결됨',
    'mon.bat.finishing': '충전 마무리 중',
    'mon.timeLeftL': '남은 시간',
    'mon.timeToFullL': '완충까지',
    'mon.batLow': '배터리 부족',
    'mon.batVeryLow': '배터리 매우 부족',
    'mon.calculating': '계산 중…',
    'mon.cycles': '사이클',
    'mon.health': '건강',
    'mon.procs': '상위 프로세스',
    'mon.proc': '프로세스',
    'mon.procCpu': 'CPU',
    'mon.procScale': '웨지는 목록에서 가장 바쁜 프로세스 대비 CPU입니다',
    'mon.procMem': '메모리',
    'mon.peak': '최고 {v}',
    'mon.load1': '1분',
    'mon.load5': '5분',
    'mon.load15': '15분',
    'mon.loadAvg1': '부하 1분',
    'mon.iface': '인터페이스',
    'mon.disk': '디스크',
    'mon.cpuHistory': 'CPU 사용률 추이',
    'mon.memHistory': '메모리 사용 추이',
    'mon.netHistory': '네트워크 트래픽 추이',
    'mon.diskHistory': '디스크 활동 추이',
    'mon.batHistory': '배터리 수준 추이',
    // v0.6 GPU
    'mon.gpu': 'GPU 사용률',
    'mon.gpuHistory': 'GPU 사용률 추이',
    'gpu.title': 'GPU',
    'gpu.renderer': '렌더러',
    'gpu.tiler': '타일러',
    'gpu.memory': 'GPU 메모리',
    'gpu.coresL': '코어',
    'gpu.cores': '{n}개 코어',
    'legend.user': '사용자',
    'legend.sys': '시스템',
    'legend.idle': '유휴',
    'legend.app': '앱',
    'legend.wired': '와이어드',
    'legend.compressed': '압축됨',
    'legend.free': '사용 가능',
    'legend.down': '다운로드',
    'legend.up': '업로드',
    'legend.read': '읽기',
    'legend.write': '쓰기',
    'legend.level': '수준',
    'axis.ago': '{n}분 전',
    'axis.mid': '{n}분 전',
    'axis.now': '지금',

    'mem.apps': '메모리를 많이 쓰는 앱',
    'mem.about': '약 {bytes}',
    'mem.quit': '종료',
    'mem.quitAria': '{name} 종료',
    'mem.reason.system': '시스템 앱',
    'mem.reason.self': 'G-Care',
    'mem.reason.noid': '번들 ID 없음',
    'mem.reason.unsupported': 'macOS에서만 가능',
    'mem.note': '앱의 모든 프로세스를 더한 값입니다. 함께 쓰는 메모리가 두 번 세어질 수 있어 활동 상태 보기보다 크게 나올 수 있습니다.',
    'mem.loading': '실행 중인 앱 목록을 만드는 중…',
    'mem.none': '앱을 찾지 못했습니다',
    'mem.confirmTitle': '앱을 종료하시겠습니까?',
    'mem.confirmQ': "'{name}' 앱을 종료합니다.",
    'mem.confirmNote': '저장하지 않은 문서가 있으면 앱이 먼저 물어봅니다.',
    'mem.confirmMem': '메모리',
    'mem.confirmProcs': '프로세스',
    'mem.quitting': "'{name}' 종료 중…",
    'mem.freed': "'{name}' 종료, 약 {bytes} 확보",
    'mem.freedNone': "'{name}' 종료됨",
    'mem.stillRunning': "'{name}' 아직 실행 중 — 앱의 저장 확인 창을 확인하십시오",
    'mem.denied': '자동화 권한이 필요합니다',
    'mem.deniedHow': '시스템 설정 › 개인정보 보호 및 보안 › 자동화에서 G-Care를 허용해야 합니다.',
    'mem.openSettings': '설정 열기',
    'mem.failed': "'{name}' 종료 실패: {error}",
    'mem.notListed': '앱이 목록에 없습니다. 목록을 다시 읽었습니다.',
    'mem.busy': '다른 앱을 종료하는 중입니다.',
    'mem.otherCopy': "'{name}' 앱이 두 개 이상 실행 중이어서 어느 쪽을 종료할지 구분할 수 없습니다. 앱에서 직접 종료해야 합니다.",
    'mem.cannot': '이 앱은 종료할 수 없습니다: {reason}',
    'dash.memApps': '{name} {bytes} 외 {n}개',
    'dash.memApp': '{name} {bytes}',
    'dash.cleanUp': '정리하기',

    'mod.caches': '앱 캐시',
    'mod.caches.desc': '각 앱의 캐시 폴더 내용입니다. 앱이 필요할 때 다시 만듭니다.',
    'mod.logs': '로그',
    'mod.logs.desc': '앱이 기록한 로그 파일과 폴더입니다.',
    'mod.installers': '오래된 설치 파일',
    'mod.installers.desc': '다운로드 폴더에서 설정한 일수보다 오래된 디스크 이미지, 패키지, 압축 파일입니다.',
    'mod.devcaches': '개발 캐시',
    'mod.devcaches.desc': 'Xcode DerivedData, 시뮬레이터 캐시, 그리고 Homebrew, npm, Yarn, pnpm, pip, Go, Cargo 캐시입니다.',
    'mod.trash': '휴지통',
    'mod.trash.desc': '휴지통에 있는 항목입니다. 비우면 되돌릴 수 없습니다.',
    'note.contents': '내용만 삭제하고 폴더는 유지합니다',
    'note.contentsShort': '내용만',
    'note.trash': '휴지통으로 이동하지 않고 Finder가 바로 비웁니다. 다른 모든 볼륨의 휴지통도 함께 비워지며, 되돌릴 수 없습니다.',
    'note.trashShort': '비움',
    'note.recent': '최근',
    'note.recentWhy': '지난 하루 사이 변경됨: 앱이 아직 사용 중일 수 있습니다',

    'modules.title': '모듈',
    'modules.aria': '정리 모듈',
    'modules.included': '다음 스캔에 포함',
    'modules.notScanned': '스캔 안 함',
    'modules.scanAria': '{name} 스캔',
    'modules.nothing': '없음',
    'modules.permWhy': '영구 삭제됨 (설정 참조)',
    'modules.perm': '영구 삭제',
    'modules.emptyTrash': '휴지통 비우기',
    'modules.inTrash': '휴지통에 {bytes}',
    'modules.trashEmpty': '휴지통이 비어 있습니다',
    'modules.sizeAfterScan': '스캔 후 크기 표시',
    'modules.denied': '{folders}를 읽을 수 없음',

    'idle.title': '쓸모없는 파일 찾기',
    'idle.text': 'G-Care는 항목을 옮기기 전에 모두 목록으로 보여 줍니다. 왼쪽에서 모듈을 켜거나 끌 수 있습니다.',
    'idle.scan': '스캔',
    'scan.failed': '스캔에 실패했습니다.',
    'scan.phase': '스캔 중…',
    'scan.cancel': '취소',

    'results.canGo': '{bytes} 정리 가능',
    'results.nothing': '정리할 항목 없음',
    'results.nothingSub': '켜 둔 모듈에서 제거할 항목을 찾지 못했습니다. {when}에 스캔했습니다.',
    'results.selectSafe': '안전한 항목 선택',
    'results.scanAgain': '다시 스캔',
    'results.selectAllIn': '{name} 모두 선택',
    'results.notReadable': '{folders} 읽기 불가',
    'results.select': '{name} 선택',
    'results.nothingReadable': '읽을 수 있는 항목이 없습니다.',
    'results.nothingFound': '찾은 항목이 없습니다.',
    'results.problems': '읽는 동안 문제 {problems}: {err}',
    'results.noneSelected': '선택된 항목 없음',
    'results.deletePermN': '{items} 영구 삭제',
    'results.moveToTrash': '휴지통으로 이동',

    'confirm.deleteQ': '{items}을 영구 삭제하시겠습니까?',
    'confirm.moveQ': '{items}을 휴지통으로 이동하시겠습니까?',
    'confirm.title': '휴지통으로 이동하시겠습니까?',
    'confirm.deletedPerm': '영구 삭제',
    'confirm.noteAllPerm': '즉시 삭제되며 되돌릴 수 없습니다.',
    'confirm.noteSomePerm': '{names}의 항목은 영구 삭제됩니다. 나머지는 휴지통으로 이동하며 되돌릴 수 있습니다.',
    'confirm.noteTrash': '항목은 휴지통으로 이동하며 되돌릴 수 있습니다.',
    'confirm.deletePerm': '영구 삭제',
    'dlg.cancel': '취소',
    'dlg.close': '닫기',

    'apply.deleting': '삭제 중…',
    'apply.moving': '휴지통으로 이동 중…',
    'applied.stopped': '정리 중단됨',
    'applied.nothing': '제거한 항목 없음',
    'applied.deleted': '{items} 삭제됨',
    'applied.moved': '{items} 휴지통으로 이동됨',
    'applied.cleaned': '{items} 정리됨',
    'applied.failedPart': '{items} 제거 실패. ',
    'applied.freed': '{bytes} 확보',
    'applied.onceEmptied': ' (휴지통을 비우면)',
    'applied.factTrashed': '휴지통으로 이동',
    'applied.factDeleted': '삭제',
    'applied.factFailed': '실패',
    'applied.factFreed': '확보',
    'applied.errorsTitle': '{items}을 제거할 수 없음',
    'applied.unknownError': '알 수 없는 오류',
    'applied.reveal': 'Finder에서 보기',
    'applied.done': '완료',

    'trash.title': '휴지통을 비우시겠습니까?',
    'trash.all': '휴지통의 모든 항목이 삭제됩니다.',
    'trash.inTrash': '이 Mac의 휴지통에 {bytes}',
    'trash.empty': '휴지통이 비어 있습니다.',
    'trash.note': '외장 디스크 등 연결된 모든 디스크의 휴지통도 함께 비웁니다. 모든 항목이 영구 삭제되며 되돌릴 수 없습니다.',
    'trash.go': '휴지통 비우기',
    'trash.emptied': '휴지통을 비워 {bytes} 확보',

    'history.sub': 'G-Care가 수행한 모든 정리, 최신순.',
    'history.empty': '아직 기록이 없습니다. 완료된 정리가 여기에 표시됩니다.',
    'history.trash': '휴지통 비움',
    'history.deletedPerm': '{items} 영구 삭제',
    'history.cleaned': '{modules} 정리',
    'history.nothingRemoved': '제거한 항목 없음',
    'history.failedPart': '{items} 실패',
    'history.noDetails': '세부 내용이 남아 있지 않습니다.',
    'history.uninstalled': "'{app}' 삭제",

    'apps.sub': '앱과 라이브러리에 남긴 파일을 함께 휴지통으로 옮깁니다.',
    'apps.listAria': '설치된 앱',
    'apps.search': '앱 검색',
    'apps.refresh': '새로 고침',
    'apps.count': '{apps}, {ago} 목록 작성',
    'apps.loading': '앱 목록을 만드는 중…',
    'apps.none': '앱을 찾지 못했습니다',
    'apps.noMatch': '일치하는 앱 없음',
    'apps.store': 'App Store',
    'apps.reason.apple': 'macOS 앱',
    'apps.reason.self': 'G-Care 자신',
    'apps.reason.running': '실행 중 — 먼저 종료해야 합니다',
    'apps.reason.volume': '외장 볼륨에 있음',
    'apps.reason.noid': '번들 ID 없음',
    'apps.nameOnly': '이름만 일치',
    'apps.nameOnlyWhy': '앱 이름으로만 찾은 파일: 다른 앱의 것일 수 있습니다',
    'apps.idleTitle': '앱 선택',
    'apps.idleText': 'G-Care는 앱과 라이브러리의 관련 파일을 옮기기 전에 모두 목록으로 보여 줍니다. 홈 폴더 밖은 건드리지 않습니다.',
    'apps.finding': '앱의 파일을 찾는 중…',
    'apps.cannotRemove': '이 앱은 삭제할 수 없습니다: {reason}',
    'apps.files': '앱과 관련 파일',
    'apps.selectAll': '모든 파일 선택',
    'apps.select': '{name} 선택',
    'apps.uninstall': '삭제',
    'apps.confirmTitle': '앱을 삭제하시겠습니까?',
    'apps.confirmQ': "'{name}'과 관련 파일 {n}개({bytes})를 휴지통으로 옮깁니다.",
    'apps.confirmFilesQ': "'{name}'의 파일 {n}개({bytes})를 휴지통으로 옮깁니다.",
    'apps.removed': "'{name}' 삭제 완료",
    'apps.removedPart': "'{name}' 일부만 삭제됨",
    'apps.notRemoved': "'{name}' 삭제 실패",
    'apps.running': '앱이 열려 있습니다. 먼저 종료해야 합니다.',
    'cat.app': '앱',
    'cat.support': '지원 파일',
    'cat.cache': '캐시',
    'cat.prefs': '환경설정',
    'cat.container': '컨테이너',
    'cat.logs': '로그',
    'cat.state': '저장된 상태',
    'cat.login': '로그인 항목',
    'cat.other': '기타',

    'settings.sub': '변경하면 바로 저장됩니다.',
    'settings.general': '일반',
    'settings.language': '언어',
    'settings.languageWhy': 'G-Care의 화면, 메뉴, 알림에 쓰는 언어입니다.',
    'lang.system': '시스템 (macOS 따름)',
    'lang.en': 'English',
    'lang.ko': '한국어',
    'settings.watching': '감시',
    'settings.diskWarn': '디스크 경고 수준',
    'settings.diskWarnWhy': '볼륨이 이만큼 차면 경고와 알림을 표시합니다.',
    'settings.diskBad': '디스크 위험 수준',
    'settings.diskBadWhy': '경고 수준보다 높아야 합니다. 알림은 각 수준보다 3포인트 아래로 내려가면 해제됩니다.',
    'settings.watchNetwork': '네트워크 볼륨(NAS) 감시',
    'settings.watchNetworkWhy': '마운트된 NAS 공유에 알림을 보냅니다. 연결이 끊긴 볼륨은 표시만 합니다.',
    'settings.memoryAlerts': '메모리 압박 알림',
    'settings.memoryAlertsWhy': 'macOS가 메모리 압박을 보고하면 알립니다.',
    'settings.sampleSec': '측정 간격',
    'settings.sampleSecWhy': '디스크, 메모리, CPU를 읽는 주기입니다.',
    'settings.liveSec': '갱신 주기(초)',
    'settings.liveSecWhy': '모니터, 팝오버, 메뉴 막대 수치를 갱신하는 주기입니다. 1초는 CPU를 가장 많이 씁니다.',
    'settings.menuBarItems': '메뉴 막대 항목',
    'settings.menuBarItemsWhy': '켠 항목마다 메뉴 막대에 자리가 하나씩 생깁니다. 아래 설정에 따라 미니 그래프, 수치 또는 둘 다 표시됩니다.',
    'settings.menuBarGraphs': '미니 그래프',
    'settings.menuBarGraphsWhy': '각 항목의 아이콘 자리에 최근 측정값을 작은 컬러 그래프로 표시합니다.',
    'settings.menuBarText': '그래프 옆 수치',
    'settings.menuBarTextWhy': '각 항목 옆에 23%, ↓1.2M ↑80K 같은 수치를 표시합니다. 둘 다 끄면 메뉴 막대에는 아이콘만 표시됩니다.',
    'mbi.storage': '저장 공간',
    'mbi.cpu': 'CPU',
    'mbi.gpu': 'GPU',
    'mbi.memory': '메모리',
    'mbi.network': '네트워크',
    'mbi.diskio': '디스크 I/O',
    'mbi.battery': '배터리',
    'settings.menuBar': '저장 공간 항목이 보여 주는 값',
    'settings.menuBarWhy': '저장 공간 항목이 메뉴 막대에 보여 주는 수치입니다.',
    'menuBar.disk': '디스크 사용량 (가장 찬 볼륨)',
    'menuBar.cpu': 'CPU 사용률',
    'menuBar.memory': '메모리 사용량',
    'menuBar.none': '없음',
    'settings.popoverMode': '항목을 누르면 보여 줄 내용',
    'settings.popoverModeWhy': '그 항목의 세부 정보만 항목 아래에 보여 주거나, 이전 버전처럼 모든 측정값을 한꺼번에 보여 줍니다.',
    'popoverMode.item': '그 항목만',
    'popoverMode.all': '전체',
    'settings.login': '로그인 시 실행',
    'settings.loginWhy': '메뉴 막대에서 조용히 시작합니다.',
    'settings.cleaning': '정리',
    'settings.installerDays': '설치 파일 보관 기간',
    'settings.installerDaysWhy': '다운로드 폴더에서 이보다 오래된 디스크 이미지, 패키지, 압축 파일을 표시합니다.',
    'settings.pctUsed': '{n}% 사용',
    'settings.permanent': '휴지통으로 이동하지 않고 영구 삭제',
    'settings.permanentWhy': '끄면 항목이 휴지통으로 이동하며 되돌릴 수 있습니다. 켜면 즉시 삭제됩니다. 더 빠르고, 나중에 비울 필요가 없습니다.',
    'settings.permAria': '{name} 영구 삭제',
    'settings.updates': '업데이트',
    'settings.autoUpdate': '자동으로 업데이트 확인',
    'settings.autoUpdateWhy': '새 버전을 백그라운드에서 다운로드하고 종료할 때 설치합니다.',
    'settings.checkNow': '지금 확인',
    'settings.noUpdates': '이 빌드에서는 업데이트를 사용할 수 없습니다.',
    'settings.autoInMenu': 'G-Care 메뉴의 ‘자동으로 업데이트 확인’에서 켜거나 끕니다.',

    'up.title': '새 버전이 있습니다',
    'up.later': '나중에',
    'up.restart': '다시 실행하여 업데이트',
    'up.checking': '업데이트 확인 중…',
    'up.upToDate': 'G-Care가 최신 버전입니다',
    'up.latest': '{v} 버전이 최신입니다.',
    'up.ok': '확인',
    'up.cannotCheck': '업데이트를 확인할 수 없음',
    'up.unreachable': '업데이트 서버에 연결할 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도하십시오.',
    'up.tryAgain': '다시 시도',
    'up.download': '다운로드',
    'up.autoOff': '자동 업데이트가 꺼져 있어 아직 다운로드하지 않았습니다.',
    'up.downloading': '업데이트를 다운로드하고 확인하는 중…',
    'up.waitCleanup': '정리가 끝날 때까지 기다리십시오.',
    'up.hintBusy': '정리가 진행 중입니다. G-Care를 종료하면 설치됩니다.',
    'up.hintLater': '‘나중에’를 선택하면 G-Care를 종료할 때 설치됩니다.',
    'up.installFailed': '업데이트를 설치할 수 없습니다.',
    'up.restarting': '다시 실행 중…',

    'err.lost': 'G-Care와의 연결이 끊어졌습니다. 앱이 실행 중인지 확인하십시오. 다시 연결되면 이 화면은 저절로 돌아옵니다.',
    'err.expired': '세션이 만료되었습니다.',
    'err.generic': '문제가 발생했습니다 ({code})',

    'n.items': '{n}개 항목',
    'n.files': '파일 {n}개',
    'n.apps': '앱 {n}개',
    'n.adminFiles': '시스템 전체 파일 {n}개는 관리자 권한이 필요하여 그대로 둡니다',
    'n.modules': '{n}개 모듈',
    'n.folders': '{n}개 폴더',
    'n.cores': '{n}개 코어',
    'n.procs': '프로세스 {n}개',
    'n.problems': '{n}건',
    'n.seconds': '{n}초',
    'n.minutes': '{n}분',
    'n.days': '{n}일',
    'n.oneYear': '1년',
  },
};

let LANG = 'en';

// resolveLang applies the setting: "ko" / "en" as asked, "system" follows
// the browser (the desktop app's language, which follows macOS).
function resolveLang(setting) {
  if (setting === 'ko' || setting === 'en') return setting;
  return String(navigator.language || '').toLowerCase().startsWith('ko') ? 'ko' : 'en';
}

const fill = (s, vars) => vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;

// t(key, vars) is the string for the current language, with {vars} filled
// in; English when the key is missing in Korean, the key itself if nowhere.
function t(key, vars) {
  let s = STRINGS[LANG][key] ?? STRINGS.en[key] ?? key;
  if (typeof s !== 'string') s = s.other;
  return fill(s, vars);
}

// tn(key, vars) is t() as DOM nodes: a {var} named in bold is wrapped in <b>.
function tn(key, vars, bold) {
  let s = STRINGS[LANG][key] ?? STRINGS.en[key] ?? key;
  if (typeof s !== 'string') s = s.other;
  const out = [];
  for (const part of s.split(/(\{\w+\})/)) {
    const m = /^\{(\w+)\}$/.exec(part);
    if (!m) { if (part) out.push(part); continue; }
    const v = m[1] in vars ? vars[m[1]] : part;
    out.push(bold && bold.includes(m[1]) ? h('b', {}, v) : v);
  }
  return out;
}

// Module names, descriptions and item notes: the engine's English, or the
// dictionary's wording for the known ids and notes.
const modName = (m) => (m && STRINGS[LANG]['mod.' + m.id]) || (m && m.name) || '';
const modDesc = (m) => (m && STRINGS[LANG]['mod.' + m.id + '.desc']) || (m && m.description) || '';
function noteText(note) {
  if (/^Contents only/i.test(note)) return t('note.contents');
  if (/^Emptied, not moved/i.test(note)) return LANG === 'ko' ? t('note.trash') : note;
  return note;
}

// ── numbers, bytes and times ────────────────────────────────────────────

let nf, dfLong, dfDay;
function buildFormatters() {
  const loc = LANG === 'ko' ? 'ko-KR' : 'en-US';
  nf = new Intl.NumberFormat(loc);
  dfLong = new Intl.DateTimeFormat(loc, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  dfDay = new Intl.DateTimeFormat(loc, { year: 'numeric', month: 'short', day: 'numeric' });
}
buildFormatters();
const num = (n) => nf.format(n || 0);
// plural(3, 'items') → "3 items" / "3개 항목"
function plural(n, key) {
  const k = key.includes('.') ? key : 'n.' + key; // 'cores' → n.cores; a full key ('gpu.cores') as it is
  const v = STRINGS[LANG][k] ?? STRINGS.en[k];
  const s = typeof v === 'string' ? v : (n === 1 ? v.one : v.other);
  return fill(s, { n: num(n) });
}

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1000) return n + ' B';
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let i = -1;
  do { n /= 1000; i++; } while (n >= 1000 && i < units.length - 1);
  return n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2) + ' ' + units[i];
}

// Bytes per second: "1.2 MB/s"
const fmtRate = (n) => fmtBytes(n) + '/s';
// setRate writes a headline rate as the figure and a small unit ("2.32"
// then "KB/s" at 12px), as the popovers do, so the number keeps its 36px
// in a half-width column; '' is the "—" while waiting.
function setRate(id, v) {
  const el = $(id);
  if (!el || el.dataset.sig === v) return;
  el.dataset.sig = v;
  el.title = v;
  if (!v) { el.textContent = '—'; return; }
  const i = v.lastIndexOf(' ');
  el.replaceChildren(i > 0 ? v.slice(0, i) : v, i > 0 ? h('small', {}, v.slice(i + 1)) : '');
}

// An app's memory the way Activity Monitor and the v0.5 spec write it:
// binary units, one decimal: 3435973837 → "3.2 GB", 966367642 → "0.9 GB";
// under 0.1 GB in whole MB. (A sum of RSS, so always shown as "about".)
function fmtMem(n) {
  n = Number(n) || 0;
  const gb = n / 1073741824;
  if (gb >= 0.095) return gb.toFixed(1) + ' GB';
  return Math.max(0, Math.round(n / 1048576)) + ' MB';
}

// Minutes as "1 h 20 m" / "35 m" (battery time estimates)
function fmtMin(min) {
  min = Math.max(0, Math.round(min));
  return min >= 60 ? t('uptime.hm', { h: Math.floor(min / 60), m: min % 60 }) : t('uptime.m', { m: min });
}

function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return t('dur.s', { s: sec });
  if (sec < 3600) return t('dur.ms', { m: Math.floor(sec / 60), s: sec % 60 });
  return t('dur.hm', { h: Math.floor(sec / 3600), m: Math.floor((sec % 3600) / 60) });
}

// Uptime in the units people use for it: "3 h 12 m", "5 d 4 h".
function fmtUptime(sec) {
  sec = Math.max(0, Math.round(sec));
  const d = Math.floor(sec / 86400), hh = Math.floor((sec % 86400) / 3600), mm = Math.floor((sec % 3600) / 60);
  if (d > 0) return t('uptime.dh', { d, h: hh });
  if (hh > 0) return t('uptime.hm', { h: hh, m: mm });
  return t('uptime.m', { m: mm });
}

// "12 s ago", "3 min ago", "2 h ago"
function fmtAgo(iso) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return t('ago.s', { n: s });
  if (s < 3600) return t('ago.min', { n: Math.floor(s / 60) });
  if (s < 86400) return t('ago.h', { n: Math.floor(s / 3600) });
  return t('ago.d', { n: Math.floor(s / 86400) });
}

const fmtWhen = (iso) => dfLong.format(new Date(iso));

// The home folder is written as "~" the way the Finder's path bar does.
function tilde(p) {
  if (!p) return '';
  const home = state.home;
  if (home && (p === home || p.startsWith(home + '/'))) return '~' + p.slice(home.length);
  return p;
}
// Long paths are cut at the front (the end is what tells folders apart).
// The mark keeps punctuation such as a leading "/" where it belongs.
const tailPath = (p) => '‎' + p;

// Present only inside the desktop app (see desktop/preload.js). In a plain
// browser everything below that uses it is simply skipped.
const native = window.gcareNative || null;
if (native) document.body.classList.add('native');

// Preferences live in the engine (see /api/settings), so they survive
// restarts in the desktop app, whose window address changes every launch.
const store = {
  data: {},
  queue: Promise.resolve(),
  async load() {
    try { this.data = await api('/api/settings'); } catch { /* start with defaults */ }
  },
  get(key, fallback) { return this.data[key] ?? fallback; },
  set(key, value) {
    this.data[key] = value;
    const patch = { [key]: JSON.parse(JSON.stringify(value)) };
    this.queue = this.queue.then(() => api('/api/settings', patch)).then((saved) => { this.data = saved; }).catch(() => {}); // saved in order
  },
  // patch sends only the fields given and resolves with the saved settings
  // (or rejects with the validation message).
  patch(fields) {
    const p = this.queue.then(() => api('/api/settings', fields)).then((saved) => { this.data = saved; return saved; });
    this.queue = p.catch(() => {});
    return p;
  },
};

// ── server calls ────────────────────────────────────────────────────────

function block(msg) { $('blocker-msg').textContent = msg; $('blocker').hidden = false; }
function unblock() { $('blocker').hidden = true; }

async function api(path, body) {
  const opt = body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  };
  let res;
  try {
    res = await fetch(path, opt);
  } catch (e) {
    block(t('err.lost'));
    throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    block(data.error || t('err.expired'));
    throw new Error('unauthorized');
  }
  unblock();
  if (!res.ok) {
    const err = new Error(data.error || t('err.generic', { code: res.status }));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// ── state ───────────────────────────────────────────────────────────────

const state = {
  screen: 'dashboard',
  status: null,     // last /api/status
  modules: [],      // /api/modules
  home: '',         // the home folder (from the scan snapshot)
  scan: null,       // scan snapshot, or null when idle
  apply: null,      // apply snapshot, or null when idle
  sel: new Set(),   // selected item ids of the current scan
  seenScan: '',     // the scan id the selection was made for
  history: [],
  apps: [],         // /api/apps
  appsAt: '',       // when that list was made
  appsLoading: false,
  appsErr: '',
  appPick: '',      // the path of the app chosen on the left
  appBusy: false,   // POST /api/apps/scan in flight
  appScan: null,    // {app, scan, adminOnly} from /api/apps/scan, or null
  appBlocked: null, // {app, reason} when the chosen app may not be removed
  appSel: new Set(),// selected item ids of the app scan
  memTop: null,     // the dashboard's top three memory apps, read under memory pressure
};
const FINISHED = ['done', 'failed', 'cancelled'];
const modById = (id) => state.modules.find((m) => m.id === id);

// ── navigation ──────────────────────────────────────────────────────────

function setTitle() {
  document.title = state.screen === 'dashboard' ? 'G-Care' : 'G-Care — ' + t('nav.' + state.screen);
}

function showScreen(name) {
  state.screen = name;
  $('app').dataset.screen = name;
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== 'screen-' + name;
  for (const b of document.querySelectorAll('.nav')) {
    if (b.dataset.screen === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  setTitle();
  if (name === 'history') loadHistory();
  if (name === 'apps' && !state.apps.length && !state.appsLoading) loadApps(false);
  if (name === 'settings') renderSettings();
  if (name === 'dashboard') pollStatus();
  if (name === 'monitor' || name === 'dashboard') startLive(); else stopLive(); // both draw from /api/live
  if (name === 'monitor') startMemApps(); else stopMemApps(); // the apps list is read only while it is on view
  window.scrollTo(0, 0);
}
for (const b of document.querySelectorAll('.nav')) b.addEventListener('click', () => showScreen(b.dataset.screen));

// ── status: dashboard and the status bar ────────────────────────────────

let statusTimer = 0;
async function pollStatus() {
  clearTimeout(statusTimer);
  if (document.visibilityState === 'visible') {
    try {
      state.status = await api('/api/status');
      if (state.screen === 'dashboard' && underPressure(state.status.memory)) await loadMemTop();
      else state.memTop = null;
      renderStatus();
    } catch { /* shown by api() */ }
  }
  statusTimer = setTimeout(pollStatus, 5000);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pollStatus(); });

// A level as a tally dot: nothing to report is the hollow grey circle (no
// green check: the ordinary screen shows no colour but the graphs).
const levelTone = (level) => level === 'bad' || level === 'warn' ? level : '';

// alertText words an alert from its kind, name and percentage; the
// engine's English text is the fallback for anything else.
function alertText(a) {
  if (a.kind === 'disk') return t('alert.disk', { name: a.name, pct: a.pct });
  if (a.kind === 'memory') return t(a.level === 'bad' ? 'alert.memBad' : 'alert.memWarn');
  return a.text || '';
}

function healthText(health, first) {
  if (first) return t('health.waiting');
  if (!health.kind) return health.level === 'ok' || !health.text ? t('health.fine') : health.text;
  let s = alertText(health);
  if (health.more > 0) s += ' (' + t('health.more', { n: health.more }) + ')';
  return s;
}

// a share of a total as a wedge fraction (0–1)
const share = (pct) => Math.max(0, Math.min(100, Number(pct) || 0)) / 100;
const diskLevelText = (level) => t(level === 'bad' ? 'card.levelBad' : level === 'warn' ? 'card.levelWarn' : 'card.levelOk');

function renderStatus() {
  const st = state.status;
  if (!st) return;
  const health = st.health || { level: 'ok', text: '' };
  const first = !st.disks || !st.disks.length;
  $('health').dataset.level = first ? 'wait' : health.level;
  setDot($('health-dot'), first ? '' : levelTone(health.level));
  $('health-text').textContent = healthText(health, first);
  $('health-when').textContent = first ? '' : t('sampled', { ago: fmtAgo(st.at) });

  $('fda-banner').hidden = st.fullDiskAccess !== 'missing';

  const alerts = st.alerts || [];
  $('alerts').hidden = !alerts.length;
  $('alerts').replaceChildren(...alerts.map((a) => h('li', { 'data-level': a.level }, h('i', { class: 'td ' + levelTone(a.level), 'aria-hidden': 'true' }), h('span', {}, alertText(a)), h('span', { class: 'when' }, t('since', { when: fmtWhen(a.since) })))));

  // Each card: the headline figure, a zone wedge for a share of a whole,
  // and a readout (name above, value below). The level is a tally dot and
  // its words in the head; the wedge itself stays grey.
  const cards = [];
  for (const d of st.disks || []) {
    // A network volume carries the NAS tag; one that is not mounted now
    // is dimmed, keeps its last figures and can be forgotten.
    const net = d.kind === 'network', off = net && d.connected === false;
    const w = wedge();
    const card = h('div', { class: 'card' + (off ? ' off' : ''), 'data-level': d.level },
      h('div', { class: 'card-head' }, icon('disk'), h('span', { class: 'card-name', title: d.source ? d.path + ' · ' + d.source : d.path }, d.name),
        net ? h('span', { class: 'card-kind' }, t('card.nas')) : d.name === 'System' ? null : h('span', { class: 'card-kind' }, t(d.kind === 'system' ? 'card.system' : 'card.external')),
        off ? tally('', t('card.notConnected')) : tally(levelTone(d.level), diskLevelText(d.level))),
      h('div', { class: 'card-big' }, d.pct + '%', h('small', {}, t('card.usedOf', { total: fmtBytes(d.total) }))),
      w,
      off
        ? h('div', { class: 'card-foot' }, ro([[t('card.lastSeen'), d.lastSeen ? fmtAgo(d.lastSeen) : '—']], 'tight'), h('button', { class: 'link', type: 'button', onclick: (e) => forgetVolume(d.path, e.target) }, t('card.forget')))
        : ro([[t('ro.used'), fmtBytes(d.used)], [t('ro.free'), fmtBytes(d.free)]], 'tight'));
    setWedge(w, share(d.pct));
    w.classList.toggle('dim', off);
    cards.push(card);
  }
  if (first) {
    cards.push(h('div', { class: 'card' },
      h('div', { class: 'card-head' }, icon('disk'), h('span', { class: 'card-name' }, t('card.disks')), tally('', t('health.waiting'))),
      h('div', { class: 'card-big' }, '—'),
      wedge()));
  }
  const m = st.memory || {};
  const pLevel = m.pressure === 'critical' ? 'bad' : m.pressure === 'warn' ? 'warn' : 'ok';
  const pText = t(m.pressure === 'critical' ? 'card.pressureBad' : m.pressure === 'warn' ? 'card.pressureWarn' : 'card.pressureOK');
  const memW = wedge();
  const mem = h('div', { class: 'card', 'data-level': pLevel },
    h('div', { class: 'card-head' }, icon('memory'), h('span', { class: 'card-name' }, t('card.memory')), first ? null : tally(levelTone(pLevel), pText)),
    h('div', { class: 'card-big' }, first ? '—' : m.pct + '%', h('small', {}, first ? t('card.used') : t('card.usedOf', { total: fmtBytes(m.total) }))),
    h('div', { class: 'graph spark44', id: 'dash-spark-mem' }),
    memW,
    first ? h('div', { class: 'card-sub' }, t('health.waiting')) : ro([[t('ro.used'), fmtBytes(m.used)], [t('legend.free'), fmtBytes(m.free)]], 'tight'), // memory's remainder is "Available", as the Monitor and the popover call it
    first ? null : dashMemLine(st, m));
  if (!first) setWedge(memW, share(m.pct));
  cards.push(mem);
  const c = st.cpu || {};
  // With a live sample the figure is the real usage (user + sys) and the
  // load is the secondary number; until then the load-based estimate.
  const live = !first && c.usage && typeof c.usage.user === 'number';
  const cpuW = wedge();
  const cpu = h('div', { class: 'card' },
    h('div', { class: 'card-head' }, icon('cpu'), h('span', { class: 'card-name' }, t(live ? 'card.cpuUsage' : 'card.cpu')), h('span', { class: 'card-kind' }, t(live ? 'card.now' : 'card.oneMin'))),
    h('div', { class: 'card-big' }, first ? '—' : c.pct + '%', first || live ? null : h('small', {}, plural(c.cores, 'cores'))),
    h('div', { class: 'graph spark44', id: 'dash-spark-cpu' }),
    cpuW,
    first ? h('div', { class: 'card-sub' }, t('health.waiting')) : live
      ? ro([[t('ro.user'), c.usage.user.toFixed(1) + '%'], [t('ro.system'), c.usage.sys.toFixed(1) + '%'], [t('ro.load1'), (c.load1 ?? 0).toFixed(2)]], 'tight')
      : ro([[t('ro.load1'), (c.load1 ?? 0).toFixed(2)], [t('mon.load5'), (c.load5 ?? 0).toFixed(2)], [t('mon.load15'), (c.load15 ?? 0).toFixed(2)]], 'tight'));
  if (!first) setWedge(cpuW, share(c.pct));
  cards.push(cpu);
  cards.push(h('div', { class: 'card' },
    h('div', { class: 'card-head' }, icon('clock'), h('span', { class: 'card-name' }, t('card.uptime'))),
    h('div', { class: 'card-big' }, first ? '—' : fmtUptime(st.uptimeSec)),
    first ? h('div', { class: 'card-sub' }, t('health.waiting')) : ro([[t('ro.since'), fmtWhen(new Date(Date.now() - st.uptimeSec * 1000).toISOString())]], 'tight')));
  const lc = st.lastClean;
  cards.push(h('div', { class: 'card' },
    h('div', { class: 'card-head' }, icon('broom'), h('span', { class: 'card-name' }, t('card.lastClean'))),
    h('div', { class: 'card-big' }, lc ? fmtBytes(lc.bytes) : t('card.noneYet')),
    lc
      ? h('div', { class: 'card-foot' }, ro([[t('ro.items'), num(lc.items)], [t('ro.when'), fmtWhen(lc.at)]], 'tight'), h('button', { class: 'link', type: 'button', onclick: () => showScreen('history') }, t('card.view')))
      : h('div', { class: 'card-sub' }, t('card.nothingCleaned'))));
  $('dash-cards').replaceChildren(...cards);
  drawDashSparks(); // the cards are new nodes: the sparklines are drawn into them again
  renderStatusBar();
}

// Under memory pressure (warn or critical) the dashboard's memory card
// names the app using the most memory: "Google Chrome 3.2 GB and 2 more",
// then a "Clean up" link, which opens the Monitor at its apps card. The apps are the
// top three of /api/memory/apps (read with the status, only then), or
// those the memory alert named when that read failed.
const underPressure = (m) => !!m && (m.pressure === 'warn' || m.pressure === 'critical');
function dashMemLine(st, m) {
  if (!underPressure(m)) return null;
  const alert = (st.alerts || []).find((a) => a.kind === 'memory') || {};
  const top = ((state.memTop && state.memTop.length ? state.memTop : alert.apps) || []).slice(0, 3);
  if (!top.length) return null;
  const vars = { name: top[0].name, bytes: fmtMem(top[0].bytes), n: num(top.length - 1) };
  return h('div', { class: 'card-sub mem-apps-line', id: 'dash-mem-apps' },
    h('span', { title: top.map((a) => a.name + ' ' + fmtMem(a.bytes)).join('\n') }, t(top.length > 1 ? 'dash.memApps' : 'dash.memApp', vars)),
    h('button', { class: 'link', type: 'button', onclick: openMemApps }, t('dash.cleanUp')));
}

// loadMemTop reads the top apps for that line (the engine lists them at
// most every 2 s, so this costs one `ps` per status poll at most).
async function loadMemTop() {
  try { state.memTop = ((await api('/api/memory/apps')).apps || []).slice(0, 3); } catch { state.memTop = null; }
}

// openMemApps shows the Monitor scrolled to the apps card.
function openMemApps() {
  showScreen('monitor');
  requestAnimationFrame(() => $('mon-apps').scrollIntoView({ block: 'start' }));
}

// forgetVolume drops a remembered network volume that is not mounted
// (POST /api/volumes/forget); the card goes with the next status.
async function forgetVolume(path, btn) {
  if (btn) btn.disabled = true;
  try { await api('/api/volumes/forget', { path }); } catch (e) { if (btn) { btn.disabled = false; btn.title = e.message; } return; }
  pollStatus();
}

// The status bar: what G-Care is doing on the left (a cyan tally dot while
// a scan or cleanup runs), the figures that matter on the right. Pairs sit
// side by side with a 1px line between them, not joined by "·".
const stCell = (...kids) => h('span', { class: 'st-cell' }, ...kids);
function renderStatusBar() {
  const st = state.status;
  let left;
  if (state.apply && state.apply.status === 'applying') {
    const p = state.apply.progress || {};
    left = [stCell(h('i', { class: 'td now', 'aria-hidden': 'true' }), t('bar.cleaning')), stCell(tn('bar.progress', { done: num(p.done), total: num(p.total) }, ['done']))];
  } else if (state.scan && state.scan.status === 'scanning') {
    const cur = state.scan.progress && state.scan.progress.current;
    left = [stCell(h('i', { class: 'td now', 'aria-hidden': 'true' }), cur ? t('bar.scanningPath', { path: tilde(cur) }) : t('bar.scanning'))];
  } else if (!st) {
    left = [stCell(t('bar.connecting'))];
  } else if (!st.disks || !st.disks.length) {
    left = [stCell(t('bar.watching')), stCell(t('bar.watchingWait'))];
  } else {
    left = [stCell(t('bar.watching')), stCell(t('bar.sampled', { ago: fmtAgo(st.at) }))];
  }
  $('st-left').replaceChildren(...left);
  const mounted = st && st.disks ? st.disks.filter((d) => d.connected !== false) : [];
  if (mounted.length) {
    const worst = Math.max(...mounted.map((d) => d.pct));
    const c = st.cpu || {};
    $('st-right').replaceChildren(stCell(t('bar.disk'), h('b', {}, worst + '%')), stCell(t('bar.memory'), h('b', {}, (st.memory || {}).pct + '%')), c.usage ? stCell(t('bar.cpu'), h('b', {}, c.pct + '%')) : '');
  } else {
    $('st-right').textContent = '';
  }
}
setInterval(renderStatusBar, 1000); // "sampled 12 s ago" keeps counting

// ── live usage: /api/live every liveSec (Monitor and the dashboard) ─────
//
// /api/live is read while the Monitor or the dashboard is on view: once
// with the engine's history (13 series since v0.6, 150 points), then with ?history=0
// and the new sample is appended to the local ring. Every figure is
// written into the cells that exist, so nothing flickers; the process rows
// keep their identity by pid. The graphs are drawn by graph.js (shared
// with the popover) in the v0.4 palette; an older engine without the new
// history keys (cpuUser, memApp, battery …) gets the single-series graphs.

const LIVE_POINTS = 150;                         // 5 min at 2 s, like the engine's ring
const SERIES = ['cpu', 'memory', 'down', 'up', 'read', 'write', 'cpuUser', 'cpuSys', 'memApp', 'memWired', 'memCompressed', 'battery', 'gpu'];
const live = {
  doc: null,       // the last /api/live document
  hist: null,      // { cpu: [...], ... } oldest first; only the keys the engine sent
  lastAt: '',      // the sample time appended last
  timer: 0,
  on: false,
  reset() { this.hist = null; this.lastAt = ''; },
};

function startLive() {
  live.on = true;
  pollLive();
}
function stopLive() {
  live.on = false;
  clearTimeout(live.timer);
  // The ring is dropped: samples taken while the screen was away are not
  // in it, so the next visit fetches the engine's full history again
  // (as after a liveSec change) rather than closing the gap.
  live.reset();
}

// pctOf is the engine's rule for the memory series: bytes as a percentage
// of the total, one decimal.
const pctOf = (part, total) => total > 0 ? Math.round((Number(part) || 0) / total * 1000) / 10 : 0;

// gapTooLong says the sample at `at` is not the one right after `prev`:
// more than 1.5 intervals lie between them (the window was hidden, a poll
// failed or came late), so appending it would close a gap in the graph.
function gapTooLong(prev, at, sec) {
  const a = Date.parse(prev), b = Date.parse(at);
  return Number.isFinite(a) && Number.isFinite(b) && b - a > 1.5 * sec * 1000;
}

async function pollLive() {
  clearTimeout(live.timer);
  if (!live.on) return;
  if (document.visibilityState === 'visible') {
    try {
      let doc = await api(live.hist ? '/api/live?history=0' : '/api/live');
      if (!doc.history && live.hist && doc.at !== live.lastAt && gapTooLong(live.lastAt, doc.at, Number(doc.interval) || liveSecNow())) {
        // Samples were missed: the engine's history has them, the local ring does not.
        live.reset();
        doc = await api('/api/live');
      }
      live.doc = doc;
      if (doc.history) {
        live.hist = {};
        for (const k of SERIES) if (Array.isArray(doc.history[k])) live.hist[k] = doc.history[k].map(Number).slice(-LIVE_POINTS);
        live.lastAt = doc.at;
      } else if (live.hist && doc.at !== live.lastAt && doc.cpu && doc.cpu.cores) {
        live.lastAt = doc.at;
        const m = doc.memory || {}, b = doc.battery;
        const add = {
          cpu: doc.cpu.pct, cpuUser: doc.cpu.user, cpuSys: doc.cpu.sys,
          memory: m.pct, memApp: pctOf(m.app, m.total), memWired: pctOf(m.wired, m.total), memCompressed: pctOf(m.compressed, m.total),
          down: doc.network.down, up: doc.network.up, read: doc.diskIO.read, write: doc.diskIO.write, battery: b ? b.pct : 0,
          gpu: gpuList(doc).reduce((mx, g) => Math.max(mx, gpuPct(g)), 0), // the engine's rule: the busiest GPU, 0 without one
        };
        for (const k of SERIES) { const a = live.hist[k]; if (!a) continue; a.push(Number(add[k]) || 0); if (a.length > LIVE_POINTS) a.splice(0, a.length - LIVE_POINTS); }
      }
      renderLive();
    } catch { /* shown by api() */ }
  }
  if (!live.on) return; // stopped while the request was out
  const sec = Number(store.get('liveSec', 2)) || 2;
  clearTimeout(live.timer); // a second poll (back on screen) may have run meanwhile: one timer only
  live.timer = setTimeout(pollLive, sec * 1000);
}
// Back on screen (in the desktop app: the window shown again from the menu
// bar): the ring missed every sample taken while hidden, so the engine's
// full history is read again rather than the gap closed (as stopLive does).
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && live.on) { live.reset(); pollLive(); } });

// ── graphs ──────────────────────────────────────────────────────────────
//
// drawGraph (graph.js) draws into a .graph box. The series colours are the
// :root tokens; the x axis reads "5 min ago", "2.5 min ago", "now" from liveSec ×
// 150 points; the y label is the scale's maximum.

const G = { g1: 'var(--g1)', g2: 'var(--g2)', g3: 'var(--g3)' };
const liveSecNow = () => Number(store.get('liveSec', (live.doc && live.doc.interval) || 2)) || 2;
const fmtMinutes = (min) => String(+min.toFixed(2));
function xTicks() {
  const span = LIVE_POINTS * liveSecNow() / 60;
  return [t('axis.ago', { n: fmtMinutes(span) }), t('axis.mid', { n: fmtMinutes(span / 2) }), t('axis.now')];
}
const pct1 = (v) => (Number(v) || 0).toFixed(1) + '%';
const pct0 = (v) => (Number(v) || 0).toFixed(0) + '%';
const peakOf = (...arrays) => { let m = 0; for (const a of arrays) for (const v of a || []) if (v > m) m = v; return m; };
// the battery's graph line and legend dot: series 1 (cyan) normally, amber
// and red only when low (the ordinary screen shows no other colour)
const batteryLevel = (pct) => pct >= 20 ? '' : pct >= 10 ? 'warn' : 'bad';

// cpuSeries / memSeries: stacked when the engine sent the parts, else the total.
function cpuSeries(hist) {
  if (hist.cpuUser && hist.cpuSys) return [{ values: hist.cpuUser, color: G.g1, stack: true, label: t('legend.user') }, { values: hist.cpuSys, color: G.g2, stack: true, label: t('legend.sys') }];
  return [{ values: hist.cpu || [], color: G.g1, label: t('mon.cpu') }];
}
function memSeries(hist) {
  if (hist.memApp && hist.memWired && hist.memCompressed) return [{ values: hist.memApp, color: G.g1, stack: true, label: t('legend.app') }, { values: hist.memWired, color: G.g2, stack: true, label: t('legend.wired') }, { values: hist.memCompressed, color: G.g3, stack: true, label: t('legend.compressed') }];
  return [{ values: hist.memory || [], color: G.g1, label: t('mon.memory') }];
}

// The dashboard's two sparklines: 44px, no axis, no hover.
function drawDashSparks() {
  const hist = live.hist || {};
  const cpuBox = $('dash-spark-cpu'), memBox = $('dash-spark-mem');
  if (cpuBox) drawGraph(cpuBox, { series: cpuSeries(hist), max: 100, height: 44, cap: LIVE_POINTS, hover: false, ariaLabel: t('mon.cpuHistory') });
  if (memBox) drawGraph(memBox, { series: memSeries(hist), max: 100, height: 44, cap: LIVE_POINTS, hover: false, ariaLabel: t('mon.memHistory') });
}

// setText writes only when the text changed, so the screen stays still.
function setText(id, text) {
  const el = typeof id === 'string' ? $(id) : id;
  if (el && el.textContent !== text) el.textContent = text;
}

// miniRows fills a small name / a / b table (interfaces, disks); rows with
// traffic first, the rest after, at most six; hidden when there are none.
function miniRows(tableId, bodyId, items, a, b) {
  const list = (items || []).slice().sort((x, y) => (y[a] + y[b]) - (x[a] + x[b])).slice(0, 6);
  $(tableId).hidden = !list.length;
  $(bodyId).replaceChildren(...list.map((it) => h('tr', {}, h('td', { title: it.name }, it.name), h('td', { class: 'num' }, fmtRate(it[a])), h('td', { class: 'num' }, fmtRate(it[b])))));
}

const BAT_STATES = ['charging', 'discharging', 'charged', 'ac', 'finishing'];

// v0.6 GPU. The live document's gpu is null when the engine reads no GPU
// (Linux, a virtual Mac, ioreg failing; an engine before v0.6 has no key
// at all), else one entry per GPU: name, cores (0: unknown), pct, and
// renderer, tiler, memUsed, memTotal, each null when it was not read. What
// was not read is left out of the card, never shown as 0.
const gpuList = (doc) => doc && Array.isArray(doc.gpu) ? doc.gpu.filter((g) => g && typeof g === 'object' && Number.isFinite(Number(g.pct))) : [];
const gpuPct = (g) => Math.max(0, Math.min(100, Number(g.pct) || 0));
const known = (v) => v != null && Number.isFinite(Number(v));
// "1.2 / 8.0 GB" when the total is known (one unit when both have the
// same: it fits the narrow columns), else "1.2 GB"; '' when unknown
function gpuMem(g) {
  if (!known(g.memUsed)) return '';
  const u = fmtMem(g.memUsed);
  if (!known(g.memTotal) || !(Number(g.memTotal) > 0)) return u;
  const tt = fmtMem(g.memTotal), [un, uu] = u.split(' ');
  return (uu === tt.split(' ')[1] ? un : u) + ' / ' + tt;
}
const gpuShare = (v) => known(v) ? pct0(Math.max(0, Math.min(100, Number(v)))) : '';

// renderGpuCard: hidden without a GPU; one GPU: its name in the head and a
// readout of the figures that were read (cores, renderer, tiler, memory);
// two or more: a row each (name, %, memory).
function renderGpuCard(doc, hist, ticks, GH) {
  const list = gpuList(doc);
  $('mon-gpu').hidden = !list.length;
  if (!list.length) return;
  const multi = list.length > 1, g = list[0];
  const top = pct0(Math.max(...list.map(gpuPct)));
  setText('mon-gpu-pct', top);
  setText('mon-gpu-now', top);
  const kind = multi ? '' : String(g.name || ''); // two or more: the rows carry the names
  setText('mon-gpu-kind', kind); $('mon-gpu-kind').title = kind;
  const cells = multi ? [] : [['mon-gpu-cores', Number(g.cores) > 0 ? num(Number(g.cores)) : ''], ['mon-gpu-renderer', gpuShare(g.renderer)], ['mon-gpu-tiler', gpuShare(g.tiler)], ['mon-gpu-mem', gpuMem(g)]];
  for (const [id, v] of cells) { $(id + '-f').hidden = !v; if (v) setText(id, v); }
  $('mon-gpu-facts').hidden = multi || !cells.some(([, v]) => v);
  $('mon-gpu-list').hidden = !multi;
  if (multi) {
    const view = list.map((x) => [x.name, pct0(gpuPct(x)), gpuMem(x) || '—']);
    const key = JSON.stringify(view);
    const rows = $('mon-gpu-rows');
    if (rows.dataset.key !== key) {
      rows.dataset.key = key;
      rows.replaceChildren(...view.map(([name, pct, mem]) => h('tr', {}, h('td', { title: name }, name), h('td', { class: 'num' }, pct), h('td', { class: 'num' }, mem))));
    }
  }
  drawGraph($('graph-gpu'), { series: [{ values: hist.gpu || [], color: G.g1, label: t('gpu.title') }], max: 100, height: GH, cap: LIVE_POINTS, xTicks: ticks, yLabel: '100%', peak: hist.gpu && hist.gpu.length ? t('mon.peak', { v: pct0(peakOf(hist.gpu)) }) : '', hover: true, format: pct1, ariaLabel: t('mon.gpuHistory') });
}

function renderLive() {
  const doc = live.doc;
  const hist = live.hist || {};
  const sec = liveSecNow();
  // The ring holds LIVE_POINTS samples, so the graphs span 150 × liveSec:
  // 2.5 min at 1 s, 5 min at 2 s, 25 min at 10 s.
  setText('mon-sub', t('mon.sub', { n: plural(sec, 'seconds'), span: plural(LIVE_POINTS * sec / 60, 'minutes') }));
  drawDashSparks();
  if (!doc) return;
  const c = doc.cpu || {}, m = doc.memory || {}, n = doc.network || {}, d = doc.diskIO || {};
  const wait = !c.cores;  // the engine has no sample yet: zeros and empty lists
  $('mon-grid').dataset.wait = wait ? '1' : '0';
  const ticks = xTicks();
  const GH = 96;

  // CPU: user + system stacked, 100 % scale; load 1 / 5 / 15 under it
  setText('mon-cpu-pct', wait ? '—' : pct1(c.pct));
  setText('mon-cpu-cores', wait ? '' : plural(c.cores, 'cores')); // user / system / idle are in the legend
  setText('mon-cpu-user', wait ? '—' : pct1(c.user));
  setText('mon-cpu-sys', wait ? '—' : pct1(c.sys));
  setText('mon-cpu-idle', wait ? '—' : pct1(c.idle));
  setText('mon-cpu-load1', wait ? '—' : (c.load1 ?? 0).toFixed(2));
  setText('mon-cpu-load5', wait ? '—' : (c.load5 ?? 0).toFixed(2));
  setText('mon-cpu-load15', wait ? '—' : (c.load15 ?? 0).toFixed(2));
  const cpuPeak = peakOf(hist.cpu);
  drawGraph($('graph-cpu'), { series: cpuSeries(hist), max: 100, height: GH, cap: LIVE_POINTS, xTicks: ticks, yLabel: '100%', peak: hist.cpu && hist.cpu.length ? t('mon.peak', { v: pct0(cpuPeak) }) : '', hover: true, format: pct1, ariaLabel: t('mon.cpuHistory') });

  // GPU (v0.6), right after the CPU, only when the engine reads one
  renderGpuCard(wait ? null : doc, hist, ticks, GH);

  // Memory: app + wired + compressed stacked (percent of the total), the
  // current split as a bar (a graph: it keeps the series colours), the
  // legend in bytes; the pressure as a tally dot and its words
  const pText = t(m.pressure === 'critical' ? 'card.pressureBad' : m.pressure === 'warn' ? 'card.pressureWarn' : 'card.pressureOK');
  setText('mon-mem-pct', wait ? '—' : m.pct + '%');
  setText('mon-mem-of', wait ? '' : t('card.ofTotal', { used: fmtBytes(m.used), total: fmtBytes(m.total) }));
  $('mon-mem-pressure').hidden = wait;
  setText('mon-mem-pressure-t', wait ? '' : pText);
  $('mon-mem-pressure').dataset.tone = m.pressure === 'critical' ? 'bad' : m.pressure === 'warn' ? 'warn' : 'idle';
  setDot($('mon-mem-pressure-dot'), m.pressure === 'critical' ? 'bad' : m.pressure === 'warn' ? 'warn' : '');
  const total = m.total || 1;
  const segs = $('mon-mem-stack').querySelectorAll('.seg');
  [m.app, m.wired, m.compressed].forEach((v, i) => { const w = wait || !v ? '0%' : Math.max(0, Math.min(100, (v / total) * 100)).toFixed(2) + '%'; if (segs[i].style.width !== w) segs[i].style.width = w; });
  setText('mon-mem-app', wait ? '—' : fmtBytes(m.app));
  setText('mon-mem-wired', wait ? '—' : fmtBytes(m.wired));
  setText('mon-mem-comp', wait ? '—' : fmtBytes(m.compressed));
  setText('mon-mem-free', wait ? '—' : fmtBytes(m.free));
  setText('mon-mem-swapin', wait ? '—' : fmtBytes(m.swapIn));
  setText('mon-mem-swapout', wait ? '—' : fmtBytes(m.swapOut));
  const memPeak = peakOf(hist.memory);
  drawGraph($('graph-mem'), { series: memSeries(hist), max: 100, height: GH, cap: LIVE_POINTS, xTicks: ticks, yLabel: '100%', peak: hist.memory && hist.memory.length ? t('mon.peak', { v: pct0(memPeak) }) : '', hover: true, format: pct1, ariaLabel: t('mon.memHistory') });

  // Network: two lines, the scale from the window's peak
  setRate('mon-net-down', wait ? '' : fmtRate(n.down));
  setRate('mon-net-up', wait ? '' : fmtRate(n.up));
  setText('mon-net-down-l', wait ? '—' : fmtRate(n.down));
  setText('mon-net-up-l', wait ? '—' : fmtRate(n.up));
  const netMax = GCareGraph.niceMax(hist.down, hist.up);
  drawGraph($('graph-net'), { series: [{ values: hist.down || [], color: G.g1, label: t('legend.down') }, { values: hist.up || [], color: G.g2, label: t('legend.up') }], max: netMax, height: GH, cap: LIVE_POINTS, xTicks: ticks, yLabel: fmtRate(netMax), peak: hist.down && hist.down.length ? t('mon.peak', { v: fmtRate(peakOf(hist.down, hist.up)) }) : '', hover: true, format: fmtRate, ariaLabel: t('mon.netHistory') });
  setText('mon-net-total-down', wait ? '—' : fmtBytes(n.totalDown));
  setText('mon-net-total-up', wait ? '—' : fmtBytes(n.totalUp));
  miniRows('mon-net-ifaces', 'mon-net-iface-rows', wait ? [] : n.ifaces, 'down', 'up');

  // Disk I/O
  setRate('mon-disk-read', wait ? '' : fmtRate(d.read));
  setRate('mon-disk-write', wait ? '' : fmtRate(d.write));
  setText('mon-disk-read-l', wait ? '—' : fmtRate(d.read));
  setText('mon-disk-write-l', wait ? '—' : fmtRate(d.write));
  const ioMax = GCareGraph.niceMax(hist.read, hist.write);
  drawGraph($('graph-disk'), { series: [{ values: hist.read || [], color: G.g1, label: t('legend.read') }, { values: hist.write || [], color: G.g2, label: t('legend.write') }], max: ioMax, height: GH, cap: LIVE_POINTS, xTicks: ticks, yLabel: fmtRate(ioMax), peak: hist.read && hist.read.length ? t('mon.peak', { v: fmtRate(peakOf(hist.read, hist.write)) }) : '', hover: true, format: fmtRate, ariaLabel: t('mon.diskHistory') });
  miniRows('mon-disk-disks', 'mon-disk-disk-rows', wait ? [] : d.disks, 'read', 'write');

  // Battery: only on a machine that has one. The graph is always series 1,
  // as in the popover; low (< 20 %) and very low (< 10 %) are said by the
  // tally dot and the words in the head, not by colouring the graph.
  const b = doc.battery;
  $('mon-bat').hidden = !b;
  if (b) {
    setText('mon-bat-pct', b.pct + '%');
    setText('mon-bat-level', b.pct + '%');
    setText('mon-bat-state', t('mon.bat.' + (BAT_STATES.includes(b.state) ? b.state : b.charging ? 'charging' : b.plugged ? 'ac' : 'discharging')));
    let when = '', whenL = '';
    if (b.state === 'discharging' || (!b.charging && !b.plugged)) { whenL = t('mon.timeLeftL'); when = b.timeToEmptyMin > 0 ? fmtMin(b.timeToEmptyMin) : t('mon.calculating'); }
    else if (b.charging) { whenL = t('mon.timeToFullL'); when = b.timeToFullMin > 0 ? fmtMin(b.timeToFullMin) : t('mon.calculating'); }
    $('mon-bat-time-f').hidden = !when;
    setText('mon-bat-time-l', whenL);
    setText('mon-bat-time', when || '—');
    const low = batteryLevel(b.pct);
    $('mon-bat-low').hidden = !low;
    $('mon-bat-low').dataset.tone = low || 'idle';
    setDot($('mon-bat-low-dot'), low);
    setText('mon-bat-low-t', low === 'bad' ? t('mon.batVeryLow') : low === 'warn' ? t('mon.batLow') : '');
    // An older engine keeps no battery history: the card then shows the
    // current level (legend, figures) without a graph that would stay empty.
    const hasBatHist = Array.isArray(hist.battery);
    $('graph-bat').hidden = !hasBatHist;
    if (hasBatHist) drawGraph($('graph-bat'), { series: [{ values: hist.battery, color: G.g1, label: t('legend.level') }], max: 100, height: GH, cap: LIVE_POINTS, xTicks: ticks, yLabel: '100%', hover: true, format: pct0, ariaLabel: t('mon.batHistory') });
    setText('mon-bat-cycles', num(b.cycles));
    setText('mon-bat-health', b.health > 0 ? b.health + '%' : '—');
  }

  layoutMonGrid();
  renderProcs(doc.processes || []);
}

// layoutMonGrid (v0.6): the half-width cards pair up in order (CPU | GPU,
// Network | Disk I/O, …). With the GPU card shown, one of them can be left
// alone in its row (Memory before the full-width apps card on a Mac
// without a battery, the battery last on one with); that card then takes
// the whole row instead of leaving a hole beside it, and the cards keep
// their order. Without a GPU nothing changes (v0.5's layout).
function layoutMonGrid() {
  const grid = $('mon-grid'), gpu = !$('mon-gpu').hidden;
  let alone = null; // a half-width card waiting for a partner
  const lonely = new Set();
  for (const card of grid.children) {
    if (!card.classList.contains('card') || card.hidden) continue;
    if (card.classList.contains('wide')) { if (alone) lonely.add(alone); alone = null; }
    else alone = alone ? null : card;
  }
  if (alone) lonely.add(alone);
  for (const card of grid.children) card.classList.toggle('span', gpu && lonely.has(card));
}

// renderProcs keeps one <tr> per pid and updates its cells; rows are moved,
// not rebuilt, when the order changes, and dropped when a pid leaves. The
// CPU share is a row wedge (grey), relative to the busiest process shown,
// as in the popovers (the CPU header's tooltip says so). The figure has a
// fixed width so the wedges start on one vertical.
const procRows = new Map();
function renderProcs(procs) {
  const tbody = $('mon-proc-rows');
  const seen = new Set();
  let maxCpu = 0;
  for (const p of procs) if (p.cpu > maxCpu) maxCpu = p.cpu;
  procs.slice(0, 12).forEach((p, i) => {
    seen.add(p.pid);
    let row = procRows.get(p.pid);
    if (!row) {
      const bar = wedge('slim');
      row = {
        name: h('span', { class: 'pname' }), pid: h('span', { class: 'pid' }), cpu: h('span', {}), mem: h('td', { class: 'num p-mem' }), bar,
      };
      row.tr = h('tr', { 'data-pid': p.pid }, h('td', { class: 'p-name' }, row.name, row.pid), h('td', { class: 'num p-cpu' }, bar, row.cpu), row.mem);
      procRows.set(p.pid, row);
    }
    setText(row.name, p.name || '');
    row.name.title = p.name || '';
    setText(row.pid, String(p.pid));
    setText(row.cpu, p.cpu.toFixed(1) + '%');
    setText(row.mem, fmtBytes(p.mem));
    setWedge(row.bar, maxCpu > 0 ? p.cpu / maxCpu : 0);
    if (tbody.children[i] !== row.tr) tbody.insertBefore(row.tr, tbody.children[i] || null);
  });
  for (const [pid, row] of procRows) if (!seen.has(pid)) { row.tr.remove(); procRows.delete(pid); }
}

// ── memory apps: the Monitor's "Apps using the most memory" card (v0.5) ─
//
// GET /api/memory/apps every liveSec while the Monitor is on view: the
// top eight apps (helper processes added to their app), largest first.
// One row per app, kept by its path, so a Quit button keeps its focus
// across refreshes; the row wedge (grey) is relative to the first app. Quit
// asks first (the quit dialog), then POST /api/memory/quit {path} — the
// path of the row clicked, nothing else — and GET /api/memory/quit every
// second while the engine says "waiting" (up to 15 s, then 5 s to measure
// the memory); the result stays as one line under the list. The engine
// asks the app to quit the way ⌘Q does: nothing is ever killed.

const MEM_REASONS = ['system', 'self', 'noid', 'unsupported'];
const memReason = (r) => MEM_REASONS.includes(r) ? t('mem.reason.' + r) : String(r || '');

const mem = {
  doc: null,     // the last /api/memory/apps
  err: '',
  on: false,     // the Monitor is on view: the list is read every liveSec
  timer: 0,
  rows: new Map(), // path → row nodes
  job: null,     // the quit being followed while it waits ({status, name, path, freedApp, freedSystem, error})
  owner: false,  // this page started it, so this page dismisses it when it ends
  shown: null,   // the finished quit whose result line is on view
  jobTimer: 0,
  ask: null,     // the app the quit dialog asks about
};
const quitBusy = () => !!mem.job && mem.job.status === 'waiting';

function startMemApps() { mem.on = true; pollMemApps(); }
function stopMemApps() { mem.on = false; clearTimeout(mem.timer); }

async function pollMemApps() {
  clearTimeout(mem.timer);
  if (!mem.on) return;
  if (document.visibilityState === 'visible') await loadMemApps();
  if (!mem.on) return;
  clearTimeout(mem.timer); // a second poll (back on screen) may have run meanwhile: one timer only
  mem.timer = setTimeout(pollMemApps, liveSecNow() * 1000);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && mem.on) pollMemApps(); });

async function loadMemApps() {
  try { mem.doc = await api('/api/memory/apps'); mem.err = ''; } catch (e) { mem.err = e.message; }
  renderMemApps();
}

function renderMemApps() {
  const list = $('mon-apps-list');
  const apps = (mem.doc && mem.doc.apps) || [];
  const top = apps.reduce((mx, a) => Math.max(mx, Number(a.bytes) || 0), 0);
  const empty = $('mon-apps-empty');
  empty.hidden = apps.length > 0;
  setText(empty, mem.err && !apps.length ? mem.err : mem.doc ? t('mem.none') : t('mem.loading'));
  const seen = new Set();
  apps.forEach((a, i) => {
    seen.add(a.path);
    let r = mem.rows.get(a.path);
    if (!r) {
      r = { name: h('span', { class: 'mapp-name' }), procs: h('span', { class: 'mapp-procs' }), wedge: wedge('slim'), size: h('span', { class: 'mapp-size' }), act: h('div', { class: 'mapp-act' }) };
      r.li = h('li', { class: 'mapp' }, icon('apps', 'mapp-ico'), h('div', { class: 'mapp-text' }, r.name, r.procs), r.wedge, r.size, r.act);
      mem.rows.set(a.path, r);
    }
    r.app = a;
    setText(r.name, a.name || '');
    r.name.title = a.path && a.path.startsWith('/') ? a.name + '\n' + a.path : a.name || '';
    setText(r.procs, plural(a.procs, 'procs'));
    setText(r.size, t('mem.about', { bytes: fmtMem(a.bytes) }));
    setWedge(r.wedge, top > 0 ? Math.max(0.01, (Number(a.bytes) || 0) / top) : 0);
    renderMemAction(r);
    if (list.children[i] !== r.li) list.insertBefore(r.li, list.children[i] || null);
  });
  for (const [p, r] of mem.rows) if (!seen.has(p)) { r.li.remove(); mem.rows.delete(p); }
}

// renderMemAction: a grey Quit button, or the reason the app may not be
// quit (system app, G-Care itself, no bundle id, not macOS). The button
// is made again only when that changes (or the language), so its focus
// survives the refresh; one quit at a time, so it waits while one runs.
function renderMemAction(r) {
  const a = r.app;
  const key = (a.quittable ? 'quit' : 'r:' + a.reason) + ':' + LANG;
  if (r.actKey !== key) {
    r.actKey = key;
    r.btn = a.quittable ? h('button', { class: 'btn small', type: 'button', onclick: () => askQuit(r.app) }, t('mem.quit')) : null;
    r.act.replaceChildren(r.btn || h('span', { class: 'mapp-reason', title: memReason(a.reason) }, memReason(a.reason)));
  }
  if (r.btn) {
    r.btn.disabled = quitBusy();
    r.btn.setAttribute('aria-label', t('mem.quitAria', { name: a.name }));
  }
  r.li.classList.toggle('blocked', !a.quittable);
}

function askQuit(a) {
  if (!a || !a.quittable || quitBusy()) return;
  mem.ask = a;
  renderQuitDialog();
  $('qd-err').hidden = true;
  $('qd-go').disabled = false;
  if (!$('quit-dlg').open) $('quit-dlg').showModal();
}

function renderQuitDialog() {
  const a = mem.ask;
  if (!a) return;
  $('qd-sum').textContent = t('mem.confirmQ', { name: a.name });
  $('qd-list').replaceChildren(
    h('li', {}, h('span', {}, t('mem.confirmMem')), h('b', {}, t('mem.about', { bytes: fmtMem(a.bytes) }))),
    h('li', {}, h('span', {}, t('mem.confirmProcs')), h('b', {}, num(a.procs))));
}

async function startQuit() {
  const a = mem.ask;
  if (!a) return;
  $('qd-go').disabled = true;
  try {
    const st = await api('/api/memory/quit', { path: a.path });
    $('quit-dlg').close();
    followQuit(st, true);
  } catch (e) {
    const d = e.data || {};
    let msg = e.message;
    if (e.status === 400) { msg = t('mem.notListed'); loadMemApps(); }
    else if (e.status === 403 && d.reason) { msg = t('mem.cannot', { reason: memReason(d.reason) }); loadMemApps(); }
    else if (e.status === 409 && /another app/i.test(d.error || '')) { msg = t('mem.busy'); pollQuit(); }
    else if (e.status === 409 && /another copy/i.test(d.error || '')) msg = t('mem.otherCopy', { name: a.name });
    $('qd-err').textContent = msg;
    $('qd-err').hidden = false;
    $('qd-go').disabled = [400, 403, 409].includes(e.status);
  }
}

// followQuit follows a quit that waits: this page's own (owner), or one
// the popover started (picked up when the page loads or on a 409).
function followQuit(st, owner) {
  mem.job = st;
  mem.owner = owner;
  mem.shown = null;
  clearTimeout(mem.jobTimer);
  if (st.status === 'waiting') mem.jobTimer = setTimeout(pollQuit, 1000);
  else { finishQuit(); return; }
  renderQuitStatus();
  renderMemApps();
}

async function pollQuit() {
  clearTimeout(mem.jobTimer);
  let st;
  try { st = await api('/api/memory/quit'); } catch { mem.jobTimer = setTimeout(pollQuit, 2000); return; }
  if (st.status === 'waiting') {
    if (!mem.job) mem.owner = false; // a quit started elsewhere
    mem.job = st;
    renderQuitStatus();
    renderMemApps();
    mem.jobTimer = setTimeout(pollQuit, 1000);
    return;
  }
  if (st.status === 'idle') { // its owner (the popover) showed it and put it away
    mem.job = null;
    renderQuitStatus();
    loadMemApps();
    return;
  }
  mem.job = st;
  finishQuit();
}

// finishQuit shows the result line, puts the job away in the engine (when
// this page started it) and reads the list again: the app has left it.
function finishQuit() {
  mem.shown = mem.job;
  mem.job = null;
  if (mem.owner) api('/api/memory/quit/dismiss', {}).catch(() => {});
  mem.owner = false;
  renderQuitStatus();
  loadMemApps();
}

function quitView(st) {
  const name = st.name || '';
  switch (st.status) {
    case 'waiting': return { icon: 'clock', tone: 'wait', text: t('mem.quitting', { name }) };
    case 'quit': {
      const b = Number(st.freedSystem) > 0 ? st.freedSystem : st.freedApp;
      return { icon: 'check', tone: 'ok', text: Number(b) > 0 ? t('mem.freed', { name, bytes: fmtMem(b) }) : t('mem.freedNone', { name }) };
    }
    case 'still-running': return { icon: 'alert', tone: 'warn', text: t('mem.stillRunning', { name }) };
    case 'denied': return { icon: 'lock', tone: 'warn', text: t('mem.denied'), denied: true };
    default: return { icon: 'alert', tone: 'bad', text: t('mem.failed', { name, error: st.error || t('applied.unknownError') }) };
  }
}

// The progress and result line under the list. Automation refused: the
// desktop app opens System Settings at Privacy & Security > Automation;
// a browser (or an older shell) gets the way there in words.
function renderQuitStatus() {
  const st = mem.job || mem.shown;
  const box = $('mon-apps-status');
  box.hidden = !st;
  if (!st) return;
  const v = quitView(st);
  box.dataset.tone = v.tone;
  $('mon-apps-status-icon').setAttribute('href', '#i-' + v.icon);
  setText('mon-apps-status-text', v.text);
  $('mon-apps-status-text').title = st.error ? v.text + '\n' + st.error : v.text;
  const canOpen = !!v.denied && !!native && typeof native.openAutomationSettings === 'function';
  $('mon-apps-settings').hidden = !canOpen;
  $('mon-apps-how').hidden = !(v.denied && !canOpen);
  $('mon-apps-status-close').hidden = st.status === 'waiting';
}

$('qd-go').addEventListener('click', startQuit);
$('mon-apps-settings').addEventListener('click', () => native && native.openAutomationSettings && native.openAutomationSettings());
$('mon-apps-status-close').addEventListener('click', () => { mem.shown = null; renderQuitStatus(); });

// ── modules (the left column of Clean) ──────────────────────────────────

async function loadModules() {
  try { state.modules = (await api('/api/modules')).modules; } catch { state.modules = []; }
  renderModules();
}

function moduleResult(id) {
  return state.scan && FINISHED.includes(state.scan.status) ? (state.scan.modules || []).find((m) => m.id === id) : null;
}

function renderModules() {
  const on = store.get('modulesOn', {});
  const busy = scanRunning() || applyRunning();
  $('module-list').replaceChildren(...state.modules.map((m) => {
    const r = moduleResult(m.id);
    const checked = on[m.id] ?? m.defaultOn;
    const sw = h('label', { class: 'switch', title: t(checked ? 'modules.included' : 'modules.notScanned') },
      h('input', { type: 'checkbox', checked, disabled: busy, 'aria-label': t('modules.scanAria', { name: modName(m) }), onchange: (e) => {
        store.set('modulesOn', { ...store.get('modulesOn', {}), [m.id]: e.target.checked });
        renderModules();
      } }), h('span'));
    const size = r ? h('span', { class: 'm-size' + (r.bytes ? '' : ' empty') }, r.bytes ? fmtBytes(r.bytes) : t('modules.nothing')) : null;
    const li = h('li', { class: 'mod' + (checked ? '' : ' off'), 'data-module': m.id }, sw,
      h('div', { class: 'm-name' }, h('span', {}, modName(m)), m.permanent ? h('span', { class: 'm-perm', title: t('modules.permWhy') }, icon('alert'), t('modules.perm')) : null, size),
      h('div', { class: 'm-desc' }, modDesc(m)));
    if (m.id === 'trash') {
      const emptyBtn = h('button', { class: 'btn small', type: 'button', disabled: applyRunning() || (r && !r.bytes), onclick: () => askEmptyTrash(r ? r.bytes : null) }, t('modules.emptyTrash'));
      li.append(h('div', { class: 'm-extra' }, h('span', {}, r ? (r.bytes ? t('modules.inTrash', { bytes: fmtBytes(r.bytes) }) : t('modules.trashEmpty')) : t('modules.sizeAfterScan')), emptyBtn));
    } else if (r && r.denied) {
      li.append(h('div', { class: 'm-extra' }, icon('lock'), h('span', {}, t('modules.denied', { folders: plural(r.denied, 'folders') }))));
    }
    return li;
  }));
}

// ── scan ────────────────────────────────────────────────────────────────

const scanRunning = () => !!state.scan && state.scan.status === 'scanning';
const applyRunning = () => !!state.apply && state.apply.status === 'applying';

let jobTimer = 0;
function scheduleJobs(ms) {
  clearTimeout(jobTimer);
  jobTimer = setTimeout(pollJobs, ms);
}

// pollJobs follows the scan and the cleanup while either is running (every
// 400 ms, like the other GRAY ZONE apps), and once on start-up so a reload
// in the middle of a run shows it again.
async function pollJobs() {
  clearTimeout(jobTimer);
  let scan, apply;
  try {
    [scan, apply] = await Promise.all([api('/api/scan'), api('/api/clean')]);
  } catch {
    scheduleJobs(1500);
    return;
  }
  applySnapshots(scan, apply);
  if (scanRunning() || applyRunning()) scheduleJobs(400);
}

function applySnapshots(scan, apply) {
  const prevScan = state.scan, prevApply = state.apply;
  state.scan = scan && scan.status !== 'idle' ? scan : null;
  state.apply = apply && apply.status !== 'idle' ? apply : null;
  if (state.scan && state.scan.home) state.home = state.scan.home;
  // A new finished scan: start from the safe items.
  if (state.scan && FINISHED.includes(state.scan.status) && state.seenScan !== state.scan.id) {
    state.seenScan = state.scan.id;
    state.sel = new Set(safeIds());
    $('sel-safe').checked = true;
  }
  const scanChanged = JSON.stringify(prevScan && [prevScan.status, prevScan.id]) !== JSON.stringify(state.scan && [state.scan.status, state.scan.id]);
  const applyChanged = JSON.stringify(prevApply && [prevApply.status, prevApply.id]) !== JSON.stringify(state.apply && [state.apply.status, state.apply.id]);
  renderClean(scanChanged || applyChanged);
  renderApps(scanChanged || applyChanged);
  if (applyChanged && state.apply && FINISHED.includes(state.apply.status)) { // "Last cleanup" and the history moved
    pollStatus();
    state.history = [];
    if (isAppApply(state.apply)) loadApps(true); // the app is gone from the list
  }
  if (scanChanged || applyChanged) { renderModules(); renderAppList(); }
}

// Every item that can be ticked: the Trash is handled by its own button.
function allItems() {
  const out = [];
  for (const m of (state.scan && state.scan.modules) || []) if (m.id !== 'trash') for (const it of m.items || []) out.push(it);
  return out;
}
const safeIds = () => allItems().filter((it) => it.safe).map((it) => it.id);

async function startScan() {
  if (scanRunning() || applyRunning()) { showScreen('clean'); return; }
  showScreen('clean');
  $('scan-err').hidden = true;
  const on = store.get('modulesOn', {});
  const ids = state.modules.filter((m) => on[m.id] ?? m.defaultOn).map((m) => m.id);
  if (state.apply && FINISHED.includes(state.apply.status)) api('/api/clean/dismiss', { id: state.apply.id }).catch(() => {});
  try {
    const snap = await api('/api/scan', { modules: ids });
    state.apply = null;
    applySnapshots(snap, { status: 'idle' });
    scheduleJobs(400);
  } catch (e) {
    $('scan-err').textContent = e.message;
    $('scan-err').hidden = false;
    renderClean(true);
  }
}

async function cancelScan() {
  $('btn-scan-cancel').disabled = true;
  try { await api('/api/scan/cancel', {}); } catch { /* shown by api() */ }
}

async function dismissScan() {
  if (state.scan && FINISHED.includes(state.scan.status)) {
    try { await api('/api/scan/dismiss', { id: state.scan.id }); } catch { /* shown by api() */ }
  }
  state.scan = null;
}

// ── the Clean screen ────────────────────────────────────────────────────

// applyOwner says whose the apply in the engine's one slot is: a cleanup
// of the junk scan ('clean'), a removal from the app scan ('apps'), or
// one whose scan is gone ('').
function applyOwner(a) {
  if (!a) return '';
  if (state.appScan && a.scanId === state.appScan.scan.id) return 'apps';
  if (state.scan && a.scanId === state.scan.id) return 'clean';
  return '';
}
const isAppApply = (a) => applyOwner(a) === 'apps';

function renderClean(full) {
  const scan = state.scan, apply = applyOwner(state.apply) === 'clean' ? state.apply : null;
  const mode = apply && apply.status === 'applying' ? 'applying'
    : apply && FINISHED.includes(apply.status) ? 'applied'
    : scan && scan.status === 'scanning' ? 'scanning'
    : scan && scan.status === 'done' ? 'results'
    : 'idle';
  $('clean-idle').hidden = mode !== 'idle';
  $('scan-run').hidden = mode !== 'scanning';
  $('scan-results').hidden = mode !== 'results';
  $('apply-run').hidden = mode !== 'applying';
  $('apply-done').hidden = mode !== 'applied';
  $('denied-banner').hidden = !(scan && FINISHED.includes(scan.status) && scan.denied && mode !== 'applying');
  $('btn-scan').disabled = applyRunning();
  $('btn-scan-now').disabled = scanRunning() || applyRunning();
  $('btn-dash-scan').disabled = scanRunning() || applyRunning();
  $('btn-scan-cancel').disabled = !scanRunning();

  if (mode === 'idle' && scan && scan.status === 'failed' && full) {
    $('scan-err').textContent = scan.error || t('scan.failed');
    $('scan-err').hidden = false;
  }
  if (mode === 'scanning') {
    const p = scan.progress || {};
    $('scan-phase').textContent = t('scan.phase');
    // The wedge counts the modules done (nothing is faked between them: until
    // the first module ends it stays empty, and the file line moves).
    setText('scan-mods', num(p.modulesDone || 0) + ' / ' + num(p.modulesTotal || 0));
    setText('scan-items', num(p.items));
    setText('scan-bytes', fmtBytes(p.bytes));
    setWedge($('scan-track'), p.modulesTotal ? p.modulesDone / p.modulesTotal : 0);
    $('scan-file').textContent = p.current ? tailPath(tilde(p.current)) : '';
    $('scan-file').title = p.current || '';
  }
  if (mode === 'results' && full) renderResults();
  if (mode === 'results') renderSelection();
  if (mode === 'applying') renderApply();
  if (mode === 'applied' && full) renderApplied();
  const n = mode === 'results' ? allItems().length : 0;
  $('nav-clean-badge').hidden = !n;
  $('nav-clean-badge').textContent = n ? num(n) : '';
  renderStatusBar();
}

function renderResults() {
  const scan = state.scan;
  const items = allItems();
  const total = items.reduce((n, it) => n + it.bytes, 0);
  const when = fmtWhen(scan.endedAt || scan.startedAt);
  // With something found: a readout led by the amount that can go (the
  // headline); with nothing: a title and a sentence.
  $('results-title').textContent = items.length ? '' : t('results.nothing');
  $('results-sub').replaceChildren(items.length
    ? ro([[t('ro.canGo'), fmtBytes(total), { big: true }], [t('ro.items'), num(items.length), { sep: true }],
      [t('ro.modules'), num((scan.modules || []).filter((m) => m.id !== 'trash' && m.items && m.items.length).length)]])
    : h('p', { class: 'sub' }, t('results.nothingSub', { when })));
  // The scan time is a quiet line under the readout, not a fourth cell: the
  // readout shares the row with the actions and must not wrap.
  if (items.length) $('results-sub').append(h('p', { class: 'sub' }, t('results.scannedAt', { when })));
  $('results-err').hidden = true;
  const tables = [];
  for (const m of scan.modules || []) {
    if (m.id === 'trash') continue;
    const its = m.items || [];
    const head = h('header', {});
    const all = h('input', { type: 'checkbox', 'aria-label': t('results.selectAllIn', { name: modName(m) }), disabled: !its.length, onchange: (e) => {
      for (const it of its) if (e.target.checked) state.sel.add(it.id); else state.sel.delete(it.id);
      renderSelection();
    } });
    head.append(all, h('strong', {}, modName(m)), h('span', { class: 'count' }, plural(its.length, 'items')));
    if (m.denied) head.append(h('span', { class: 'denied' }, icon('lock'), t('results.notReadable', { folders: plural(m.denied, 'folders') })));
    head.append(h('span', { class: 'size' }, fmtBytes(m.bytes)));
    const box = h('div', { class: 'rtable', 'data-module': m.id }, head);
    if (its.length) {
      const tbody = h('tbody', {});
      for (const it of its) {
        const cb = h('input', { type: 'checkbox', 'aria-label': t('results.select', { name: it.name }), 'data-id': it.id, onchange: (e) => {
          if (e.target.checked) state.sel.add(it.id); else state.sel.delete(it.id);
          renderSelection();
        } });
        tbody.append(h('tr', { 'data-id': it.id },
          h('td', { class: 'c-check' }, cb),
          h('td', { class: 'c-name' },
            h('div', { class: 'nm' }, icon(it.kind === 'dir' ? 'folder' : 'file'), h('span', { title: it.name }, it.name), it.note ? h('span', { class: 'note', title: noteText(it.note) }, shortNote(it.note)) : null, it.safe ? null : h('span', { class: 'note', title: t('note.recentWhy') }, t('note.recent'))),
            h('div', { class: 'pth', title: it.path }, tailPath(tilde(it.path)))),
          h('td', { class: 'c-size' }, fmtBytes(it.bytes)),
          h('td', { class: 'c-mod' }, dfDay.format(new Date(it.modified)))));
      }
      box.append(h('table', {}, h('colgroup', {}, h('col', { class: 'c-check' }), h('col', { class: 'c-name' }), h('col', { class: 'c-size' }), h('col', { class: 'c-mod' })), tbody));
    } else {
      box.append(h('p', { class: 'none' }, t(m.denied ? 'results.nothingReadable' : 'results.nothingFound')));
    }
    if (m.errors && m.errors.length) box.append(h('p', { class: 'errs', title: m.errors.join('\n') }, t('results.problems', { problems: plural(m.errors.length, 'problems'), err: m.errors[0] })));
    tables.push(box);
  }
  $('result-tables').replaceChildren(...tables);
  $('results-foot').hidden = !items.length;
}

// The engine's notes are sentences; the badge shows the gist and the
// tooltip the whole note.
function shortNote(note) {
  if (/^Contents only/i.test(note)) return t('note.contentsShort');
  if (/^Emptied, not moved/i.test(note)) return t('note.trashShort');
  return note.length > 24 ? note.slice(0, 22) + '…' : note;
}

// renderSelection updates the ticks, the totals and the button label from
// state.sel without rebuilding the tables.
function renderSelection() {
  const items = allItems();
  const byId = new Map(items.map((it) => [it.id, it]));
  for (const id of [...state.sel]) if (!byId.has(id)) state.sel.delete(id);
  for (const cb of document.querySelectorAll('#result-tables td.c-check input')) {
    const on = state.sel.has(cb.dataset.id);
    cb.checked = on;
    cb.closest('tr').classList.toggle('off', !on);
  }
  for (const box of document.querySelectorAll('#result-tables .rtable')) {
    const cbs = [...box.querySelectorAll('td.c-check input')];
    const on = cbs.filter((c) => c.checked).length;
    const all = box.querySelector('header input');
    all.checked = cbs.length > 0 && on === cbs.length;
    all.indeterminate = on > 0 && on < cbs.length;
  }
  const safe = safeIds();
  $('sel-safe').checked = safe.length > 0 && state.sel.size === safe.length && safe.every((id) => state.sel.has(id));
  const sel = [...state.sel].map((id) => byId.get(id));
  const bytes = sel.reduce((n, it) => n + it.bytes, 0);
  $('results-count').replaceChildren(sel.length ? ro([[t('ro.selected'), plural(sel.length, 'items')], [t('ro.size'), fmtBytes(bytes)]], 'tight') : t('results.noneSelected'));
  const perm = sel.length > 0 && sel.every((it) => (modById(it.module) || {}).permanent);
  $('apply-label').textContent = perm ? t('results.deletePermN', { items: plural(sel.length, 'items') }) : t('results.moveToTrash');
  $('apply-warn').hidden = !perm;
  $('btn-apply').disabled = !sel.length || applyRunning();
  $('btn-apply').classList.toggle('primary', true);
}

$('sel-safe').addEventListener('change', (e) => {
  state.sel = new Set(e.target.checked ? safeIds() : []);
  renderSelection();
});

// ── applying: confirm, progress, result ─────────────────────────────────

function selectedItems() {
  const byId = new Map(allItems().map((it) => [it.id, it]));
  return [...state.sel].map((id) => byId.get(id)).filter(Boolean);
}

function askApply() {
  const sel = selectedItems();
  if (!sel.length) return;
  const byMod = new Map();
  for (const it of sel) {
    const e = byMod.get(it.module) || { n: 0, bytes: 0 };
    e.n++; e.bytes += it.bytes;
    byMod.set(it.module, e);
  }
  const bytes = sel.reduce((n, it) => n + it.bytes, 0);
  const permMods = [...byMod.keys()].filter((id) => (modById(id) || {}).permanent);
  const allPerm = permMods.length === byMod.size;
  $('cf-title').textContent = t(allPerm ? 'confirm.deleteQ' : 'confirm.moveQ', { items: plural(sel.length, 'items') });
  $('cf-sum').replaceChildren(ro([[t('ro.size'), fmtBytes(bytes)], [t('ro.items'), num(sel.length)]], 'tight'));
  // one row per module: its name (and the permanent-deletion mark), the count, the size
  $('cf-list').replaceChildren(...state.modules.filter((m) => byMod.has(m.id)).map((m) => {
    const e = byMod.get(m.id);
    return h('li', {}, h('span', {}, h('b', {}, modName(m)), m.permanent ? h('span', { class: 'perm' }, icon('alert'), t('confirm.deletedPerm')) : null), h('span', { class: 'cf-n' }, plural(e.n, 'items')), h('span', { class: 'cf-b' }, fmtBytes(e.bytes)));
  }));
  const note = $('cf-note');
  note.classList.toggle('warn', allPerm);
  note.textContent = allPerm
    ? t('confirm.noteAllPerm')
    : permMods.length ? t('confirm.noteSomePerm', { names: permMods.map((id) => modName(modById(id))).join(', ') })
    : t('confirm.noteTrash');
  const go = $('cf-go');
  go.replaceChildren(...[allPerm ? icon('alert', 'warn-ico') : null, t(allPerm ? 'confirm.deletePerm' : 'results.moveToTrash')].filter(Boolean));
  go.disabled = false;
  if (!$('confirm-dlg').open) $('confirm-dlg').showModal();
}

async function startApply() {
  const ids = [...state.sel];
  $('cf-go').disabled = true;
  try {
    const snap = await api('/api/clean', { scanId: state.scan.id, items: ids });
    $('confirm-dlg').close();
    applySnapshots(state.scan, snap);
    scheduleJobs(400);
  } catch (e) {
    $('confirm-dlg').close();
    $('results-err').textContent = e.message;
    $('results-err').hidden = false;
    if (/no longer current|not finished/i.test(e.message)) pollJobs();
  }
}

// The progress and result panels exist twice, on the Clean screen and on
// the Apps screen (a removal is an apply in the same engine slot); the
// ids tell the renderers which one to write.
const CLEAN_PANEL = { phase: 'apply-phase', doneN: 'apply-done-n', bytes: 'apply-bytes', pct: 'apply-pct', track: 'apply-track', file: 'apply-file', done: 'apply-done', dot: 'res-dot', title: 'res-title', sub: 'res-sub', wedge: 'res-wedge', wdot: 'res-wdot', facts: 'res-facts', errorsWrap: 'res-errors-wrap', errorsTitle: 'res-errors-title', errors: 'res-errors' };
const APP_PANEL = { phase: 'app-apply-phase', doneN: 'app-apply-done-n', bytes: 'app-apply-bytes', pct: 'app-apply-pct', track: 'app-apply-track', file: 'app-apply-file', done: 'app-done', dot: 'app-res-dot', title: 'app-res-title', sub: 'app-res-sub', wedge: 'app-res-wedge', wdot: 'app-res-wdot', facts: 'app-res-facts', errorsWrap: 'app-res-errors-wrap', errorsTitle: 'app-res-errors-title', errors: 'app-res-errors' };

function renderApply(a = state.apply, ids = CLEAN_PANEL, unit = 'items') {
  const p = a.progress || {};
  const perm = ids === CLEAN_PANEL && ((a.results || []).some((r) => r.action === 'deleted') || selectedItems().every((it) => (modById(it.module) || {}).permanent));
  $(ids.phase).textContent = t(perm ? 'apply.deleting' : 'apply.moving');
  setText(ids.doneN, num(p.done) + ' / ' + plural(p.total, unit));
  setText(ids.bytes, fmtBytes(p.bytes));
  const pct = p.total ? Math.round(p.done / p.total * 100) : 0;
  setText(ids.pct, pct + '%');
  setWedge($(ids.track), p.total ? p.done / p.total : 0);
  $(ids.file).textContent = a.current ? tailPath(tilde(a.current)) : '';
  $(ids.file).title = a.current || '';
}

// renderApplied writes the result; titleFn(a, summary, ok) may word the
// title for the screen (the Apps screen names the app).
function renderApplied(a = state.apply, ids = CLEAN_PANEL, unit = 'items', titleFn = null) {
  const s = a.summary || {};
  const ok = (s.trashed || 0) + (s.deleted || 0);
  const tone = a.status === 'cancelled' ? 'warn' : s.failed ? (ok ? 'warn' : 'bad') : 'ok';
  $(ids.done).dataset.tone = tone;
  // a tally dot before the title: green for a cleanup that just went
  // through, amber when stopped or partly failed, red when nothing could go
  setDot($(ids.dot), tone);
  let title = titleFn ? titleFn(a, s, ok) : '';
  if (title) { /* worded by the screen */ }
  else if (a.status === 'cancelled') title = t('applied.stopped');
  else if (!ok) title = t('applied.nothing');
  else if (s.deleted && !s.trashed) title = t('applied.deleted', { items: plural(ok, unit) });
  else if (s.trashed && !s.deleted) title = t('applied.moved', { items: plural(ok, unit) });
  else title = t('applied.cleaned', { items: plural(ok, unit) });
  $(ids.title).textContent = title;
  $(ids.sub).textContent = (s.failed ? t('applied.failedPart', { items: plural(s.failed, unit) }) : '') + t('applied.freed', { bytes: fmtBytes(s.bytes) }) + (s.trashed ? t('applied.onceEmptied') : '');
  // The wedge shows how far the run went (a cancelled one stops short);
  // when nothing could be removed its cells are hatched, a red dot in front.
  const total = (a.progress && a.progress.total) || (ok + (s.failed || 0));
  const reached = a.progress && a.progress.total ? a.progress.done / a.progress.total : 1;
  setWedge($(ids.wedge), total ? reached : 0, tone === 'bad');
  $(ids.wdot).hidden = tone !== 'bad';
  setDot($(ids.wdot), 'bad');
  $(ids.facts).replaceChildren(...ro([
    [t('applied.factTrashed'), num(s.trashed)],
    [t('applied.factDeleted'), num(s.deleted)],
    [t('applied.factFailed'), num(s.failed)],
    [t('applied.factFreed'), fmtBytes(s.bytes)],
    [t('ro.finished'), fmtWhen(a.endedAt || a.startedAt), { sep: true }]]).children);
  const fails = (a.results || []).filter((r) => r.action === 'failed');
  $(ids.errorsWrap).hidden = !fails.length;
  $(ids.errorsTitle).textContent = t('applied.errorsTitle', { items: plural(fails.length, unit) });
  $(ids.errors).replaceChildren(...fails.map((r) => h('li', {},
    h('div', { class: 'etext' }, h('div', { class: 'where', title: r.path }, tilde(r.path)), h('div', { class: 'why' }, r.error || t('applied.unknownError'))),
    h('button', { class: 'btn small', type: 'button', onclick: (e) => reveal(r.path, e.target) }, t('applied.reveal')))));
}

async function reveal(path, btn) {
  if (btn) btn.disabled = true;
  try { await api('/api/reveal', { path }); } catch (e) { if (btn) btn.title = e.message; }
  if (btn) setTimeout(() => { btn.disabled = false; }, 800);
}

async function finishApplied() {
  const a = state.apply;
  if (a) { try { await api('/api/clean/dismiss', { id: a.id }); } catch { /* shown by api() */ } }
  state.apply = null;
  await dismissScan();
  renderClean(true);
  renderModules();
}

$('btn-scan').addEventListener('click', startScan);
$('btn-rescan').addEventListener('click', startScan);
$('btn-res-rescan').addEventListener('click', async () => { await finishApplied(); startScan(); });
$('btn-res-done').addEventListener('click', finishApplied);
$('btn-scan-cancel').addEventListener('click', cancelScan);
$('btn-apply').addEventListener('click', askApply);
$('cf-go').addEventListener('click', startApply);
$('btn-dash-scan').addEventListener('click', startScan);
$('btn-scan-now').addEventListener('click', startScan);
for (const id of ['fda-open', 'denied-open']) $(id).addEventListener('click', () => native && native.openPrivacySettings());

// ── emptying the Trash ──────────────────────────────────────────────────

function askEmptyTrash(bytes) {
  $('td-sum').textContent = bytes == null ? t('trash.all') : bytes ? t('trash.inTrash', { bytes: fmtBytes(bytes) }) : t('trash.empty');
  $('td-err').hidden = true;
  $('td-go').disabled = false;
  $('trash-dlg').showModal();
}

$('td-go').addEventListener('click', async () => {
  $('td-go').disabled = true;
  try {
    const r = await api('/api/trash/empty', {});
    $('trash-dlg').close();
    if (state.scan && FINISHED.includes(state.scan.status)) { // the Trash row shows the new size
      const tr = (state.scan.modules || []).find((m) => m.id === 'trash');
      if (tr) { tr.bytes = 0; tr.items = []; }
    }
    renderModules();
    pollStatus();
    state.history = [];
    if (native && native.notify) native.notify('G-Care', t('trash.emptied', { bytes: fmtBytes(r.bytes) }));
  } catch (e) {
    $('td-err').textContent = e.message;
    $('td-err').hidden = false;
    $('td-go').disabled = false;
  }
});

// ── apps: the Apps screen ───────────────────────────────────────────────
//
// The left column lists the apps (/api/apps, cached a minute by the
// engine); choosing one asks the engine for its files (POST
// /api/apps/scan, synchronous) and the right column shows them as a
// table like the Clean screen's. Uninstall starts an apply in the
// engine's one slot (POST /api/apps/remove), which pollJobs follows
// through GET /api/clean like a cleanup; the panels here are written by
// the same renderers.

const APP_CATEGORIES = ['app', 'support', 'cache', 'prefs', 'container', 'logs', 'state', 'login', 'other'];
const catName = (c) => t('cat.' + (APP_CATEGORIES.includes(c) ? c : 'other'));
const catIndex = (c) => { const i = APP_CATEGORIES.indexOf(c); return i < 0 ? APP_CATEGORIES.length : i; };
// The reason an app may not be removed, in the dictionary; the id itself
// for one this version does not know.
const reasonText = (r) => (STRINGS[LANG]['apps.reason.' + r] || STRINGS.en['apps.reason.' + r]) ? t('apps.reason.' + r) : String(r || '');
const appItems = () => ((state.appScan && state.appScan.scan.modules) || []).flatMap((m) => m.items || []);
const appApplyRunning = () => applyRunning() && isAppApply(state.apply);

async function loadApps(refresh) {
  if (state.appsLoading) return;
  state.appsLoading = true;
  renderAppList();
  try {
    const r = await api(refresh ? '/api/apps?refresh=1' : '/api/apps');
    state.apps = r.apps || [];
    state.appsAt = r.scannedAt || '';
    state.appsErr = '';
  } catch (e) {
    state.appsErr = e.message;
  }
  state.appsLoading = false;
  renderAppList();
}

// loadAppScan reads the app scan the engine holds (after a reload).
async function loadAppScan() {
  try {
    const r = await api('/api/apps/scan');
    setAppScan(r && r.status !== 'idle' && r.scan ? r : null);
  } catch { /* shown by api() */ }
  renderApps(true);
}

function setAppScan(sc) {
  state.appScan = sc;
  state.appBlocked = null;
  state.appPick = sc ? sc.app.path : state.appPick;
  state.appSel = new Set(sc ? appItems().filter((it) => it.safe).map((it) => it.id) : []);
  if (sc && sc.scan && sc.scan.home) state.home = sc.scan.home;
}

function renderAppList() {
  const q = $('app-search').value.trim().toLowerCase();
  const list = $('app-list');
  const apps = state.apps.filter((a) => !q || (a.name || '').toLowerCase().includes(q) || (a.id || '').toLowerCase().includes(q));
  if (state.appsLoading && !state.apps.length) list.replaceChildren(h('li', { class: 'empty' }, t('apps.loading')));
  else if (state.appsErr && !state.apps.length) list.replaceChildren(h('li', { class: 'empty' }, state.appsErr));
  else if (!apps.length) list.replaceChildren(h('li', { class: 'empty' }, t(state.apps.length ? 'apps.noMatch' : 'apps.none')));
  else list.replaceChildren(...apps.map((a) => h('li', {}, h('button', {
    class: 'app-row' + (a.removable ? '' : ' blocked'), type: 'button', title: a.path,
    'aria-pressed': String(a.path === state.appPick), disabled: appApplyRunning(), onclick: () => chooseApp(a),
  },
  icon('apps'),
  h('span', { class: 'a-text' },
    h('span', { class: 'a-name' }, h('span', { class: 'a-nm' }, a.name), a.store ? h('span', { class: 'note' }, t('apps.store')) : null),
    h('span', { class: 'a-sub' }, a.removable ? a.id || '' : reasonText(a.reason))),
  // the size over the version, on their own lines (no "version · id" line)
  h('span', { class: 'a-right' }, h('span', { class: 'a-size' }, fmtBytes(a.bytes)), a.version ? h('span', { class: 'a-ver', title: a.version }, a.version) : null)))));
  $('app-count').textContent = state.apps.length ? t('apps.count', { apps: plural(state.apps.length, 'apps'), ago: state.appsAt ? fmtAgo(state.appsAt) : '—' }) : '';
  $('btn-apps-refresh').disabled = state.appsLoading;
}

// Reasons that do not change while the app is installed: the column
// says so at once, without asking the engine (which would refuse with
// 403 anyway). "running" is left out: the engine checks it again. So is
// "noid": the engine still lists the files it found by name, unselected.
const STATIC_REASONS = ['apple', 'self', 'volume'];

// chooseApp asks the engine for the app's files. An app that may not be
// removed answers 403 with a reason id, shown in the right column; the
// listing's "running" is checked again by the engine at this point. An
// app without a bundle id answers 200 with removable false: its files
// are shown with nothing selected and the Uninstall button disabled.
async function chooseApp(a) {
  if (state.appBusy || appApplyRunning()) return;
  if (state.apply && FINISHED.includes(state.apply.status) && isAppApply(state.apply)) await finishAppApplied(); // a finished removal still on view
  state.appPick = a.path;
  state.appScan = null;
  state.appBlocked = null;
  $('app-err').hidden = true;
  if (!a.removable && STATIC_REASONS.includes(a.reason)) {
    state.appBlocked = { app: a, reason: a.reason };
    renderApps(true);
    renderAppList();
    return;
  }
  state.appBusy = true;
  renderApps(true);
  renderAppList();
  try {
    const sc = await api('/api/apps/scan', { path: a.path });
    setAppScan(sc);
    if (!sc.app.removable) {
      state.appBlocked = { app: sc.app, reason: sc.app.reason };
      markApp(a.path, sc.app.reason);
    }
  } catch (e) {
    const d = e.data || {};
    if (d.reason) {
      state.appBlocked = { app: d.app || a, reason: d.reason };
      markApp(a.path, d.reason);
    } else {
      $('app-err').textContent = e.message;
      $('app-err').hidden = false;
      if (e.status === 400) loadApps(true); // not in the list any more
    }
  }
  state.appBusy = false;
  renderApps(true);
  renderAppList();
}

// markApp notes in the list what the engine said about one app.
function markApp(path, reason) {
  const a = state.apps.find((x) => x.path === path);
  if (a) { a.reason = reason; a.removable = !reason; }
}

function renderApps(full) {
  const sc = state.appScan, apply = isAppApply(state.apply) ? state.apply : null;
  const mode = apply && apply.status === 'applying' ? 'applying'
    : apply && FINISHED.includes(apply.status) ? 'applied'
    : sc || state.appBlocked || state.appBusy ? 'detail'
    : 'idle';
  $('app-idle').hidden = mode !== 'idle';
  $('app-detail').hidden = mode !== 'detail';
  $('app-run').hidden = mode !== 'applying';
  $('app-done').hidden = mode !== 'applied';
  if (mode === 'detail' && full) renderAppDetail();
  if (mode === 'detail') renderAppSelection();
  if (mode === 'applying') renderApply(apply, APP_PANEL, 'files');
  if (mode === 'applied' && full) renderApplied(apply, APP_PANEL, 'files', appResultTitle);
}

function renderAppDetail() {
  const sc = state.appScan, blocked = state.appBlocked;
  const app = sc ? sc.app : blocked ? blocked.app : state.apps.find((a) => a.path === state.appPick) || {};
  $('app-title').textContent = app.name || '';
  // Under the name: the bundle id as a quiet line (it is long, so it is not
  // a readout cell), then a readout of the size in all (the headline, once
  // the files are listed) and the version.
  const appTotal = sc ? appItems().reduce((n, it) => n + it.bytes, 0) : 0;
  const cells = [sc ? [t('ro.inAll'), fmtBytes(appTotal), { big: true }] : null, app.version ? [t('ro.version'), app.version, { sep: !!sc }] : null];
  $('app-sub').replaceChildren(...(state.appBusy ? [h('p', { class: 'sub' }, t('apps.finding'))]
    : [app.id ? h('p', { class: 'sub app-id', title: t('ro.bundleId') }, app.id) : null, cells.some(Boolean) ? ro(cells, 'tight') : null].filter(Boolean)));
  $('app-blocked').hidden = !blocked;
  if (blocked) $('app-blocked-text').textContent = t('apps.cannotRemove', { reason: reasonText(blocked.reason) });
  const admin = (sc && sc.adminOnly) || [];
  $('app-admin').hidden = !admin.length;
  $('app-admin-text').textContent = admin.length ? plural(admin.length, 'adminFiles') : '';
  $('app-admin').title = admin.join('\n');
  $('app-foot').hidden = !sc;
  if (!sc) { $('app-table').replaceChildren(); return; }
  const items = appItems();
  const total = appTotal;
  const head = h('header', {});
  head.append(h('input', { type: 'checkbox', 'aria-label': t('apps.selectAll'), disabled: !items.length, onchange: (e) => {
    for (const it of items) if (e.target.checked) state.appSel.add(it.id); else state.appSel.delete(it.id);
    renderAppSelection();
  } }), h('strong', {}, t('apps.files')), h('span', { class: 'count' }, plural(items.length, 'files')), h('span', { class: 'size' }, fmtBytes(total)));
  const tbody = h('tbody', {});
  for (const it of items) {
    const cb = h('input', { type: 'checkbox', 'aria-label': t('apps.select', { name: it.name }), 'data-id': it.id, onchange: (e) => {
      if (e.target.checked) state.appSel.add(it.id); else state.appSel.delete(it.id);
      renderAppSelection();
    } });
    tbody.append(h('tr', { 'data-id': it.id },
      h('td', { class: 'c-check' }, cb),
      h('td', { class: 'c-cat', title: catName(it.note) }, catName(it.note)),
      h('td', { class: 'c-name' },
        h('div', { class: 'nm' }, icon(it.kind === 'dir' ? 'folder' : 'file'), h('span', { title: it.name }, it.name), it.safe || it.note === 'app' ? null : h('span', { class: 'note', title: t('apps.nameOnlyWhy') }, t('apps.nameOnly'))),
        h('div', { class: 'pth', title: it.path }, tailPath(tilde(it.path)))),
      h('td', { class: 'c-size' }, fmtBytes(it.bytes))));
  }
  $('app-table').replaceChildren(h('div', { class: 'rtable app-files' }, head,
    h('table', {}, h('colgroup', {}, h('col', { class: 'c-check' }), h('col', { class: 'c-cat' }), h('col', { class: 'c-name' }), h('col', { class: 'c-size' })), tbody)));
}

function renderAppSelection() {
  const sc = state.appScan;
  if (!sc) { $('btn-app-remove').disabled = true; $('app-count-sel').textContent = ''; return; }
  const items = appItems();
  const byId = new Map(items.map((it) => [it.id, it]));
  for (const id of [...state.appSel]) if (!byId.has(id)) state.appSel.delete(id);
  for (const cb of document.querySelectorAll('#app-table td.c-check input')) {
    const on = state.appSel.has(cb.dataset.id);
    cb.checked = on;
    cb.closest('tr').classList.toggle('off', !on);
  }
  const all = document.querySelector('#app-table header input');
  if (all) { all.checked = items.length > 0 && state.appSel.size === items.length; all.indeterminate = state.appSel.size > 0 && state.appSel.size < items.length; }
  const sel = [...state.appSel].map((id) => byId.get(id));
  const bytes = sel.reduce((n, it) => n + it.bytes, 0);
  $('app-count-sel').replaceChildren(sel.length ? ro([[t('ro.selected'), plural(sel.length, 'files')], [t('ro.size'), fmtBytes(bytes)]], 'tight') : t('results.noneSelected'));
  $('btn-app-remove').disabled = !sel.length || applyRunning() || !sc.app.removable || !!state.appBlocked;
}

function askAppRemove() {
  const sc = state.appScan;
  if (!sc) return;
  const sel = appItems().filter((it) => state.appSel.has(it.id));
  if (!sel.length) return;
  const bundle = sel.find((it) => it.note === 'app');
  const related = sel.filter((it) => it !== bundle);
  const bytes = sel.reduce((n, it) => n + it.bytes, 0);
  const name = sc.app.name;
  $('ad-sum').textContent = bundle
    ? t('apps.confirmQ', { name, n: num(related.length), files: plural(related.length, 'files'), bytes: fmtBytes(bytes) })
    : t('apps.confirmFilesQ', { name, n: num(sel.length), files: plural(sel.length, 'files'), bytes: fmtBytes(bytes) });
  const byCat = new Map();
  for (const it of sel) {
    const e = byCat.get(it.note) || { n: 0, bytes: 0 };
    e.n++; e.bytes += it.bytes;
    byCat.set(it.note, e);
  }
  $('ad-list').replaceChildren(...[...byCat].sort((x, y) => catIndex(x[0]) - catIndex(y[0])).map(([c, e]) =>
    h('li', {}, h('span', {}, h('b', {}, catName(c))), h('span', { class: 'cf-n' }, plural(e.n, 'files')), h('span', { class: 'cf-b' }, fmtBytes(e.bytes)))));
  $('ad-err').hidden = true;
  $('ad-go').disabled = false;
  if (!$('app-dlg').open) $('app-dlg').showModal();
}

async function startAppRemove() {
  const sc = state.appScan;
  if (!sc) return;
  $('ad-go').disabled = true;
  try {
    const snap = await api('/api/apps/remove', { scanId: sc.scan.id, items: [...state.appSel] });
    $('app-dlg').close();
    applySnapshots(state.scan, snap);
    scheduleJobs(400);
  } catch (e) {
    const d = e.data || {};
    if (d.reason) { // the app is open now, or may not be removed: the column says so
      $('app-dlg').close();
      sc.app.removable = false;
      sc.app.reason = d.reason;
      markApp(sc.app.path, d.reason);
      state.appBlocked = { app: sc.app, reason: d.reason };
      renderApps(true);
      renderAppList();
      return;
    }
    $('ad-err').textContent = e.message;
    $('ad-err').hidden = false;
    $('ad-go').disabled = false;
  }
}

// appResultTitle names the app in the result of a removal.
function appResultTitle(a, s, ok) {
  const name = state.appScan ? state.appScan.app.name : '';
  if (a.status === 'cancelled' || !name) return '';
  if (!ok) return t('apps.notRemoved', { name });
  if (s.failed) return t('apps.removedPart', { name });
  const bundleGone = (a.results || []).some((r) => r.path === state.appScan.app.path && r.action !== 'failed');
  return bundleGone ? t('apps.removed', { name }) : '';
}

// finishAppApplied puts the removal and the app scan away: the right
// column is clear again and the list has been read anew already.
async function finishAppApplied() {
  const a = state.apply;
  if (a && isAppApply(a)) { try { await api('/api/clean/dismiss', { id: a.id }); } catch { /* shown by api() */ } state.apply = null; }
  if (state.appScan) { try { await api('/api/apps/scan/dismiss', { id: state.appScan.scan.id }); } catch { /* shown by api() */ } }
  state.appScan = null;
  state.appBlocked = null;
  state.appPick = '';
  state.appSel = new Set();
  renderApps(true);
  renderAppList();
  renderClean(true);
  renderModules();
}

$('app-search').addEventListener('input', renderAppList);
$('btn-apps-refresh').addEventListener('click', () => loadApps(true));
$('btn-app-remove').addEventListener('click', askAppRemove);
$('ad-go').addEventListener('click', startAppRemove);
$('btn-app-done').addEventListener('click', finishAppApplied);

// ── history ─────────────────────────────────────────────────────────────

async function loadHistory() {
  const list = $('hist-list');
  let ops;
  try { ops = (await api('/api/history')).operations || []; } catch { return; }
  state.history = ops;
  if (!ops.length) {
    list.replaceChildren(h('li', { class: 'empty' }, t('history.empty')));
    return;
  }
  // One slate row per operation: a tally dot (the hollow circle for one
  // that went through: there is nothing to report), what was done and the
  // modules under it, then the size, the count and when, in columns.
  list.replaceChildren(...ops.map((op) => {
    const tone = op.failed ? (op.trashed + op.deleted ? 'warn' : 'bad') : 'ok';
    const dot = h('i', { class: 'td' + (tone === 'ok' ? '' : ' ' + tone), 'aria-hidden': 'true' });
    let what;
    if (op.kind === 'empty-trash') what = t('history.trash');
    else if (op.kind === 'uninstall') what = t('history.uninstalled', { app: op.app || (op.modules || [])[0] || '' });
    else what = t('history.cleaned', { modules: plural((op.modules || []).length, 'modules') });
    const mods = op.kind === 'uninstall' ? '' : (op.modules || []).map((id) => modName(modById(id) || { id, name: id })).join(', ');
    const detail = h('span', { class: 'detail' },
      op.failed ? h('span', { class: 'fail' }, t('history.failedPart', { items: plural(op.failed, 'items') })) : null,
      op.deleted && op.kind !== 'empty-trash' && op.kind !== 'uninstall' ? h('span', {}, t('history.deletedPerm', { items: plural(op.deleted, 'items') })) : null,
      op.kind !== 'empty-trash' && !op.items ? h('span', {}, t('history.nothingRemoved')) : null,
      mods ? h('span', { title: mods }, mods) : null);
    const li = h('li', {});
    const row = h('button', { class: 'h-row', type: 'button', 'aria-expanded': 'false', onclick: () => {
      const open = li.classList.toggle('open');
      row.setAttribute('aria-expanded', String(open));
      body.hidden = !open;
    } }, dot, h('span', { class: 'what', title: what }, what), h('span', { class: 'h-size' }, fmtBytes(op.bytes)), h('span', { class: 'h-count' }, op.items ? plural(op.items, op.kind === 'uninstall' ? 'files' : 'items') : '—'), h('span', { class: 'when' }, fmtWhen(op.at)), icon('chev', 'chev'), detail);
    row.dataset.tone = tone;
    const body = h('div', { class: 'h-body' }, h('ul', {}, ...(op.details || []).map((d) => h('li', { class: d.action },
      icon(d.action === 'failed' ? 'alert' : d.action === 'deleted' ? 'x' : 'check', d.action === 'failed' ? 'bad' : ''),
      h('span', { class: 'd-path', title: d.path }, tailPath(tilde(d.path))),
      h('span', { class: 'd-size' }, fmtBytes(d.bytes)),
      d.action === 'failed' ? h('button', { class: 'btn small', type: 'button', onclick: (e) => reveal(d.path, e.target) }, t('applied.reveal')) : null,
      d.error ? h('span', { class: 'd-err' }, d.error) : null))));
    if (!(op.details || []).length) body.firstChild.append(h('li', {}, h('span', { class: 'd-path' }, t('history.noDetails'))));
    body.hidden = true;
    li.append(row, body);
    return li;
  }));
}

// ── settings ────────────────────────────────────────────────────────────

function fillSelect(sel, values, label) {
  const keep = sel.value;
  sel.replaceChildren(...values.map((v) => h('option', { value: String(v) }, label(v))));
  if (keep !== '') sel.value = keep;
}

// The option labels are in the current language: rebuilt by applyLanguage.
function fillSettingSelects() {
  fillSelect($('set-diskWarn'), [50, 55, 60, 65, 70, 75, 80, 85, 90, 95], (v) => t('settings.pctUsed', { n: v }));
  fillSelect($('set-diskBad'), [55, 60, 65, 70, 75, 80, 85, 90, 95, 99], (v) => t('settings.pctUsed', { n: v }));
  fillSelect($('set-sampleSec'), [15, 30, 60, 120, 300, 600], (v) => v < 60 ? plural(v, 'seconds') : plural(v / 60, 'minutes'));
  fillSelect($('set-menuBar'), ['disk', 'cpu', 'memory', 'none'], (v) => t('menuBar.' + v));
  fillSelect($('set-popoverMode'), ['item', 'all'], (v) => t('popoverMode.' + v));
  fillSelect($('set-liveSec'), [1, 2, 3, 5, 10], (v) => plural(v, 'seconds'));
  fillSelect($('set-installerDays'), [7, 14, 30, 60, 90, 180, 365], (v) => v === 365 ? t('n.oneYear') : plural(v, 'days'));
  fillSelect($('set-language'), ['system', 'en', 'ko'], (v) => t('lang.' + v));
}

const SETTING_SELECTS = ['language', 'diskWarn', 'diskBad', 'sampleSec', 'liveSec', 'installerDays', 'menuBar', 'popoverMode'];
const MENU_BAR_ITEMS = ['storage', 'cpu', 'gpu', 'memory', 'network', 'diskio', 'battery'];
const STRING_SETTINGS = ['language', 'menuBar', 'popoverMode'];
// a setting an older engine does not send shows its default (v0.5: popoverMode)
const SETTING_DEFAULTS = { popoverMode: 'item' };

function renderSettings() {
  const d = store.data;
  for (const key of SETTING_SELECTS) {
    const sel = $('set-' + key);
    const v = String(d[key] ?? SETTING_DEFAULTS[key] ?? '');
    if (![...sel.options].some((o) => o.value === v) && v !== '') sel.append(h('option', { value: v }, key === 'sampleSec' || key === 'liveSec' ? plural(Number(v), 'seconds') : key === 'installerDays' ? plural(Number(v), 'days') : STRING_SETTINGS.includes(key) ? v : t('settings.pctUsed', { n: v })));
    sel.value = v;
  }
  $('set-memoryAlerts').checked = d.memoryAlerts !== false;
  $('set-watchNetwork').checked = d.watchNetwork !== false;
  // v0.4: the menu bar graphs and the figures beside them (a missing key means on, as in the shell)
  $('set-menuBarGraphs').checked = d.menuBarGraphs !== false;
  $('set-menuBarText').checked = d.menuBarText !== false;
  const mbi = d.menuBarItems || {};
  for (const cb of document.querySelectorAll('#mbi-list input[data-mbi]')) cb.checked = !!(mbi[cb.dataset.mbi] ?? (cb.dataset.mbi === 'storage'));
  const perm = d.permanent || {};
  $('perm-list').replaceChildren(...state.modules.filter((m) => m.permanentAllowed).map((m) => h('div', { class: 'row sub' },
    h('div', { class: 'row-text' }, h('span', { class: 'row-label' }, modName(m)), h('span', { class: 'row-why' }, modDesc(m))),
    h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: !!perm[m.id], 'aria-label': t('settings.permAria', { name: modName(m) }), onchange: (e) => saveSetting({ permanent: { [m.id]: e.target.checked } }) }), h('span')))));
  $('version-line').textContent = 'G-Care ' + ((state.status || {}).version || '');
  if (native) {
    native.getLoginItem().then((on) => { $('set-login').checked = !!on; }).catch(() => {});
    // The automatic check is a preference of the desktop shell. Older shells
    // only offer it in the app menu; then the switch makes way for a note.
    const hasAuto = typeof native.getAutoUpdate === 'function' && typeof native.setAutoUpdate === 'function';
    $('auto-update-switch').hidden = !hasAuto;
    if (hasAuto) {
      native.getAutoUpdate().then((on) => {
        if (on === null) { // updates are disabled in this build: nothing to switch
          $('auto-update-switch').hidden = true;
          $('auto-update-why').textContent = t('settings.noUpdates');
        } else $('set-autoUpdate').checked = !!on;
      }).catch(() => {});
    } else $('auto-update-why').textContent = t('settings.autoInMenu');
  }
}

async function saveSetting(fields) {
  $('settings-err').hidden = true;
  try {
    await store.patch(fields);
    if ('permanent' in fields) { await loadModules(); }
  } catch (e) {
    $('settings-err').textContent = e.message;
    $('settings-err').hidden = false;
  }
  if ('language' in fields) applyLanguage(); // renders every screen again
  else renderSettings(); // show what was really saved
  if ('diskWarn' in fields || 'diskBad' in fields || 'watchNetwork' in fields) pollStatus();
  if ('liveSec' in fields) live.reset(); // the engine forgot its history too
}

for (const key of SETTING_SELECTS) {
  $('set-' + key).addEventListener('change', (e) => saveSetting({ [key]: STRING_SETTINGS.includes(key) ? e.target.value : Number(e.target.value) }));
}
$('set-memoryAlerts').addEventListener('change', (e) => saveSetting({ memoryAlerts: e.target.checked }));
$('set-watchNetwork').addEventListener('change', (e) => saveSetting({ watchNetwork: e.target.checked }));
$('set-menuBarGraphs').addEventListener('change', (e) => saveSetting({ menuBarGraphs: e.target.checked }));
$('set-menuBarText').addEventListener('change', (e) => saveSetting({ menuBarText: e.target.checked }));
for (const cb of document.querySelectorAll('#mbi-list input[data-mbi]')) cb.addEventListener('change', (e) => saveSetting({ menuBarItems: { [cb.dataset.mbi]: e.target.checked } }));
$('set-login').addEventListener('change', (e) => native && native.setLoginItem(e.target.checked));
$('set-autoUpdate').addEventListener('change', (e) => native && native.setAutoUpdate && native.setAutoUpdate(e.target.checked));
$('btn-check-update').addEventListener('click', () => checkNow());

// ── applying the language ───────────────────────────────────────────────
//
// Static markup carries data-i18n (text), data-i18n-title and
// data-i18n-aria; everything built by script asks t() when it renders, so
// a change of language re-renders every screen.

function applyLanguage() {
  // Before the settings have loaded, the engine's hint on <html
  // data-language> (the saved setting) keeps the first paint from
  // flashing the other language.
  LANG = resolveLang(store.get('language', document.documentElement.dataset.language || 'system'));
  document.documentElement.lang = LANG;
  buildFormatters();
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  for (const el of document.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
  fillSettingSelects();
  setTitle();
  renderStatus();
  renderStatusBar();
  renderModules();
  renderClean(true);
  renderApps(true);
  renderAppList();
  renderSettings();
  renderLive();
  renderMemApps();
  renderQuitStatus();
  if (state.screen === 'history') loadHistory();
  if (updates.state) renderUpdatePill(updates.state);
  if ($('update-dlg').open) renderUpdateDialog();
  if ($('confirm-dlg').open) askApply();
  if ($('app-dlg').open) askAppRemove();
  if ($('quit-dlg').open) renderQuitDialog();
}

// ── dialogs: close buttons, click outside ───────────────────────────────

for (const dlg of document.querySelectorAll('dialog')) {
  for (const b of dlg.querySelectorAll('[data-close]')) b.addEventListener('click', () => dlg.close());
  let pressedOutside = false;
  dlg.addEventListener('mousedown', (e) => { pressedOutside = e.target === dlg; });
  dlg.addEventListener('click', (e) => { if (e.target === dlg && pressedOutside) dlg.close(); });
}

// ── updates (desktop app only) ─────────────────────────────────────────

const updates = { state: null };

function renderUpdatePill(st) {
  const pill = $('update-pill');
  if (st.status === 'ready') {
    pill.hidden = false;
    pill.classList.remove('loading');
    $('update-pill-text').textContent = t('update.readyV', { v: st.version });
    pill.setAttribute('aria-label', $('update-pill-text').textContent); pill.title = $('update-pill-text').textContent;
  } else if (st.status === 'available') { // found, not downloaded: automatic updates are switched off
    pill.hidden = false;
    pill.classList.remove('loading');
    $('update-pill-text').textContent = t('update.availableV', { v: st.version });
    pill.setAttribute('aria-label', $('update-pill-text').textContent); pill.title = t('update.clickDownload');
  } else if (st.status === 'downloading') {
    pill.hidden = false;
    pill.classList.add('loading');
    $('update-pill-text').textContent = st.progress ? t('update.downloadingPct', { v: st.version, pct: Math.floor(st.progress * 100) }) : t('update.downloadingV', { v: st.version });
    pill.setAttribute('aria-label', $('update-pill-text').textContent); pill.title = $('update-pill-text').textContent;
  } else {
    pill.hidden = true;
  }
}

function renderUpdate(st) {
  updates.state = st;
  renderUpdatePill(st);
  if ($('update-dlg').open && UPD.mode === 'update') renderUpdateDialog();
  else if ($('update-dlg').open && UPD.mode === 'checking' && ['downloading', 'ready', 'available'].includes(st.status)) openUpdateDialog('update');
  maybeShowUpdate();
}

// The update window. It opens by itself once for each new version (when
// nothing else is going on), and whenever the top-bar button or the menu's
// "Check for Updates…" is used.
const UPD = { mode: 'update', message: '' }; // mode: update | checking | uptodate | error

function renderUpdateDialog() {
  const st = updates.state || {};
  const busy = applyRunning();
  const show = (id, on) => { $(id).hidden = !on; };
  const btn = $('up-install'), later = $('up-later');
  show('up-progress', false);
  show('up-dot', true);
  $('up-notes').textContent = '';
  $('up-versions').textContent = '';
  $('up-sub').textContent = '';
  $('up-sub').title = '';
  later.hidden = false; later.textContent = t('up.later');
  btn.hidden = false; btn.disabled = false; btn.title = '';
  if (UPD.mode === 'checking') {
    show('up-dot', false);
    $('up-title').textContent = t('up.checking');
    btn.hidden = true; later.textContent = t('dlg.close');
    $('up-hint').textContent = '';
    return;
  }
  if (UPD.mode === 'uptodate') {
    show('up-dot', false);
    $('up-title').textContent = t('up.upToDate');
    $('up-sub').textContent = t('up.latest', { v: st.current || '' });
    later.hidden = true; btn.textContent = t('up.ok');
    $('up-hint').textContent = '';
    return;
  }
  if (UPD.mode === 'error') {
    show('up-dot', false);
    $('up-title').textContent = t('up.cannotCheck');
    // in plain words; the technical reason is kept for whoever needs it
    const why = String(UPD.message || '');
    $('up-sub').textContent = /net::|ENOTFOUND|ECONN|ETIMEDOUT|timed? ?out|abort|fetch failed/i.test(why) || !why
      ? t('up.unreachable')
      : why;
    $('up-sub').title = why;
    later.textContent = t('dlg.close'); btn.textContent = t('up.tryAgain');
    $('up-hint').textContent = '';
    return;
  }
  $('up-title').textContent = t('up.title');
  $('up-versions').textContent = (st.current || '') + ' → ' + (st.version || '');
  $('up-notes').textContent = st.notes || '';
  if (st.status === 'available') { // automatic updates are off: download when asked
    btn.textContent = t('up.download');
    $('up-hint').textContent = t('up.autoOff');
  } else if (st.status === 'downloading') {
    show('up-progress', true);
    const p = Math.floor((st.progress || 0) * 100);
    setWedge($('up-wedge'), (st.progress || 0));
    $('up-pct').textContent = p + '%';
    btn.textContent = t('up.restart'); btn.disabled = true;
    $('up-hint').textContent = t('up.downloading');
  } else {
    btn.textContent = t('up.restart');
    btn.disabled = busy;
    btn.title = busy ? t('up.waitCleanup') : '';
    $('up-hint').textContent = t(busy ? 'up.hintBusy' : 'up.hintLater');
  }
}

function openUpdateDialog(mode = 'update') {
  UPD.mode = mode;
  $('up-err').hidden = true;
  renderUpdateDialog();
  if (!$('update-dlg').open) $('update-dlg').showModal();
}

// A new version opens the window by itself, once per version, but never
// over a cleanup in progress or another window.
let storeReady = false;
function maybeShowUpdate() {
  const st = updates.state;
  if (!native || !storeReady || !st || !st.version || !['downloading', 'ready', 'available'].includes(st.status)) return;
  if (store.get('updateShown', '') === st.version) return;
  if (applyRunning() || document.querySelector('dialog[open]')) return;
  store.set('updateShown', st.version);
  openUpdateDialog('update');
}

async function checkNow() { // the menu's "Check for Updates…", Settings' Check Now and Try Again
  if (!native || !native.checkUpdate) return;
  openUpdateDialog('checking');
  let r;
  try { r = await native.checkUpdate(); } catch (e) { r = { status: 'error', message: e.message }; }
  if (!$('update-dlg').open) return; // closed meanwhile
  if (r.status === 'uptodate') openUpdateDialog('uptodate');
  else if (r.status === 'error' || r.status === 'unavailable') { UPD.message = r.message; openUpdateDialog('error'); }
  else openUpdateDialog('update');
}

if (native && native.getUpdate) {
  $('update-pill').addEventListener('click', () => openUpdateDialog('update'));
  $('up-install').addEventListener('click', async () => {
    if (UPD.mode === 'uptodate') { $('update-dlg').close(); return; }
    if (UPD.mode === 'error') { checkNow(); return; }
    const st = updates.state || {};
    if (st.status === 'available') { native.checkUpdate(); return; } // download it now; the window follows the progress
    $('up-install').disabled = true;
    const r = await native.installUpdate();
    if (r.status !== 'installing') {
      $('up-err').textContent = r.message || t('up.installFailed');
      $('up-err').hidden = false;
      renderUpdateDialog();
    } else {
      $('up-install').textContent = t('up.restarting');
    }
  });
  native.onUpdate(renderUpdate);
  native.getUpdate().then(renderUpdate);
  if (native.onCheckRequest) native.onCheckRequest(checkNow);
  // when a window closes, or a cleanup ends, a waiting update may be shown
  for (const dlg of document.querySelectorAll('dialog')) dlg.addEventListener('close', () => setTimeout(maybeShowUpdate, 300));
}

// ── start-up ────────────────────────────────────────────────────────────

// the static wedges get their 11 cells, the big ones their numerals 0 … X
for (const el of document.querySelectorAll('.wedge')) wedgeCells(el);
for (const el of document.querySelectorAll('.wedge-scale')) if (!el.children.length) el.append(...ROMAN.map((r) => h('span', {}, r)));

applyLanguage(); // the saved language (the engine's hint on <html>) until the settings have loaded

(async function init() {
  await store.load();
  storeReady = true;
  applyLanguage();
  await loadModules();
  await loadAppScan(); // the app chosen before a reload, so its removal (if running) is shown
  await pollJobs();     // a scan or cleanup already running (page reload) is picked up again
  await pollStatus();
  if (state.screen === 'dashboard') startLive(); // the first screen: its sparklines poll /api/live too
  try { const q = await api('/api/memory/quit'); if (q.status === 'waiting') followQuit(q, false); } catch { /* shown by api() */ } // a quit still waiting (page reload, or the popover's)
  renderClean(true);
  renderSettings();
  if (native && native.onScanNow) native.onScanNow(() => startScan()); // the menu bar's "Scan Now"
  if (native && native.onShowMemoryApps) native.onShowMemoryApps(openMemApps); // a memory alert's notification was clicked
  maybeShowUpdate();
})();
