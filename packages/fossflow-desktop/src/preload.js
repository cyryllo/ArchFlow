const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  listDiagrams: () => ipcRenderer.invoke('storage:list'),
  loadDiagram: (id) => ipcRenderer.invoke('storage:load', id),
  saveDiagram: (id, data) => ipcRenderer.invoke('storage:save', id, data),
  deleteDiagram: (id) => ipcRenderer.invoke('storage:delete', id),
  createDiagram: (data) => ipcRenderer.invoke('storage:create', data),
  setLanguage: (lang) => ipcRenderer.send('language-changed', lang),
  // A file saved from the page (PNG or JSON export) is finished:
  // { state: 'completed' | 'cancelled' | 'interrupted', name }
  onDownloadDone: (callback) => {
    const listener = (event, info) => {
      callback(info);
    };
    ipcRenderer.on('download:done', listener);
    return () => {
      ipcRenderer.removeListener('download:done', listener);
    };
  }
});

// The page's alert() and confirm() are shown by the main process instead of
// Chromium's own dialogs, which can leave the window unable to take typing
// (see dialog:alert in main.js). Both still block until answered.
contextBridge.exposeInMainWorld('electronDialogs', {
  alert: (message) => {
    ipcRenderer.sendSync('dialog:alert', String(message ?? ''));
  },
  confirm: (message) => {
    return ipcRenderer.sendSync('dialog:confirm', String(message ?? '')) === true;
  }
});

webFrame.executeJavaScript(
  'window.alert = function (m) { window.electronDialogs.alert(m); };' +
    'window.confirm = function (m) { return window.electronDialogs.confirm(m); };'
);
