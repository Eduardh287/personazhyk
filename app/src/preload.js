const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petHost', {
  setClickThrough: (on) => ipcRenderer.send('click-through', Boolean(on)),
  setDragging: (on) => ipcRenderer.send('dragging', Boolean(on)),
  openAnimations: () => ipcRenderer.send('open-animations'),
  openBox: () => ipcRenderer.send('open-box'),
  battery: (level, charging) => ipcRenderer.send('battery', Number(level), Boolean(charging)),
  onScene: (callback) => ipcRenderer.on('scene', (_e, message) => callback(message)),
  onCrew: (callback) => ipcRenderer.on('crew', (_e, message) => callback(message)),
  onChime: (callback) => ipcRenderer.on('chime', () => callback()),
  onCursor: (callback) => ipcRenderer.on('cursor', (_e, point) => callback(point)),
});
