const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petHost', {
  setClickThrough: (on) => ipcRenderer.send('click-through', Boolean(on)),
  setDragging: (on) => ipcRenderer.send('dragging', Boolean(on)),
  onCursor: (callback) => ipcRenderer.on('cursor', (_e, point) => callback(point)),
});
