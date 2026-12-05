import path from 'node:path';
import { openOlm, getMessageRaw as getOlmMessage, readAttachmentBytes as readOlmAttachment } from '../olm/parser.js';
import { openPst, getPstMessage, clearPstCache } from '../pst/parser.js';

export function detectArchiveFormat(filePath) {
  const ext = path.extname(filePath || '').toLowerCase();
  if (ext === '.pst') return 'pst';
  if (ext === '.olm') return 'olm';
  return null;
}

export function openArchive(filePath) {
  const format = detectArchiveFormat(filePath);
  if (format === 'pst') {
    clearPstCache(filePath);
    return openPst(filePath);
  }
  if (format === 'olm') {
    const archive = openOlm(filePath);
    return { ...archive, format: 'olm' };
  }
  throw new Error('Unsupported archive. Choose an Outlook .olm or .pst file.');
}

export function getMessageRaw(filePath, id) {
  const format = detectArchiveFormat(filePath);
  if (format === 'pst') return getPstMessage(filePath, id);
  return getOlmMessage(filePath, id);
}

export function readAttachmentBytes(filePath, attachmentUrl, message) {
  const format = detectArchiveFormat(filePath);
  if (format === 'pst') {
    // PST attachments are embedded on the message object at parse time
    const att = (message?.attachments || []).find((a) => a.url === attachmentUrl || a.id === attachmentUrl);
    if (att?.data) return { data: att.data, name: att.name };
    return null;
  }
  return readOlmAttachment(filePath, attachmentUrl);
}
