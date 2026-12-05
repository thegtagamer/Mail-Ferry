import { BrowserWindow, BrowserView, ipcMain } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { saveOAuthConfig, saveOAuthConfigFromJson, getAuthStatus } from './auth.js';
import {
  coachFromView,
  looksLikeCredentialsDownload,
  parseCredentialsJsonFile,
  tempDownloadPath,
} from './setup-coach.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const CONSOLE_URLS = {
  enableGmail: 'https://console.cloud.google.com/apis/library/gmail.googleapis.com',
  consent: 'https://console.cloud.google.com/auth/overview',
  testUsers: 'https://console.cloud.google.com/auth/audience',
  createClient: 'https://console.cloud.google.com/auth/clients/create',
  credentials: 'https://console.cloud.google.com/auth/clients',
};

/** @type {BrowserWindow | null} */
let setupWin = null;
/** @type {BrowserView | null} */
let setupView = null;
/** @type {ReturnType<typeof setInterval> | null} */
let coachTimer = null;
let lastGuideKey = '';
let autoSaved = false;

function layoutView(win, view) {
  if (!win || !view || win.isDestroyed()) return;
  const [width, height] = win.getContentSize();
  const top = 320;
  view.setBounds({
    x: 0,
    y: top,
    width,
    height: Math.max(200, height - top),
  });
  view.setAutoResize({ width: true, height: true });
}

function sendToSetup(channel, payload) {
  if (setupWin && !setupWin.isDestroyed()) {
    setupWin.webContents.send(channel, payload);
  }
}

async function runCoachTick() {
  if (!setupView || setupView.webContents.isDestroyed()) return;
  try {
    const { guide, credentials } = await coachFromView(setupView);
    const key = `${guide.phase}|${guide.title}|${credentials?.clientId || ''}|${guide.body}`;
    if (key !== lastGuideKey) {
      lastGuideKey = key;
      sendToSetup('setup:coach', { guide, credentials: credentials && !autoSaved ? credentials : null });
    }

    if (credentials && !autoSaved) {
      autoSaved = true;
      try {
        saveOAuthConfig(credentials);
        sendToSetup('setup:credentials-captured', {
          ...credentials,
          autoSaved: true,
          message: 'We saved your Google connection. You’re done — closing this window…',
        });
        setTimeout(() => {
          if (setupWin && !setupWin.isDestroyed()) setupWin.close();
        }, 1600);
      } catch (err) {
        autoSaved = false;
        sendToSetup('setup:credentials-captured', {
          ...credentials,
          autoSaved: false,
          message: err.message || 'Could not auto-save. Click Save & continue.',
        });
      }
    }
  } catch {
    // ignore transient script errors while Google navigates
  }
}

function startCoach() {
  stopCoach();
  coachTimer = setInterval(runCoachTick, 1800);
  setTimeout(runCoachTick, 800);
}

function stopCoach() {
  if (coachTimer) clearInterval(coachTimer);
  coachTimer = null;
}

function attachDownloadCapture(view) {
  const session = view.webContents.session;
  session.removeAllListeners('will-download');
  session.on('will-download', (_event, item) => {
    const filename = item.getFilename();
    if (!looksLikeCredentialsDownload(filename)) return;
    const dest = tempDownloadPath(filename);
    item.setSavePath(dest);
    item.once('done', (_e, state) => {
      if (state !== 'completed') return;
      try {
        const creds = parseCredentialsJsonFile(dest);
        try {
          fs.unlinkSync(dest);
        } catch {
          // ignore
        }
        if (!creds) return;
        sendToSetup('setup:credentials-captured', {
          ...creds,
          autoSaved: false,
          message: 'Downloaded credentials detected — filling them in for you.',
        });
        if (!autoSaved) {
          autoSaved = true;
          saveOAuthConfig(creds);
          sendToSetup('setup:credentials-captured', {
            ...creds,
            autoSaved: true,
            message: 'We saved your Google connection. You’re done — closing this window…',
          });
          setTimeout(() => {
            if (setupWin && !setupWin.isDestroyed()) setupWin.close();
          }, 1600);
        }
      } catch (err) {
        sendToSetup('setup:coach', {
          guide: {
            phase: 'client_created',
            step: 3,
            title: 'Couldn’t read the download',
            body: err.message || 'Paste the Client ID and secret manually, or try Download JSON again.',
            urgency: 'action',
          },
        });
      }
    });
  });
}

export function openGoogleSetupWindow(parent, opts = {}) {
  const startTarget = opts.startAt && CONSOLE_URLS[opts.startAt] ? opts.startAt : 'enableGmail';

  if (setupWin && !setupWin.isDestroyed()) {
    setupWin.focus();
    if (setupView && !setupView.webContents.isDestroyed() && opts.startAt) {
      setupView.webContents.loadURL(CONSOLE_URLS[startTarget]);
    }
    return setupWin;
  }

  autoSaved = false;
  lastGuideKey = '';

  setupWin = new BrowserWindow({
    width: 1180,
    height: 900,
    minWidth: 900,
    minHeight: 720,
    parent: parent || undefined,
    title: 'MailFerry — Set up Google',
    backgroundColor: '#10141a',
    webPreferences: {
      preload: path.join(__dirname, '../preload-setup.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  setupView = new BrowserView({
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  setupWin.setBrowserView(setupView);
  layoutView(setupWin, setupView);
  attachDownloadCapture(setupView);

  setupView.webContents.on('did-finish-load', () => runCoachTick());
  setupView.webContents.on('did-navigate', () => runCoachTick());
  setupView.webContents.on('did-navigate-in-page', () => runCoachTick());

  setupView.webContents.loadURL(CONSOLE_URLS[startTarget]);

  setupWin.on('resize', () => layoutView(setupWin, setupView));
  setupWin.loadFile(path.join(__dirname, '../../renderer/setup.html'));
  setupWin.webContents.on('did-finish-load', () => startCoach());

  setupWin.on('closed', () => {
    stopCoach();
    setupWin = null;
    setupView = null;
  });

  return setupWin;
}

let handlersRegistered = false;

export function registerSetupIpc() {
  if (handlersRegistered) return;
  handlersRegistered = true;

  ipcMain.handle('setup:navigate', (_e, target) => {
    const url = CONSOLE_URLS[target] || CONSOLE_URLS.credentials;
    if (setupView && !setupView.webContents.isDestroyed()) {
      setupView.webContents.loadURL(url);
    }
    return { ok: true, url };
  });

  ipcMain.handle('setup:save-config', (_e, payload) => {
    try {
      if (payload?.jsonText) {
        saveOAuthConfigFromJson(payload.jsonText);
      } else {
        saveOAuthConfig({
          clientId: payload?.clientId,
          clientSecret: payload?.clientSecret,
        });
      }
      autoSaved = true;
      return { ok: true, ...getAuthStatus() };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('setup:close', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    win?.close();
    return { ok: true };
  });

  ipcMain.handle('setup:take-suggested-action', async (_e, action) => {
    if (action === 'createClient' && setupView && !setupView.webContents.isDestroyed()) {
      // Prefer clicking Create credentials on the current page when present
      try {
        const clicked = await setupView.webContents.executeJavaScript(
          `(() => {
            const nodes = [...document.querySelectorAll('button, a, [role="button"]')];
            const el = nodes.find((n) => /Create credentials/i.test((n.innerText || n.getAttribute('aria-label') || '')));
            if (el) { el.click(); return true; }
            return false;
          })()`,
          true
        );
        if (clicked) return { ok: true, clicked: true };
      } catch {
        // fall through
      }
      setupView.webContents.loadURL(CONSOLE_URLS.createClient);
      return { ok: true, navigated: true };
    }
    if (action && CONSOLE_URLS[action] && setupView) {
      setupView.webContents.loadURL(CONSOLE_URLS[action]);
      return { ok: true, navigated: true };
    }
    return { ok: false };
  });
}
