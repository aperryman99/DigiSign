const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('digisign', {
  // 'master' | 'slave' for role-locked builds, null for the generic build
  lockedRole: ipcRenderer.sendSync('app:locked-role'),

  // setup
  chooseMode: (mode) => ipcRenderer.invoke('setup:choose-mode', mode),

  // master (Electron-only actions not exposed over the web API)
  resetMasterMode: () => ipcRenderer.invoke('master:reset-mode'),

  // slave
  getCachedSlaveData: () => ipcRenderer.invoke('slave:get-cached'),
  onSlavePlaylist: (cb) => ipcRenderer.on('slave:playlist', (e, playlist) => cb(playlist)),
  onSlaveOverlay: (cb) => ipcRenderer.on('slave:overlay', (e, overlay) => cb(overlay)),
  onSlaveConnState: (cb) => ipcRenderer.on('slave:conn-state', (e, state) => cb(state)),
  onSlaveIdentify: (cb) => ipcRenderer.on('slave:identify', () => cb()),
  onSlaveReload: (cb) => ipcRenderer.on('slave:reload', () => cb()),
  resetSlaveMode: () => ipcRenderer.invoke('slave:reset-mode')
});
