import path from 'node:path';
import { PSTFile } from 'pst-extractor';

/** @type {Map<string, Map<string, object>>} */
const messageCacheByPath = new Map();

function htmlToPreview(htmlOrText) {
  return String(htmlOrText ?? '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

function readStreamToBuffer(stream) {
  if (!stream) return null;
  try {
    const len = stream.length?.toNumber ? stream.length.toNumber() : Number(stream.length) || 0;
    if (len <= 0) return Buffer.alloc(0);
    const buf = Buffer.alloc(len);
    const read = stream.read(buf);
    if (typeof read === 'number' && read > 0 && read < len) {
      return buf.subarray(0, read);
    }
    return buf;
  } catch {
    return null;
  }
}

function formatAddr(name, email) {
  const n = (name || '').trim();
  const e = (email || '').trim();
  if (n && e && n !== e) return `${n} <${e}>`;
  return e || n || '';
}

function recipientsOfType(email, type) {
  const out = [];
  const count = email.numberOfRecipients || 0;
  for (let i = 0; i < count; i++) {
    const r = email.getRecipient(i);
    if (!r) continue;
    if (r.recipientType !== type) continue;
    out.push({
      name: r.displayName || r.smtpAddress || '',
      email: r.smtpAddress || r.emailAddress || '',
    });
  }
  return out.filter((a) => a.email || a.name);
}

function parseAttachments(email, messageId) {
  const attachments = [];
  if (!email.hasAttachments) return attachments;
  const n = email.numberOfAttachments || 0;
  for (let i = 0; i < n; i++) {
    try {
      const att = email.getAttachment(i);
      if (!att) continue;
      const data = readStreamToBuffer(att.fileInputStream);
      const name = att.longFilename || att.filename || `attachment-${i + 1}`;
      attachments.push({
        id: `${messageId}::att::${i}`,
        name,
        contentType: att.mimeTag || 'application/octet-stream',
        contentId: att.contentId || '',
        url: '',
        size: data?.length || att.size || 0,
        available: Boolean(data?.length),
        data: data || null,
      });
    } catch {
      // skip bad attachment
    }
  }
  return attachments;
}

function toIso(date) {
  if (!date) return '';
  try {
    return new Date(date).toISOString().replace(/\.\d{3}Z$/, '');
  } catch {
    return '';
  }
}

function emailToMessage(email, folderPath, index) {
  const descriptorId = email.descriptorNodeId?.toString?.() || email.descriptorNodeId || index;
  const id = `pst:${folderPath}:${descriptorId}`;
  const htmlBody = email.bodyHTML || '';
  const textBody = email.body || '';
  const from = [
    {
      name: email.senderName || '',
      email: email.senderEmailAddress || '',
    },
  ].filter((a) => a.email || a.name);
  const to = recipientsOfType(email, 1);
  const cc = recipientsOfType(email, 2);
  const bcc = recipientsOfType(email, 3);
  // Fallback when recipient table is empty
  if (!to.length && email.displayTo) {
    to.push({ name: email.displayTo, email: '' });
  }

  const attachments = parseAttachments(email, id);
  const sentAt = toIso(email.clientSubmitTime) || toIso(email.messageDeliveryTime);

  return {
    id,
    kind: 'email',
    folder: folderPath || 'Inbox',
    subject: (email.subject || '(no subject)').trim() || '(no subject)',
    from,
    sender: from,
    to,
    cc,
    bcc,
    fromDisplay: formatAddr(from[0]?.name, from[0]?.email) || email.senderName || '',
    toDisplay: to.map((a) => formatAddr(a.name, a.email)).filter(Boolean).join(', ') || email.displayTo || '',
    sentAt,
    receivedAt: toIso(email.messageDeliveryTime),
    messageId: email.internetMessageId || '',
    inReplyTo: '',
    references: '',
    threadTopic: '',
    htmlBody,
    textBody,
    preview: htmlToPreview(textBody || htmlBody),
    attachments,
    entryName: id,
  };
}

function walkFolder(folder, folderPath, into) {
  const name = (folder.displayName || '').trim();
  const currentPath = folderPath ? `${folderPath}/${name}` : name || 'Root';

  if (folder.hasSubfolders) {
    for (const child of folder.getSubFolders()) {
      walkFolder(child, currentPath === 'Root' ? '' : currentPath, into);
    }
  }

  if (folder.contentCount > 0) {
    // Reset email enumeration
    folder.moveChildCursorTo(0);
    let email = folder.getNextChild();
    let index = 0;
    while (email != null) {
      try {
        // Skip non-message items when possible
        const msgClass = (email.messageClass || '').toLowerCase();
        const isMail =
          !msgClass ||
          msgClass === 'ipm.note' ||
          msgClass.startsWith('ipm.note') ||
          msgClass.startsWith('report.ipm.note');
        if (isMail) {
          const pathLabel = currentPath && currentPath !== 'Root' ? currentPath : 'Inbox';
          into.push(emailToMessage(email, pathLabel, index));
        }
      } catch {
        // skip corrupt item
      }
      index += 1;
      email = folder.getNextChild();
    }
  }
}

/**
 * Open a PST archive into the same shape as openOlm().
 */
export function openPst(filePath) {
  const pst = new PSTFile(filePath);
  const messages = [];
  const root = pst.getRootFolder();
  walkFolder(root, '', messages);

  const byId = new Map(messages.map((m) => [m.id, m]));
  messageCacheByPath.set(filePath, byId);

  const folders = new Map();
  for (const m of messages) {
    folders.set(m.folder, (folders.get(m.folder) || 0) + 1);
  }

  messages.sort((a, b) => String(b.sentAt).localeCompare(String(a.sentAt)));

  return {
    format: 'pst',
    filePath,
    fileName: path.basename(filePath),
    summary: {
      messages: messages.length,
      folders: folders.size,
      contacts: 0,
      appointments: 0,
      attachments: messages.reduce((n, m) => n + m.attachments.length, 0),
    },
    folders: [...folders.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    messages,
    contacts: [],
    appointments: [],
  };
}

export function getPstMessage(filePath, id) {
  return messageCacheByPath.get(filePath)?.get(id) || null;
}

export function clearPstCache(filePath) {
  if (filePath) messageCacheByPath.delete(filePath);
  else messageCacheByPath.clear();
}
