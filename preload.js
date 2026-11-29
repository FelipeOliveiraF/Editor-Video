'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openMediaDialog: () => ipcRenderer.invoke('open-media-dialog'),
  probe: (p) => ipcRenderer.invoke('probe', p),
  thumbnail: (p, d) => ipcRenderer.invoke('thumbnail', p, d),
  waveform: (p) => ipcRenderer.invoke('waveform', p),
  makeProxy: (p, type) => ipcRenderer.invoke('make-proxy', p, type),
  openProjectDialog: () => ipcRenderer.invoke('open-project-dialog'),
  saveProjectDialog: (n) => ipcRenderer.invoke('save-project-dialog', n),
  exportDialog: (n, ext, label) => ipcRenderer.invoke('export-dialog', n, ext, label),
  readFile: (p) => ipcRenderer.invoke('read-file', p),
  writeFile: (p, t) => ipcRenderer.invoke('write-file', p, t),
  fileExists: (p) => ipcRenderer.invoke('file-exists', p),
  autosaveWrite: (t) => ipcRenderer.invoke('autosave-write', t),
  autosaveRead: () => ipcRenderer.invoke('autosave-read'),
  autosaveClear: () => ipcRenderer.invoke('autosave-clear'),
  savePng: (d, n) => ipcRenderer.invoke('save-png', d, n),
  showInFolder: (p) => ipcRenderer.invoke('show-in-folder', p),
  openPath: (p) => ipcRenderer.invoke('open-path', p),
  startExport: (job) => ipcRenderer.invoke('start-export', job),
  cancelExport: () => ipcRenderer.invoke('cancel-export'),
  onExportProgress: (cb) => ipcRenderer.on('export-progress', (e, v) => cb(v)),
  setDirty: (v) => ipcRenderer.send('set-dirty', v),
  getPathForFile: (f) => webUtils.getPathForFile(f),
});
