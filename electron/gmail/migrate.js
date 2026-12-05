import { google } from 'googleapis';
import fs from 'node:fs';
import path from 'node:path';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { getAuthenticatedClient } from './auth.js';
import { getMessageRaw } from '../archive/index.js';
import { getUserDataPath } from '../paths.js';

function formatAddrs(list) {
  if (!list?.length) return undefined;
  return list
    .map((a) => {
      if (a.name && a.email && a.name !== a.email) return `"${a.name.replace(/"/g, '')}" <${a.email}>`;
      return a.email || a.name;
    })
    .filter(Boolean)
    .join(', ');
}

function toBase64Url(buffer) {
  return Buffer.from(buffer)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function migratedStorePath() {
  return path.join(getUserDataPath(), 'migrated-message-ids.json');
}

function jobStorePath() {
  return path.join(getUserDataPath(), 'migration-job.json');
}

function loadMigratedIds() {
  const file = migratedStorePath();
  if (!fs.existsSync(file)) return new Set();
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return new Set(Array.isArray(data) ? data : []);
  } catch {
    return new Set();
  }
}

function saveMigratedIds(set) {
  fs.mkdirSync(getUserDataPath(), { recursive: true });
  fs.writeFileSync(migratedStorePath(), JSON.stringify([...set], null, 2));
}

function normalizeMessageId(id) {
  if (!id) return '';
  return String(id).trim().replace(/^<|>$/g, '').toLowerCase();
}

/** Adaptive concurrency — capped to avoid Gmail quota / zip contention. */
export function pickConcurrency(total) {
  const n = Number(total) || 0;
  if (n <= 25) return 2;
  if (n <= 100) return 3;
  if (n <= 400) return 4;
  if (n <= 1500) return 5;
  return 6;
}

function createLock() {
  let chain = Promise.resolve();
  return function withLock(fn) {
    const run = chain.then(() => fn());
    chain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };
}

async function withTimeout(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function mapPool(items, concurrency, worker) {
  let next = 0;
  const runners = Array.from({ length: Math.max(1, concurrency) }, async () => {
    while (true) {
      const i = next;
      next += 1;
      if (i >= items.length) return;
      await worker(items[i], i);
    }
  });
  await Promise.all(runners);
}

async function buildRawMime(message, archivePath) {
  const attachments = [];
  for (const att of message.attachments || []) {
    let content = att.data || null;
    if (!content && att.url) {
      try {
        const { readAttachmentBytes } = await import('../archive/index.js');
        const file = readAttachmentBytes(archivePath, att.url, message);
        content = file?.data || null;
      } catch {
        content = null;
      }
    }
    if (!content) continue;
    attachments.push({
      filename: att.name,
      content,
      contentType: att.contentType || 'application/octet-stream',
      cid: att.contentId || undefined,
    });
  }

  const mailOptions = {
    from: formatAddrs(message.from?.length ? message.from : message.sender),
    to: formatAddrs(message.to),
    cc: formatAddrs(message.cc),
    bcc: formatAddrs(message.bcc),
    subject: message.subject || '(no subject)',
    messageId: message.messageId || undefined,
    inReplyTo: message.inReplyTo || undefined,
    references: message.references || undefined,
    date: message.sentAt ? new Date(message.sentAt) : undefined,
    text: message.textBody || undefined,
    html: message.htmlBody || undefined,
    attachments,
    headers: {
      'X-OLM-Migrated': 'olm-to-gmail',
      'X-OLM-Folder': message.folder || '',
    },
  };

  if (!mailOptions.html && !mailOptions.text) {
    mailOptions.text = '';
  }

  const composer = new MailComposer(mailOptions);
  const mime = await composer.compile().build();
  return toBase64Url(mime);
}

function normalizeLabelPath(name) {
  return String(name || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean)
    .join('/');
}

async function ensureLabel(gmail, labelPath, cache, labelLock) {
  const labelName = normalizeLabelPath(labelPath);
  if (!labelName) throw new Error('Destination folder name is empty');
  if (cache.has(labelName)) return cache.get(labelName);

  return labelLock(async () => {
    if (cache.has(labelName)) return cache.get(labelName);

    if (cache.size === 0) {
      const existing = await withTimeout(
        gmail.users.labels.list({ userId: 'me' }),
        30000,
        'List Gmail labels'
      );
      for (const label of existing.data.labels || []) {
        cache.set(label.name, label.id);
      }
      if (cache.has(labelName)) return cache.get(labelName);
    }

    const parts = labelName.split('/');
    let current = '';
    let lastId = null;
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (cache.has(current)) {
        lastId = cache.get(current);
        continue;
      }
      const created = await withTimeout(
        gmail.users.labels.create({
          userId: 'me',
          requestBody: {
            name: current,
            labelListVisibility: 'labelShow',
            messageListVisibility: 'show',
          },
        }),
        30000,
        'Create Gmail label'
      );
      cache.set(current, created.data.id);
      lastId = created.data.id;
    }
    return lastId;
  });
}

function resolveDestinationLabel(message, destination) {
  if (destination?.mode === 'single') {
    return normalizeLabelPath(destination.label || 'MailFerry Import') || 'MailFerry Import';
  }
  const folder = normalizeLabelPath(message.folder || 'Imported') || 'Imported';
  return `MailFerry/${folder}`;
}

export function loadMigrationJob() {
  const file = jobStorePath();
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function clearMigrationJob() {
  const file = jobStorePath();
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

function saveMigrationJob(job) {
  fs.mkdirSync(getUserDataPath(), { recursive: true });
  fs.writeFileSync(jobStorePath(), JSON.stringify(job, null, 2));
}

function createJobRecord({ olmPath, fileName, messageIds, destination, concurrency }) {
  return {
    id: `job-${Date.now()}`,
    status: 'running',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    olmPath,
    fileName: fileName || path.basename(olmPath),
    destination: destination?.mode === 'single' ? { mode: 'single', label: destination.label } : { mode: 'preserve' },
    concurrency,
    total: messageIds.length,
    pendingIds: [...messageIds],
    completedIds: [],
    failedIds: [],
    ok: 0,
    failed: 0,
    skipped: 0,
    lastSubject: '',
    lastError: '',
  };
}

/** @type {{ cancel: boolean } | null} */
let activeRun = null;

export function getActiveMigrationSnapshot() {
  const job = loadMigrationJob();
  if (!job) return { active: false, job: null };
  return {
    active: job.status === 'running' || Boolean(activeRun),
    running: Boolean(activeRun) && job.status === 'running',
    resumable: job.status === 'interrupted' || (job.status === 'running' && !activeRun && job.pendingIds?.length),
    job,
  };
}

export function markJobInterrupted() {
  const job = loadMigrationJob();
  if (job && job.status === 'running') {
    job.status = 'interrupted';
    job.updatedAt = new Date().toISOString();
    saveMigrationJob(job);
  }
  if (activeRun) activeRun.cancel = true;
}

/**
 * Import with parallel Gmail uploads.
 * OLM zip reads are serialized (AdmZip is not safe concurrently).
 */
export async function migrateMessages({ olmPath, fileName, messageIds, destination, onProgress, resumeJobId }) {
  const auth = await getAuthenticatedClient();
  const gmail = google.gmail({ version: 'v1', auth });
  const labelCache = new Map();
  const labelLock = createLock();
  const stateLock = createLock();
  const zipLock = createLock();
  const migrated = loadMigratedIds();

  let job = resumeJobId ? loadMigrationJob() : null;
  if (resumeJobId && (!job || job.id !== resumeJobId)) {
    throw new Error('No matching migration job to resume');
  }

  const dest =
    destination?.mode === 'single' || job?.destination?.mode === 'single'
      ? { mode: 'single', label: destination?.label || job?.destination?.label || 'MailFerry Import' }
      : { mode: 'preserve' };

  // Prefer pending list from job; do NOT pre-scan the whole OLM (that froze the UI).
  let ids = job?.pendingIds?.length ? [...job.pendingIds] : [...messageIds];
  // Fast filter using entry-id fallback keys already in migrated store
  ids = ids.filter((id) => !migrated.has(`entry:${id}`));

  const concurrency = pickConcurrency(ids.length || messageIds.length || job?.total || 1);

  if (!job) {
    job = createJobRecord({
      olmPath,
      fileName,
      messageIds: ids,
      destination: dest,
      concurrency,
    });
  } else {
    job.status = 'running';
    job.pendingIds = ids;
    job.concurrency = concurrency;
    job.destination = dest;
    job.updatedAt = new Date().toISOString();
  }
  saveMigrationJob(job);

  activeRun = { cancel: false };
  const results = {
    ok: job.ok || 0,
    failed: job.failed || 0,
    skipped: job.skipped || 0,
    errors: [],
    failedIds: [...(job.failedIds || [])],
    destination: dest,
    concurrency,
    jobId: job.id,
  };

  const total = Math.max(job.total || ids.length, ids.length);
  let processed = Math.max(0, total - ids.length);
  let inFlight = 0;

  const emit = (partial) => {
    onProgress?.({
      current: processed,
      total,
      ok: results.ok,
      failed: results.failed,
      skipped: results.skipped,
      concurrency,
      inFlight,
      jobId: job.id,
      status: partial.status,
      lastSubject: partial.lastSubject,
      error: partial.error,
      running: true,
    });
  };

  emit({ status: 'start', lastSubject: `Starting ${concurrency} workers…` });

  // Warm label cache once up front so workers don't stampede list()
  try {
    await ensureLabel(
      gmail,
      dest.mode === 'single' ? dest.label || 'MailFerry Import' : 'MailFerry',
      labelCache,
      labelLock
    );
  } catch {
    // continue; per-message ensureLabel will retry
  }

  try {
    await mapPool(ids, concurrency, async (id) => {
      if (activeRun?.cancel) return;

      inFlight += 1;
      emit({ status: 'working', lastSubject: 'Reading next message…' });

      try {
        // Serialize OLM zip access — concurrent AdmZip reads can hang Electron.
        const { message, raw, mid } = await zipLock(async () => {
          const message = getMessageRaw(olmPath, id);
          if (!message) throw new Error('Message not found in the archive');
          const mid = normalizeMessageId(message.messageId) || `entry:${id}`;
          if (migrated.has(mid)) {
            return { message, raw: null, mid, skipped: true };
          }
          emit({ status: 'working', lastSubject: message.subject || 'Building email…' });
          const raw = await buildRawMime(message, olmPath);
          return { message, raw, mid, skipped: false };
        });

        if (migrated.has(mid) || !raw) {
          await stateLock(async () => {
            results.skipped += 1;
            processed += 1;
            job.skipped = results.skipped;
            job.pendingIds = job.pendingIds.filter((x) => x !== id);
            job.completedIds.push(id);
            job.lastSubject = message?.subject || id;
            job.updatedAt = new Date().toISOString();
            if (processed % 3 === 0) saveMigrationJob(job);
          });
          emit({ status: 'skipped', lastSubject: message?.subject || id });
          return;
        }

        emit({ status: 'working', lastSubject: `Uploading: ${message.subject || id}` });

        const labelPath = resolveDestinationLabel(message, dest);
        const labelId = await ensureLabel(gmail, labelPath, labelCache, labelLock);

        const payload = {
          userId: 'me',
          internalDateSource: 'dateHeader',
          requestBody: {
            raw,
            labelIds: ['INBOX', labelId],
          },
        };

        try {
          await withTimeout(gmail.users.messages.import(payload), 90000, 'Gmail import');
        } catch {
          await withTimeout(gmail.users.messages.insert(payload), 90000, 'Gmail insert');
        }

        await stateLock(async () => {
          migrated.add(mid);
          migrated.add(`entry:${id}`);
          results.ok += 1;
          processed += 1;
          job.ok = results.ok;
          job.pendingIds = job.pendingIds.filter((x) => x !== id);
          job.completedIds.push(id);
          job.lastSubject = message.subject;
          job.updatedAt = new Date().toISOString();
          if (results.ok % 5 === 0) saveMigratedIds(migrated);
          if (processed % 3 === 0) saveMigrationJob(job);
        });

        emit({ status: 'ok', lastSubject: message.subject });
      } catch (err) {
        await stateLock(async () => {
          results.failed += 1;
          processed += 1;
          results.failedIds.push(id);
          results.errors.push({ id, error: err.message || String(err) });
          job.failed = results.failed;
          job.failedIds = results.failedIds;
          job.pendingIds = job.pendingIds.filter((x) => x !== id);
          job.lastError = err.message || String(err);
          job.lastSubject = id;
          job.updatedAt = new Date().toISOString();
          if (processed % 3 === 0) saveMigrationJob(job);
        });
        emit({ status: 'error', lastSubject: id, error: err.message || String(err) });
      } finally {
        inFlight = Math.max(0, inFlight - 1);
      }
    });

    saveMigratedIds(migrated);
    job.status = job.pendingIds.length ? 'interrupted' : 'completed';
    job.updatedAt = new Date().toISOString();
    saveMigrationJob(job);
    return results;
  } catch (err) {
    job.status = 'interrupted';
    job.lastError = err.message || String(err);
    job.updatedAt = new Date().toISOString();
    saveMigratedIds(migrated);
    saveMigrationJob(job);
    throw err;
  } finally {
    activeRun = null;
  }
}
