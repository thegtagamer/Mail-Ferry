const state = {
  suggestedAction: null,
  done: false,
};

function $(id) {
  return document.getElementById(id);
}

function setActiveStep(step) {
  document.querySelectorAll('.chip[data-step]').forEach((btn) => {
    const s = Number(btn.dataset.step);
    btn.classList.toggle('active', s === step);
    btn.classList.toggle('done', s < step);
  });
}

function applyCredentials(creds) {
  if (!creds?.clientId || !creds?.clientSecret) return;
  const idEl = $('client-id');
  const secretEl = $('client-secret');
  idEl.value = creds.clientId;
  secretEl.value = creds.clientSecret;
  idEl.classList.add('filled');
  secretEl.classList.add('filled');
  secretEl.type = 'text';
}

function showDone(message) {
  state.done = true;
  $('done-banner').classList.remove('hidden');
  $('done-message').textContent = message || 'Google connection is ready.';
  const coach = $('coach');
  coach.className = 'coach success';
  $('coach-kicker').textContent = 'Complete';
  $('coach-title').textContent = 'You’re done';
  $('coach-body').textContent = message || 'Connection details are saved. Return to the app and click Connect with Google.';
  $('btn-coach-cta').classList.add('hidden');
}

function renderCoach(payload) {
  const guide = payload?.guide;
  if (!guide) return;

  const coach = $('coach');
  const urgency = guide.urgency || 'info';
  coach.className = `coach ${urgency === 'success' ? 'success' : urgency === 'action' ? 'action' : 'info'}`;
  $('coach-kicker').textContent =
    urgency === 'success' ? 'Ready' : urgency === 'action' ? 'Do this next' : 'Guide';
  $('coach-title').textContent = guide.title || '';
  $('coach-body').innerHTML = guide.body || '';
  $('coach-badge').classList.toggle('hidden', !guide.ai);

  if (guide.step) setActiveStep(guide.step);

  state.suggestedAction = guide.navigate || (guide.phase === 'api_enabled_next_credentials' ? 'createClient' : null);
  const cta = $('btn-coach-cta');
  if (guide.done) {
    cta.classList.add('hidden');
  } else if (state.suggestedAction || guide.cta) {
    cta.classList.remove('hidden');
    cta.textContent =
      state.suggestedAction === 'createClient'
        ? 'Click Create credentials for me'
        : guide.cta || 'Continue';
  } else {
    cta.classList.add('hidden');
  }

  if (payload.credentials) {
    applyCredentials(payload.credentials);
    $('setup-status').className = 'status ok';
    $('setup-status').textContent = 'Credentials detected on the page — filled in for you.';
  }

  if (guide.done) {
    showDone('We found your Client ID and secret. Saving…');
  }
}

document.querySelectorAll('[data-nav]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    document.querySelectorAll('[data-nav]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    await window.setupApi.navigate(btn.dataset.nav);
  });
});

$('btn-cancel').addEventListener('click', () => window.setupApi.close());

$('btn-coach-cta').addEventListener('click', async () => {
  const action = state.suggestedAction || 'createClient';
  $('setup-status').textContent = 'Working on the Google page…';
  await window.setupApi.takeSuggestedAction(action);
});

$('btn-save').addEventListener('click', async () => {
  const status = $('setup-status');
  status.className = 'status';
  status.textContent = 'Saving…';

  const jsonText = $('json-text').value.trim();
  const payload = jsonText
    ? { jsonText }
    : {
        clientId: $('client-id').value,
        clientSecret: $('client-secret').value,
      };

  const result = await window.setupApi.saveConfig(payload);
  if (!result.ok) {
    status.className = 'status error';
    status.textContent = result.error || 'Could not save.';
    return;
  }
  showDone('Saved. Returning to the app…');
  status.className = 'status ok';
  status.textContent = 'Saved.';
  setTimeout(() => window.setupApi.close(), 700);
});

window.setupApi.onCoach((payload) => renderCoach(payload));

window.setupApi.onCredentialsCaptured((payload) => {
  applyCredentials(payload);
  $('setup-status').className = 'status ok';
  $('setup-status').textContent = payload.message || 'Credentials captured.';
  if (payload.autoSaved) {
    showDone(payload.message || 'You’re done. Connection saved.');
  } else {
    showDone(payload.message || 'Credentials filled in — click Save & continue.');
  }
});
