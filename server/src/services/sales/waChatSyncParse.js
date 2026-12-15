/**
 * Reads a WhatsApp "Export chat" text file (docs/WHATSAPP_CHAT_SYNC.md).
 *
 * WhatsApp does not document the format, and it follows the phone's language
 * and region, so this reads it tolerantly:
 *   - Android: `12/01/2024, 10:15 am - Mona Sample: Hello`
 *   - iPhone:  `[12/01/24, 10:15:30 AM] Mona Sample: Hello`
 *   - `/`, `.` or `-` in dates; two- or four-digit years; seconds or not;
 *     24-hour, or 12-hour with any spacing and case of AM/PM (and the Hindi
 *     पूर्वाह्न / अपराह्न); invisible direction marks anywhere; Devanagari digits;
 *   - day-first or month-first, worked out from the whole file (day-first when
 *     it cannot be decided); year-first when the first part has four digits;
 *   - messages over several lines; system lines; `<Media omitted>` and
 *     attachment names; Hindi text and emoji.
 * Times are read in the company calendar's time zone. Nothing here touches
 * the database; the text is never written anywhere.
 */
import crypto from 'node:crypto';
import { zonedInstant } from './core.js';

export const LIMITS = { bytes: 5 * 1024 * 1024, messages: 50000, messageChars: 65536 };

const INVISIBLE = /[‎‏‪-‮⁦-⁩﻿]/g;
const ODD_SPACES = /[     ]/g;
const DEVANAGARI = /[०-९]/g;
const DATE = '(\\d{1,4})[/.\\-](\\d{1,2})[/.\\-](\\d{1,4})';
const TIME = '(\\d{1,2})[:.](\\d{2})(?:[:.](\\d{2}))?\\s*(am|pm|a\\.\\s?m\\.|p\\.\\s?m\\.|पूर्वाह्न|अपराह्न)?';
const BRACKET = new RegExp(`^\\[\\s*${DATE}\\s*,?\\s+${TIME}\\s*\\]\\s?(.*)$`, 'i');
const DASH = new RegExp(`^${DATE}\\s*,?\\s+${TIME}\\s*[-–—]\\s(.*)$`, 'i');

const SYSTEM = [
  /end-to-end encrypted/i, /uses a secure service from Meta/i, /this business (is|works with|uses)/i, /is a contact\.?$/i,
  /security code (with .+ )?changed/i, /changed (their|your) phone number/i, /changed to \+?\d/i, /disappearing messages/i,
  /message timer/i, /you (blocked|unblocked) this (contact|business)/i, /turned (on|off) .*messages/i, /pinned a message/i,
  /chat is with a business account/i, /now an admin/i, /advanced chat privacy/i,
];
// system lines some exports put under a sender's name without a direction mark
const SYSTEM_STRONG = [/^messages (and calls )?are end-to-end encrypted/i, /^this business uses a secure service from Meta/i];
const GROUP = [
  /\bcreated (the )?group\b/i, /\bcreated this group\b/i, /\bchanged the subject\b/i, /\bchanged this group'?s\b/i, /\bchanged the group\b/i,
  /\bjoined using this group'?s invite link\b/i, /\badded you\b/i, /^.{1,80} added .{1,80}$/i, /^.{1,80} left$/i, /^.{1,80} removed .{1,80}$/i,
  /\bgroup (description|icon|settings)\b/i, /\bcommunity\b.*\b(added|created)\b/i,
];
const CALL = /^(missed |silenced )?(group )?(voice|video) call(,.*| \(.*\))?\.?$/i;
const SKIP = [/^null$/i, /^view once (photo|video|message|voice message)/i, /^waiting for this message/i, /^poll:/i,
  /^(you )?(sent|received|requested) ₹/i, /^payment (of|to|from) /i, /^this message was a view once/i];
const DELETED = /^(this message was deleted|you deleted this message)\.?$/i;
const EDITED = /\s*<this message was edited>\s*$/i;
const MEDIA_OMITTED = /^<(media omitted|medien ausgeschlossen|médias omis|archivo omitido|मीडिया [^>]*)>$/i;
const IPHONE_OMITTED = /^(image|photo|video|audio|sticker|gif|document|contact card) omitted$/i;
const ATTACHED_IPHONE = /^(?:.* )?<attached: ([^>]+)>$/i;
const ATTACHED_ANDROID = /^(.+\.[a-z0-9]{2,5}) \(file attached\)$/i;
const LOCATION = /^(live )?location:\s*https?:\/\/\S+$|^https:\/\/maps\.google\.com\/\?q=\S+$/i;
const LIVE_LOCATION = /^live location shared$/i;

function kindForFile(name) {
  const n = String(name).toLowerCase();
  const ext = n.split('.').pop();
  if (ext === 'vcf') return 'CONTACT';
  if (/^stk-/.test(n) || (ext === 'webp' && /sticker/.test(n))) return 'STICKER';
  if (['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'gif', 'bmp'].includes(ext)) return 'IMAGE';
  if (['mp4', '3gp', 'mov', 'mkv', 'avi', 'webm'].includes(ext)) return 'VIDEO';
  if (['opus', 'ogg', 'm4a', 'mp3', 'aac', 'amr', 'wav'].includes(ext)) return 'AUDIO';
  return 'DOCUMENT';
}

const OMITTED_KIND = { image: 'IMAGE', photo: 'IMAGE', video: 'VIDEO', gif: 'VIDEO', audio: 'AUDIO', sticker: 'STICKER', document: 'DOCUMENT', 'contact card': 'CONTACT' };

/**
 * What a message is. Text keeps its words; media its kind and file name; a
 * contact card or location its kind only; calls, reactions, polls, payments,
 * view-once and system lines are not stored.
 */
export function classifyText(rawText) {
  let text = String(rawText ?? '');
  let edited = false;
  if (EDITED.test(text)) { edited = true; text = text.replace(EDITED, ''); }
  const trimmed = text.trim();
  const first = trimmed.split('\n')[0].trim();
  const rest = trimmed.split('\n').slice(1).join('\n').trim();
  if (CALL.test(trimmed)) return { skip: 'call' };
  if (SKIP.some((r) => r.test(trimmed))) return { skip: 'other' };
  if (DELETED.test(trimmed)) return { kind: 'TEXT', body: null, deleted: true, edited };
  if (MEDIA_OMITTED.test(first)) return { kind: 'MEDIA', body: rest || null, edited };
  const om = IPHONE_OMITTED.exec(first);
  if (om) {
    const kind = OMITTED_KIND[om[1].toLowerCase()] || 'MEDIA';
    return kind === 'CONTACT' ? { kind, body: null } : { kind, body: rest || null, edited };
  }
  const att = ATTACHED_IPHONE.exec(first) || ATTACHED_ANDROID.exec(first);
  if (att) {
    const fileName = att[1].trim();
    const kind = kindForFile(fileName);
    if (kind === 'CONTACT') return { kind, body: null };
    return { kind, fileName, body: rest || null, edited };
  }
  if (LOCATION.test(trimmed) || LIVE_LOCATION.test(trimmed)) return { kind: 'LOCATION', body: null };
  return { kind: 'TEXT', body: trimmed, edited };
}

const clean = (line) => line.replace(DEVANAGARI, (d) => String('०१२३४५६७८९'.indexOf(d))).replace(ODD_SPACES, ' ');

function header(line) {
  const m = BRACKET.exec(line) || DASH.exec(line);
  if (!m) return null;
  return { a: m[1], b: m[2], c: m[3], hh: Number(m[4]), mm: Number(m[5]), ss: Number(m[6] || 0), ampm: m[7] || null, rest: m[8], bracket: line.startsWith('[') };
}

const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The fingerprint kept with an import: a hash of the text, never the text. */
export const fingerprint = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');

/**
 * The messages of an export, or a refusal { ok: false, code, message }.
 * Each message: { at, sender, kind, body, fileName, deleted, edited }.
 */
export function parseChatExport(input, timeZone = 'Asia/Kolkata') {
  const text = String(input ?? '');
  if (Buffer.byteLength(text, 'utf8') > LIMITS.bytes) return refuse('TOO_BIG', 'This chat file is larger than 5 MB. Export the chat again without media, or export a shorter part.');
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const entries = [];
  let firstContent = true;
  for (const raw of lines) {
    const hadMark = /^[‎‏]/.test(raw.replace(/^\[[^\]]*\]\s?/, '').replace(/^.*?: /, ''));
    const line = clean(raw).replace(INVISIBLE, '');
    if (!line.trim()) { if (entries.length) entries[entries.length - 1].lines.push(''); continue; }
    const h = header(line);
    if (h) { entries.push({ ...h, lines: [h.rest], hadMark }); firstContent = false; continue; }
    if (firstContent) return refuse('NOT_EXPORT', 'This is not a WhatsApp chat export. In WhatsApp, open the chat, tap ⋮ (or the name), choose "Export chat", then "Without media".');
    entries[entries.length - 1].lines.push(line);
  }
  if (!entries.length) return refuse('NOT_EXPORT', 'This is not a WhatsApp chat export. In WhatsApp, open the chat and choose "Export chat".');

  // day-first or month-first, from the whole file
  let yearFirst = false;
  let dmy = false;
  let mdy = false;
  for (const e of entries) {
    if (e.a.length === 4) { yearFirst = true; continue; }
    if (Number(e.a) > 12) dmy = true;
    if (Number(e.b) > 12) mdy = true;
  }
  if (dmy && mdy) return refuse('DATES', 'The dates in this file cannot be read. Export the chat again; if it still fails, tell an administrator which phone and language made it.');
  const dayFirst = !mdy;

  const messages = [];
  const senders = [];
  const skipped = { call: 0, system: 0, other: 0 };
  let group = false;
  for (const e of entries) {
    let y; let mo; let d;
    if (yearFirst && e.a.length === 4) { y = Number(e.a); mo = Number(e.b); d = Number(e.c); } else {
      y = Number(e.c); if (e.c.length <= 2) y += 2000;
      d = Number(dayFirst ? e.a : e.b); mo = Number(dayFirst ? e.b : e.a);
    }
    let hh = e.hh;
    if (e.ampm) {
      const pm = /^p|अपराह्न/i.test(e.ampm);
      if (hh < 1 || hh > 12) return refuse('DATES', 'The times in this file cannot be read. Export the chat again.');
      hh = (hh % 12) + (pm ? 12 : 0);
    }
    if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= daysIn(y, mo) && y >= 2009 && y <= 2100 && hh <= 23 && e.mm <= 59 && e.ss <= 59)) {
      return refuse('DATES', 'The dates in this file cannot be read. Export the chat again; if it still fails, tell an administrator which phone and language made it.');
    }
    const dateStr = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const at = new Date(zonedInstant(dateStr, `${String(hh).padStart(2, '0')}:${String(e.mm).padStart(2, '0')}`, timeZone).getTime() + e.ss * 1000);
    const whole = e.lines.join('\n').replace(/\n+$/, '');
    const sep = whole.indexOf(': ');
    const colonEnd = sep < 0 && /^[^\n:]{1,80}:$/.test(whole);
    if (sep < 0 && !colonEnd) {
      // a line with no sender: a system line
      if (GROUP.some((r) => r.test(whole))) group = true;
      skipped.system += 1;
      continue;
    }
    const sender = (colonEnd ? whole.slice(0, -1) : whole.slice(0, sep)).trim();
    const body = colonEnd ? '' : whole.slice(sep + 2);
    if (!sender || sender.length > 80 || sender.includes('\n')) { skipped.system += 1; continue; }
    // iPhone puts system lines under the chat's name, with a direction mark
    if (e.hadMark && (SYSTEM.some((r) => r.test(body)) || GROUP.some((r) => r.test(body)))) {
      if (GROUP.some((r) => r.test(body))) group = true;
      skipped.system += 1;
      continue;
    }
    if (SYSTEM_STRONG.some((r) => r.test(body)) && body.length < 300 && !body.includes('\n')) { skipped.system += 1; continue; }
    const c = classifyText(body);
    if (c.skip) { skipped[c.skip] = (skipped[c.skip] || 0) + 1; continue; }
    if (c.body && c.body.length > LIMITS.messageChars) return refuse('TOO_LONG', 'A message in this file is longer than 65,536 characters, which TaskFlow does not take.');
    if (!senders.includes(sender)) senders.push(sender);
    messages.push({ at, sender, kind: c.kind, body: c.body ?? null, fileName: c.fileName || null, deleted: c.deleted === true, edited: c.edited === true });
    if (messages.length > LIMITS.messages) return refuse('TOO_MANY', 'This chat file has more than 50,000 messages. Export a shorter part of the chat.');
  }
  if (group || senders.length > 2) return refuse('GROUP', 'This is a group chat. Only one-to-one chats can be brought into a lead.');
  if (!messages.length) return refuse('EMPTY', 'This chat file has no messages TaskFlow keeps (calls and system lines are not kept).');
  return { ok: true, messages, senders, skipped, dayFirst, yearFirst, format: entries[0].bracket ? 'IPHONE' : 'ANDROID', timeZone };
}

function refuse(code, message) {
  return { ok: false, code, message };
}

/** Whether a sender in the file is a phone number rather than a saved name. */
export const senderIsNumber = (s) => /^\+?[\d\s\-().]{8,20}$/.test(String(s || '').trim()) && String(s).replace(/\D/g, '').length >= 8;
