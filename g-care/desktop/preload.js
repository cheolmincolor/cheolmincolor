'use strict';

// The few things the interface may ask of the desktop shell. The page gets
// no other access to the system. The same bridge serves the main window
// and the menu bar popover (tray.html).

const { contextBridge, ipcRenderer } = require('electron');

// The menu bar popover's page (tray.html) is the only one told which item
// to show (v0.5 item popovers). TRAY_ITEMS are the menu bar items, the only
// values of the 'tray-item' message (popover-state.js MENU_ITEMS, repeated
// here because a sandboxed preload cannot load the shell's other files);
// anything else is dropped. The full popover ("all") is never sent: the
// shell loads tray.html without ?item= for it. TRAY_MODES adds 'all' for
// what the page says it measured with its height.
const TRAY_ITEMS = ['storage', 'cpu', 'gpu', 'memory', 'network', 'diskio', 'battery'];
const TRAY_MODES = [...TRAY_ITEMS, 'all'];
let isPopover = false;
try { isPopover = location.pathname === '/tray.html'; } catch { /* not a page */ }
const popoverOnly = isPopover ? {
  // The popover is to show another item (a click on another menu bar
  // item): fn(item), item one of TRAY_ITEMS. The first item comes in the
  // address (tray.html?item=<id>).
  onTrayItem: (fn) => {
    ipcRenderer.on('tray-item', (_e, item) => { if (typeof item === 'string' && TRAY_ITEMS.includes(item)) fn(item); });
  },
  // The shell showed (true) or hid (false) the popover: the page polls the
  // engine only while it is on screen. Anything but a boolean is dropped.
  onTrayVisible: (fn) => {
    ipcRenderer.on('tray-visible', (_e, shown) => { if (typeof shown === 'boolean') fn(shown); });
  },
} : {};

contextBridge.exposeInMainWorld('gcareNative', {
  platform: process.platform,

  // A system notification, shown only when the window is in the background.
  notify: (title, body) => ipcRenderer.send('notify', title, body),

  // Start G-Care at login (so the menu bar watch is back after a restart).
  getLoginItem: () => ipcRenderer.invoke('login-item'),
  setLoginItem: (on) => ipcRenderer.invoke('login-item', !!on),

  // Check for updates automatically (null when updates are disabled in this build).
  getAutoUpdate: () => ipcRenderer.invoke('auto-update'),
  setAutoUpdate: (on) => ipcRenderer.invoke('auto-update', !!on),

  // Updates: the current state, check now, restart into a downloaded update,
  // and a callback for changes ({status, version, progress, notes, message}).
  getUpdate: () => ipcRenderer.invoke('update', 'get'),
  checkUpdate: () => ipcRenderer.invoke('update', 'check'),
  installUpdate: () => ipcRenderer.invoke('update', 'install'),
  onUpdate: (fn) => { ipcRenderer.on('update', (_e, state) => fn(state)); },
  // the menu's "Check for Updates…": the window shows the check and its result
  onCheckRequest: (fn) => { ipcRenderer.on('update-check', () => fn()); },

  // Opens System Settings at Privacy & Security > Full Disk Access.
  openPrivacySettings: () => ipcRenderer.invoke('open-privacy-settings'),

  // Opens System Settings at Privacy & Security > Automation (v0.5: a quit
  // the user asked for was refused there). No arguments: the shell opens
  // that one fixed place and nothing else.
  openAutomationSettings: () => ipcRenderer.invoke('open-automation-settings'),

  // A memory alert's notification was clicked: the page shows the apps
  // using the most memory (the Monitor's apps card).
  onShowMemoryApps: (fn) => { ipcRenderer.on('show-memory-apps', () => fn()); },

  // The menu bar's "Scan Now" (and the popover's button): the page starts a scan.
  onScanNow: (fn) => { ipcRenderer.on('scan-now', () => fn()); },

  // The popover's buttons: 'scan' | 'open' | 'quit'.
  trayAction: (name) => ipcRenderer.send('tray-action', String(name)),

  // The popover's content height in CSS pixels, after each render (and
  // after a change of item): the shell sizes the window to it (260–680)
  // and keeps it under the menu bar item it was opened from. `item` is what
  // the page measured (one of TRAY_MODES; anything else is sent as null),
  // so the shell can tell the answer to a change of item from a report of
  // the item before.
  trayHeight: (h, item) => ipcRenderer.send('tray-height', Number(h), typeof item === 'string' && TRAY_MODES.includes(item) ? item : null),

  ...popoverOnly,
});
