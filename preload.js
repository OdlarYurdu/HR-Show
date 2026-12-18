// Renderer-ə yalnız məhdud, yoxlanılan funksiyalar açılır (contextIsolation + sandbox)
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  getSources: () => ipcRenderer.invoke('get-sources'),
  selectSource: (id, audio) => ipcRenderer.invoke('select-source', id, audio),
  // Kino brauzeri
  film: {
    open: (url, hd) => ipcRenderer.invoke('film-open', String(url), typeof hd === 'boolean' ? hd : undefined),
    nav: (action) => ipcRenderer.invoke('film-nav', String(action)),
    select: () => ipcRenderer.invoke('film-select'),
    state: () => ipcRenderer.invoke('film-state'),
    adblock: (on) => ipcRenderer.invoke('film-adblock', on === true),
    media: (action, value) => ipcRenderer.invoke('film-media', String(action), value === undefined ? undefined : Number(value)),
    onMedia: (cb) => { ipcRenderer.on('film-media', (_e, s) => cb(s)); },
    onHeal: (cb) => { ipcRenderer.on('film-heal', (_e, s) => cb(s)); },
    input: (ev) => ipcRenderer.send('film-input', ev),
    onState: (cb) => { ipcRenderer.on('film-state', (_e, s) => cb(s)); },
  },
});
