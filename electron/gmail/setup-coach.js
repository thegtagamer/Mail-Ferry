import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Reads what the user is looking at in Google Cloud and produces
 * plain-language next steps + any OAuth client credentials found on the page.
 */

const PAGE_SCRIPT = `(() => {
  const text = (document.body && document.body.innerText || '').slice(0, 12000);
  const title = document.title || '';
  const url = location.href;
  const buttons = [...document.querySelectorAll('button, a, [role="button"]')]
    .map((el) => (el.innerText || el.getAttribute('aria-label') || '').trim())
    .filter(Boolean)
    .slice(0, 80);

  const inputs = [...document.querySelectorAll('input, textarea')]
    .map((el) => ({
      name: el.getAttribute('name') || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '',
      value: (el.value || '').slice(0, 200),
      type: el.type || '',
    }))
    .filter((i) => i.value || /client/i.test(i.name));

  // Common patterns when Google shows a created OAuth client
  const clientIdMatch = text.match(/[0-9]+-[a-z0-9]+\\.apps\\.googleusercontent\\.com/i);
  const secretMatch = text.match(/GOCSPX-[A-Za-z0-9_-]+/);

  return {
    url,
    title,
    text,
    buttons,
    inputs,
    clientId: clientIdMatch ? clientIdMatch[0] : null,
    clientSecret: secretMatch ? secretMatch[0] : null,
    hasDisableApi: /Disable API/i.test(text) || buttons.some((b) => /Disable API/i.test(b)),
    hasEnableApi: (/\\bEnable\\b/i.test(text) && /Gmail API/i.test(text)) || buttons.some((b) => /^Enable$/i.test(b)),
    hasCreateCredentials: buttons.some((b) => /Create credentials/i.test(b)) || /Create credentials/i.test(text),
    hasDownloadJson: buttons.some((b) => /Download JSON|Download/i.test(b)) || /Download JSON/i.test(text),
    hasDesktopApp: /Desktop app|Desktop/i.test(text),
    hasApplicationType: /Application type/i.test(text),
    hasConsent: /OAuth consent|Branding|Audience|Data Access/i.test(text),
    hasTestUsers: /Test users/i.test(text),
    hasSignIn: /Sign in|Choose an account/i.test(text) || /accounts\\.google\\.com/i.test(url),
  };
})()`;

function inferPhase(snap) {
  if (!snap) return 'loading';
  if (snap.hasSignIn || /accounts\.google\.com/i.test(snap.url || '')) return 'sign_in';
  if (snap.clientId && snap.clientSecret) return 'credentials_visible';
  if (snap.hasDownloadJson && (snap.clientId || /OAuth client created|Client ID/i.test(snap.text || ''))) {
    return 'client_created';
  }
  if (snap.hasApplicationType || /auth\/clients\/create/i.test(snap.url || '')) return 'create_client';
  if (/auth\/clients/i.test(snap.url || '') && !/create/i.test(snap.url || '')) return 'clients_list';
  if (snap.hasTestUsers || /auth\/audience/i.test(snap.url || '')) return 'test_users';
  if (snap.hasConsent && !snap.hasCreateCredentials) return 'consent';
  if (snap.hasDisableApi && snap.hasCreateCredentials) return 'api_enabled_next_credentials';
  if (snap.hasDisableApi && /gmail\.googleapis\.com/i.test(snap.text || '')) return 'api_enabled';
  if (snap.hasEnableApi || /apis\/library\/gmail/i.test(snap.url || '')) return 'enable_api';
  return 'unknown';
}

function buildGuidance(snap) {
  const phase = inferPhase(snap);
  const step =
    phase === 'sign_in'
      ? 1
      : phase === 'enable_api'
        ? 1
        : phase === 'api_enabled' || phase === 'api_enabled_next_credentials'
          ? 1
          : phase === 'consent' || phase === 'test_users'
            ? 2
            : phase === 'create_client' || phase === 'client_created' || phase === 'credentials_visible'
              ? 3
              : phase === 'clients_list'
                ? 4
                : 1;

  /** @type {{ phase: string, step: number, title: string, body: string, cta?: string, navigate?: string, done?: boolean, urgency?: string }} */
  const guide = { phase, step, title: '', body: '', urgency: 'info' };

  switch (phase) {
    case 'sign_in':
      guide.title = 'Sign in to Google';
      guide.body = 'Choose the Google account that owns this Cloud project (usually your Gmail).';
      break;
    case 'enable_api':
      guide.title = 'Enable the Gmail API';
      guide.body = 'Click the blue <strong>Enable</strong> button on the page below. Wait until it finishes.';
      guide.cta = 'Looking for the Enable button…';
      break;
    case 'api_enabled':
    case 'api_enabled_next_credentials':
      guide.title = 'Gmail API is on — next create credentials';
      guide.body =
        'Great, that worked. A normal next step is easy to miss: click the white <strong>Create credentials</strong> button on this page (or use step 3 above). You need an OAuth <strong>Desktop</strong> client so this app can connect to Gmail.';
      guide.cta = 'Click “Create credentials”';
      guide.navigate = 'createClient';
      guide.urgency = 'action';
      break;
    case 'consent':
      guide.title = 'Finish the consent screen';
      guide.body =
        'User type should be <strong>External</strong>. Most important: add the Gmail you will sign in with under <strong>Test users</strong>. Without that, Google shows “access denied”.';
      guide.cta = 'Open Test users';
      guide.navigate = 'testUsers';
      guide.urgency = 'action';
      break;
    case 'test_users':
      guide.title = 'Add yourself as a test user';
      guide.body =
        'Click <strong>Add users</strong>, enter the exact Gmail address you’ll use with this app, and save. Then go back and click Connect with Google again.';
      guide.cta = 'This page is the fix for access_denied';
      guide.urgency = 'action';
      break;
    case 'create_client':
      guide.title = 'Create a Desktop OAuth client';
      guide.body =
        'Application type must be <strong>Desktop app</strong> (not Web). Name it anything, then click Create. When Google shows the Client ID and Client secret, we’ll try to fill them in automatically.';
      guide.cta = 'Choose Desktop app → Create';
      break;
    case 'client_created':
      guide.title = 'Credentials created — almost done';
      guide.body =
        'If you see <strong>Download JSON</strong>, click it — we’ll catch the file and fill the fields for you. Or copy Client ID and Client secret into the boxes above.';
      guide.cta = 'Download JSON (recommended)';
      guide.urgency = 'action';
      break;
    case 'credentials_visible':
      guide.title = 'You’re done with Google setup';
      guide.body =
        'We found your Client ID and Client secret on the page. They’re filled in above — click <strong>Save & continue</strong> (or we’ll save automatically).';
      guide.done = true;
      guide.urgency = 'success';
      break;
    case 'clients_list':
      guide.title = 'Open your Desktop client';
      guide.body =
        'Click the OAuth client you created. Copy the Client ID and Client secret (you may need to reset the secret if it isn’t shown), or download JSON if available.';
      break;
    default:
      guide.title = 'Follow along below';
      guide.body =
        'Use the step buttons above if you get lost. Goal: enable Gmail API, then create an OAuth client of type <strong>Desktop app</strong>, then save the Client ID and secret here.';
  }

  return guide;
}

/**
 * Optional generative rewrite via BYOM settings (or env key fallbacks).
 * Falls back silently to rule-based guidance.
 */
async function maybeEnhanceWithAI(guide, snap) {
  if (guide.done) return guide;

  let chatCompletion;
  let isLlmReady;
  try {
    ({ chatCompletion, isLlmReady } = await import('../llm/client.js'));
  } catch {
    return guide;
  }
  if (!isLlmReady()) return guide;

  const prompt = `You help non-technical users finish Google Cloud OAuth setup for an Electron app that migrates Outlook mail to Gmail.
Current coach message title: ${guide.title}
Current coach body: ${guide.body}
Page URL: ${snap?.url || ''}
Page title: ${snap?.title || ''}
Visible buttons (sample): ${(snap?.buttons || []).slice(0, 20).join(' | ')}
Page text excerpt: ${(snap?.text || '').slice(0, 1500)}

Reply with JSON only: {"title":"...","body":"...","cta":"..."} 
Keep body under 45 words, plain language, tell them the single next click. Do not mention APIs or OAuth jargon unless necessary. Prefer "Desktop app" when talking about credential type.`;

  try {
    const text = await chatCompletion(
      [
        { role: 'system', content: 'Return only valid JSON with keys title, body, cta.' },
        { role: 'user', content: prompt },
      ],
      { temperature: 0.2 }
    );
    const json = JSON.parse(String(text).replace(/```json|```/g, '').trim());
    return {
      ...guide,
      title: json.title || guide.title,
      body: json.body || guide.body,
      cta: json.cta || guide.cta,
      ai: true,
    };
  } catch {
    return guide;
  }
}

export async function samplePage(view) {
  if (!view || view.webContents.isDestroyed()) return null;
  try {
    return await view.webContents.executeJavaScript(PAGE_SCRIPT, true);
  } catch {
    return null;
  }
}

export async function coachFromView(view) {
  const snap = await samplePage(view);
  if (!snap) {
    return {
      guide: {
        phase: 'loading',
        step: 1,
        title: 'Loading Google…',
        body: 'Hang tight while the Google Cloud page loads.',
        urgency: 'info',
      },
      credentials: null,
    };
  }
  let guide = buildGuidance(snap);
  guide = await maybeEnhanceWithAI(guide, snap);
  const credentials =
    snap.clientId && snap.clientSecret
      ? { clientId: snap.clientId, clientSecret: snap.clientSecret, source: 'page' }
      : null;
  return { guide, credentials, snap };
}

export function parseCredentialsJsonFile(filePath) {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const installed = raw.installed || raw.web || raw;
  const clientId = installed.client_id || raw.client_id;
  const clientSecret = installed.client_secret || raw.client_secret;
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, source: 'download' };
}

export function looksLikeCredentialsDownload(filename) {
  const n = String(filename || '').toLowerCase();
  return n.includes('client_secret') || (n.endsWith('.json') && n.includes('client'));
}

export function tempDownloadPath(filename) {
  return path.join(os.tmpdir(), `olm-gmail-${Date.now()}-${filename}`);
}
