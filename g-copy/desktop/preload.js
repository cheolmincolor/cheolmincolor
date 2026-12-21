'use strict';

// The few things the interface may ask of the desktop shell. The page gets
// no other access to the system.

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('gcopyNative', {
  platform: process.platform,

  // Opens the system folder dialog; resolves with a path, or null if cancelled.
  pickFolder: (kind, startAt) => ipcRenderer.invoke('pick-folder', kind, startAt),

  // The real path of a file or folder dropped onto the window.
  pathForFile: (file) => {
    try { return webUtils.getPathForFile(file) || ''; } catch { return ''; }
  },

  // fraction 0..1 shows a bar in the Dock/taskbar, above 1 "working", -1 none.
  setProgress: (fraction, running, paused) => ipcRenderer.send('progress', fraction, running, !!paused),

  // A system notification, shown only when the window is in the background.
  notify: (title, body) => ipcRenderer.send('notify', title, body),
  finished: (outcome) => ipcRenderer.send('finished', outcome), // a sound, and a Dock badge for a problem

  // How many backups wait in the queue (said when quitting during a backup).
  setQueueCount: (count) => ipcRenderer.send('queue', count),

  // How many schedules are on, and what runs next (for the menu bar).
  setScheduleInfo: (count, text) => ipcRenderer.send('schedules', count, text),

  // Start G-Copy at login (so schedules run after a restart).
  getLoginItem: () => ipcRenderer.invoke('login-item'),
  setLoginItem: (on) => ipcRenderer.invoke('login-item', !!on),

  // Updates: the current state, check now, restart into a downloaded update,
  // and a callback for changes ({status, version, progress, notes, message}).
  getUpdate: () => ipcRenderer.invoke('update', 'get'),
  checkUpdate: () => ipcRenderer.invoke('update', 'check'),
  installUpdate: () => ipcRenderer.invoke('update', 'install'),
  onUpdate: (fn) => { ipcRenderer.on('update', (_e, state) => fn(state)); },
  // the menu's "Check for Updates…": the window shows the check and its result
  onCheckRequest: (fn) => { ipcRenderer.on('update-check', () => fn()); },

  // true while the window is in full screen (the Mac hides the traffic lights then).
  onFullScreen: (fn) => { ipcRenderer.on('fullscreen', (_e, on) => fn(!!on)); },
});
