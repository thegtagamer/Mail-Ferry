const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('olmApi', {
  openOlmDialog: () => ipcRenderer.invoke('olm:open-dialog'),
  openOlmPath: (filePath) => ipcRenderer.invoke('olm:open-path', filePath),
  getArchive: () => ipcRenderer.invoke('olm:get-archive'),
  getAuthStatus: () => ipcRenderer.invoke('gmail:status'),
  openGoogleSetup: (opts) => ipcRenderer.invoke('gmail:open-setup', opts || {}),
  signIn: () => ipcRenderer.invoke('gmail:sign-in'),
  signOut: () => ipcRenderer.invoke('gmail:sign-out'),
  migrate: (scope) => ipcRenderer.invoke('gmail:migrate', scope),
  resumeMigration: () => ipcRenderer.invoke('gmail:resume-migration'),
  getMigrationStatus: () => ipcRenderer.invoke('gmail:migration-status'),
  clearMigrationJob: () => ipcRenderer.invoke('gmail:clear-migration-job'),
  onMigrateProgress: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('gmail:migrate-progress', handler);
    return () => ipcRenderer.removeListener('gmail:migrate-progress', handler);
  },
  getLlmStatus: () => ipcRenderer.invoke('llm:get-status'),
  getLlmConfig: () => ipcRenderer.invoke('llm:get-config'),
  saveLlmConfig: (partial) => ipcRenderer.invoke('llm:save-config', partial),
  testLlm: () => ipcRenderer.invoke('llm:test'),
  assistantChat: (payload) => ipcRenderer.invoke('llm:assistant-chat', payload),
});
