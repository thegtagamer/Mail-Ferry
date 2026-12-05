const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('setupApi', {
  navigate: (target) => ipcRenderer.invoke('setup:navigate', target),
  saveConfig: (payload) => ipcRenderer.invoke('setup:save-config', payload),
  close: () => ipcRenderer.invoke('setup:close'),
  takeSuggestedAction: (action) => ipcRenderer.invoke('setup:take-suggested-action', action),
  onCoach: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('setup:coach', handler);
    return () => ipcRenderer.removeListener('setup:coach', handler);
  },
  onCredentialsCaptured: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('setup:credentials-captured', handler);
    return () => ipcRenderer.removeListener('setup:credentials-captured', handler);
  },
});
