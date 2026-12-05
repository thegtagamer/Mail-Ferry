const state = {
  step: 1,
  mode: 'wizard', // wizard | review
  archive: null,
  bodies: {},
  auth: { signedIn: false, email: null, configured: false },
  scopeMode: 'all',
  destinationMode: 'preserve',
  destinationLabel: 'MailFerry Import',
  selectedFolders: new Set(),
  migrating: false,
  lastProgress: null,
  lastFailedIds: [],
  progressUnsub: null,
  // review
  tab: 'mail',
  folder: 'All',
  query: '',
  activeId: null,
  // BYOM / assistant
  llm: { configured: false, enabled: false, assistantName: 'First Mate' },
  aiOpen: false,
  aiBusy: false,
  aiHistory: [],
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/'/g, '&#39;');
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBytes(n) {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i ? 1 : 0)} ${units[i]}`;
}

function looksLikeHtml(value) {
  if (!value) return false;
  const s = String(value).trim();
  return /^<!doctype html/i.test(s) || /^<html[\s>]/i.test(s) || /<\/(p|div|table|br|span|body|head)>/i.test(s);
}

async function refreshAuth() {
  const status = await window.olmApi.getAuthStatus();
  state.auth = status;
  const chip = $('auth-chip');
  if (status.signedIn) {
    chip.textContent = status.email || 'Gmail connected';
    chip.classList.add('ok');
    chip.classList.remove('muted');
    $('btn-disconnect').classList.remove('hidden');
  } else {
    chip.textContent = status.configured ? 'Not connected' : 'Connection not configured';
    chip.classList.remove('ok');
    chip.classList.add('muted');
    $('btn-disconnect').classList.add('hidden');
  }
  $('btn-step1-next').disabled = !status.signedIn;
  updateStep1Status();
  updateChrome();
}

function hideConnectRecovery() {
  $('connect-recovery')?.classList.add('hidden');
}

function showConnectRecovery(emailHint) {
  const panel = $('connect-recovery');
  if (!panel) return;
  panel.classList.remove('hidden');
  const p = panel.querySelector('p');
  if (p) {
    p.innerHTML = emailHint
      ? `Add <strong>${escapeHtml(emailHint)}</strong> as a <strong>Test user</strong> in Google Cloud, then click <strong>Try again</strong>.`
      : `Add the Gmail you sign in with as a <strong>Test user</strong> in Google Cloud, then click <strong>Try again</strong>.`;
  }
}

function updateStep1Status() {
  const box = $('step1-status');
  const connectBtn = $('btn-connect');
  const nextBtn = $('btn-step1-next');
  if (state.auth.signedIn) {
    hideConnectRecovery();
    box.className = 'status-box ok';
    box.textContent = `Connected as ${state.auth.email || 'Gmail'}.`;
    connectBtn.classList.add('hidden');
    nextBtn.classList.remove('hidden');
    nextBtn.disabled = false;
  } else {
    box.className = 'status-box';
    if (!box.dataset.keepError) box.textContent = '';
    connectBtn.classList.remove('hidden');
    connectBtn.textContent = 'Connect with Google';
    connectBtn.disabled = false;
    nextBtn.classList.add('hidden');
  }
}

function updateChrome() {
  const hasArchive = Boolean(state.archive);
  $('btn-review').classList.toggle('hidden', state.mode !== 'wizard' || !hasArchive);
  $('btn-back-wizard').classList.toggle('hidden', state.mode !== 'review');
}

function setMode(mode) {
  state.mode = mode;
  $('wizard').classList.toggle('hidden', mode !== 'wizard');
  $('workspace').classList.toggle('hidden', mode !== 'review');
  updateChrome();
  if (mode === 'review' && state.archive) {
    renderReview();
  }
}

function setMigratingLock(locked) {
  document.body.classList.toggle('migrating-lock', Boolean(locked));
}

function updateMigrationBanner() {
  const banner = $('migration-banner');
  if (!banner) return;
  setMigratingLock(state.migrating);
  const show = state.migrating && state.step !== 4;
  banner.classList.toggle('hidden', !show);
  if (state.migrating && state.lastProgress) {
    const p = state.lastProgress;
    $('banner-title').textContent = show
      ? 'Migration running — other pages are locked'
      : 'Migration running';
    $('banner-detail').textContent = `${p.current || 0}/${p.total || '?'} · ${p.ok || 0} imported · progress saved`;
  }
}

function applyProgressToUi(p) {
  state.lastProgress = p;
  state.lastProgressAt = Date.now();
  const progress = $('wiz-progress');
  if (!progress) return;
  progress.max = p.total || 1;
  progress.value = p.current || 0;
  const parts = [`${p.ok || 0} imported`];
  if (p.skipped) parts.push(`${p.skipped} skipped`);
  if (p.failed) parts.push(`${p.failed} failed`);
  $('wiz-progress-label').textContent = `${p.current || 0} of ${p.total || 0} · ${parts.join(' · ')}`;
  if (p.status === 'error') {
    $('wiz-progress-detail').textContent = p.error || 'Something went wrong on one message.';
  } else if (p.status === 'skipped') {
    $('wiz-progress-detail').textContent = `Skipped: ${p.lastSubject || ''}`;
  } else if (p.status === 'working' || p.status === 'start') {
    $('wiz-progress-detail').textContent = p.lastSubject || 'Working…';
  } else {
    $('wiz-progress-detail').textContent = p.lastSubject || '';
  }
  const meta = $('wiz-progress-meta');
  if (meta) {
    const bits = [];
    if (p.concurrency) bits.push(`${p.concurrency} workers`);
    if (p.inFlight) bits.push(`${p.inFlight} in flight`);
    bits.push('checkpoints on');
    meta.textContent = bits.join(' · ');
  }
  updateMigrationBanner();
}

function showMigrationComplete(result) {
  state.lastFailedIds = result.failedIds || [];
  $('step4-title').textContent = 'Migration complete';
  $('step4-lede').textContent = 'Progress was saved throughout — safe to leave this screen.';
  $('done-panel').classList.remove('hidden');
  $('resume-panel')?.classList.add('hidden');
  $('done-stats').textContent = `${result.ok} emails added to Gmail${
    result.skipped ? ` · ${result.skipped} already migrated` : ''
  }${result.failed ? ` · ${result.failed} failed` : ''}${
    result.concurrency ? ` · ${result.concurrency}x parallel` : ''
  }`;
  const dest = result.destination;
  const destHint =
    dest?.mode === 'single'
      ? `Look in Gmail for the label “${dest.label || 'MailFerry Import'}” (and Inbox).`
      : 'Look in Gmail for labels that start with MailFerry/ (and Inbox).';
  $('done-note').textContent =
    result.ok > 0
      ? `${destHint} Original dates are preserved when possible.`
      : result.skipped > 0
        ? 'Nothing new to import — these messages were migrated before on this computer.'
        : 'No emails were imported. You can go back and try a different selection.';

  if (state.lastFailedIds.length) $('btn-retry-failed').classList.remove('hidden');
  $('btn-migrate-another').classList.remove('hidden');
  $('btn-finish').classList.remove('hidden');
}

function goToStep(n) {
  if (n >= 2 && !state.auth.signedIn) n = 1;
  if (n >= 3 && !state.archive && !state.migrating) n = 2;
  if (n >= 4 && !state.migrating && !state.archive && !state.lastProgress) n = 3;

  state.step = n;
  for (let i = 1; i <= 4; i++) {
    $(`step-${i}`).classList.toggle('hidden', i !== n);
  }
  document.querySelectorAll('.stepper .step').forEach((el) => {
    const s = Number(el.dataset.goto);
    el.classList.toggle('active', s === n);
    el.classList.toggle('done', s < n);
  });
  setMode('wizard');
  updateMigrationBanner();
  if (n === 4 && state.lastProgress) applyProgressToUi(state.lastProgress);
}

function renderOlmSummary() {
  const panel = $('olm-summary');
  if (!state.archive) {
    panel.classList.add('hidden');
    return;
  }
  const s = state.archive.summary;
  panel.classList.remove('hidden');
  const format = (state.archive.format || 'olm').toUpperCase();
  panel.innerHTML = `
    <strong>${escapeHtml(state.archive.fileName)}</strong>
    <div class="meta">
      ${format} archive · ${s.messages.toLocaleString()} emails · ${s.folders} folders<br />
      ${s.attachments.toLocaleString()} attachments · ${s.contacts} contacts · ${s.appointments} calendar events
    </div>`;
  $('scope-all-count').textContent = `${s.messages.toLocaleString()} emails in this archive`;
  renderFolderPicker();
}

function renderFolderPicker() {
  const picker = $('folder-picker');
  if (!state.archive) {
    picker.innerHTML = '';
    return;
  }
  picker.innerHTML = state.archive.folders
    .map((f) => {
      const checked = state.selectedFolders.has(f.name) ? 'checked' : '';
      return `
      <div class="folder-check">
        <label>
          <input type="checkbox" data-folder="${escapeAttr(f.name)}" ${checked} />
          ${escapeHtml(f.name)}
        </label>
        <span class="count">${f.count}</span>
      </div>`;
    })
    .join('');

  picker.querySelectorAll('input[data-folder]').forEach((box) => {
    box.addEventListener('change', () => {
      if (box.checked) state.selectedFolders.add(box.dataset.folder);
      else state.selectedFolders.delete(box.dataset.folder);
    });
  });
}

function updateScopeUi() {
  const folders = state.scopeMode === 'folders';
  $('folder-picker').classList.toggle('hidden', !folders);
}

function updateDestinationUi() {
  const single = state.destinationMode === 'single';
  $('destination-name-wrap').classList.toggle('hidden', !single);
}

function buildMigrateScope(extra = {}) {
  const destination =
    state.destinationMode === 'single'
      ? {
          mode: 'single',
          label: ($('destination-label')?.value || state.destinationLabel || 'MailFerry Import').trim(),
        }
      : { mode: 'preserve' };

  if (extra.mode === 'ids') {
    return { mode: 'ids', messageIds: extra.messageIds || [], destination };
  }
  if (state.scopeMode === 'folders') {
    return { mode: 'folders', folders: [...state.selectedFolders], destination };
  }
  return { mode: 'all', destination };
}

function waitForConfigured(timeoutMs = 15 * 60 * 1000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const timer = setInterval(async () => {
      await refreshAuth();
      if (state.auth.configured) {
        clearInterval(timer);
        resolve(true);
        return;
      }
      if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        resolve(false);
      }
    }, 800);
  });
}

async function connectGoogle() {
  const box = $('step1-status');
  const connectBtn = $('btn-connect');
  delete box.dataset.keepError;
  hideConnectRecovery();
  box.className = 'status-box';
  connectBtn.disabled = true;
  connectBtn.classList.remove('hidden');

  await refreshAuth();

  if (!state.auth.configured) {
    box.textContent = 'Opening a guided window to connect Google…';
    await window.olmApi.openGoogleSetup();
    const ready = await waitForConfigured();
    if (!ready || !state.auth.configured) {
      box.className = 'status-box error';
      box.textContent = 'Setup didn’t finish. Click Connect with Google to try again.';
      box.dataset.keepError = '1';
      connectBtn.disabled = false;
      return;
    }
  }

  box.textContent = 'Sign in to your Google account…';
  let result = await window.olmApi.signIn();

  if (!result.ok && result.needsSetup) {
    box.textContent = 'Opening a guided window to connect Google…';
    await window.olmApi.openGoogleSetup();
    const ready = await waitForConfigured();
    if (ready) {
      box.textContent = 'Sign in to your Google account…';
      result = await window.olmApi.signIn();
    }
  }

  await refreshAuth();

  if (!result.ok) {
    const denied =
      /access_denied|test user|testing mode|verification|access blocked/i.test(result.error || '') ||
      result.code === 'access_denied';
    box.className = 'status-box error';
    box.dataset.keepError = '1';
    box.textContent = denied
      ? 'Sign-in was blocked by Google. You can fix this and try again.'
      : result.error || 'Could not connect to Gmail.';
    connectBtn.disabled = false;
    connectBtn.textContent = 'Try again';
    if (denied) {
      showConnectRecovery();
      connectBtn.classList.add('hidden');
    }
    return;
  }

  hideConnectRecovery();
  goToStep(2);
}

async function pickOlm() {
  const data = await window.olmApi.openOlmDialog();
  if (!data) return;
  state.archive = data;
  state.bodies = data.messageBodies || {};
  state.selectedFolders = new Set(data.folders.map((f) => f.name));
  state.folder = 'All';
  state.activeId = null;
  state.tab = 'mail';
  renderOlmSummary();
  $('btn-step2-next').disabled = false;
  updateChrome();
}

function ensureProgressSubscription() {
  if (state.progressUnsub) return;
  state.progressUnsub = window.olmApi.onMigrateProgress((p) => {
    applyProgressToUi(p);
  });
  // If uploads stall, show that we're still alive instead of a frozen bar
  if (!state.progressWatchdog) {
    state.progressWatchdog = setInterval(() => {
      if (!state.migrating || !state.lastProgressAt) return;
      const stalled = Date.now() - state.lastProgressAt > 20000;
      if (stalled) {
        const detail = $('wiz-progress-detail');
        if (detail && !/still working/i.test(detail.textContent || '')) {
          detail.textContent = `${detail.textContent || 'Upload in progress'} · still working, waiting on Gmail…`;
        }
      }
    }, 5000);
  }
}

function prepareMigrationUi(title) {
  ensureProgressSubscription();
  state.migrating = true;
  goToStep(4);
  $('step4-title').textContent = title || 'Migrating your mail…';
  $('step4-lede').textContent =
    'Progress is checkpointed on this computer. Switch steps anytime — use the banner to return.';
  $('done-panel').classList.add('hidden');
  $('resume-panel')?.classList.add('hidden');
  $('btn-retry-failed').classList.add('hidden');
  $('btn-migrate-another').classList.add('hidden');
  $('btn-finish').classList.add('hidden');
  const progress = $('wiz-progress');
  progress.value = 0;
  progress.max = 100;
  $('wiz-progress-label').textContent = 'Starting…';
  $('wiz-progress-detail').textContent = '';
  $('wiz-progress-meta').textContent = '';
  updateMigrationBanner();
}

async function runMigration(scope) {
  if (state.migrating) {
    goToStep(4);
    return;
  }
  if (!state.archive) return;

  prepareMigrationUi('Migrating your mail…');

  try {
    const result = await window.olmApi.migrate(scope);
    if (result.alreadyRunning) {
      $('step4-title').textContent = 'Migration already running';
      $('step4-lede').textContent = 'Showing live progress from the background job.';
      return;
    }
    showMigrationComplete(result);
  } catch (err) {
    $('step4-title').textContent = 'Migration interrupted';
    $('step4-lede').textContent = `${err.message || String(err)} — you can resume from this screen.`;
    $('resume-panel')?.classList.remove('hidden');
    $('btn-migrate-another').classList.remove('hidden');
    $('btn-finish').classList.remove('hidden');
  } finally {
    state.migrating = false;
    updateMigrationBanner();
    await refreshResumeOffer();
  }
}

async function resumeMigration() {
  if (state.migrating) {
    goToStep(4);
    return;
  }

  const status = await window.olmApi.getMigrationStatus();
  if (status.job?.olmPath && !state.archive) {
    const data = await window.olmApi.openOlmPath(status.job.olmPath);
    if (data) {
      state.archive = data;
      state.bodies = data.messageBodies || {};
      state.selectedFolders = new Set(data.folders.map((f) => f.name));
      renderOlmSummary();
      $('btn-step2-next').disabled = false;
      updateChrome();
    }
  }

  prepareMigrationUi('Resuming migration…');

  try {
    const result = await window.olmApi.resumeMigration();
    if (result.needsArchive) {
      $('step4-title').textContent = 'Open the original OLM to resume';
      $('step4-lede').textContent =
        result.errors?.[0]?.error || 'We need the same Outlook archive file to continue.';
      $('resume-panel')?.classList.remove('hidden');
      return;
    }
    showMigrationComplete(result);
  } catch (err) {
    $('step4-title').textContent = 'Resume failed';
    $('step4-lede').textContent = err.message || String(err);
    $('resume-panel')?.classList.remove('hidden');
  } finally {
    state.migrating = false;
    updateMigrationBanner();
    await refreshResumeOffer();
  }
}

async function refreshResumeOffer() {
  const status = await window.olmApi.getMigrationStatus();
  const panel = $('resume-panel');
  if (!panel) return;

  if (state.migrating) {
    panel.classList.add('hidden');
    return;
  }

  const job = status.job;
  const canResume =
    job &&
    (status.resumable || job.status === 'interrupted' || (job.status === 'running' && job.pendingIds?.length)) &&
    job.pendingIds?.length;

  if (!canResume) {
    panel.classList.add('hidden');
    return;
  }

  panel.classList.remove('hidden');
  const done = (job.ok || 0) + (job.failed || 0) + (job.skipped || 0);
  $('resume-detail').textContent = `${job.fileName || 'Archive'}: ${done}/${job.total || '?'} processed, ${
    job.pendingIds.length
  } remaining. Destination: ${
    job.destination?.mode === 'single' ? job.destination.label : 'MailFerry/<folders>'
  }.`;
}

/* -------- Review mode -------- */

function filteredMessages() {
  if (!state.archive) return [];
  const q = state.query.trim().toLowerCase();
  return state.archive.messages.filter((m) => {
    if (state.folder !== 'All' && m.folder !== state.folder) return false;
    if (!q) return true;
    return (
      m.subject.toLowerCase().includes(q) ||
      m.fromDisplay.toLowerCase().includes(q) ||
      (m.preview || '').toLowerCase().includes(q) ||
      m.folder.toLowerCase().includes(q)
    );
  });
}

function renderReview() {
  const data = state.archive;
  $('archive-name').textContent = data.fileName;
  $('archive-stats').textContent = `${data.summary.messages} messages · ${data.summary.folders} folders`;
  renderFolders();
  renderList();
  renderDetail();
}

function renderFolders() {
  const list = $('folder-list');
  if (state.tab !== 'mail') {
    list.innerHTML = `<div class="folder-item active"><span>${
      state.tab === 'contacts' ? 'All contacts' : 'All events'
    }</span></div>`;
    return;
  }
  const folders = [{ name: 'All', count: state.archive.summary.messages }, ...state.archive.folders];
  list.innerHTML = folders
    .map(
      (f) => `
      <button type="button" class="folder-item ${state.folder === f.name ? 'active' : ''}" data-folder="${escapeAttr(
        f.name
      )}">
        <span>${escapeHtml(f.name)}</span>
        <span class="count">${f.count}</span>
      </button>`
    )
    .join('');
  list.querySelectorAll('.folder-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.folder = btn.dataset.folder;
      renderFolders();
      renderList();
    });
  });
}

function renderList() {
  const mailList = $('message-list');
  const altList = $('alt-list');
  if (state.tab === 'mail') {
    mailList.classList.remove('hidden');
    altList.classList.add('hidden');
    const messages = filteredMessages();
    mailList.innerHTML = messages.length
      ? messages
          .map((m) => {
            const active = state.activeId === m.id ? 'active' : '';
            return `
        <div class="message-row ${active}" data-id="${escapeAttr(m.id)}">
          <div class="who">${escapeHtml(m.fromDisplay || '(unknown sender)')}</div>
          <div class="subject">${escapeHtml(m.subject)}</div>
          <div class="preview">${escapeHtml(m.preview || '')}</div>
          <div class="meta">
            <span>${escapeHtml(fmtDate(m.sentAt))}</span>
            <span>${escapeHtml(m.folder)}</span>
            ${m.attachmentCount ? `<span>📎 ${m.attachmentCount}</span>` : ''}
          </div>
        </div>`;
          })
          .join('')
      : `<div class="detail-empty" style="padding:2rem;text-align:center">No messages in this view</div>`;
    mailList.querySelectorAll('.message-row').forEach((row) => {
      row.addEventListener('click', () => {
        state.activeId = row.dataset.id;
        renderList();
        renderDetail();
      });
    });
    return;
  }

  mailList.classList.add('hidden');
  altList.classList.remove('hidden');
  if (state.tab === 'contacts') {
    const items = state.archive.contacts || [];
    altList.innerHTML = items.length
      ? items
          .map(
            (c) => `
        <div class="alt-card">
          <h3>${escapeHtml(c.displayName)}</h3>
          <p>${escapeHtml((c.emails || []).map((e) => e.email).filter(Boolean).join(', ') || 'No email')}</p>
        </div>`
          )
          .join('')
      : `<div class="detail-empty" style="padding:2rem;text-align:center">No contacts found</div>`;
  } else {
    const items = state.archive.appointments || [];
    altList.innerHTML = items.length
      ? items
          .map(
            (a) => `
        <div class="alt-card">
          <h3>${escapeHtml(a.summary)}</h3>
          <p>${escapeHtml(fmtDate(a.start))}</p>
        </div>`
          )
          .join('')
      : `<div class="detail-empty" style="padding:2rem;text-align:center">No calendar events found</div>`;
  }
}

function renderDetail() {
  const empty = $('detail-empty');
  const detail = $('detail');
  if (!state.activeId) {
    empty.classList.remove('hidden');
    detail.classList.add('hidden');
    return;
  }
  const msg = state.archive.messages.find((m) => m.id === state.activeId);
  const body = state.bodies[state.activeId] || {};
  if (!msg) return;
  empty.classList.add('hidden');
  detail.classList.remove('hidden');
  $('detail-subject').textContent = msg.subject;
  $('detail-meta').innerHTML = `
    <div><strong>From:</strong> ${escapeHtml(msg.fromDisplay || '')}</div>
    <div><strong>To:</strong> ${escapeHtml(msg.toDisplay || '')}</div>
    <div><strong>Date:</strong> ${escapeHtml(fmtDate(msg.sentAt))}</div>
    <div><strong>Folder:</strong> ${escapeHtml(msg.folder)}</div>`;
  const atts = body.attachments || [];
  $('detail-attachments').innerHTML = atts.length
    ? atts.map((a) => `<span class="chip">${escapeHtml(a.name)} (${formatBytes(a.size)})</span>`).join('')
    : '';
  const bodyEl = $('detail-body');
  const html = body.htmlBody || (looksLikeHtml(body.textBody) ? body.textBody : '');
  if (html) {
    bodyEl.classList.remove('plain');
    bodyEl.innerHTML = '';
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-same-origin');
    iframe.title = 'Message body';
    iframe.srcdoc = /<html[\s>]/i.test(html.trim())
      ? html
      : `<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_blank"><style>body{font-family:system-ui,sans-serif;margin:16px;color:#1a1f26;line-height:1.45;word-wrap:break-word}img{max-width:100%}</style></head><body>${html}</body></html>`;
    bodyEl.appendChild(iframe);
  } else {
    bodyEl.classList.add('plain');
    bodyEl.textContent = body.textBody || '(empty body)';
  }
}

/* ---------- BYOM + agentic assistant ---------- */

async function refreshLlmStatus() {
  try {
    state.llm = await window.olmApi.getLlmStatus();
  } catch {
    state.llm = { configured: false, enabled: false, assistantName: 'First Mate' };
  }
  const statusEl = $('ai-panel-status');
  const titleEl = $('ai-panel-title');
  if (titleEl) titleEl.textContent = state.llm.assistantName || 'First Mate';
  if (statusEl) {
    if (state.llm.configured) {
      statusEl.textContent = `${state.llm.provider || 'llm'} · ${state.llm.model || 'model'}`;
      statusEl.classList.add('ok');
      statusEl.classList.remove('muted');
    } else {
      statusEl.textContent = 'Not connected — open Settings';
      statusEl.classList.remove('ok');
      statusEl.classList.add('muted');
    }
  }
  const aiBtn = $('btn-ai');
  if (aiBtn) aiBtn.classList.toggle('ok-tint', Boolean(state.llm.configured));
}

function providerPresets(provider) {
  if (provider === 'openai') {
    return { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' };
  }
  if (provider === 'gemini') {
    return { baseUrl: '', model: 'gemini-2.0-flash' };
  }
  if (provider === 'anthropic') {
    return { baseUrl: '', model: 'claude-3-5-haiku-latest' };
  }
  return { baseUrl: 'http://127.0.0.1:11434/v1', model: 'llama3.2' };
}

function updateProviderFields() {
  const provider = $('llm-provider')?.value || 'openai-compatible';
  const needsBase = provider === 'openai' || provider === 'openai-compatible';
  $('llm-base-wrap')?.classList.toggle('hidden', !needsBase);
  const hint = $('llm-hint');
  if (!hint) return;
  if (provider === 'openai-compatible') {
    hint.innerHTML =
      'For local models, point Base URL at e.g. <code>http://127.0.0.1:11434/v1</code> (Ollama) and use any API key string.';
  } else if (provider === 'gemini') {
    hint.textContent = 'Uses Google AI Studio / Gemini API. Base URL is not needed.';
  } else if (provider === 'anthropic') {
    hint.textContent = 'Uses Anthropic Messages API. Base URL is not needed.';
  } else {
    hint.textContent = 'Uses the official OpenAI Chat Completions API.';
  }
}

async function openSettings() {
  const cfg = await window.olmApi.getLlmConfig();
  $('llm-enabled').checked = Boolean(cfg.enabled);
  $('llm-provider').value = cfg.provider || 'openai-compatible';
  $('llm-base-url').value = cfg.baseUrl || '';
  $('llm-api-key').value = cfg.hasApiKey ? '••••••••' : '';
  $('llm-model').value = cfg.model || '';
  $('llm-assistant-name').value = cfg.assistantName || 'First Mate';
  $('llm-test-result').classList.add('hidden');
  updateProviderFields();
  $('settings-modal').classList.remove('hidden');
}

function closeSettings() {
  $('settings-modal').classList.add('hidden');
}

async function saveLlmSettings() {
  const apiKeyRaw = $('llm-api-key').value;
  const partial = {
    enabled: $('llm-enabled').checked,
    provider: $('llm-provider').value,
    baseUrl: $('llm-base-url').value.trim(),
    model: $('llm-model').value.trim(),
    assistantName: $('llm-assistant-name').value.trim() || 'First Mate',
  };
  if (apiKeyRaw && apiKeyRaw !== '••••••••') partial.apiKey = apiKeyRaw;
  if (apiKeyRaw === '') partial.apiKey = '';

  const status = await window.olmApi.saveLlmConfig(partial);
  state.llm = status;
  await refreshLlmStatus();
  const box = $('llm-test-result');
  box.classList.remove('hidden');
  box.className = 'status-box ok';
  box.textContent = status.configured
    ? 'Saved. First Mate is ready to help.'
    : 'Saved. Enable First Mate and add a key/model to cast off.';
}

async function testLlmSettings() {
  // Persist current form first so test uses latest values
  await saveLlmSettings();
  const box = $('llm-test-result');
  box.classList.remove('hidden');
  box.className = 'status-box';
  box.textContent = 'Testing…';
  const result = await window.olmApi.testLlm();
  if (result.ok) {
    box.className = 'status-box ok';
    box.textContent = `Connected. Model replied: ${String(result.reply || 'OK').slice(0, 80)}`;
  } else {
    box.className = 'status-box error';
    box.textContent = result.error || 'Connection failed.';
  }
}

function setAiOpen(open) {
  state.aiOpen = Boolean(open);
  $('ai-panel')?.classList.toggle('hidden', !state.aiOpen);
  if (state.aiOpen) {
    refreshLlmStatus();
    if (!state.aiHistory.length) {
      appendAiBubble(
        'system',
        state.llm.configured
          ? 'First Mate standing by — ask about Gmail, Outlook exports, or migration.'
          : 'Hook up your own model in Settings so First Mate can come aboard.'
      );
    }
    $('ai-input')?.focus();
  }
}

function appendAiBubble(role, text) {
  const wrap = $('ai-messages');
  if (!wrap) return;
  const el = document.createElement('div');
  el.className = `ai-bubble ${role}`;
  el.textContent = text;
  wrap.appendChild(el);
  wrap.scrollTop = wrap.scrollHeight;
}

async function sendAiMessage(text) {
  const message = String(text || '').trim();
  if (!message || state.aiBusy) return;
  state.aiBusy = true;
  $('btn-ai-send').disabled = true;
  appendAiBubble('user', message);
  state.aiHistory.push({ role: 'user', content: message });
  $('ai-input').value = '';

  const thinking = document.createElement('div');
  thinking.className = 'ai-bubble assistant';
  thinking.textContent = 'Thinking…';
  $('ai-messages').appendChild(thinking);

  const result = await window.olmApi.assistantChat({
    message,
    history: state.aiHistory.slice(0, -1),
    appContext: { step: state.step, mode: state.mode },
  });

  thinking.remove();
  if (result.ok) {
    appendAiBubble('assistant', result.reply);
    state.aiHistory.push({ role: 'assistant', content: result.reply });
    if (result.assistantName) {
      $('ai-panel-title').textContent = result.assistantName;
    }
  } else {
    appendAiBubble('system', result.error || 'Something went wrong.');
  }
  state.aiBusy = false;
  $('btn-ai-send').disabled = false;
  await refreshLlmStatus();
}

function wireUi() {
  $('btn-connect').addEventListener('click', connectGoogle);
  $('btn-retry-connect')?.addEventListener('click', () => {
    hideConnectRecovery();
    $('btn-connect').classList.remove('hidden');
    connectGoogle();
  });
  $('btn-fix-test-user')?.addEventListener('click', async () => {
    await window.olmApi.openGoogleSetup({ startAt: 'testUsers' });
    const box = $('step1-status');
    box.className = 'status-box';
    box.dataset.keepError = '1';
    box.textContent =
      'Add your Gmail under Test users → Save. Then click Try again.';
  });
  $('btn-disconnect').addEventListener('click', async () => {
    await window.olmApi.signOut();
    $('btn-connect').disabled = false;
    await refreshAuth();
    goToStep(1);
  });
  $('btn-step1-next').addEventListener('click', () => goToStep(2));
  $('btn-pick-olm').addEventListener('click', pickOlm);
  $('btn-step2-back').addEventListener('click', () => goToStep(1));
  $('btn-step2-next').addEventListener('click', () => goToStep(3));
  $('btn-step3-back').addEventListener('click', () => goToStep(2));
  $('btn-start-migrate').addEventListener('click', () => {
    if (state.scopeMode === 'folders' && state.selectedFolders.size === 0) {
      alert('Select at least one folder, or choose “Migrate everything”.');
      return;
    }
    if (state.destinationMode === 'single') {
      const name = ($('destination-label')?.value || '').trim();
      if (!name) {
        alert('Enter a Gmail folder / label name for the destination.');
        return;
      }
      state.destinationLabel = name;
    }
    runMigration(buildMigrateScope());
  });
  $('btn-retry-failed').addEventListener('click', () => {
    if (!state.lastFailedIds.length) return;
    runMigration(buildMigrateScope({ mode: 'ids', messageIds: state.lastFailedIds }));
  });
  $('btn-migrate-another').addEventListener('click', () => goToStep(3));
  $('btn-finish').addEventListener('click', async () => {
    await window.olmApi.clearMigrationJob();
    goToStep(1);
  });
  $('btn-resume-migration')?.addEventListener('click', () => resumeMigration());
  $('btn-discard-job')?.addEventListener('click', async () => {
    await window.olmApi.clearMigrationJob();
    $('resume-panel')?.classList.add('hidden');
  });
  $('btn-banner-view')?.addEventListener('click', () => goToStep(4));

  document.querySelectorAll('input[name=scope]').forEach((radio) => {
    radio.addEventListener('change', () => {
      state.scopeMode = radio.value;
      updateScopeUi();
    });
  });
  document.querySelectorAll('input[name=destination]').forEach((radio) => {
    radio.addEventListener('change', () => {
      state.destinationMode = radio.value;
      updateDestinationUi();
    });
  });
  $('destination-label')?.addEventListener('input', (e) => {
    state.destinationLabel = e.target.value;
  });
  updateDestinationUi();

  $('btn-open-review').addEventListener('click', () => setMode('review'));
  $('btn-review').addEventListener('click', () => setMode('review'));
  $('btn-back-wizard').addEventListener('click', () => {
    setMode('wizard');
    goToStep(state.migrating ? 4 : state.step >= 3 ? 3 : state.step);
  });

  document.querySelectorAll('.stepper .step').forEach((el) => {
    el.addEventListener('click', () => {
      const target = Number(el.dataset.goto);
      if (state.migrating && target !== 4) {
        // Keep migration page as the only interactive destination
        goToStep(4);
        return;
      }
      goToStep(target);
    });
  });

  $('search').addEventListener('input', (e) => {
    state.query = e.target.value;
    renderList();
  });
  document.querySelectorAll('.nav-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.tab = tab.dataset.tab;
      document.querySelectorAll('.nav-tab').forEach((t) => t.classList.toggle('active', t === tab));
      renderFolders();
      renderList();
    });
  });

  $('btn-settings')?.addEventListener('click', () => openSettings());
  $('btn-settings-close')?.addEventListener('click', () => closeSettings());
  $('settings-modal')?.addEventListener('click', (e) => {
    if (e.target === $('settings-modal')) closeSettings();
  });
  $('llm-provider')?.addEventListener('change', () => {
    const presets = providerPresets($('llm-provider').value);
    $('llm-model').value = presets.model;
    if (presets.baseUrl) $('llm-base-url').value = presets.baseUrl;
    else $('llm-base-url').value = '';
    updateProviderFields();
  });
  $('btn-llm-save')?.addEventListener('click', () => saveLlmSettings());
  $('btn-llm-test')?.addEventListener('click', () => testLlmSettings());
  $('btn-ai')?.addEventListener('click', () => setAiOpen(!state.aiOpen));
  $('btn-ai-close')?.addEventListener('click', () => setAiOpen(false));
  $('btn-ai-settings')?.addEventListener('click', () => openSettings());
  $('ai-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    sendAiMessage($('ai-input')?.value);
  });
}

async function boot() {
  ensureProgressSubscription();
  await refreshAuth();
  await refreshLlmStatus();
  goToStep(1);

  const status = await window.olmApi.getMigrationStatus();
  if (status.running) {
    state.migrating = true;
    if (status.job) {
      applyProgressToUi({
        current: (status.job.total || 0) - (status.job.pendingIds?.length || 0),
        total: status.job.total || 0,
        ok: status.job.ok || 0,
        failed: status.job.failed || 0,
        skipped: status.job.skipped || 0,
        concurrency: status.job.concurrency,
        lastSubject: status.job.lastSubject || '',
        status: 'ok',
      });
    }
    goToStep(4);
    updateMigrationBanner();
  } else if (status.job?.pendingIds?.length) {
    goToStep(4);
    await refreshResumeOffer();
  }
}

wireUi();
boot();
