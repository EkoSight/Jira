/**
 * A raw email message (RFC 5322 / MIME), built by hand so every provider that
 * takes raw mail — Amazon SES, any SMTP server — sends exactly the same bytes.
 *
 * Text and HTML go as multipart/alternative, UTF-8, base64 (safe for Hindi and
 * any line length). Headers with non-ASCII words (a Hindi subject, a sender
 * name) are RFC 2047 encoded.
 *
 * With attachments, the message is multipart/mixed: the alternative part first,
 * then each file, base64, with its name (RFC 2231 for non-ASCII names). Without
 * attachments the bytes are exactly what they were before attachments existed.
 */

import crypto from 'node:crypto';

const ASCII = /^[\x20-\x7e]*$/;

/** One header value, encoded when it is not plain ASCII. Long values are split into words. */
export function encodeWord(value) {
  const text = String(value ?? '').replace(/[\r\n]+/g, ' ');
  if (ASCII.test(text)) return text;
  // split on characters, not bytes, so a Devanagari letter is never cut in half
  const chunks = [];
  let current = '';
  for (const ch of text) {
    if (Buffer.byteLength(current + ch, 'utf8') > 45) {
      chunks.push(current);
      current = '';
    }
    current += ch;
  }
  if (current) chunks.push(current);
  return chunks.map((c) => `=?UTF-8?B?${Buffer.from(c, 'utf8').toString('base64')}?=`).join('\r\n ');
}

/** "Name" <address>, with the name encoded or quoted as needed. */
export function formatAddress(email, name) {
  const address = String(email || '').trim();
  if (!name) return address;
  const clean = String(name).replace(/[\r\n"]/g, '').trim();
  if (!clean) return address;
  return ASCII.test(clean) ? `"${clean}" <${address}>` : `${encodeWord(clean)} <${address}>`;
}

const base64Lines = (text) => Buffer.from(String(text ?? ''), 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n').trimEnd();
const base64Buffer = (buffer) => Buffer.from(buffer).toString('base64').replace(/.{1,76}/g, '$&\r\n').trimEnd();

/** A file name for a header: no quotes, backslashes, control characters or line breaks. */
const cleanName = (name) => String(name || 'attachment').replace(/[\u0000-\u001f\u007f"\\]+/g, '').trim() || 'attachment';
const pctEncode = (name) => encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The headers of one attached file. */
function attachmentHeaders({ filename, contentType }) {
  const name = cleanName(filename);
  const type = /^[a-z]+\/[a-z0-9.+-]+$/i.test(String(contentType || '')) ? contentType : 'application/octet-stream';
  if (ASCII.test(name)) {
    return [`Content-Type: ${type};`, ` name="${name}"`, 'Content-Disposition: attachment;', ` filename="${name}"`];
  }
  // older mail programs read the encoded word; current ones read filename*
  const ext = (name.match(/\.([A-Za-z0-9]{1,8})$/) || [])[1];
  const ascii = name.replace(/[^\x20-\x7e]+/g, '_');
  const fallback = /[A-Za-z0-9]{2,}/.test(ascii.replace(/\.[A-Za-z0-9]{1,8}$/, '')) ? ascii : `attachment${ext ? `.${ext}` : ''}`;
  return [`Content-Type: ${type};`, ` name="${encodeWord(name)}"`, 'Content-Disposition: attachment;', ` filename="${fallback}";`, ` filename*=UTF-8''${pctEncode(name)}`];
}

const headerSafe = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();

/**
 * Builds the message.
 *   { from, fromName, to, toName, replyTo, subject, html, text, headers: {Name: value}, messageId, date, domain,
 *     attachments: [{ filename, contentType, content: Buffer }] }
 * Returns { raw, messageId }.
 */
export function buildMime({
  from, fromName, to, toName, replyTo, subject, html, text, headers = {}, messageId, date = new Date(), domain, attachments = [],
}) {
  const host = domain || String(from || '').split('@')[1] || 'localhost';
  const id = messageId || `<${crypto.randomUUID()}@${host}>`;
  const boundary = `tf_${crypto.randomBytes(12).toString('hex')}`;
  const lines = [
    `From: ${formatAddress(from, fromName)}`,
    `To: ${formatAddress(to, toName)}`,
    ...(replyTo ? [`Reply-To: ${headerSafe(replyTo)}`] : []),
    `Subject: ${encodeWord(subject)}`,
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: ${id}`,
    'MIME-Version: 1.0',
  ];
  for (const [name, value] of Object.entries(headers)) {
    if (!/^[A-Za-z0-9-]+$/.test(name) || value === undefined || value === null) continue;
    lines.push(`${name}: ${headerSafe(value)}`);
  }
  const files = (attachments || []).filter((a) => a && a.content && a.content.length);
  if (files.length) {
    const mixed = `tf_${crypto.randomBytes(12).toString('hex')}`;
    lines.push(`Content-Type: multipart/mixed; boundary="${mixed}"`, '');
    const out = [
      `--${mixed}`,
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(text),
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(html),
      `--${boundary}--`,
    ];
    for (const file of files) {
      out.push(`--${mixed}`, ...attachmentHeaders(file), 'Content-Transfer-Encoding: base64', '', base64Buffer(file.content));
    }
    out.push(`--${mixed}--`, '');
    return { raw: [...lines, ...out].join('\r\n'), messageId: id };
  }
  lines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`, '');
  const parts = [
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(text),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(html),
    `--${boundary}--`,
    '',
  ];
  return { raw: [...lines, ...parts].join('\r\n'), messageId: id };
}

const decodeWords = (v) => String(v || '').replace(/=\?UTF-8\?B\?([^?]+)\?=\s*/gi, (w, b) => Buffer.from(b, 'base64').toString('utf8'));

/** Headers of a message or a part, with folded lines joined. Names are lower case. */
function readHeaders(head) {
  const headers = {};
  let last = null;
  for (const line of head.split('\r\n')) {
    if (/^\s/.test(line) && last) headers[last] += ` ${line.trim()}`;
    else {
      const i = line.indexOf(':');
      if (i < 1) continue;
      last = line.slice(0, i).toLowerCase();
      headers[last] = line.slice(i + 1).trim();
    }
  }
  return headers;
}

const param = (value, name) => {
  const star = String(value || '').match(new RegExp(`;\\s*${name}\\*=UTF-8''([^;\\s]+)`, 'i'));
  if (star) return decodeURIComponent(star[1]);
  const quoted = String(value || '').match(new RegExp(`;\\s*${name}="([^"]*)"`, 'i'));
  if (quoted) return decodeWords(quoted[1].replace(/\?=\s+=\?/g, '?==?'));
  const bare = String(value || '').match(new RegExp(`;\\s*${name}=([^;\\s]+)`, 'i'));
  return bare ? bare[1] : null;
};

/** Splits a part into its leaves: text, HTML and files. */
function walk(head, body, out) {
  const headers = readHeaders(head);
  const type = String(headers['content-type'] || 'text/plain').split(';')[0].trim().toLowerCase();
  if (type.startsWith('multipart/')) {
    const boundary = param(headers['content-type'], 'boundary');
    if (!boundary) return;
    const chunks = body.split(`--${boundary}`);
    for (const chunk of chunks.slice(1)) {
      if (chunk.startsWith('--')) break;
      const inner = chunk.replace(/^\r\n/, '').replace(/\r\n$/, '');
      const at = inner.indexOf('\r\n\r\n');
      if (at < 0) continue;
      walk(inner.slice(0, at), inner.slice(at + 4), out);
    }
    return;
  }
  const encoded = /base64/i.test(headers['content-transfer-encoding'] || '');
  const bytes = encoded ? Buffer.from(body.replace(/\r\n/g, ''), 'base64') : Buffer.from(body, 'utf8');
  const disposition = headers['content-disposition'] || '';
  if (/^attachment/i.test(disposition)) {
    out.attachments.push({ filename: param(disposition, 'filename') || param(headers['content-type'], 'name'), contentType: type, content: bytes });
  } else if (type === 'text/plain' && out.text === null) out.text = bytes.toString('utf8');
  else if (type === 'text/html' && out.html === null) out.html = bytes.toString('utf8');
}

/** Reads a raw message back into its parts — used by tests and the outbox preview. */
export function parseMime(raw) {
  const text = String(raw);
  const at = text.indexOf('\r\n\r\n');
  const head = at < 0 ? text : text.slice(0, at);
  const body = at < 0 ? '' : text.slice(at + 4);
  const headers = {};
  let last = null;
  for (const line of head.split('\r\n')) {
    if (/^\s/.test(line) && last) headers[last] += line.trim();
    else {
      const i = line.indexOf(':');
      last = line.slice(0, i).toLowerCase();
      headers[last] = line.slice(i + 1).trim();
    }
  }
  const out = { text: null, html: null, attachments: [] };
  walk(head, body, out);
  return { headers, subject: decodeWords(headers.subject), text: out.text, html: out.html, attachments: out.attachments };
}
