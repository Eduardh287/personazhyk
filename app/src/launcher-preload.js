const { contextBridge, ipcRenderer } = require('electron');

// Everything the settings page can do. The main process checks every value again.
contextBridge.exposeInMainWorld('launcher', {
  get: () => ipcRenderer.invoke('launcher:get'),
  about: () => ipcRenderer.invoke('launcher:about'),
  report: () => ipcRenderer.invoke('launcher:report'),
  set: (key, value) => ipcRenderer.invoke('launcher:set', String(key), value),
  removeProject: (id) => ipcRenderer.invoke('launcher:removeProject', String(id)),
  schedule: (data) => ipcRenderer.invoke('launcher:schedule', data),
  action: (name) => ipcRenderer.invoke('launcher:action', String(name)),
  preview: (scene) => ipcRenderer.invoke('launcher:preview', scene === null ? null : String(scene)),
  onTab: (callback) => ipcRenderer.on('launcher:tab', (_e, tab) => callback(tab)),
  onState: (callback) => ipcRenderer.on('launcher:state', (_e, state) => callback(state)),
});
