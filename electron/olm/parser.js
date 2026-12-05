import AdmZip from 'adm-zip';
import { XMLParser } from 'fast-xml-parser';
import path from 'node:path';

const BODY_STOP_NODES = [
  'emails.email.OPFMessageCopyHTMLBody',
  'emails.email.OPFMessageCopyBody',
  'OPFMessageCopyHTMLBody',
  'OPFMessageCopyBody',
];

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  textNodeName: '#text',
  // Keep HTML email bodies as raw strings — do not parse nested tags as XML
  stopNodes: BODY_STOP_NODES,
  isArray: (name) =>
    [
      'email',
      'emailAddress',
      'messageAttachment',
      'contact',
      'appointment',
      'task',
      'note',
      'group',
      'category',
    ].includes(name),
});

function textOf(node) {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node).trim();
  if (typeof node === 'object' && node['#text'] != null) return String(node['#text']).trim();
  return '';
}

function looksLikeHtml(value) {
  if (!value) return false;
  const s = String(value).trim();
  return /^<!doctype html/i.test(s) || /^<html[\s>]/i.test(s) || /<\/(p|div|table|br|span|body|head)>/i.test(s);
}

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function htmlToPreview(html) {
  const withoutNoise = String(html ?? '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(withoutNoise).replace(/\s+/g, ' ').trim();
}

function stripCdata(value) {
  return String(value ?? '')
    .replace(/^<!\[CDATA\[/i, '')
    .replace(/\]\]>$/i, '')
    .replace(/<!\[CDATA\[/gi, '')
    .replace(/\]\]>/g, '');
}

function normalizeBodies(rawHtml, rawText, hasHtmlFlag) {
  // OLM often entity-encodes HTML inside XML text nodes (&lt;html&gt;…)
  let htmlBody = decodeEntities(stripCdata(rawHtml || ''));
  let textBody = decodeEntities(stripCdata(rawText || ''));

  // Outlook often puts the full HTML document in OPFMessageCopyBody
  if (!htmlBody && looksLikeHtml(textBody)) {
    htmlBody = textBody;
  }
  if (hasHtmlFlag && !htmlBody && textBody) {
    htmlBody = textBody;
  }

  const preview = htmlToPreview(htmlBody || textBody).slice(0, 180);
  const plainText =
    textBody && !looksLikeHtml(textBody) ? textBody : htmlToPreview(htmlBody || textBody);

  return {
    htmlBody: looksLikeHtml(htmlBody) ? htmlBody : '',
    textBody: plainText,
    preview,
  };
}

function scientificFlag(value) {
  if (value == null) return false;
  const n = Number(String(value).replace(/E0$/i, ''));
  return n === 1;
}

function parseAddresses(container) {
  if (!container) return [];
  const list = container.emailAddress || [];
  return list
    .map((a) => ({
      name: a.OPFContactEmailAddressName || '',
      email: a.OPFContactEmailAddressAddress || '',
    }))
    .filter((a) => a.email || a.name);
}

function formatAddress(a) {
  if (!a) return '';
  if (a.name && a.email && a.name !== a.email) return `${a.name} <${a.email}>`;
  return a.email || a.name || '';
}

function folderFromEntry(entryName) {
  // e.g. Accounts/.../com.microsoft.__Messages/Inbox/message_1.xml
  // or Local/com.microsoft.__Messages/Inbox/Sub/message_1.xml
  const normalized = entryName.replace(/\\/g, '/');
  const marker = 'com.microsoft.__Messages/';
  const idx = normalized.toLowerCase().indexOf(marker.toLowerCase());
  if (idx === -1) return 'Messages';
  const rest = normalized.slice(idx + marker.length);
  const dir = path.posix.dirname(rest);
  if (!dir || dir === '.') return 'Inbox';
  return dir;
}

function findRootRecords(doc, rootName, childName) {
  if (!doc) return [];
  const root = doc[rootName] || doc;
  if (!root) return [];
  if (Array.isArray(root[childName])) return root[childName];
  if (root[childName]) return [root[childName]];
  // Some files nest as emails.email
  return [];
}

function parseMessageXml(xml, entryName, zip) {
  let doc;
  try {
    doc = parser.parse(xml);
  } catch {
    return null;
  }

  const emails = findRootRecords(doc, 'emails', 'email');
  if (!emails.length) return null;

  const email = emails[0];
  const hasHtml = scientificFlag(textOf(email.OPFMessageGetHasHTML));
  const rawHtml = textOf(email.OPFMessageCopyHTMLBody);
  const rawText = textOf(email.OPFMessageCopyBody);
  const { htmlBody, textBody, preview } = normalizeBodies(rawHtml, rawText, hasHtml);

  const attachmentNodes = email.OPFMessageCopyAttachmentList?.messageAttachment || [];
  const attachments = attachmentNodes.map((att, i) => {
    const url = att.OPFAttachmentURL || '';
    let size = 0;
    let available = false;
    if (url) {
      const entry = zip.getEntry(url) || zip.getEntry(url.replace(/^\//, ''));
      if (entry) {
        size = entry.header?.size ?? entry.getData()?.length ?? 0;
        available = true;
      }
    }
    return {
      id: `${entryName}::att::${i}`,
      name: att.OPFAttachmentName || `attachment-${i + 1}`,
      contentType: att.OPFAttachmentContentType || 'application/octet-stream',
      contentId: att.OPFAttachmentContentID || '',
      url,
      size,
      available,
    };
  });

  const from = parseAddresses(email.OPFMessageCopyFromAddresses);
  const sender = parseAddresses(email.OPFMessageCopySenderAddress);
  const to = parseAddresses(email.OPFMessageCopyToAddresses);
  const cc = parseAddresses(email.OPFMessageCopyCCAddresses);
  const bcc = parseAddresses(email.OPFMessageCopyBCCAddresses);

  return {
    id: entryName,
    kind: 'email',
    folder: folderFromEntry(entryName),
    subject: textOf(email.OPFMessageCopySubject) || '(no subject)',
    from,
    sender,
    to,
    cc,
    bcc,
    fromDisplay: (from[0] && formatAddress(from[0])) || (sender[0] && formatAddress(sender[0])) || '',
    toDisplay: to.map(formatAddress).join(', '),
    sentAt: textOf(email.OPFMessageCopySentTime) || textOf(email.OPFMessageCopyReceivedTime) || '',
    receivedAt: textOf(email.OPFMessageCopyReceivedTime) || '',
    messageId: textOf(email.OPFMessageCopyMessageID) || '',
    inReplyTo: textOf(email.OPFMessageCopyInReplyTo) || '',
    references: textOf(email.OPFMessageCopyReferences) || '',
    threadTopic: textOf(email.OPFMessageCopyThreadTopic) || '',
    htmlBody,
    textBody,
    preview,
    attachments,
    entryName,
  };
}

function parseContactsXml(xml) {
  let doc;
  try {
    doc = parser.parse(xml);
  } catch {
    return [];
  }
  const contacts = findRootRecords(doc, 'contacts', 'contact');
  return contacts.map((c, i) => {
    const emails = parseAddresses(c.OPFContactCopyEmailAddressList || c);
    // Also pull common single fields
    const display =
      textOf(c.OPFContactCopyDisplayName) ||
      [textOf(c.OPFContactCopyFirstName), textOf(c.OPFContactCopyLastName)].filter(Boolean).join(' ') ||
      emails[0]?.email ||
      `Contact ${i + 1}`;
    return {
      id: `contact:${i}:${display}`,
      kind: 'contact',
      displayName: display,
      firstName: textOf(c.OPFContactCopyFirstName),
      lastName: textOf(c.OPFContactCopyLastName),
      emails,
      company: textOf(c.OPFContactCopyCompanyName),
      phone: textOf(c.OPFContactCopyPhoneNumbers) || textOf(c.OPFContactCopyBusinessPhone) || textOf(c.OPFContactCopyHomePhone),
      notes: textOf(c.OPFContactCopyNotes) || textOf(c.OPFContactCopyNotesPlain),
    };
  });
}

function parseAppointmentsXml(xml) {
  let doc;
  try {
    doc = parser.parse(xml);
  } catch {
    return [];
  }
  const appointments = findRootRecords(doc, 'appointments', 'appointment');
  return appointments.map((a, i) => ({
    id: `appointment:${i}:${textOf(a.OPFCalendarEventCopySummary)}`,
    kind: 'appointment',
    summary: textOf(a.OPFCalendarEventCopySummary) || '(no title)',
    start: textOf(a.OPFCalendarEventCopyStartTime),
    end: textOf(a.OPFCalendarEventCopyEndTime),
    location: textOf(a.OPFCalendarEventCopyLocation),
    description: textOf(a.OPFCalendarEventCopyDescription) || textOf(a.OPFCalendarEventCopyDescriptionHTML),
    attendees: parseAddresses(a.OPFCalendarEventCopyAttendeeList || a.OPFMessageCopyToAddresses),
  }));
}

function isMessageXml(name) {
  const n = name.replace(/\\/g, '/').toLowerCase();
  return n.includes('com.microsoft.__messages/') && /message_\d+\.xml$/i.test(n);
}

function isBulkXml(name, kind) {
  const n = name.replace(/\\/g, '/').toLowerCase();
  if (kind === 'contacts') {
    return n.endsWith('contacts.xml') || n.includes('/address book/') || n.includes('__contacts');
  }
  if (kind === 'calendar') {
    return n.endsWith('calendar.xml') || n.includes('__calendars') || n.includes('/calendar/');
  }
  return false;
}

/**
 * Open an OLM archive and return a browsable index.
 * Message bodies are parsed up front for UX; attachment bytes stay in the zip until migrate/export.
 */
export function openOlm(filePath) {
  const zip = new AdmZip(filePath);
  const entries = zip.getEntries().filter((e) => !e.isDirectory);

  const messages = [];
  const contacts = [];
  const appointments = [];
  const folders = new Map();

  for (const entry of entries) {
    const name = entry.entryName.replace(/\\/g, '/');

    if (isMessageXml(name)) {
      const xml = entry.getData().toString('utf8');
      const msg = parseMessageXml(xml, name, zip);
      if (msg) {
        messages.push(msg);
        if (!folders.has(msg.folder)) folders.set(msg.folder, 0);
        folders.set(msg.folder, folders.get(msg.folder) + 1);
      }
      continue;
    }

    if (/\.xml$/i.test(name)) {
      const lower = name.toLowerCase();
      const xml = entry.getData().toString('utf8');
      if (
        lower.includes('contact') ||
        lower.endsWith('contacts.xml') ||
        lower.includes('address book')
      ) {
        contacts.push(...parseContactsXml(xml));
      } else if (
        lower.includes('calendar') ||
        lower.includes('appointment') ||
        lower.includes('__calendars')
      ) {
        appointments.push(...parseAppointmentsXml(xml));
      }
    }
  }

  messages.sort((a, b) => String(b.sentAt).localeCompare(String(a.sentAt)));

  const folderList = [...folders.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    filePath,
    fileName: path.basename(filePath),
    summary: {
      messages: messages.length,
      folders: folderList.length,
      contacts: contacts.length,
      appointments: appointments.length,
      attachments: messages.reduce((n, m) => n + m.attachments.length, 0),
    },
    folders: folderList,
    messages,
    contacts,
    appointments,
  };
}

export function readAttachmentBytes(olmPath, attachmentUrl) {
  const zip = new AdmZip(olmPath);
  const entry =
    zip.getEntry(attachmentUrl) ||
    zip.getEntry(attachmentUrl.replace(/^\//, '')) ||
    zip.getEntry(attachmentUrl.replace(/\\/g, '/'));
  if (!entry) return null;
  return {
    data: entry.getData(),
    name: path.basename(attachmentUrl),
  };
}

export function getMessageRaw(olmPath, entryName) {
  const zip = new AdmZip(olmPath);
  const entry = zip.getEntry(entryName);
  if (!entry) return null;
  return parseMessageXml(entry.getData().toString('utf8'), entryName, zip);
}
