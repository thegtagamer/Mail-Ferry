import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openArchive } from './archive/index.js';
import { getAuthStatus, signIn, signOut } from './gmail/auth.js';
import {
  migrateMessages,
  getActiveMigrationSnapshot,
  loadMigrationJob,
  clearMigrationJob,
  markJobInterrupted,
} from './gmail/migrate.js';
import { openGoogleSetupWindow, registerSetupIpc } from './gmail/setup-window.js';
import {
  getLlmConfig,
  getPublicLlmStatus,
  saveLlmConfig,
} from './llm/config.js';
import { testLlmConnection } from './llm/client.js';
import { runAssistantTurn } from './llm/assistant.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('electron').BrowserWindow | null} */
let mainWindow = null;
/** @type {ReturnType<typeof openOlm> | null} */
let archive = null;
/** @type {Promise<any> | null} */
let migratePromise = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 780,
    minWidth: 880,
    minHeight: 640,
    title: 'MailFerry',
    backgroundColor: '#0f1419',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('http:') || url.startsWith('https:') || url.startsWith('mailto:')) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
}

app.whenReady().then(() => {
  registerSetupIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  markJobInterrupted();
});

app.on('window-all-closed', () => {
  markJobInterrupted();
  if (process.platform !== 'darwin') app.quit();
});

function archivePayload() {
  if (!archive) return null;
  return {
    format: archive.format || 'olm',
    filePath: archive.filePath,
    fileName: archive.fileName,
    summary: archive.summary,
    folders: archive.folders,
    messages: archive.messages.map((m) => ({
      id: m.id,
      kind: m.kind,
      folder: m.folder,
      subject: m.subject,
      fromDisplay: m.fromDisplay,
      toDisplay: m.toDisplay,
      sentAt: m.sentAt,
      preview: m.preview,
      attachmentCount: m.attachments.length,
      hasHtml: Boolean(m.htmlBody),
      messageId: m.messageId,
    })),
    contacts: archive.contacts,
    appointments: archive.appointments,
    messageBodies: Object.fromEntries(
      archive.messages.map((m) => [
        m.id,
        {
          htmlBody: m.htmlBody,
          textBody: m.textBody,
          from: m.from,
          to: m.to,
          cc: m.cc,
          bcc: m.bcc,
          // Never send binary attachment bytes over IPC
          attachments: (m.attachments || []).map(({ data, ...meta }) => meta),
          messageId: m.messageId,
        },
      ])
    ),
  };
}

function ensureArchiveForJob(job) {
  if (archive && archive.filePath === job.olmPath) return true;
  if (!job?.olmPath || !fs.existsSync(job.olmPath)) return false;
  archive = openArchive(job.olmPath);
  return true;
}

function resolveMessageIds(scope) {
  if (!archive) return [];
  if (scope?.mode === 'ids' && Array.isArray(scope.messageIds)) return scope.messageIds;
  if (scope?.mode === 'folders' && Array.isArray(scope.folders)) {
    const set = new Set(scope.folders);
    return archive.messages.filter((m) => set.has(m.folder)).map((m) => m.id);
  }
  return archive.messages.map((m) => m.id);
}

ipcMain.handle('olm:open-dialog', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose your Outlook archive',
    filters: [
      { name: 'Outlook archives', extensions: ['olm', 'pst'] },
      { name: 'Outlook for Mac (OLM)', extensions: ['olm'] },
      { name: 'Outlook Windows (PST)', extensions: ['pst'] },
      { name: 'All files', extensions: ['*'] },
    ],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths[0]) return null;

  archive = openArchive(result.filePaths[0]);
  return archivePayload();
});

ipcMain.handle('olm:get-archive', () => {
  if (!archive) return null;
  return { fileName: archive.fileName, summary: archive.summary, folders: archive.folders };
});

ipcMain.handle('olm:open-path', (_e, filePath) => {
  if (!filePath || !fs.existsSync(filePath)) return null;
  archive = openArchive(filePath);
  return archivePayload();
});

ipcMain.handle('gmail:status', () => getAuthStatus());

ipcMain.handle('gmail:open-setup', (_e, opts) => {
  openGoogleSetupWindow(mainWindow, opts || {});
  return { ok: true };
});

ipcMain.handle('gmail:sign-in', async () => {
  try {
    const status = getAuthStatus();
    if (!status.configured) {
      return { ok: false, needsSetup: true, error: 'Google connection is not set up yet.' };
    }
    return { ok: true, ...(await signIn(mainWindow)) };
  } catch (err) {
    return { ok: false, error: err.message || String(err), code: err.code };
  }
});

ipcMain.handle('gmail:sign-out', () => {
  signOut();
  return getAuthStatus();
});

ipcMain.handle('gmail:migration-status', () => {
  const snap = getActiveMigrationSnapshot();
  return {
    ...snap,
    archiveLoaded: Boolean(archive),
    archivePath: archive?.filePath || null,
  };
});

ipcMain.handle('gmail:clear-migration-job', () => {
  clearMigrationJob();
  return { ok: true };
});

async function runMigrate(scope, { resume = false } = {}) {
  if (migratePromise) {
    return { ok: 0, failed: 0, skipped: 0, errors: [{ error: 'A migration is already running' }], alreadyRunning: true };
  }

  const existing = loadMigrationJob();
  if (resume) {
    if (!existing || !existing.pendingIds?.length) {
      return { ok: 0, failed: 0, skipped: 0, errors: [{ error: 'Nothing left to resume' }] };
    }
    if (!ensureArchiveForJob(existing)) {
      return {
        ok: 0,
        failed: 0,
        skipped: 0,
        errors: [{ error: 'Could not find the original OLM file to resume. Open the archive again, then resume.' }],
        needsArchive: true,
        job: existing,
      };
    }
  } else if (!archive) {
    return { ok: 0, failed: 0, skipped: 0, errors: [{ error: 'No Outlook archive is open' }] };
  }

  const messageIds = resume ? existing.pendingIds : resolveMessageIds(scope);
  if (!messageIds.length) {
    return { ok: 0, failed: 0, skipped: 0, errors: [{ error: 'No emails matched your selection' }] };
  }

  migratePromise = migrateMessages({
    olmPath: archive.filePath,
    fileName: archive.fileName,
    messageIds,
    destination: resume ? existing.destination : scope?.destination,
    resumeJobId: resume ? existing.id : undefined,
    onProgress: (payload) => {
      mainWindow?.webContents.send('gmail:migrate-progress', payload);
    },
  });

  try {
    const result = await migratePromise;
    return result;
  } finally {
    migratePromise = null;
  }
}

ipcMain.handle('gmail:migrate', async (_event, scope) => runMigrate(scope, { resume: false }));

ipcMain.handle('gmail:resume-migration', async () => runMigrate({}, { resume: true }));

ipcMain.handle('llm:get-status', () => getPublicLlmStatus());

ipcMain.handle('llm:get-config', () => {
  const c = getLlmConfig();
  return {
    enabled: c.enabled,
    provider: c.provider,
    baseUrl: c.baseUrl,
    model: c.model,
    assistantName: c.assistantName,
    hasApiKey: Boolean(c.apiKey),
    // Never send the real key to the renderer; placeholder only
    apiKeyMasked: c.apiKey ? '••••••••' : '',
  };
});

ipcMain.handle('llm:save-config', (_e, partial) => {
  const payload = { ...(partial || {}) };
  // Keep existing key when UI sends masked/empty sentinel
  if (payload.apiKey === '••••••••' || payload.apiKey === undefined) {
    delete payload.apiKey;
  }
  if (payload.apiKey === '') {
    payload.apiKey = '';
  }
  return saveLlmConfig(payload);
});

ipcMain.handle('llm:test', async () => {
  try {
    return await testLlmConnection();
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('llm:assistant-chat', async (_e, payload) => {
  const appContext = {
    ...(payload?.appContext || {}),
    archive: archive
      ? {
          fileName: archive.fileName,
          format: archive.format,
          folders: archive.folders,
          summary: archive.summary,
          messages: { length: archive.messages?.length },
        }
      : null,
  };
  return runAssistantTurn({
    message: payload?.message,
    history: payload?.history,
    appContext,
  });
});
