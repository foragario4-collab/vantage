const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vantage', {
  candles: (symbol, tf) => ipcRenderer.invoke('candles', { symbol, tf }),
  quote: (symbol) => ipcRenderer.invoke('quote', { symbol }),
  search: (q) => ipcRenderer.invoke('search', { q }),
  flow: (symbol) => ipcRenderer.invoke('flow', { symbol }),
  calendar: () => ipcRenderer.invoke('calendar'),
  liveCrypto: (symbols) => ipcRenderer.invoke('live-crypto', { symbols }),
  liveOne: (symbol) => ipcRenderer.invoke('live-one', { symbol }),
  marketGet: () => ipcRenderer.invoke('market-get'),
  marketRefresh: () => ipcRenderer.invoke('market-refresh'),
  onMarket: (fn) => ipcRenderer.on('market', (_e, p) => fn(p)),
  updateStatus: () => ipcRenderer.invoke('update-status'),
  updateCheck: () => ipcRenderer.invoke('update-check'),
  updateInstall: () => ipcRenderer.invoke('update-install'),
  onUpdate: (fn) => ipcRenderer.on('update-status', (_e, st) => fn(st)),
  platform: process.platform,
});
