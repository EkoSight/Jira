/**
 * WhatsApp chat sync, Part D (docs/WHATSAPP_CHAT_SYNC.md): the read-only
 * WhatsApp Web extension.
 *
 * The extension reads the chat a salesperson has open in WhatsApp Web and
 * sends it here, only after TaskFlow said the number is a lead or customer
 * the person may see. Everything else stays in the browser.
 *
 *   - Pairing: a one-time code from My WhatsApp ("KEY-SECRET"); the key finds
 *     the code, the secret is kept only as a hash. Five wrong secrets burn a
 *     code; twenty failed attempts an hour from one address answer 429; five
 *     codes an hour per person.
 *   - A sign-in is bound to one staff number of one person. It ends after 30
 *     days, after 7 idle days, and at once when the number is handed over,
 *     paused, removed or its agreement taken back, the person is deactivated,
 *     or chat sync or the extension is switched off. Every call checks again.
 *   - Per-chat grants: /check answers with a grant signed for this sign-in and
 *     this one number. /messages refuses the whole batch unless the grant, the
 *     body's number, every item's own number and every item's message id name
 *     the same chat (`web:<number>:<id>` ids, from 1.1.0, name it in the id
 *     and must state their direction).
 *   - /messages answers `settled` (ids the extension may mark as synced) only
 *     after the transaction commits.
 */
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { query, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, notFound, unauthorized } from '../../lib/errors.js';
import { hasPermission } from '../../lib/permissions.js';
import { loadUser } from '../../middleware/auth.js';
import { recordAuditEvent } from '../audit.js';
import { localDate, normalizePhone, salesSettings } from './core.js';
import { createLead } from './leads.js';
import {
  MESSAGE_KINDS, bumpCount, chatDnsFor, chatSyncSettings, chatTimeZone, endExtSessions, getStaffNumber, last4, matchChatParty, numberStores, rebuildLeadViews, storeChat,
} from './waChatSync.js';
import { pinnedLead } from './waChatSyncFetch.js';

export const EXTENSION_VERSION = '2.2.0';
/** The oldest extension version the server still accepts; raise it to switch a broken version off. */
export const MIN_EXTENSION_VERSION = process.env.WA_EXTENSION_MIN_VERSION || '1.0.0';

export const CODE_TTL_MIN = 10;
export const CODES_PER_HOUR = 5;
export const WRONG_TRIES_PER_CODE = 5;
export const FAILS_PER_IP_HOUR = 20;
export const SESSION_DAYS = 30;
export const IDLE_DAYS = 7;
export const GRANT_MINUTES = 30;
export const BATCH_MAX = 200;
export const MESSAGES_PER_MINUTE = 600;

// the exact shape of a one-to-one message's id in WhatsApp Web; anything else is refused
export const DATA_ID = /^(true|false)_(\d{8,15})@c\.us_([A-Za-z0-9]{8,64})$/;
// since December 2026 WhatsApp Web's ids hold no number: extension 1.1.0 sends web:<chat number>:<message id>,
// with the chat it read off the page and the side it read off the bubble
export const WEB_ID = /^web:(\d{8,15}):([A-Za-z0-9]{8,64})$/;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const grantKey = () => crypto.createHash('sha256').update(`wa-extension-grant:${config.auth.jwtSecret}`).digest();
// no 0/O/1/I/L: the code is read off one screen and typed into another
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const randomCode = (n) => Array.from(crypto.randomBytes(n), (b) => ALPHABET[b % ALPHABET.length]).join('');

function refusal(code, message, status = 409) {
  const err = conflict(message, { code });
  err.status = status;
  return err;
}

function versionAtLeast(v, min) {
  const a = String(v || '0').split('.').map((x) => Number(x) || 0);
  const b = String(min || '0').split('.').map((x) => Number(x) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return true;
}

async function extensionOn(settings) {
  const c = chatSyncSettings(settings);
  if (!c.enabled) throw refusal('CHAT_SYNC_OFF', 'WhatsApp chat sync is switched off');
  if (!c.extensionAllowed) throw refusal('EXTENSION_OFF', 'The WhatsApp Web extension is not allowed. An administrator allows it in Sales CRM settings.');
  return c;
}

// ---------------------------------------------------------------- pairing (signed in to TaskFlow)

/** A one-time code for the extension, for one of the person's own numbers. Shown once. */
export async function createPairingCode(user, numberId) {
  const settings = await salesSettings();
  await extensionOn(settings);
  const number = await getStaffNumber(null, numberId);
  if (!number || number.state === 'REMOVED' || number.holder_user_id !== user.id) throw notFound('Number not found');
  if (number.phone_number_id) {
    throw refusal('AUTOMATIC_ROUTE', 'This number already syncs automatically through the official route, so the extension is not needed for it.');
  }
  if (!(await numberStores(null, number, settings))) {
    throw refusal('NUMBER_NOT_ON', 'This number is not switched on. Read the policy and switch it on first.');
  }
  const { rows: recent } = await query(`SELECT COUNT(*)::int AS n FROM crm_wa_ext_codes WHERE user_id = $1 AND created_at > now() - interval '1 hour'`, [user.id]);
  if (recent[0].n >= CODES_PER_HOUR) throw refusal('RATE', `At most ${CODES_PER_HOUR} codes an hour. Try again later.`, 429);
  // an earlier unused code of this person stops working
  await query('UPDATE crm_wa_ext_codes SET burned_at = now() WHERE user_id = $1 AND used_at IS NULL AND burned_at IS NULL', [user.id]);
  let key;
  let secret;
  for (let i = 0; i < 5; i += 1) {
    key = randomCode(4);
    const { rows } = await query('SELECT 1 FROM crm_wa_ext_codes WHERE code_key = $1 AND used_at IS NULL AND burned_at IS NULL AND expires_at > now()', [key]);
    if (!rows.length) break;
  }
  secret = randomCode(8);
  const expires = new Date(Date.now() + CODE_TTL_MIN * 60000);
  await query(
    'INSERT INTO crm_wa_ext_codes (user_id, staff_number_id, code_key, code_hash, expires_at) VALUES ($1, $2, $3, $4, $5)',
    [user.id, number.id, key, sha(`${key}:${secret}`), expires],
  );
  return { code: `${key}-${secret.slice(0, 4)}-${secret.slice(4)}`, expires_at: expires.toISOString(), minutes: CODE_TTL_MIN };
}

async function pairFailed(ipHash, message = 'This code is not right, or it has expired. Make a new one in My WhatsApp.') {
  await query('INSERT INTO crm_wa_ext_pair_failures (ip_hash) VALUES ($1)', [ipHash]);
  throw unauthorized(message);
}

/** The extension trades a code for its sign-in token. */
export async function pair({ code, label = null, version = null }, ip) {
  const ipHash = sha(`ip:${ip || 'unknown'}`);
  await query(`DELETE FROM crm_wa_ext_pair_failures WHERE at < now() - interval '1 day'`);
  const { rows: fails } = await query(`SELECT COUNT(*)::int AS n FROM crm_wa_ext_pair_failures WHERE ip_hash = $1 AND at > now() - interval '1 hour'`, [ipHash]);
  if (fails[0].n >= FAILS_PER_IP_HOUR) throw refusal('RATE', 'Too many wrong codes from here. Wait an hour, then make a new code.', 429);
  const settings = await salesSettings();
  await extensionOn(settings);
  if (version && !versionAtLeast(version, MIN_EXTENSION_VERSION)) {
    throw refusal('EXTENSION_OUTDATED', 'This version of the extension is too old. Download the new one from My WhatsApp.', 426);
  }
  const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length !== 12) return pairFailed(ipHash);
  const key = clean.slice(0, 4);
  const secret = clean.slice(4);
  const { rows } = await query(
    'SELECT * FROM crm_wa_ext_codes WHERE code_key = $1 AND used_at IS NULL AND burned_at IS NULL AND expires_at > now() ORDER BY id DESC LIMIT 1', [key],
  );
  const row = rows[0];
  if (!row) return pairFailed(ipHash);
  const given = Buffer.from(sha(`${key}:${secret}`));
  const kept = Buffer.from(row.code_hash);
  if (given.length !== kept.length || !crypto.timingSafeEqual(given, kept)) {
    const { rows: up } = await query(
      `UPDATE crm_wa_ext_codes SET failed_attempts = failed_attempts + 1,
              burned_at = CASE WHEN failed_attempts + 1 >= $2 THEN now() ELSE burned_at END
        WHERE id = $1 RETURNING failed_attempts`, [row.id, WRONG_TRIES_PER_CODE],
    );
    return pairFailed(ipHash, up[0].failed_attempts >= WRONG_TRIES_PER_CODE
      ? 'This code was typed wrong too many times and no longer works. Make a new one in My WhatsApp.'
      : undefined);
  }
  const user = await loadUser(row.user_id);
  const number = await getStaffNumber(null, row.staff_number_id);
  if (!user?.is_active || !number || number.holder_user_id !== user.id || !(await numberStores(null, number, settings))) {
    await query('UPDATE crm_wa_ext_codes SET burned_at = now() WHERE id = $1', [row.id]);
    return pairFailed(ipHash, 'This number is no longer switched on for you. Check My WhatsApp.');
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000);
  const session = await withTransaction(async (client) => {
    const { rowCount } = await client.query('UPDATE crm_wa_ext_codes SET used_at = now() WHERE id = $1 AND used_at IS NULL AND burned_at IS NULL', [row.id]);
    if (!rowCount) throw unauthorized('This code was already used. Make a new one in My WhatsApp.');
    const { rows: s } = await client.query(
      `INSERT INTO crm_wa_ext_sessions (user_id, staff_number_id, token_hash, browser_label, extension_version, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [user.id, number.id, sha(token), label ? String(label).slice(0, 80) : null, version ? String(version).slice(0, 20) : null, expires],
    );
    await recordAuditEvent(client, {
      action: 'WA_EXTENSION_PAIRED', entityType: 'WA_STAFF_NUMBER', entityId: number.id, actorId: user.id,
      summary: `WhatsApp Web extension signed in for number ${last4(number.number_normalized)}`, detail: { session_id: s[0].id },
    });
    return s[0];
  });
  return {
    token, expires_at: expires.toISOString(), session_id: session.id,
    number: { id: number.id, label: number.label, last4: last4(number.number_normalized) }, user: { name: user.full_name },
  };
}

// ---------------------------------------------------------------- the extension's own calls

async function endOne(sessionId, reason) {
  await query('UPDATE crm_wa_ext_sessions SET ended_at = now(), end_reason = $2 WHERE id = $1 AND ended_at IS NULL', [sessionId, reason]);
}

function signedOut(reason, message) {
  const err = unauthorized(message);
  err.details = { code: 'SIGNED_OUT', reason };
  return err;
}

/**
 * Who an extension token belongs to, checked in full on every call. Any check
 * that fails ends the sign-in, so the extension must pair again.
 */
export async function extensionContext(token, version = null) {
  if (!token) throw signedOut('NO_TOKEN', 'The extension is not signed in to TaskFlow');
  const { rows } = await query('SELECT * FROM crm_wa_ext_sessions WHERE token_hash = $1', [sha(token)]);
  const s = rows[0];
  if (!s) throw signedOut('UNKNOWN', 'The extension is not signed in to TaskFlow');
  if (s.ended_at) throw signedOut(s.end_reason || 'ENDED', 'This sign-in has ended. Make a new code in My WhatsApp and pair again.');
  if (new Date(s.expires_at) <= new Date()) { await endOne(s.id, 'EXPIRED'); throw signedOut('EXPIRED', 'This sign-in is more than 30 days old. Pair the extension again.'); }
  if (Date.now() - new Date(s.last_used_at).getTime() > IDLE_DAYS * 86400000) {
    await endOne(s.id, 'IDLE');
    throw signedOut('IDLE', `This sign-in was not used for ${IDLE_DAYS} days. Pair the extension again.`);
  }
  const settings = await salesSettings();
  const c = chatSyncSettings(settings);
  if (!c.enabled || !c.extensionAllowed) {
    await endOne(s.id, c.enabled ? 'EXTENSION_OFF' : 'CHAT_SYNC_OFF');
    throw signedOut(c.enabled ? 'EXTENSION_OFF' : 'CHAT_SYNC_OFF', c.enabled ? 'The WhatsApp Web extension was switched off.' : 'WhatsApp chat sync was switched off.');
  }
  const user = await loadUser(s.user_id);
  if (!user?.is_active) { await endOne(s.id, 'USER_DEACTIVATED'); throw signedOut('USER_DEACTIVATED', 'This account is switched off'); }
  if (!hasPermission(user, 'crm.activity.log')) { await endOne(s.id, 'NO_PERMISSION'); throw signedOut('NO_PERMISSION', 'This account may not record work with leads'); }
  const number = await getStaffNumber(null, s.staff_number_id);
  if (!number || number.holder_user_id !== user.id) { await endOne(s.id, 'NUMBER_HANDED_OVER'); throw signedOut('NUMBER_HANDED_OVER', 'This WhatsApp number is no longer yours'); }
  if (!(await numberStores(null, number, settings))) {
    const reason = number.state === 'REMOVED' ? 'NUMBER_REMOVED' : number.state === 'PAUSED' ? 'NUMBER_PAUSED' : 'NUMBER_NOT_ON';
    await endOne(s.id, reason);
    throw signedOut(reason, 'This WhatsApp number is not switched on for syncing. Check My WhatsApp.');
  }
  if (number.phone_number_id) { await endOne(s.id, 'AUTOMATIC_ROUTE'); throw signedOut('AUTOMATIC_ROUTE', 'This number now syncs automatically; the extension is not needed.'); }
  if (version && !versionAtLeast(version, MIN_EXTENSION_VERSION)) {
    throw refusal('EXTENSION_OUTDATED', 'This version of the extension is too old. Download the new one from My WhatsApp.', 426);
  }
  await query('UPDATE crm_wa_ext_sessions SET last_used_at = now() WHERE id = $1', [s.id]);
  return { session: s, user, number, settings };
}

export function extensionConfig(ctx) {
  return {
    min_version: MIN_EXTENSION_VERSION,
    latest_version: EXTENSION_VERSION,
    batch_max: BATCH_MAX,
    grant_minutes: GRANT_MINUTES,
    number: { id: ctx.number.id, label: ctx.number.label, last4: last4(ctx.number.number_normalized) },
    // 2.0: read every chat through WA-JS, and make leads of new enquiries (both off until an administrator allows them)
    all_chats: chatSyncSettings(ctx.settings).extensionAllChats,
    create_leads: chatSyncSettings(ctx.settings).extensionAllChats && chatSyncSettings(ctx.settings).extensionCreateLeads && hasPermission(ctx.user, 'crm.create'),
    user: { name: ctx.user.full_name },
    expires_at: ctx.session.expires_at,
  };
}

export async function extensionSignOut(ctx) {
  await endOne(ctx.session.id, 'SIGNED_OUT');
  return { signed_out: true };
}

// ---------------------------------------------------------------- per-chat grants

const b64 = (s) => Buffer.from(s).toString('base64url');

export function signGrant(sessionId, number, now = Date.now()) {
  const payload = b64(JSON.stringify({ s: sessionId, n: number, e: now + GRANT_MINUTES * 60000 }));
  const sig = crypto.createHmac('sha256', grantKey()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

/** The number a grant names, if it is genuine, unexpired and this sign-in's; else null. */
export function readGrant(grant, sessionId, now = Date.now()) {
  const [payload, sig] = String(grant || '').split('.');
  if (!payload || !sig) return null;
  const want = crypto.createHmac('sha256', grantKey()).update(payload).digest();
  let got;
  try { got = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  let data;
  try { data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return null; }
  if (data.s !== sessionId || typeof data.n !== 'string' || !(data.e > now)) return null;
  return data.n;
}

const chatNumber = (raw) => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!/^\d{8,15}$/.test(digits)) return null;
  return normalizePhone(digits);
};

/** Whether any lead or customer contact has this number, whoever may see it (to never make a second lead for it). */
async function anyPartyHas(number) {
  const { rows } = await query(
    `SELECT 1 FROM crm_leads WHERE (phone_normalized = $1 OR whatsapp_normalized = $1) AND merged_into_id IS NULL
      UNION ALL
     SELECT 1 FROM account_contacts WHERE (phone_normalized = $1 OR whatsapp_normalized = $1) AND merged_into_id IS NULL
      LIMIT 1`, [number],
  );
  return rows.length > 0;
}

/**
 * Any one-to-one chat seen by the extension in all-chats mode (2.2: saved on
 * the phone or not, whoever wrote first) becomes a lead of the number's holder
 * when: the administrator allows it, the person may add leads, the hints came
 * from all-chats mode (the open-chat mode sends none), and no lead or contact
 * anywhere has the number. Do-not-sync and own number were checked before.
 */
async function newLeadFrom(ctx, number, hints) {
  const c = chatSyncSettings(ctx.settings);
  if (!c.extensionAllChats || !c.extensionCreateLeads) return null;
  if (!hasPermission(ctx.user, 'crm.create')) return null;
  if (typeof hints.saved !== 'boolean') return null; // only from all-chats mode
  if (await anyPartyHas(number)) return null;
  const name = String(hints.name || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120);
  const { lead, created } = await createLead(
    { contact_name: name || `WhatsApp ${number}`, phone: number, category: 'UNCLASSIFIED', enquiry: 'WhatsApp Web', owner_user_id: ctx.user.id },
    { actor: ctx.user, channel: 'WHATSAPP', sourceSystem: 'whatsapp-web', idempotencyKey: `wa-web:${number}`, origin: 'INTEGRATION', assign: false },
  );
  if (created !== false) {
    await recordAuditEvent(null, {
      action: 'WA_EXTENSION_LEAD_CREATED', entityType: 'LEAD', entityId: lead.id, actorId: ctx.user.id,
      summary: `Lead made from a WhatsApp chat on ${ctx.number.label || `number ending ${last4(ctx.number.number_normalized)}`}`,
      detail: { staff_number_id: ctx.number.id, session_id: ctx.session.id, saved: hints.saved === true, contact_wrote: hints.firstInbound === true },
    });
  }
  return lead;
}

/**
 * Whether a chat may be copied. Answers only yes or no, with a short
 * reason: never who the lead is. A no is counted, nothing else is kept.
 * `hints` ({ saved, name, firstInbound }) come from 2.0's all-chats mode and
 * are used only to decide whether to make a lead of the chat, and its name.
 */
export async function checkChat(ctx, rawNumber, hints = {}) {
  const number = chatNumber(rawNumber);
  if (!number) throw badRequest('The chat number is not a phone number');
  const tz = chatTimeZone(ctx.settings);
  const day = localDate(new Date(), tz);
  if (number === ctx.number.number_normalized) return { store: false, reason: 'OWN_NUMBER' };
  const dns = await chatDnsFor(null, number);
  if (dns.company || dns.persons.has(ctx.user.id)) return { store: false, reason: 'DO_NOT_SYNC' };
  const match = await matchChatParty(null, number, ctx.user, { preferLeadId: pinnedLead(ctx, number), staffNumberId: ctx.number.id });
  if (!match) {
    const lead = await newLeadFrom(ctx, number, hints || {});
    if (lead) return { store: true, reason: 'NEW_LEAD', grant: signGrant(ctx.session.id, number), grant_minutes: GRANT_MINUTES };
    await bumpCount(null, { day, numberId: ctx.number.id, kind: 'NOT_MATCHED' });
    return { store: false, reason: 'NOT_A_LEAD' };
  }
  return { store: true, reason: 'LEAD', grant: signGrant(ctx.session.id, number), grant_minutes: GRANT_MINUTES };
}

// ---------------------------------------------------------------- messages

/**
 * Several leads share a number and "Fetch WhatsApp chat" was pressed on one:
 * the messages of one staff number's chat with it that sit on other leads move
 * to that lead, and both leads' summaries and day entries are made again.
 * `match` is matchChatParty's answer for the pressed lead.
 */
export async function moveChatTo(client, { staffNumber, number, match, actor, settings, sessionId = null }) {
  if (!match?.leadId) return 0;
  const { rows } = await client.query(
    `UPDATE crm_wa_chat_messages m SET lead_id = $3, contact_id = $4, account_id = $5, opportunity_id = $6
       FROM (SELECT id, lead_id AS old_lead FROM crm_wa_chat_messages
              WHERE staff_number_id = $1 AND other_number = $2 AND lead_id IS NOT NULL AND lead_id <> $3 FOR UPDATE) x
      WHERE m.id = x.id RETURNING x.old_lead`,
    [staffNumber.id, number, match.leadId, match.contactId, match.accountId, match.opportunityId],
  );
  if (!rows.length) return 0;
  const from = [...new Set(rows.map((r) => r.old_lead))];
  await rebuildLeadViews(client, chatTimeZone(settings), [...from, match.leadId]);
  await recordAuditEvent(client, {
    action: 'WA_CHAT_MOVED', entityType: 'LEAD', entityId: match.leadId, actorId: actor.id,
    summary: `WhatsApp chat on number ${last4(staffNumber.number_normalized)} moved to this lead ("Fetch WhatsApp chat")`,
    detail: { from_lead_ids: from, messages: rows.length, staff_number_id: staffNumber.id, session_id: sessionId },
  });
  return rows.length;
}

/**
 * "Fetch WhatsApp chat" pressed on a lead: the person's own chats with its
 * numbers, on the staff numbers their extension is signed in on, move there now
 * (what is already in TaskFlow is not sent again, so this cannot wait).
 */
export async function moveChatsToLead(user, leadId, numbers, staffNumberIds) {
  const settings = await salesSettings();
  let moved = 0;
  for (const numberId of [...new Set(staffNumberIds)]) {
    const staffNumber = await getStaffNumber(null, numberId);
    if (!staffNumber) continue;
    for (const number of numbers) {
      const match = await matchChatParty(null, number, user, { preferLeadId: leadId });
      if (match?.leadId !== leadId) continue;
      moved += await withTransaction((client) => moveChatTo(client, { staffNumber, number, match, actor: user, settings }));
    }
  }
  return moved;
}

// per sign-in, the messages taken in the last minute (in memory: one server process)
const recent = new Map();
function rateOk(sessionId, n, now = Date.now()) {
  const list = (recent.get(sessionId) || []).filter((x) => now - x.at < 60000);
  const used = list.reduce((a, x) => a + x.n, 0);
  if (used + n > MESSAGES_PER_MINUTE) { recent.set(sessionId, list); return false; }
  list.push({ at: now, n });
  recent.set(sessionId, list);
  return true;
}
export const resetExtensionRate = () => recent.clear();

function mismatch(message = 'These messages are not all from the chat TaskFlow allowed. Nothing was saved.') {
  return refusal('CHAT_MISMATCH', message, 409);
}

/**
 * Stores one batch from the open chat. The grant, the body's number, each
 * item's own number and each message id must all name the same chat, or the
 * whole batch is refused. `settled` is returned only after the commit.
 */
export async function ingest(ctx, { number: rawNumber, grant, items }) {
  const number = chatNumber(rawNumber);
  if (!number) throw badRequest('The chat number is not a phone number');
  const granted = readGrant(grant, ctx.session.id);
  if (!granted) throw refusal('GRANT_INVALID', 'Ask TaskFlow about this chat again (the permission for it expired or belongs to another chat).', 409);
  if (granted !== number) throw mismatch();
  if (!Array.isArray(items) || !items.length) throw badRequest('No messages were sent');
  if (items.length > BATCH_MAX) throw badRequest(`At most ${BATCH_MAX} messages at a time`);

  // every item must be from this chat; one stray message refuses the whole batch
  const seen = new Set();
  const accepted = [];
  const rejected = [];
  for (const it of items) {
    const id = String(it?.providerId || '');
    const m = DATA_ID.exec(id);
    const w = m ? null : WEB_ID.exec(id);
    if (!m && !w) throw mismatch('A message id is not one TaskFlow can read. Nothing was saved.');
    const itemNumber = chatNumber(it.chatNumber);
    if (itemNumber !== number || normalizePhone(m ? m[2] : w[1]) !== number) throw mismatch();
    let direction;
    if (m) {
      direction = m[1] === 'true' ? 'OUTBOUND' : 'INBOUND';
      if (it.direction && it.direction !== direction) throw mismatch('A message\'s direction does not match its id. Nothing was saved.');
    } else {
      // a web: id carries no side, so the item must say it
      if (it.direction !== 'INBOUND' && it.direction !== 'OUTBOUND') throw mismatch('A message has no direction. Nothing was saved.');
      direction = it.direction;
    }
    if (seen.has(id)) { rejected.push({ id, reason: 'REPEATED_IN_BATCH' }); continue; }
    seen.add(id);
    const at = new Date(it.sentAt);
    if (Number.isNaN(at.getTime())) { rejected.push({ id, reason: 'BAD_TIME' }); continue; }
    if (at.getTime() > Date.now() + 86400000) { rejected.push({ id, reason: 'FUTURE' }); continue; }
    const kind = MESSAGE_KINDS.includes(it.kind) ? it.kind : 'OTHER';
    const body = it.deleted ? null : (typeof it.body === 'string' ? it.body.slice(0, 65536) : null);
    accepted.push({
      direction, kind, body, fileName: typeof it.fileName === 'string' ? it.fileName.slice(0, 200) : null,
      sentAt: at, providerId: id, live: it.live === true && Math.abs(Date.now() - at.getTime()) <= 5 * 60000,
      deleted: it.deleted === true, edited: it.edited === true, otherName: null,
    });
  }
  if (!rateOk(ctx.session.id, items.length)) throw refusal('RATE', `At most ${MESSAGES_PER_MINUTE} messages a minute. The extension tries again shortly.`, 429);

  // the chat may have stopped being a lead's, or been put on a do-not-sync list, since /check
  const dns = await chatDnsFor(null, number);
  if (dns.company || dns.persons.has(ctx.user.id)) {
    return { counts: { messages: items.length, new: 0, already: 0, blocked: accepted.length }, settled: [...seen], rejected, stop: 'DO_NOT_SYNC' };
  }
  const pinned = pinnedLead(ctx, number);
  const match = await matchChatParty(null, number, ctx.user, { preferLeadId: pinned, staffNumberId: ctx.number.id });
  if (!match) throw refusal('NOT_A_LEAD', 'This chat is no longer with a lead or customer you can see. Nothing was saved.', 409);

  const result = await withTransaction(async (client) => {
    // "Fetch WhatsApp chat" pressed on this lead: this staff number's chat with the number moves here first
    if (pinned && match.leadId === pinned) await moveChatTo(client, { staffNumber: ctx.number, number, match, actor: ctx.user, settings: ctx.settings, sessionId: ctx.session.id });
    const r = accepted.length
      ? await storeChat(client, { number: ctx.number, settings: ctx.settings, otherNumber: number, match, route: 'EXTENSION', items: accepted, viewer: ctx.user })
      : { counts: { added: 0, already: 0, removed_before: 0, blocked: 0, too_old: 0 } };
    if (r.counts.added) {
      await recordAuditEvent(client, {
        action: 'WA_EXTENSION_SYNCED', entityType: match.leadId ? 'LEAD' : 'ACCOUNT', entityId: match.leadId || match.accountId, actorId: ctx.user.id,
        summary: `WhatsApp Web extension: ${r.counts.added} new message${r.counts.added === 1 ? '' : 's'} from number ${last4(ctx.number.number_normalized)}`,
        detail: { session_id: ctx.session.id, counts: r.counts },
      });
    }
    return r;
  });
  // only now, after the commit: every id here is finished with, whatever became of it
  return {
    counts: {
      messages: items.length, new: result.counts.added, already: result.counts.already, removed_before: result.counts.removed_before,
      blocked: result.counts.blocked, too_old: result.counts.too_old, rejected: rejected.length,
    },
    settled: [...seen],
    rejected,
  };
}

// ---------------------------------------------------------------- sign-ins, for people

const presentSession = (s) => ({
  id: s.id, user: { id: s.user_id, name: s.full_name }, number: { id: s.staff_number_id, label: s.label, last4: last4(s.number_normalized) },
  browser_label: s.browser_label, extension_version: s.extension_version, started_at: s.started_at, last_used_at: s.last_used_at, expires_at: s.expires_at,
});

export async function listExtensionSessions({ userId = null } = {}) {
  const { rows } = await query(
    `SELECT s.*, u.full_name, n.label, n.number_normalized FROM crm_wa_ext_sessions s
       JOIN users u ON u.id = s.user_id JOIN crm_wa_staff_numbers n ON n.id = s.staff_number_id
      WHERE s.ended_at IS NULL AND s.expires_at > now() AND ($1::int IS NULL OR s.user_id = $1)
      ORDER BY s.last_used_at DESC LIMIT 500`, [userId],
  );
  return rows.map(presentSession);
}

/** Ends one sign-in: the person's own, or anyone's for people with crm.settings. */
export async function endExtensionSession(actor, id) {
  const { rows } = await query('SELECT * FROM crm_wa_ext_sessions WHERE id = $1 AND ended_at IS NULL', [id]);
  const s = rows[0];
  if (!s || (s.user_id !== actor.id && !hasPermission(actor, 'crm.settings'))) throw notFound('Sign-in not found');
  await query(`UPDATE crm_wa_ext_sessions SET ended_at = now(), end_reason = $2, ended_by = $3 WHERE id = $1 AND ended_at IS NULL`,
    [id, s.user_id === actor.id ? 'SIGNED_OUT' : 'ENDED_BY_ADMIN', actor.id]);
  await recordAuditEvent(null, {
    action: 'WA_EXTENSION_ENDED', entityType: 'WA_STAFF_NUMBER', entityId: s.staff_number_id, actorId: actor.id,
    summary: 'WhatsApp Web extension sign-in ended', detail: { session_id: id },
  });
  return { ended: true };
}

export { endExtSessions };
