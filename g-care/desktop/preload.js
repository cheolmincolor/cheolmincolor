'use strict';

// The few things the interface may ask of the desktop shell. The page gets
// no other access to the system. The same bridge serves the main window
// and the menu bar popover (tray.html).

const { contextBridge, ipcRenderer } = require('electron');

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

  // The popover's content height in CSS pixels, after each render: the
  // shell sizes the window to it (420–560).
  trayHeight: (h) => ipcRenderer.send('tray-height', Number(h)),
});
