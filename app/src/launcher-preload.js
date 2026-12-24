const { contextBridge, ipcRenderer } = require('electron');

// Everything the settings page can do. The main process checks every value again.
contextBridge.exposeInMainWorld('launcher', {
  get: () => ipcRenderer.invoke('launcher:get'),
  set: (key, value) => ipcRenderer.invoke('launcher:set', String(key), value),
  schedule: (data) => ipcRenderer.invoke('launcher:schedule', data),
  action: (name) => ipcRenderer.invoke('launcher:action', String(name)),
  onState: (callback) => ipcRenderer.on('launcher:state', (_e, state) => callback(state)),
});
