// overlay/preload.js

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  toggleMouseEvents: () => ipcRenderer.send('toggle-mouse-events'),
  onMouseEventsToggled: (callback) => {
    ipcRenderer.on('mouse-events-toggled', (event, isIgnored) => {
      callback(isIgnored);
    });
  },
  platform: process.platform,
});

// Notify renderer when ready
window.addEventListener('DOMContentLoaded', () => {
  console.log('[Preload] Electron API ready');
});
