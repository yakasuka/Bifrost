'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = new Set([
  'settings:get', 'settings:set', 'assets:status', 'controller:probe',
  'session:start', 'session:stop', 'session:status',
  'core:stop', 'core:version',
  'app:pickConfig', 'app:openPath', 'app:openExternal',
  'window:show', 'window:minimize', 'window:close', 'window:maximize',
  'window:alwaysOnTop', 'window:size',
  'tray:info', 'app:quit',
]);

const EVENTS = new Set(['core:log', 'tray:command']);

contextBridge.exposeInMainWorld('bifrost', {
  invoke(channel, payload) {
    if (!CHANNELS.has(channel)) return Promise.reject(new Error('unknown channel: ' + channel));
    return ipcRenderer.invoke(channel, payload);
  },
  on(channel, callback) {
    if (!EVENTS.has(channel)) return () => {};
    const wrapped = (_event, ...args) => callback(...args);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
});
