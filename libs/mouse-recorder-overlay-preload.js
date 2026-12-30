const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlay', {
    stop: () => ipcRenderer.send('recorder-overlay:stop'),
    hide: () => ipcRenderer.send('recorder-overlay:hide'),
    grab: () => ipcRenderer.send('recorder-overlay:grab'),
    drag: (dx, dy) => ipcRenderer.send('recorder-overlay:drag', dx, dy),
    drop: () => ipcRenderer.send('recorder-overlay:drop'),
    onStatus: (func) => ipcRenderer.on('recorder-overlay:status', (_event, status) => func(status))
});
