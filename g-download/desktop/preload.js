'use strict';

// The few things the window may ask of the app. It gets no other access
// to the system.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gdownload', {
  info: () => ipcRenderer.invoke('info'),
  probe: (url) => ipcRenderer.invoke('probe', url),             // → { title, channel, duration, heights } or { error }
  add: (req) => ipcRenderer.invoke('add', req),                 // { url, title, channel, height } → { id, folder } | { cancelled } | { error }
  job: (id, action) => ipcRenderer.invoke('job', id, action),   // cancel | retry | remove | reveal
  clearFinished: () => ipcRenderer.invoke('clear-finished'),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),          // → new folder or null
  openFolder: () => ipcRenderer.invoke('open-folder'),
  setAskEachTime: (on) => ipcRenderer.invoke('ask-each-time', !!on),
  onJobs: (fn) => { ipcRenderer.on('jobs', (_e, list) => fn(list)); },

  // updates: the state, check now, download (when automatic updates are
  // off), restart into a downloaded update; and changes as they happen
  getUpdate: () => ipcRenderer.invoke('update', 'get'),
  checkUpdate: () => ipcRenderer.invoke('update', 'check'),
  downloadUpdate: () => ipcRenderer.invoke('update', 'download'),
  installUpdate: () => ipcRenderer.invoke('update', 'install'),
  onUpdate: (fn) => { ipcRenderer.on('update', (_e, s) => fn(s)); },
  onCheckRequest: (fn) => { ipcRenderer.on('update-check', () => fn()); },
  platform: process.platform,
  onFullScreen: (fn) => { ipcRenderer.on('full-screen', (_e, on) => fn(!!on)); },
});
