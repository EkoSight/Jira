/**
 * Files sent with a campaign.
 *
 * Every recipient gets every file, so they are kept few and small, and only of
 * the kinds people open safely and mail servers accept: PDF, Word, Excel,
 * PowerPoint, CSV, text and pictures. A file must really be what its name says
 * (checked from its first bytes, not trusted from the name), and documents
 * with macros, PDFs with scripts, archives and programs are refused: spam
 * filters block them, and they are how viruses travel.
 *
 * Files cannot change once a campaign has started sending, and are kept
 * afterwards, so what went out can always be seen.
 */

import crypto from 'node:crypto';
import { query, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { sniffImage } from './templates.js';

export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const NAME_BYTES = 100;

/** What may be attached, by extension. */
export const ATTACHMENT_TYPES = {
  pdf: { mime: 'application/pdf', label: 'PDF' },
  doc: { mime: 'application/msword', label: 'Word' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word' },
  xls: { mime: 'application/vnd.ms-excel', label: 'Excel' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Excel' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', label: 'PowerPoint' },
  csv: { mime: 'text/csv', label: 'CSV' },
  txt: { mime: 'text/plain', label: 'Text' },
  jpg: { mime: 'image/jpeg', label: 'JPEG picture' },
  jpeg: { mime: 'image/jpeg', label: 'JPEG picture' },
  png: { mime: 'image/png', label: 'PNG picture' },
  gif: { mime: 'image/gif', label: 'GIF picture' },
};
export const ACCEPT = Object.keys(ATTACHMENT_TYPES).map((e) => `.${e}`).join(',');
const KINDS_WORDS = 'PDF, Word, Excel, PowerPoint (.pptx), CSV, text or a picture (JPG, PNG, GIF)';

const mb = (bytes) => `${(bytes / (1024 * 1024)).toFixed(bytes < 1024 * 1024 ? 2 : 1)} MB`;
const utf16 = (word) => Buffer.from(word, 'utf16le');
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** A name that is safe in a header and on any computer, with its real extension, at most 100 bytes. */
export function cleanFilename(filename, ext) {
  const base = String(filename || '')
    .split(/[\\/]/).pop()
    .replace(/\.[^.]*$/, '')
    .replace(/[\u0000-\u001f\u007f"<>:|?*\\/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  let out = '';
  for (const ch of base) {
    if (Buffer.byteLength(out + ch, 'utf8') > NAME_BYTES - ext.length - 1) break;
    out += ch;
  }
  return `${out.trim() || 'attachment'}.${ext}`;
}

const tooLarge = () => badRequest(`Attachments can be up to ${mb(MAX_ATTACHMENT_BYTES)} together: every recipient downloads them, and larger emails are often refused. Make the file smaller, or put it on the website and link to it.`);

/**
 * Checks one file and returns { filename, mime, ext }. Throws a clear message
 * when it cannot be sent.
 */
export function checkAttachment({ buffer, filename }) {
  if (!buffer?.length) throw badRequest('The file is empty');
  if (buffer.length > MAX_ATTACHMENT_BYTES) throw tooLarge();
  const ext = (String(filename || '').toLowerCase().match(/\.([a-z0-9]{1,8})$/) || [])[1];
  const type = ext && ATTACHMENT_TYPES[ext];
  if (!type) {
    throw badRequest(`Attach a ${KINDS_WORDS}. Other kinds of file, such as .zip, .exe or .html, are blocked by many mail servers or can carry viruses.`);
  }
  const latin = buffer.toString('latin1');
  const notWhatItSays = () => badRequest(`This file is not really a ${type.label} file, although its name ends in .${ext}. Save it again from the program that made it.`);

  if (ext === 'pdf') {
    if (!latin.slice(0, 1024).includes('%PDF-')) throw notWhatItSays();
    if (/\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia)(?![A-Za-z])/.test(latin)) {
      throw badRequest('This PDF contains scripts or files inside it, which spam filters block. Print it to a new PDF (Print → Save as PDF) and attach that.');
    }
  } else if (['jpg', 'jpeg', 'png', 'gif'].includes(ext)) {
    if (sniffImage(buffer) !== type.mime) throw notWhatItSays();
  } else if (['docx', 'xlsx', 'pptx'].includes(ext)) {
    const folder = { docx: 'word/', xlsx: 'xl/', pptx: 'ppt/' }[ext];
    if (buffer.length < 30 || buffer.readUInt32LE(0) !== 0x04034b50 || !latin.includes('[Content_Types].xml') || !latin.includes(folder)) throw notWhatItSays();
    if (latin.includes('vbaProject.bin')) throw badRequest('This document contains macros, which can carry viruses and are blocked by mail servers. Save it as an ordinary .docx, .xlsx or .pptx without macros.');
  } else if (ext === 'doc' || ext === 'xls') {
    const stream = ext === 'doc' ? [utf16('WordDocument')] : [utf16('Workbook'), utf16('Book')];
    if (!buffer.subarray(0, 8).equals(OLE) || !stream.some((s) => buffer.includes(s))) throw notWhatItSays();
    if (buffer.includes(utf16('_VBA_PROJECT'))) {
      throw badRequest('This document contains macros, which can carry viruses and are blocked by mail servers. Save it as .docx or .xlsx without macros.');
    }
  } else if (ext === 'csv' || ext === 'txt') {
    const utf16Text = (buffer[0] === 0xff && buffer[1] === 0xfe) || (buffer[0] === 0xfe && buffer[1] === 0xff);
    if (!utf16Text && buffer.includes(0)) throw notWhatItSays();
    const start = (utf16Text ? buffer.toString(buffer[0] === 0xff ? 'utf16le' : 'latin1') : buffer.toString('utf8')).slice(0, 2000).toLowerCase();
    if (/<(html|script|iframe|body)\b|<\?php|^#!/.test(start.trimStart())) throw badRequest('This file contains web page or program code. Attach the data as a real CSV or text file.');
  }
  return { filename: cleanFilename(filename, ext), mime: type.mime, ext };
}

const fileSummary = (a) => ({ id: a.id, filename: a.filename, mime: a.mime, size: a.size, sha256: a.sha256, position: a.position, created_at: a.created_at });

/** A campaign's files, without their bytes. */
export async function listAttachments(campaignId, runner = { query }) {
  const { rows } = await runner.query(
    'SELECT id, filename, mime, size, sha256, position, created_at FROM mkt_attachments WHERE campaign_id = $1 ORDER BY position, id',
    [campaignId],
  );
  return rows.map(fileSummary);
}

/** A campaign's files with their bytes, for sending. */
export async function attachmentsToSend(campaignId, ids = null) {
  const { rows } = await query(
    `SELECT id, filename, mime, data FROM mkt_attachments
      WHERE campaign_id = $1 AND ($2::int[] IS NULL OR id = ANY($2::int[])) ORDER BY position, id`,
    [campaignId, ids],
  );
  return rows.map((r) => ({ id: r.id, filename: r.filename, contentType: r.mime, content: r.data }));
}

export async function readAttachment(campaignId, attachmentId) {
  const { rows } = await query('SELECT filename, mime, data FROM mkt_attachments WHERE campaign_id = $1 AND id = $2', [campaignId, attachmentId]);
  if (!rows[0]) throw notFound('That file is not attached to this campaign');
  return rows[0];
}

const LOCKED = ['SENDING', 'TESTING', 'SENT', 'CANCELLED', 'PAUSED'];

/**
 * Runs a change to a campaign's files. Files are part of what is approved, so
 * a campaign waiting for review, approved or scheduled goes back to draft.
 */
async function changeFiles(campaignId, change) {
  return withTransaction(async (client) => {
    const { rows } = await client.query('SELECT id, status FROM mkt_campaigns WHERE id = $1 FOR UPDATE', [campaignId]);
    if (!rows[0]) throw notFound('Campaign not found');
    if (LOCKED.includes(rows[0].status)) {
      throw conflict('This campaign has started sending; its attachments can no longer change. Duplicate it to send a new version.');
    }
    const result = await change(client);
    if (['IN_REVIEW', 'APPROVED', 'SCHEDULED'].includes(rows[0].status)) {
      await client.query(
        `UPDATE mkt_campaigns SET status = 'DRAFT', approved_by = NULL, approved_at = NULL, approved_fingerprint = NULL,
                scheduled_at = CASE WHEN status = 'SCHEDULED' THEN NULL ELSE scheduled_at END,
                review_note = 'The attachments changed after it was sent for review, so it needs approving again'
          WHERE id = $1`,
        [campaignId],
      );
    }
    await client.query('UPDATE mkt_campaigns SET updated_at = now() WHERE id = $1', [campaignId]);
    return result;
  });
}

export async function addAttachment(campaignId, { buffer, filename }, actor) {
  const file = checkAttachment({ buffer, filename });
  return changeFiles(campaignId, async (client) => {
    const { rows } = await client.query(
      'SELECT COUNT(*)::int AS n, COALESCE(SUM(size), 0)::bigint AS bytes, COALESCE(MAX(position), 0) AS last FROM mkt_attachments WHERE campaign_id = $1',
      [campaignId],
    );
    if (rows[0].n >= MAX_ATTACHMENTS) throw badRequest(`A campaign can have up to ${MAX_ATTACHMENTS} attachments`);
    if (Number(rows[0].bytes) + buffer.length > MAX_ATTACHMENT_BYTES) throw tooLarge();
    const { rows: added } = await client.query(
      `INSERT INTO mkt_attachments (campaign_id, filename, mime, size, sha256, data, position, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, filename, mime, size, sha256, position, created_at`,
      [campaignId, file.filename, file.mime, buffer.length, crypto.createHash('sha256').update(buffer).digest('hex'), buffer,
        Number(rows[0].last) + 1, actor.id],
    );
    return fileSummary(added[0]);
  });
}

export async function removeAttachment(campaignId, attachmentId) {
  return changeFiles(campaignId, async (client) => {
    const { rowCount } = await client.query('DELETE FROM mkt_attachments WHERE campaign_id = $1 AND id = $2', [campaignId, attachmentId]);
    if (!rowCount) throw notFound('That file is not attached to this campaign');
    return { removed: true };
  });
}

/** Copies one campaign's files to another (when a campaign is duplicated). */
export async function copyAttachments(client, fromId, toId) {
  await client.query(
    `INSERT INTO mkt_attachments (campaign_id, filename, mime, size, sha256, data, position, created_by)
     SELECT $2, filename, mime, size, sha256, data, position, created_by FROM mkt_attachments WHERE campaign_id = $1 ORDER BY position, id`,
    [fromId, toId],
  );
}
