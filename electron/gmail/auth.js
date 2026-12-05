import { google } from 'googleapis';
import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';
import { fileURLToPath } from 'node:url';
import { getUserDataPath } from '../paths.js';

const SCOPES = [
  'https://www.googleapis.com/auth/gmail.insert',
  'https://www.googleapis.com/auth/gmail.labels',
  'https://www.googleapis.com/auth/userinfo.email',
];

const REDIRECT_PORT = 42813;
const REDIRECT_URI = `http://127.0.0.1:${REDIRECT_PORT}/oauth2callback`;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function candidateConfigPaths() {
  const paths = [];
  try {
    paths.push(path.join(app.getAppPath(), 'oauth-config.json'));
    paths.push(path.join(app.getAppPath(), 'credentials.json'));
  } catch {
    // app may not be ready
  }
  paths.push(path.join(getUserDataPath(), 'oauth-config.json'));
  paths.push(path.join(getUserDataPath(), 'credentials.json'));
  paths.push(path.join(process.cwd(), 'oauth-config.json'));
  paths.push(path.join(process.cwd(), 'credentials.json'));
  paths.push(path.join(__dirname, '../../oauth-config.json'));
  paths.push(path.join(__dirname, '../../credentials.json'));
  return paths;
}

function findConfigFile() {
  return candidateConfigPaths().find((p) => fs.existsSync(p)) || null;
}

function configWritePath() {
  const dir = getUserDataPath();
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'oauth-config.json');
}

export function saveOAuthConfig({ clientId, clientSecret }) {
  const id = String(clientId || '').trim();
  const secret = String(clientSecret || '').trim();
  if (!id || !secret) {
    throw new Error('Enter both the Client ID and Client secret from Google.');
  }
  const payload = {
    client_id: id,
    client_secret: secret,
    redirect_uri: REDIRECT_URI,
  };
  const dest = configWritePath();
  fs.writeFileSync(dest, JSON.stringify(payload, null, 2));
  // Also write project-local copy for easy dev restarts
  try {
    fs.writeFileSync(path.join(process.cwd(), 'oauth-config.json'), JSON.stringify(payload, null, 2));
  } catch {
    // ignore
  }
  return { path: dest, configured: true };
}

export function saveOAuthConfigFromJson(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const installed = data.installed || data.web || data;
  return saveOAuthConfig({
    clientId: installed.client_id || data.client_id,
    clientSecret: installed.client_secret || data.client_secret,
  });
}

function loadClientSecrets() {
  const file = findConfigFile();
  if (!file) {
    const err = new Error('Google connection is not set up yet.');
    err.code = 'NO_OAUTH_CONFIG';
    throw err;
  }

  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const installed = raw.installed || raw.web || raw;
  const clientId = installed.client_id || raw.client_id;
  const clientSecret = installed.client_secret || raw.client_secret;
  if (!clientId || !clientSecret) {
    const err = new Error('Google connection settings are incomplete.');
    err.code = 'BAD_OAUTH_CONFIG';
    throw err;
  }
  return { client_id: clientId, client_secret: clientSecret, source: file };
}

function tokenPath() {
  return path.join(getUserDataPath(), 'gmail-token.json');
}

export function createOAuthClient() {
  const secrets = loadClientSecrets();
  return new google.auth.OAuth2(secrets.client_id, secrets.client_secret, REDIRECT_URI);
}

export function getAuthStatus() {
  const configPath = findConfigFile();
  const hasCredentials = Boolean(configPath);
  const tokenFile = tokenPath();
  let email = null;
  let signedIn = false;
  if (fs.existsSync(tokenFile)) {
    try {
      const token = JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
      signedIn = Boolean(token.refresh_token || token.access_token);
      email = token.email || null;
    } catch {
      signedIn = false;
    }
  }
  return { hasCredentials, signedIn, email, configured: hasCredentials };
}

export async function getAuthenticatedClient() {
  const client = createOAuthClient();
  const tokenFile = tokenPath();
  if (!fs.existsSync(tokenFile)) {
    throw new Error('You’re not connected to Gmail yet. Tap Connect with Google first.');
  }
  const token = JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
  client.setCredentials(token);
  client.on('tokens', (tokens) => {
    const merged = { ...token, ...tokens };
    fs.writeFileSync(tokenFile, JSON.stringify(merged, null, 2));
  });
  return client;
}

function friendlyOAuthError(err) {
  const msg = String(err?.message || err || '');
  const lower = msg.toLowerCase();
  if (err?.code === 'NO_OAUTH_CONFIG' || err?.code === 'BAD_OAUTH_CONFIG') return msg;
  if (
    lower.includes('access_denied') ||
    lower.includes('access denied') ||
    lower.includes('verification') ||
    lower.includes('developer-approved testers')
  ) {
    return 'Google blocked sign-in because this app is still in Testing mode. Add the same Gmail you sign in with as a Test user in Google Cloud (Audience → Test users), then try Connect with Google again.';
  }
  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('cancelled') || lower.includes('canceled')) {
    return 'Sign-in was cancelled or timed out. Try again.';
  }
  if (lower.includes('invalid_grant') || lower.includes('invalid_client')) {
    return 'Google rejected these connection settings. Re-open Set up Google connection and paste a fresh Client ID and secret.';
  }
  return msg || 'Could not connect to Gmail.';
}

const BLOCKED_PAGE_SCRIPT = `(() => {
  const text = (document.body && document.body.innerText || '').toLowerCase();
  const title = (document.title || '').toLowerCase();
  const blocked =
    text.includes('access blocked') ||
    text.includes('has not completed the google verification process') ||
    text.includes('developer-approved testers') ||
    text.includes('error 403') ||
    text.includes('access_denied') ||
    title.includes('access blocked');
  return blocked;
})()`;

/**
 * Open Google sign-in inside an Electron window (no external browser).
 */
function getAuthCodeInAppWindow(authUrl, parent) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };

    const win = new BrowserWindow({
      width: 560,
      height: 760,
      parent: parent || undefined,
      modal: Boolean(parent),
      title: 'Sign in to Google',
      backgroundColor: '#ffffff',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });

    const tryParse = (url) => {
      if (!url || !url.startsWith(`http://127.0.0.1:${REDIRECT_PORT}`)) return false;
      try {
        const u = new URL(url);
        const err = u.searchParams.get('error');
        const code = u.searchParams.get('code');
        if (err) {
          finish(reject, Object.assign(new Error(err), { code: err }));
          return true;
        }
        if (code) {
          finish(resolve, code);
          return true;
        }
      } catch {
        // ignore
      }
      return false;
    };

    const detectBlockedPage = async () => {
      if (settled || win.isDestroyed()) return;
      try {
        const blocked = await win.webContents.executeJavaScript(BLOCKED_PAGE_SCRIPT, true);
        if (blocked) {
          finish(
            reject,
            Object.assign(
              new Error(
                'access_denied: Google blocked this app because it is still in Testing. Add your Gmail as a Test user, then try again.'
              ),
              { code: 'access_denied' }
            )
          );
        }
      } catch {
        // page may still be loading
      }
    };

    const onRedirect = (event, url) => {
      if (tryParse(url)) event.preventDefault();
    };

    const cleanup = () => {
      win.webContents.removeListener('will-redirect', onRedirect);
      win.webContents.removeListener('will-navigate', onRedirect);
      try {
        if (!win.isDestroyed()) win.close();
      } catch {
        // ignore
      }
    };

    win.webContents.on('will-redirect', onRedirect);
    win.webContents.on('will-navigate', onRedirect);
    win.webContents.on('did-navigate', (_e, url) => {
      tryParse(url);
      detectBlockedPage();
    });
    win.webContents.on('did-navigate-in-page', (_e, url) => {
      tryParse(url);
      detectBlockedPage();
    });
    win.webContents.on('did-finish-load', () => {
      detectBlockedPage();
    });

    win.on('closed', () => {
      finish(reject, new Error('Sign-in cancelled'));
    });

    win.loadURL(authUrl);

    setTimeout(() => {
      finish(reject, new Error('Sign-in timed out'));
    }, 5 * 60 * 1000);
  });
}

export async function signIn(parentWindow) {
  try {
    const client = createOAuthClient();
    const authUrl = client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: SCOPES,
    });

    const code = await getAuthCodeInAppWindow(authUrl, parentWindow);
    const { tokens } = await client.getToken(code);
    client.setCredentials(tokens);

    let email = null;
    try {
      const oauth2 = google.oauth2({ version: 'v2', auth: client });
      const me = await oauth2.userinfo.get();
      email = me.data.email || null;
    } catch {
      // optional
    }

    const saved = { ...tokens, email };
    fs.mkdirSync(getUserDataPath(), { recursive: true });
    fs.writeFileSync(tokenPath(), JSON.stringify(saved, null, 2));
    return { email };
  } catch (err) {
    const friendly = new Error(friendlyOAuthError(err));
    friendly.code = err.code;
    throw friendly;
  }
}

export function signOut() {
  const tokenFile = tokenPath();
  if (fs.existsSync(tokenFile)) fs.unlinkSync(tokenFile);
  return { signedIn: false };
}

export { REDIRECT_URI };
