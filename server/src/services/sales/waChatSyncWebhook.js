/**
 * Part C of WhatsApp chat sync (docs/WHATSAPP_CHAT_SYNC.md): deliveries for
 * staff numbers connected through the official route (the WhatsApp Business
 * app and the Business Platform on one number). Built to Meta's webhook
 * reference; not tried with a real number.
 *
 * Routing, from the first staff number on (until then the webhook runs
 * exactly as before and never looks at `metadata`):
 *   1. `metadata.phone_number_id` is a staff number's, in any state: here.
 *      Stored only while chat sync and the number are on.
 *   2. it is WHATSAPP_PHONE_NUMBER_ID, or there is no `metadata`: the company
 *      path, unchanged.
 *   3. any other id: ignored and counted. Nothing becomes a lead or a
 *      company-number message.
 * `account_update` carries no `metadata`; it goes by the account id.
 * `smb_app_state_sync` (the phone's contacts) is never stored.
 *
 * Match first, then record: an unmatched message writes nothing that names
 * it, only one more in the day's count. TaskFlow sends nothing through a
 * staff number; the one call to Meta is the history request.
 */
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { query, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { hasPermission } from '../../lib/permissions.js';
import { notify } from '../activity.js';
import { recordAuditEvent } from '../audit.js';
import { localDate, normalizePhone, salesSettings } from './core.js';
import {
  bumpCount, chatDnsFor, chatHolders, chatSyncSettings, chatTimeZone, chatUserRow, getStaffNumber, holderOn, last4,
  matchChatParty, numberStores, storeChat, textHash,
} from './waChatSync.js';

export const PROVIDER = 'whatsapp-staff';
const LIVE_MS = 24 * 3600000;
const HISTORY_DECLINED = 2593109;

// ---------------------------------------------------------------- events (kept here: comms.js imports this file)

async function newEventKeys(client, keys, kind) {
  if (!keys.length) return new Set();
  const { rows } = await client.query(
    `INSERT INTO crm_integration_events (provider, event_key, kind, status, processed_at)
     SELECT $1, k, $3, 'PROCESSED', now() FROM unnest($2::text[]) AS k
     ON CONFLICT (provider, event_key) DO NOTHING RETURNING event_key`,
    [PROVIDER, keys.map((k) => String(k).slice(0, 300)), kind],
  );
  return new Set(rows.map((r) => r.event_key));
}

// ---------------------------------------------------------------- routing

/**
 * Null while no staff number has ever been added: the webhook then runs
 * exactly as before. Otherwise the routing table.
 */
export async function staffRouting(runner = { query }) {
  const { rows } = await runner.query(
    'SELECT id, phone_number_id, waba_id, state FROM crm_wa_staff_numbers ORDER BY (state = \'REMOVED\'), id',
  );
  if (!rows.length) return null;
  const byPnid = new Map();
  for (const r of rows) if (r.phone_number_id && !byPnid.has(r.phone_number_id)) byPnid.set(r.phone_number_id, r.id);
  return { byPnid, wabas: rows.filter((r) => r.waba_id), company: String(config.sales.whatsapp.phoneNumberId || '').trim() };
}

/**
 * The entries of a delivery. A declined history import comes with no
 * `entry` wrapper; it is read as a history change once staff numbers exist.
 */
export function deliveryEntries(body, routing) {
  if (Array.isArray(body?.entry)) return body.entry;
  if (routing && body?.metadata && Array.isArray(body?.history)) return [{ id: null, changes: [{ field: 'history', value: body }] }];
  return [];
}

/**
 * Takes a change for chat sync, or leaves it to the company path. True when
 * it was taken (stored, ignored or counted here).
 */
export async function takeStaffChange(routing, entry, change, results) {
  const field = change?.field;
  const value = change?.value || {};
  if (field === 'smb_app_state_sync') { bump(results, 'ignored'); return true; }
  if (field === 'account_update') {
    const waba = String(value.waba_info?.waba_id || entry?.id || '');
    const numbers = routing.wabas.filter((w) => w.waba_id === waba);
    if (!numbers.length) return false;
    await applyAccountUpdate(numbers.map((n) => n.id), entry, value);
    bump(results, 'chat_sync');
    return true;
  }
  const pnid = value.metadata?.phone_number_id ? String(value.metadata.phone_number_id) : null;
  if (!value.metadata || !pnid) return false;
  const staffId = routing.byPnid.get(pnid);
  if (staffId) {
    await applyStaffChange(staffId, field, value);
    bump(results, 'chat_sync');
    return true;
  }
  if (routing.company && pnid === routing.company) return false;
  await countUnknownNumber(pnid, value.metadata.display_phone_number);
  bump(results, 'ignored');
  return true;
}

const bump = (results, key) => { results[key] = (results[key] || 0) + 1; };

async function countUnknownNumber(pnid, display) {
  await query(
    `INSERT INTO crm_wa_unknown_numbers (phone_number_id, display_number, deliveries) VALUES ($1, $2, 1)
     ON CONFLICT (phone_number_id) DO UPDATE SET deliveries = crm_wa_unknown_numbers.deliveries + 1, last_at = now(),
       display_number = COALESCE(EXCLUDED.display_number, crm_wa_unknown_numbers.display_number)`,
    [String(pnid).slice(0, 40), display ? String(display).replace(/[^\d+]/g, '').slice(0, 20) : null],
  );
  const tz = chatTimeZone(await salesSettings());
  await bumpCount(null, { day: localDate(new Date(), tz), numberId: 0, kind: 'UNKNOWN_NUMBER' });
}

// ---------------------------------------------------------------- reading Meta's messages

const MEDIA = { image: 'IMAGE', video: 'VIDEO', document: 'DOCUMENT', audio: 'AUDIO', voice: 'AUDIO', sticker: 'STICKER' };
// never stored: reactions, calls, system notices, and anything that is not a message
const SKIP = new Set(['reaction', 'system', 'call', 'calls', 'ephemeral', 'request_welcome', 'errors']);

/** What is kept of one message: words for text and captions; the kind and file name for media; the kind only for a card or a place. */
export function readContent(m) {
  const type = String(m?.type || '').toLowerCase();
  if (SKIP.has(type)) return null;
  if (type === 'text') return { kind: 'TEXT', body: m.text?.body ?? null };
  if (MEDIA[type]) {
    const part = m[type] || {};
    return { kind: MEDIA[type], body: part.caption ?? null, fileName: type === 'document' ? (part.filename ?? null) : null };
  }
  if (type === 'media_placeholder') return { kind: 'MEDIA', body: null };
  if (type === 'location') return { kind: 'LOCATION', body: null };
  if (type === 'contacts') return { kind: 'CONTACT', body: null };
  if (type === 'button') return { kind: 'TEXT', body: m.button?.text ?? null };
  if (type === 'interactive') return { kind: 'TEXT', body: m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? null };
  return { kind: 'OTHER', body: null };
}

const at = (ts) => {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date();
};

function contactFor(contacts, { number, userId }) {
  const list = Array.isArray(contacts) ? contacts : [];
  return list.find((c) => (number && c.wa_id === number) || (userId && c.user_id === userId)) || (list.length === 1 ? list[0] : null);
}

/** Who a message is with, as Meta gives it: a number when there is one, and the business-scoped user id. */
function partyOf(m, direction, contacts) {
  const number = direction === 'INBOUND' ? (m.from || null) : (m.to || null);
  let userId = direction === 'INBOUND' ? (m.from_user_id || null) : (m.to_user_id || null);
  const c = contactFor(contacts, { number, userId });
  userId = userId || c?.user_id || null;
  return { number: number || c?.wa_id || null, userId, name: c?.profile?.name || null };
}

async function pairedNumber(runner, userId) {
  if (!userId) return null;
  const { rows } = await runner.query('SELECT number_normalized FROM crm_wa_user_pairs WHERE from_user_id = $1', [String(userId)]);
  return rows[0]?.number_normalized || null;
}

/** For the company path: the number remembered for a WhatsApp user id with no number. */
export const numberForUserId = (runner, userId) => pairedNumber(runner || { query }, userId);

// ---------------------------------------------------------------- a staff number's change

async function applyStaffChange(staffId, field, value) {
  const number = await getStaffNumber(null, staffId);
  if (!number) return;
  const settings = await salesSettings();
  const tz = chatTimeZone(settings);
  const today = localDate(new Date(), tz);
  if (field === 'history' && number.state !== 'REMOVED') await historyState(number, value);
  if (!['messages', 'smb_message_echoes', 'history'].includes(field)) return;
  // paused, disconnected, removed, waiting for the person, or chat sync off: nothing stored, nothing counted
  if (!(await numberStores(null, number, settings))) return;
  // only when the business number in the delivery is this staff number
  if (normalizePhone(value.metadata?.display_phone_number) !== number.number_normalized) {
    await bumpCount(null, { day: today, numberId: number.id, kind: 'DISPLAY_MISMATCH' });
    return;
  }

  const contacts = value.contacts || [];
  const groups = [];
  const changes = [];
  const addItem = (m, direction, route, party) => {
    const type = String(m?.type || '').toLowerCase();
    if (type === 'edit' || type === 'revoke') { changes.push({ m, party }); return; }
    const content = readContent(m);
    if (!content || !m?.id) return;
    const sentAt = at(m.timestamp);
    groups.push({
      party, route,
      item: {
        direction, kind: content.kind, body: content.body, fileName: content.fileName || null, sentAt, providerId: String(m.id),
        fromUserId: party.userId, otherName: party.name, live: route === 'WEBHOOK' && Math.abs(Date.now() - sentAt.getTime()) <= LIVE_MS,
      },
    });
  };
  if (field === 'messages') for (const m of value.messages || []) addItem(m, 'INBOUND', 'WEBHOOK', partyOf(m, 'INBOUND', contacts));
  if (field === 'smb_message_echoes') for (const m of value.message_echoes || []) addItem(m, 'OUTBOUND', 'WEBHOOK', partyOf(m, 'OUTBOUND', contacts));
  if (field === 'history') {
    const business = number.number_normalized;
    for (const h of value.history || []) {
      for (const thread of h.threads || []) {
        const ctx = thread.context || {};
        const party = { number: thread.id || ctx.wa_id || null, userId: ctx.user_id || null, name: null };
        for (const m of thread.messages || []) {
          const direction = normalizePhone(m.from) === business ? 'OUTBOUND' : 'INBOUND';
          addItem(m, direction, 'HISTORY', party);
        }
      }
    }
    // the media that followed a placeholder: its kind and caption fill the stored message in
    await fillMedia(number, value.messages || []);
  }
  for (const batch of byParty(groups)) await storeParty(number, settings, batch);
  for (const c of changes) await applyChange(number, settings, c);
}

/** One delivery's messages, grouped by the other party, so a history delivery is matched and inserted in batches. */
function byParty(groups) {
  const map = new Map();
  for (const g of groups) {
    const key = `${g.route}|${g.party.number || ''}|${g.party.userId || ''}`;
    if (!map.has(key)) map.set(key, { party: g.party, route: g.route, items: [] });
    map.get(key).items.push(g.item);
  }
  return [...map.values()];
}

/** The holder on a day, else the current holder, as the person whose view decides what matches. */
async function viewerFor(number, holders, day) {
  const id = holderOn(holders, day) || number.holder_user_id;
  return id ? chatUserRow({ query }, id) : null;
}

async function resolveParty(party) {
  const fromMessage = normalizePhone(party.number);
  if (fromMessage) return { otherNumber: fromMessage, viaPair: false };
  const paired = await pairedNumber({ query }, party.userId);
  return { otherNumber: paired, viaPair: Boolean(paired) };
}

async function storeParty(number, settings, { party, route, items }) {
  const tz = chatTimeZone(settings);
  const holders = await chatHolders(null, number.id);
  const firstDay = localDate(items[0].sentAt, tz);
  const viewer = await viewerFor(number, holders, firstDay);
  const { otherNumber, viaPair } = await resolveParty(party);
  if (!otherNumber) {
    // no number and no remembered pair: offered to the salesperson to link; never the words
    if (party.userId && route === 'WEBHOOK') await offerToLink(number, party, items, viewer);
    else await countDays(number, items, tz, 'NOT_MATCHED');
    return;
  }
  const match = viewer ? await matchChatParty(null, otherNumber, viewer, { staffNumberId: number.id }) : null;
  if (!match) { await countDays(number, items, tz, 'NOT_MATCHED'); return; }
  const dns = await chatDnsFor(null, otherNumber);
  if (dns.company || (viewer && dns.persons.has(viewer.id))) { await countDays(number, items, tz, 'DO_NOT_SYNC'); return; }
  await withTransaction(async (client) => {
    const keyOf = (it) => `${route === 'HISTORY' ? 'history' : it.direction === 'OUTBOUND' ? 'echo' : 'message'}:${number.id}:${it.providerId}`;
    const fresh = await newEventKeys(client, items.map(keyOf), route === 'HISTORY' ? 'history' : 'message');
    const todo = items.filter((it) => fresh.has(keyOf(it).slice(0, 300)));
    if (!todo.length) return;
    await storeChat(client, { number, settings, otherNumber, match, route, items: todo, viewer });
    await applyPending(client, number, todo.map((it) => it.providerId));
    // a matched message with both a number and a user id: remember the pair, for every staff number and the company number
    if (!viaPair && party.userId) {
      await client.query(
        `INSERT INTO crm_wa_user_pairs (from_user_id, number_normalized, source) VALUES ($1, $2, 'MESSAGE')
         ON CONFLICT (from_user_id) DO UPDATE SET number_normalized = EXCLUDED.number_normalized
           WHERE crm_wa_user_pairs.source = 'MESSAGE'`,
        [String(party.userId).slice(0, 120), otherNumber],
      );
    }
  });
}

async function countDays(number, items, tz, kind) {
  const days = new Map();
  for (const it of items) { const d = localDate(it.sentAt, tz); days.set(d, (days.get(d) || 0) + 1); }
  for (const [day, n] of days) await bumpCount(null, { day, numberId: number.id, kind, n });
}

/** A chat with no number: the staff number, the user id, the display name and the latest time. Never words. */
async function offerToLink(number, party, items, viewer) {
  const tz = chatTimeZone(await salesSettings());
  const latest = new Date(Math.max(...items.map((it) => it.sentAt.getTime())));
  const { rows } = await query('SELECT id, state FROM crm_wa_chat_links WHERE staff_number_id = $1 AND from_user_id = $2', [number.id, String(party.userId)]);
  const link = rows[0];
  if (link && link.state !== 'OPEN') { await countDays(number, items, tz, link.state === 'NOT_A_LEAD' ? 'NOT_A_LEAD' : 'NOT_MATCHED'); return; }
  if (link) {
    await query(
      `UPDATE crm_wa_chat_links SET display_name = COALESCE($2, display_name), last_at = GREATEST(COALESCE(last_at, $3), $3),
              user_id = COALESCE($4, user_id), updated_at = now() WHERE id = $1`,
      [link.id, party.name ? String(party.name).slice(0, 120) : null, latest, viewer?.id ?? null],
    );
  } else {
    await query(
      `INSERT INTO crm_wa_chat_links (staff_number_id, from_user_id, user_id, display_name, last_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (staff_number_id, from_user_id) DO NOTHING`,
      [number.id, String(party.userId).slice(0, 120), viewer?.id ?? null, party.name ? String(party.name).slice(0, 120) : null, latest],
    );
    if (viewer) {
      await notify({ query }, {
        userId: viewer.id, type: 'crm_whatsapp', title: 'A WhatsApp chat needs a lead',
        body: 'Someone with no phone number on WhatsApp wrote to your work number. Link the chat on My WhatsApp, or mark it not a lead.',
      });
    }
  }
  await countDays(number, items, tz, 'TO_LINK');
}

// ---------------------------------------------------------------- edits and deletions

/** An edit's new words, as the edited message carries them. */
const editedWords = (m) => {
  const inner = m?.edit?.message || {};
  const type = String(inner.type || 'text').toLowerCase();
  return type === 'text' ? (inner.text?.body ?? null) : (inner[type]?.caption ?? null);
};

async function applyChange(number, settings, { m, party }) {
  const type = String(m.type).toLowerCase();
  const original = type === 'edit' ? m.edit?.original_message_id : m.revoke?.original_message_id;
  if (!original || !m.id) return;
  const change = type === 'edit' ? 'EDIT' : 'DELETE';
  const changedAt = at(m.timestamp);
  const body = change === 'EDIT' ? editedWords(m) : null;
  const tz = chatTimeZone(settings);
  const { rows } = await query('SELECT id FROM crm_wa_chat_messages WHERE staff_number_id = $1 AND provider_message_id = $2', [number.id, String(original)]);
  if (!rows[0]) {
    // before its message: kept by the original id, only for a chat that matches
    const holders = await chatHolders(null, number.id);
    const viewer = await viewerFor(number, holders, localDate(changedAt, tz));
    const { otherNumber } = await resolveParty(party);
    const match = otherNumber && viewer ? await matchChatParty(null, otherNumber, viewer, { staffNumberId: number.id }) : null;
    const dns = otherNumber ? await chatDnsFor(null, otherNumber) : null;
    if (!match || dns.company || (viewer && dns.persons.has(viewer.id))) {
      await bumpCount(null, { day: localDate(changedAt, tz), numberId: number.id, kind: 'NOT_MATCHED' });
      return;
    }
    await withTransaction(async (client) => {
      const fresh = await newEventKeys(client, [`${change.toLowerCase()}:${number.id}:${m.id}`], change.toLowerCase());
      if (!fresh.size) return;
      await client.query(
        `INSERT INTO crm_wa_chat_pending (staff_number_id, provider_message_id, change, body, changed_at) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (staff_number_id, provider_message_id, change)
         DO UPDATE SET body = EXCLUDED.body, changed_at = EXCLUDED.changed_at WHERE EXCLUDED.changed_at > crm_wa_chat_pending.changed_at`,
        [number.id, String(original), change, body == null ? null : String(body).slice(0, 65536), changedAt],
      );
    });
    return;
  }
  await withTransaction(async (client) => {
    const fresh = await newEventKeys(client, [`${change.toLowerCase()}:${number.id}:${m.id}`], change.toLowerCase());
    if (!fresh.size) return;
    await changeMessage(client, rows[0].id, change, body, changedAt);
  });
}

/**
 * An edit shows the latest words, marked edited; an older edit never replaces
 * a newer one, and the repeat key is made again from the new words. A
 * message deleted for everyone loses its words and shows as deleted. A
 * removed message stays removed.
 */
async function changeMessage(client, messageId, change, body, changedAt) {
  const { rows } = await client.query('SELECT * FROM crm_wa_chat_messages WHERE id = $1 FOR UPDATE', [messageId]);
  const msg = rows[0];
  if (!msg || msg.removed_at || msg.deleted_at) return;
  if (change === 'DELETE') {
    await client.query('UPDATE crm_wa_chat_messages SET body = NULL, file_name = NULL, deleted_at = $2 WHERE id = $1', [messageId, changedAt]);
    return;
  }
  if (msg.edited_at && new Date(msg.edited_at) >= changedAt) return;
  const words = body == null ? null : String(body).slice(0, 65536);
  const hash = textHash(msg.kind, words);
  const { rows: places } = await client.query(
    `SELECT COALESCE(MAX(place) + 1, 0)::int AS place FROM crm_wa_chat_messages
      WHERE staff_number_id = $1 AND other_number = $2 AND direction = $3 AND minute_at = $4 AND text_hash = $5 AND id <> $6`,
    [msg.staff_number_id, msg.other_number, msg.direction, msg.minute_at, hash, messageId],
  );
  await client.query(
    'UPDATE crm_wa_chat_messages SET body = $2, edited_at = $3, text_hash = $4, place = $5 WHERE id = $1',
    [messageId, words, changedAt, hash, hash === msg.text_hash ? msg.place : places[0].place],
  );
}

/** Edits and deletions that arrived before their message, applied once it is stored. */
async function applyPending(client, number, providerIds) {
  if (!providerIds.length) return;
  const { rows } = await client.query(
    `SELECT p.*, m.id AS message_id FROM crm_wa_chat_pending p
       JOIN crm_wa_chat_messages m ON m.staff_number_id = p.staff_number_id AND m.provider_message_id = p.provider_message_id
      WHERE p.staff_number_id = $1 AND p.provider_message_id = ANY($2::text[]) ORDER BY p.change = 'DELETE', p.changed_at`,
    [number.id, providerIds],
  );
  for (const p of rows) await changeMessage(client, p.message_id, p.change, p.body, new Date(p.changed_at));
  if (rows.length) await client.query('DELETE FROM crm_wa_chat_pending WHERE id = ANY($1::int[])', [rows.map((p) => p.id)]);
}

/** The media that followed a history placeholder: the kind, the file name and the caption, unless the message was removed. */
async function fillMedia(number, messages) {
  for (const m of messages) {
    const content = readContent(m);
    if (!content || !m?.id || content.kind === 'TEXT' || content.kind === 'OTHER') continue;
    await query(
      `UPDATE crm_wa_chat_messages SET kind = CASE WHEN kind = 'MEDIA' THEN $3 ELSE kind END,
              body = COALESCE(body, $4), file_name = COALESCE(file_name, $5)
        WHERE staff_number_id = $1 AND provider_message_id = $2 AND removed_at IS NULL AND deleted_at IS NULL`,
      [number.id, String(m.id), content.kind, content.body ? String(content.body).slice(0, 65536) : null, content.fileName || null],
    );
  }
}

// ---------------------------------------------------------------- history

/** Progress and refusals of the one history import. Never a message. */
async function historyState(number, value) {
  for (const h of value.history || []) {
    const err = (h.errors || [])[0];
    if (err) {
      const declined = Number(err.code) === HISTORY_DECLINED;
      await query(
        'UPDATE crm_wa_staff_numbers SET history_state = $2, history_error = $3, updated_at = now() WHERE id = $1',
        [number.id, declined ? 'DECLINED' : 'FAILED', declined ? 'Declined on the phone' : String(err.title || err.message || 'History import failed').slice(0, 300)],
      );
      continue;
    }
    const progress = Number(h.metadata?.progress);
    if (Number.isFinite(progress)) {
      await query(
        `UPDATE crm_wa_staff_numbers SET history_progress = GREATEST(COALESCE(history_progress, 0), $2),
                history_state = CASE WHEN history_state IN ('DECLINED', 'FAILED', 'DONE') THEN history_state
                                     WHEN GREATEST(COALESCE(history_progress, 0), $2) >= 100 THEN 'DONE' ELSE 'RECEIVING' END,
                updated_at = now() WHERE id = $1`,
        [number.id, Math.max(0, Math.min(100, Math.round(progress)))],
      );
    }
  }
}

/**
 * "Import history": once, within 24 hours of the connection time the
 * administrator entered, only where TaskFlow holds the number's token. The
 * token is read from the environment and never returned.
 */
export async function requestHistory(actor, id, { fetchImpl = fetch } = {}) {
  const settings = await salesSettings();
  const number = await getStaffNumber(null, id);
  if (!number || number.state === 'REMOVED') throw notFound('Number not found');
  if (!number.phone_number_id) throw conflict('This number has no official ids', { code: 'NO_IDS' });
  if (number.history_by_partner) throw conflict('The partner starts the history import for this number', { code: 'PARTNER_HISTORY' });
  if (number.history_state !== 'NOT_ASKED') throw conflict('History was already asked for. Meta allows it once per connection', { code: 'HISTORY_ASKED' });
  if (!(await numberStores(null, number, settings))) throw conflict('Switch the number on first: the person reads the policy and switches it on in My WhatsApp', { code: 'NUMBER_NOT_ON' });
  if (!number.connected_at || Date.now() - new Date(number.connected_at).getTime() > LIVE_MS) {
    throw conflict('More than 24 hours have passed since the number was connected, so Meta no longer sends its history', { code: 'HISTORY_TOO_LATE' });
  }
  const token = number.token_env ? String(process.env[number.token_env] || '') : '';
  if (!token) throw conflict(`Set ${number.token_env || 'the number\'s token'} on the server first`, { code: 'NO_TOKEN' });
  const url = `https://graph.facebook.com/${config.sales.whatsapp.graphVersion}/${encodeURIComponent(number.phone_number_id)}/smb_app_data`;
  let ok = false;
  let error = null;
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', sync_type: 'history' }),
    });
    const data = await res.json().catch(() => ({}));
    ok = res.ok;
    if (!ok) error = String(data?.error?.message || `Meta answered ${res.status}`).slice(0, 300);
  } catch (err) {
    error = `Meta could not be reached: ${String(err.message || err).slice(0, 200)}`;
  }
  await query(
    'UPDATE crm_wa_staff_numbers SET history_state = $2, history_asked_at = now(), history_error = $3, updated_at = now() WHERE id = $1',
    [id, ok ? 'ASKED' : 'FAILED', error],
  );
  await recordAuditEvent(null, {
    action: 'WA_HISTORY_REQUESTED', entityType: 'WA_STAFF_NUMBER', entityId: id, actorId: actor.id,
    summary: `History import asked for WhatsApp number ${last4(number.number_normalized)}${ok ? '' : ': it failed'}`,
  });
  if (!ok) throw conflict(error, { code: 'HISTORY_FAILED' });
  return { asked: true };
}

// ---------------------------------------------------------------- disconnected and reconnected

const DISCONNECTS = new Set(['PARTNER_REMOVED', 'ACCOUNT_OFFBOARDED']);
const CONNECTS = new Set(['PARTNER_ADDED', 'ACCOUNT_RECONNECTED']);

async function applyAccountUpdate(numberIds, entry, value) {
  const event = String(value.event || '').toUpperCase();
  if (!DISCONNECTS.has(event) && !CONNECTS.has(event)) return;
  const next = DISCONNECTS.has(event) ? 'DISCONNECTED' : 'CONNECTED';
  const reason = next === 'DISCONNECTED' ? String(value.disconnection_info?.reason || event).slice(0, 120) : null;
  for (const id of numberIds) {
    const number = await getStaffNumber(null, id);
    if (!number || number.meta_state === next) continue;
    await withTransaction(async (client) => {
      await client.query('UPDATE crm_wa_staff_numbers SET meta_state = $2, meta_state_reason = $3, meta_state_at = now(), updated_at = now() WHERE id = $1', [id, next, reason]);
      await recordAuditEvent(client, {
        action: 'WA_NUMBER_META_STATE', entityType: 'WA_STAFF_NUMBER', entityId: id, actorId: null,
        summary: `WhatsApp number ${last4(number.number_normalized)} ${next === 'DISCONNECTED' ? `disconnected at Meta (${reason})` : 'reconnected at Meta'}`,
        detail: { event, reason, entry_time: entry?.time ?? null },
      });
      if (number.state === 'REMOVED') return;
      const { rows } = await client.query('SELECT id, role, extra_permissions, revoked_permissions FROM users WHERE is_active = TRUE');
      const people = rows.filter((u) => hasPermission(u, 'crm.settings')).map((u) => u.id);
      if (number.holder_user_id) people.push(number.holder_user_id);
      const title = next === 'DISCONNECTED' ? `WhatsApp number ${number.label || last4(number.number_normalized)} was disconnected` : `WhatsApp number ${number.label || last4(number.number_normalized)} was reconnected`;
      const body = next === 'DISCONNECTED' ? `Meta gave the reason: ${reason}. Nothing from it arrives until it is connected again.` : null;
      for (const userId of [...new Set(people)]) await notify(client, { userId, type: 'crm_whatsapp', title, body });
    });
  }
}

// ---------------------------------------------------------------- chats to link

async function myLink(user, id) {
  const { rows } = await query('SELECT * FROM crm_wa_chat_links WHERE id = $1 AND user_id = $2', [id, user.id]);
  if (!rows[0]) throw notFound('Chat not found');
  return rows[0];
}

/**
 * Ties a chat with no number to a lead or contact the salesperson may see.
 * The user id is then remembered with that number, and messages are stored
 * from linking on. `target` is already checked as visible by the route.
 */
export async function linkChat(user, id, { lead = null, contact = null, numberChoice = null }) {
  const link = await myLink(user, id);
  if (link.state !== 'OPEN') throw conflict('This chat is not waiting to be linked', { code: 'NOT_OPEN' });
  const phone = lead ? lead.phone_normalized : contact?.phone_normalized;
  const wa = lead ? lead.whatsapp_normalized : contact?.whatsapp_normalized;
  if (!phone && !wa) throw badRequest('This record has no phone number, so the chat cannot be tied to it. Add the number first');
  let numberN = phone || wa;
  if (phone && wa && phone !== wa) {
    if (!['phone', 'whatsapp'].includes(numberChoice)) throw badRequest('Say which of the two numbers the chat is with', { needs: { number_choice: true } });
    numberN = numberChoice === 'phone' ? phone : wa;
  }
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO crm_wa_user_pairs (from_user_id, number_normalized, source, created_by) VALUES ($1, $2, 'LINK', $3)
       ON CONFLICT (from_user_id) DO UPDATE SET number_normalized = EXCLUDED.number_normalized, source = 'LINK', created_by = EXCLUDED.created_by`,
      [link.from_user_id, numberN, user.id],
    );
    await client.query(
      `UPDATE crm_wa_chat_links SET state = 'LINKED', linked_lead_id = $2, linked_contact_id = $3, display_name = NULL, last_at = NULL, updated_at = now() WHERE id = $1`,
      [id, lead?.id ?? null, contact?.id ?? null],
    );
    await recordAuditEvent(client, {
      action: 'WA_CHAT_LINKED', entityType: lead ? 'LEAD' : 'CONTACT', entityId: lead?.id ?? contact.id, actorId: user.id,
      summary: `A WhatsApp chat with no phone number was linked to ${lead ? lead.ref : `contact ${contact.id}`}`,
    });
  });
  return { linked: true };
}

/** "Not a lead": the name and time go at once; later messages are counted and not offered again. */
export async function notALead(user, id) {
  const link = await myLink(user, id);
  if (link.state === 'LINKED') throw conflict('This chat is linked', { code: 'LINKED' });
  await query(`UPDATE crm_wa_chat_links SET state = 'NOT_A_LEAD', display_name = NULL, last_at = NULL, updated_at = now() WHERE id = $1`, [id]);
  return { not_a_lead: true };
}

export async function undoNotALead(user, id) {
  const link = await myLink(user, id);
  if (link.state !== 'NOT_A_LEAD') throw conflict('This chat is not marked "Not a lead"', { code: 'NOT_MARKED' });
  await query(`UPDATE crm_wa_chat_links SET state = 'OPEN', updated_at = now() WHERE id = $1`, [id]);
  return { open: true };
}

// ---------------------------------------------------------------- the partner address

/** The partner address's secret, compared in constant time. Empty: the address does not exist. */
export function partnerSecretMatches(given) {
  const secret = String(config.sales.whatsapp.chatSyncPartnerSecret || '');
  if (!secret) return false;
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b) && String(given || '').length === secret.length;
}

