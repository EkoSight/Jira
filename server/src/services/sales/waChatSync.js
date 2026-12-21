/**
 * WhatsApp chat sync (docs/WHATSAPP_CHAT_SYNC.md): the one-to-one chats a
 * salesperson has on a staff WhatsApp number with leads and customers,
 * copied onto the lead.
 *
 * The rules the code keeps, wherever a message comes from:
 *   - Nothing is stored unless chat sync is on, the staff number is on, and
 *     the person holding it has ticked the current staff WhatsApp policy.
 *   - A message is kept only when its other party is a lead or contact the
 *     salesperson may see, and is on no do-not-sync list. Everything else is
 *     a count for the day, never a name, number or words.
 *   - A message's own time orders it and decides who held the number; "day"
 *     is the company calendar's date.
 *   - The repeat key (staff number, other party, direction, minute, hash of
 *     the words, place among identical ones) makes every route safe to repeat.
 *     A removed message keeps its key, so it never comes back.
 *   - Synced chats never touch the company number's messages, its 24-hour
 *     window, opt-ins, opt-outs or automation. Only a live message moves the
 *     lead's clocks, forwards only.
 *   - Who may read the words is checked here, from permissions and
 *     departments, never from crmScope(), which answers "everything" for
 *     everybody while record-level access is off.
 */
import crypto from 'node:crypto';
import { query, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { hasPermission, isAdmin } from '../../lib/permissions.js';
import { notify } from '../activity.js';
import { recordAuditEvent } from '../audit.js';
import { crmScope, localDate, normalizePhone, salesSettings, scopeCondition } from './core.js';
import { fetchStatus } from './waChatSyncFetch.js';

// ---------------------------------------------------------------- settings

export const KEEP_SUGGESTED_MONTHS = 24;
export const NUMBER_STATES = ['WAITING', 'ON', 'PAUSED', 'DISCONNECTED', 'REMOVED'];
export const MESSAGE_KINDS = ['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO', 'STICKER', 'MEDIA', 'CONTACT', 'LOCATION', 'OTHER'];
const MEDIA_KINDS = ['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO', 'STICKER', 'MEDIA'];

/** The staff WhatsApp policy "Use the suggested text" offers: a draft, not legal advice. */
export const STAFF_POLICY_SUGGESTED = {
  en: [
    'WhatsApp chat sync copies the one-to-one WhatsApp chats on your work number with leads and customers into TaskFlow, onto the lead or customer they are with.',
    'How it is copied: you bring a chat in yourself with WhatsApp\'s "Export chat"; or, on a number connected through the WhatsApp Business Platform, chats arrive automatically. On a connected number every one-to-one chat goes to Meta and our partner, and TaskFlow keeps only chats with leads and customers.',
    'What is never kept: group chats, status updates, calls, your phone\'s contacts, and photos, videos, voice notes and documents (only their kind and file name). Chats with anyone who is not a lead or customer are not kept; TaskFlow counts them and nothing more. You can add any number to your own do-not-sync list.',
    'Which chats count as a lead\'s: while record-level access is off, every lead in TaskFlow. When a chat file names a person rather than a number, you confirm it is the same person; that and linking a chat with no number are the only times a person, not TaskFlow, decides.',
    'Who can read the words: you; the lead\'s owner; managers, for their departments; and people with full CRM access or the admin role. Others who can open the lead see only your name, the number, how many messages and when. Every time someone else opens your chats it is recorded.',
    'How long: chats are kept for {chat_keep_months} months, then removed.',
    'You can pause your number at any time on "My WhatsApp", and remove chats attributed to you. On a connected number, open WhatsApp Business on the phone at least every 13 days.',
  ].join('\n\n'),
  hi: [
    'WhatsApp चैट सिंक आपके कार्य नंबर पर लीड और ग्राहकों के साथ होने वाली एक-से-एक WhatsApp चैट को TaskFlow में, उसी लीड या ग्राहक के साथ, कॉपी करता है।',
    'कैसे कॉपी होती है: आप WhatsApp के "Export chat" से चैट खुद लाते हैं; या WhatsApp Business Platform से जुड़े नंबर पर चैट अपने-आप आती है। जुड़े नंबर पर हर एक-से-एक चैट Meta और हमारे पार्टनर तक जाती है, और TaskFlow केवल लीड और ग्राहकों की चैट रखता है।',
    'जो कभी नहीं रखा जाता: ग्रुप चैट, स्टेटस, कॉल, आपके फ़ोन के संपर्क, और फ़ोटो, वीडियो, वॉइस नोट व दस्तावेज़ (केवल उनका प्रकार और फ़ाइल का नाम)। जो लीड या ग्राहक नहीं हैं उनकी चैट नहीं रखी जाती; TaskFlow केवल गिनती रखता है। आप किसी भी नंबर को अपनी "सिंक न करें" सूची में जोड़ सकते हैं।',
    'कौन-सी चैट लीड की मानी जाती है: जब तक रिकॉर्ड-स्तर की पहुँच बंद है, TaskFlow की हर लीड। जब चैट फ़ाइल में नंबर की जगह नाम हो, तो आप पुष्टि करते हैं कि वह वही व्यक्ति है; यह और बिना नंबर वाली चैट जोड़ना ही ऐसे मौके हैं जब TaskFlow नहीं, कोई व्यक्ति तय करता है।',
    'शब्द कौन पढ़ सकता है: आप; लीड का मालिक; मैनेजर, अपने विभागों के लिए; और पूरी CRM पहुँच या एडमिन भूमिका वाले लोग। लीड खोल सकने वाले बाकी लोग केवल आपका नाम, नंबर, संदेशों की गिनती और समय देखते हैं। जब भी कोई और आपकी चैट खोलता है, यह दर्ज होता है।',
    'कितने समय तक: चैट {chat_keep_months} महीने तक रखी जाती हैं, फिर हटा दी जाती हैं।',
    'आप "My WhatsApp" पर कभी भी अपना नंबर रोक सकते हैं और अपने नाम की चैट हटा सकते हैं। जुड़े नंबर पर कम से कम हर 13 दिन में फ़ोन पर WhatsApp Business खोलें।',
  ].join('\n\n'),
};

/** The chat sync settings, with their defaults (crm.sales.whatsapp.chatSync). */
export function chatSyncSettings(settings = {}) {
  const c = settings.whatsapp?.chatSync || {};
  return {
    enabled: c.enabled === true,
    keepMonths: Number(c.keepMonths) > 0 ? Math.floor(Number(c.keepMonths)) : null,
    allowPersonal: c.allowPersonal === true,
    staffPolicy: { version: Number(c.staffPolicy?.version) || 1, en: String(c.staffPolicy?.en || ''), hi: String(c.staffPolicy?.hi || '') },
    waitingHours: Number(c.waitingHours) > 0 ? Number(c.waitingHours) : 24,
    // Part D: the read-only WhatsApp Web extension, off until an administrator allows it
    extensionAllowed: c.extensionAllowed === true,
    // 2.0: read every chat through WA-JS (TeleCRM-style), and make leads of new enquiries; both need the extension allowed
    extensionAllChats: c.extensionAllowed === true && c.extensionAllChats === true,
    extensionCreateLeads: c.extensionAllowed === true && c.extensionAllChats === true && c.extensionCreateLeads === true,
  };
}

export const chatTimeZone = (settings = {}) => settings.calendar?.timezone || 'Asia/Kolkata';

/** The published customer paragraph, if the notice was published with one. */
export function publishedWhatsappParagraph(settings = {}) {
  const pub = settings.calls?.privacyNoticePublished;
  return pub?.publishedAt && String(pub.whatsapp?.en || '').trim() ? pub.whatsapp : null;
}

/** What must be done before chat sync can be switched on. */
export function switchOnBlockers(settings = {}) {
  const c = chatSyncSettings(settings);
  const out = [];
  if (!c.staffPolicy.en.trim()) out.push('the staff WhatsApp policy, saved with English text');
  if (!publishedWhatsappParagraph(settings)) out.push('the WhatsApp paragraph for customers, saved and published with the privacy notice');
  if (!c.keepMonths) out.push('how long chats are kept');
  return out;
}

/** What the public privacy page needs: the paragraph shows only while chat sync is on. */
export function chatSyncNotice(settings = {}) {
  const c = chatSyncSettings(settings);
  return { show: c.enabled, keepMonths: c.keepMonths };
}

/**
 * The next chat sync settings from a change (PUT /sales/settings merges
 * `whatsapp.chatSync` one level down). New policy words make a new version;
 * switching on checks the gates; once on, the policy and keep-for cannot be
 * emptied.
 */
export function nextChatSyncSettings(beforeSales = {}, data = {}) {
  const before = chatSyncSettings(beforeSales);
  const raw = { ...(beforeSales.whatsapp?.chatSync || {}) };
  const next = { ...raw, ...data };
  if (data.staffPolicy) {
    const words = { en: data.staffPolicy.en ?? before.staffPolicy.en, hi: data.staffPolicy.hi ?? before.staffPolicy.hi };
    const changed = words.en !== before.staffPolicy.en || words.hi !== before.staffPolicy.hi;
    next.staffPolicy = { ...words, version: before.staffPolicy.version + (changed ? 1 : 0) };
  }
  const merged = { ...beforeSales, whatsapp: { ...(beforeSales.whatsapp || {}), chatSync: next } };
  if (next.enabled === true) {
    const blockers = switchOnBlockers(merged);
    if (blockers.length) {
      throw conflict(`WhatsApp chat sync can be switched on once these are done: ${blockers.join('; ')}`, { code: 'CHAT_SYNC_BLOCKED', blockers });
    }
  }
  return next;
}

// ---------------------------------------------------------------- extension sessions (Part D)

/**
 * Ends the WhatsApp Web extension's sign-ins at once: for one number, one
 * person, or all of them. Called in the same transaction as whatever stops a
 * number storing (hand-over, pause, removal, agreement taken back,
 * deactivation) and when chat sync or the extension is switched off. The
 * extension's every call checks again, so this is the first of two locks.
 */
export async function endExtSessions(client, { numberId = null, userId = null, all = false } = {}, reason, endedBy = null) {
  if (!all && !numberId && !userId) return 0;
  const where = all ? 'TRUE' : numberId ? 'staff_number_id = $3' : 'user_id = $3';
  const params = [reason, endedBy];
  if (!all) params.push(numberId || userId);
  const { rowCount } = await run(client).query(
    `UPDATE crm_wa_ext_sessions SET ended_at = now(), end_reason = $1, ended_by = $2 WHERE ended_at IS NULL AND ${where}`, params,
  );
  return rowCount;
}

// ---------------------------------------------------------------- small helpers

export const last4 = (n) => `…${String(n || '').replace(/\D/g, '').slice(-4)}`;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const minuteOf = (d) => new Date(Math.floor(new Date(d).getTime() / 60000) * 60000);
const run = (client) => client || { query };

/** The hash in the repeat key: the trimmed words; `media` for media with none; else the kind. */
export function textHash(kind, body) {
  const words = String(body ?? '').trim();
  if (words) return sha(words);
  if (MEDIA_KINDS.includes(kind)) return sha('media');
  return sha(String(kind || 'OTHER').toLowerCase());
}

async function userRow(runner, id) {
  const { rows } = await runner.query(
    'SELECT id, full_name, role, extra_permissions, revoked_permissions, department_id, is_active FROM users WHERE id = $1', [id],
  );
  return rows[0] || null;
}

async function settingsPeople(runner) {
  const { rows } = await runner.query('SELECT id, role, extra_permissions, revoked_permissions FROM users WHERE is_active = TRUE ORDER BY id');
  return rows.filter((u) => hasPermission(u, 'crm.settings'));
}

async function tellPeople(runner, ids, title, body = null) {
  for (const id of [...new Set(ids.filter(Boolean))]) await notify(runner, { userId: id, type: 'crm_whatsapp', title, body });
}

/** Adds to a day's count: chats not kept, deliveries for unknown business numbers, messages past keep-for. */
export async function bumpCount(client, { day, numberId = 0, kind, n = 1 }) {
  if (!n) return;
  await run(client).query(
    `INSERT INTO crm_wa_daily_counts (day, staff_number_id, kind, n) VALUES ($1, $2, $3, $4)
     ON CONFLICT (day, staff_number_id, kind) DO UPDATE SET n = crm_wa_daily_counts.n + EXCLUDED.n`,
    [day, numberId || 0, kind, n],
  );
}

// ---------------------------------------------------------------- who may read the words

/** The viewer's reach for chat text: never crmScope(). */
export async function readerContext(user, runner = { query }) {
  const all = isAdmin(user) || hasPermission(user, 'crm.view.all');
  const depts = new Set();
  if (!all && hasPermission(user, 'crm.view.team')) {
    if (user.department_id) depts.add(user.department_id);
    const { rows } = await runner.query('SELECT department_id FROM attendance_team_access WHERE manager_id = $1', [user.id]);
    for (const r of rows) depts.add(r.department_id);
  }
  return { id: user.id, all, admin: isAdmin(user), depts: [...depts] };
}

/**
 * One message's words: the salesperson it is attributed to; the record's
 * owner; full CRM view or the admin role; team view for the record's or its
 * owner's department.
 */
export function mayRead(ctx, { attributedUserId = null, ownerId = null, deptId = null, ownerDeptId = null }) {
  if (ctx.all) return true;
  if (attributedUserId && attributedUserId === ctx.id) return true;
  if (ownerId && ownerId === ctx.id) return true;
  if (ctx.depts.length && ((deptId && ctx.depts.includes(deptId)) || (ownerDeptId && ctx.depts.includes(ownerDeptId)))) return true;
  return false;
}

/** A staff number as this viewer may see it: a personal number is its last four digits except to its holder and the admin role. */
export function shownNumber(number, ctx, holderUserId = number?.holder_user_id ?? null) {
  if (!number) return null;
  if (number.kind === 'PERSONAL' && !(ctx?.admin || (holderUserId && holderUserId === ctx?.id))) return last4(number.number);
  return number.number;
}

/** Records a read of someone else's chat, once a day: who, whose, which lead or contact. Never words. */
async function recordReads(viewer, { leadId = null, contactId = null, label }, whoseIds, tz) {
  const day = localDate(new Date(), tz);
  for (const whose of [...new Set(whoseIds)]) {
    if (whose === viewer.id) continue;
    const { rows } = await query(
      `INSERT INTO crm_wa_chat_reads (reader_id, lead_id, contact_id, whose_user_id, day) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING RETURNING reader_id`,
      [viewer.id, leadId || 0, contactId || 0, whose || 0, day],
    );
    if (!rows[0]) continue;
    const whoName = whose ? (await query('SELECT full_name FROM users WHERE id = $1', [whose])).rows[0]?.full_name : 'an earlier holder';
    await recordAuditEvent(null, {
      action: 'WA_CHAT_READ', entityType: leadId ? 'LEAD' : 'CONTACT', entityId: leadId || contactId, actorId: viewer.id,
      summary: `Opened synced WhatsApp chats on ${label} attributed to ${whoName || 'someone'}`, detail: { whose_user_id: whose || null },
    });
  }
}

// ---------------------------------------------------------------- staff numbers and holders

const NUMBER_SELECT = `SELECT n.*, h.user_id AS holder_user_id, h.from_date::text AS holder_from, h.agreed_version AS holder_agreed_version,
       u.full_name AS holder_name, u.is_active AS holder_active
  FROM crm_wa_staff_numbers n
  LEFT JOIN LATERAL (SELECT * FROM crm_wa_staff_holders x WHERE x.staff_number_id = n.id AND x.to_date IS NULL
                      ORDER BY x.from_date DESC, x.id DESC LIMIT 1) h ON TRUE
  LEFT JOIN users u ON u.id = h.user_id`;

export async function getStaffNumber(runner, id) {
  const { rows } = await run(runner).query(`${NUMBER_SELECT} WHERE n.id = $1`, [id]);
  return rows[0] || null;
}

async function holdersOf(runner, numberId) {
  const { rows } = await run(runner).query(
    `SELECT h.user_id, h.from_date::text AS from_date, h.to_date::text AS to_date, u.full_name
       FROM crm_wa_staff_holders h JOIN users u ON u.id = h.user_id WHERE h.staff_number_id = $1 ORDER BY h.from_date, h.id`,
    [numberId],
  );
  return rows;
}

/** Who held the number on a company calendar day; null before the first known holder. */
export function holderOn(holders, day) {
  for (let i = holders.length - 1; i >= 0; i -= 1) {
    const h = holders[i];
    if (h.from_date <= day && (!h.to_date || h.to_date > day)) return h.user_id;
  }
  return null;
}

async function policyAcked(runner, userId, version) {
  const { rows } = await run(runner).query(
    `SELECT 1 FROM crm_policy_acks WHERE user_id = $1 AND policy_key = 'WHATSAPP' AND version = $2`, [userId, version],
  );
  return rows.length > 0;
}

/**
 * Whether a number stores anything now: chat sync on, the number on, and its
 * holder active and agreed to the current policy.
 */
export async function numberStores(runner, number, settings) {
  const c = chatSyncSettings(settings);
  if (!c.enabled || !number || number.state !== 'ON' || !number.holder_user_id || number.holder_active === false) return false;
  if (number.kind === 'PERSONAL' && !c.allowPersonal) return false;
  return policyAcked(runner, number.holder_user_id, c.staffPolicy.version);
}

/** A number's state as people read it. */
async function stateLabel(number, settings) {
  if (number.state === 'REMOVED') return 'removed';
  if (number.state === 'DISCONNECTED') return 'disconnected';
  if (number.state === 'PAUSED') return 'paused';
  if (number.state === 'WAITING') return 'waiting for the person';
  const version = chatSyncSettings(settings).staffPolicy.version;
  if (number.holder_user_id && !(await policyAcked(null, number.holder_user_id, version))) return 'waiting for the person (new policy)';
  return 'on';
}

function hoursLeftForHistory(number) {
  if (!number.connected_at || number.history_by_partner || number.history_state !== 'NOT_ASKED') return null;
  const left = 24 - (Date.now() - new Date(number.connected_at).getTime()) / 3600000;
  return left > 0 ? Math.round(left * 10) / 10 : 0;
}

/** A number as a viewer sees it on the numbers page or "My WhatsApp". Never a message's words. */
async function presentNumber(number, ctx, settings) {
  const today = localDate(new Date(), chatTimeZone(settings));
  const { rows: notKept } = await query(
    `SELECT COALESCE(SUM(n), 0)::int AS n FROM crm_wa_daily_counts WHERE staff_number_id = $1 AND day = $2 AND kind = 'NOT_MATCHED'`,
    [number.id, today],
  );
  const isHolder = number.holder_user_id === ctx.id;
  const meta = number.meta_state === 'DISCONNECTED' ? { state: 'DISCONNECTED', reason: number.meta_state_reason, at: number.meta_state_at } : null;
  return {
    id: number.id,
    number: shownNumber(number, ctx),
    label: number.label,
    kind: number.kind,
    business_app: number.business_app,
    state: number.state,
    state_label: await stateLabel(number, settings),
    holder: number.holder_user_id ? { id: number.holder_user_id, name: number.holder_name, from: number.holder_from, active: number.holder_active } : null,
    route: number.phone_number_id ? 'AUTOMATIC' : 'CHAT_FILE',
    official: number.phone_number_id ? {
      phone_number_id: number.phone_number_id, waba_id: number.waba_id, token_env: number.token_env,
      connected_at: number.connected_at, connected_at_as_entered: true,
      history_state: number.history_state, history_progress: number.history_progress, history_error: number.history_error,
      history_by_partner: number.history_by_partner, history_hours_left: hoursLeftForHistory(number),
      meta_state: number.meta_state, meta_state_reason: number.meta_state_reason,
    } : null,
    meta_disconnected: meta,
    // still connected at Meta or a partner while TaskFlow has it paused or disconnected
    still_connected: Boolean(number.phone_number_id && ['PAUSED', 'DISCONNECTED', 'REMOVED'].includes(number.state) && number.meta_state !== 'DISCONNECTED'),
    last_message_at: number.last_message_at,
    not_kept_today: isHolder ? notKept[0].n : undefined,
    created_at: number.created_at,
  };
}

export async function listStaffNumbers(user, { includeRemoved = false } = {}) {
  const settings = await salesSettings();
  const ctx = await readerContext(user);
  const { rows } = await query(`${NUMBER_SELECT} ${includeRemoved ? '' : `WHERE n.state <> 'REMOVED'`} ORDER BY n.id`);
  const numbers = [];
  for (const n of rows) numbers.push(await presentNumber(n, ctx, settings));
  const { rows: unknown } = await query('SELECT phone_number_id, deliveries, first_at, last_at FROM crm_wa_unknown_numbers ORDER BY last_at DESC LIMIT 20');
  return { numbers, unknown_business_numbers: unknown };
}

const numberInput = (raw = {}) => ({
  number: String(raw.number || '').trim(),
  label: raw.label ? String(raw.label).trim().slice(0, 80) : null,
  kind: raw.kind === 'PERSONAL' ? 'PERSONAL' : 'COMPANY',
  business_app: raw.business_app === true,
  user_id: Number(raw.user_id) || null,
  from_date: raw.from_date ? String(raw.from_date) : null,
});

function checkDay(value, today, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) throw badRequest(`${label} is not a date`);
  if (value > today) throw badRequest(`${label} cannot be in the future`);
  return value;
}

/** An administrator adds a salesperson's number. One active entry per number; personal ones only when allowed. */
export async function addStaffNumber(actor, raw) {
  const data = numberInput(raw);
  const settings = await salesSettings();
  const c = chatSyncSettings(settings);
  const normalized = normalizePhone(data.number);
  if (!normalized) throw badRequest('This is not a phone number');
  if (data.kind === 'PERSONAL' && !c.allowPersonal) {
    throw conflict('Personal numbers are not allowed. Switch on "Allow personal numbers" in the chat sync settings first', { code: 'PERSONAL_NOT_ALLOWED' });
  }
  const person = data.user_id ? await userRow({ query }, data.user_id) : null;
  if (!person || !person.is_active) throw badRequest('Choose an active person for this number');
  const today = localDate(new Date(), chatTimeZone(settings));
  const fromDate = checkDay(data.from_date || today, today, 'The date the person began using it');
  const id = await withTransaction(async (client) => {
    let rows;
    try {
      ({ rows } = await client.query(
        `INSERT INTO crm_wa_staff_numbers (number, number_normalized, label, kind, business_app, created_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [data.number.slice(0, 40), normalized, data.label, data.kind, data.business_app, actor.id],
      ));
    } catch (err) {
      if (err.code === '23505') throw conflict('This number is already in WhatsApp chat sync', { code: 'NUMBER_TAKEN' });
      throw err;
    }
    await client.query(
      'INSERT INTO crm_wa_staff_holders (staff_number_id, user_id, from_date, created_by) VALUES ($1, $2, $3, $4)',
      [rows[0].id, person.id, fromDate, actor.id],
    );
    await recordAuditEvent(client, {
      action: 'WA_NUMBER_ADDED', entityType: 'WA_STAFF_NUMBER', entityId: rows[0].id, actorId: actor.id,
      summary: `WhatsApp number ${last4(normalized)} added for ${person.full_name}`,
      detail: { kind: data.kind, business_app: data.business_app, holder_id: person.id, from_date: fromDate },
    });
    await notify(client, {
      userId: person.id, type: 'crm_whatsapp', title: 'Your WhatsApp number was added to chat sync',
      body: 'Nothing is copied until you read the staff WhatsApp policy and switch it on in My WhatsApp.',
    });
    return rows[0].id;
  });
  return getStaffNumber(null, id);
}

/** Label and Business app only; the number itself is removed and added again. */
export async function editStaffNumber(actor, id, raw = {}) {
  const number = await getStaffNumber(null, id);
  if (!number || number.state === 'REMOVED') throw notFound('Number not found');
  const label = raw.label === undefined ? number.label : (raw.label ? String(raw.label).trim().slice(0, 80) : null);
  const businessApp = raw.business_app === undefined ? number.business_app : raw.business_app === true;
  await query('UPDATE crm_wa_staff_numbers SET label = $2, business_app = $3, updated_at = now() WHERE id = $1', [id, label, businessApp]);
  return getStaffNumber(null, id);
}

/**
 * A company number passes to someone else from the start of a day. The
 * number then waits for the new person to tick the policy.
 */
export async function handOverNumber(actor, id, raw = {}) {
  const settings = await salesSettings();
  const number = await getStaffNumber(null, id);
  if (!number || number.state === 'REMOVED') throw notFound('Number not found');
  if (number.kind === 'PERSONAL') throw conflict('A personal number cannot be handed over', { code: 'PERSONAL_NO_HANDOVER' });
  const person = raw.user_id ? await userRow({ query }, Number(raw.user_id)) : null;
  if (!person || !person.is_active) throw badRequest('Choose an active person to hand the number to');
  if (person.id === number.holder_user_id) throw badRequest('This person already holds the number');
  const today = localDate(new Date(), chatTimeZone(settings));
  const fromDate = checkDay(String(raw.from_date || today), today, 'The hand-over date');
  if (number.holder_from && fromDate <= number.holder_from) throw badRequest(`The hand-over must be after ${number.holder_from}, when the current holder began`);
  await withTransaction(async (client) => {
    await client.query('UPDATE crm_wa_staff_holders SET to_date = $2 WHERE staff_number_id = $1 AND to_date IS NULL', [id, fromDate]);
    await client.query('INSERT INTO crm_wa_staff_holders (staff_number_id, user_id, from_date, created_by) VALUES ($1, $2, $3, $4)', [id, person.id, fromDate, actor.id]);
    await client.query(`UPDATE crm_wa_staff_numbers SET state = 'WAITING', state_at = now(), updated_at = now() WHERE id = $1`, [id]);
    await endExtSessions(client, { numberId: id }, 'NUMBER_HANDED_OVER', actor.id);
    await recordAuditEvent(client, {
      action: 'WA_NUMBER_HANDED_OVER', entityType: 'WA_STAFF_NUMBER', entityId: id, actorId: actor.id,
      summary: `WhatsApp number ${last4(number.number_normalized)} handed over to ${person.full_name} from ${fromDate}`,
      detail: { from_user_id: number.holder_user_id, to_user_id: person.id, from_date: fromDate },
    });
    await notify(client, {
      userId: person.id, type: 'crm_whatsapp', title: 'A WhatsApp number was handed over to you',
      body: 'Nothing is copied until you read the staff WhatsApp policy and switch it on in My WhatsApp.',
    });
  });
  return getStaffNumber(null, id);
}

/** Removed from chat sync. Its ids are kept so deliveries for it still never reach the company path. */
export async function removeStaffNumber(actor, id) {
  const number = await getStaffNumber(null, id);
  if (!number || number.state === 'REMOVED') throw notFound('Number not found');
  await withTransaction(async (client) => {
    await client.query(
      `UPDATE crm_wa_staff_numbers SET state = 'REMOVED', state_at = now(), removed_at = now(), removed_by = $2, updated_at = now() WHERE id = $1`,
      [id, actor.id],
    );
    await endExtSessions(client, { numberId: id }, 'NUMBER_REMOVED', actor.id);
    await recordAuditEvent(client, {
      action: 'WA_NUMBER_REMOVED', entityType: 'WA_STAFF_NUMBER', entityId: id, actorId: actor.id,
      summary: `WhatsApp number ${last4(number.number_normalized)} removed from chat sync`, detail: { had_ids: Boolean(number.phone_number_id) },
    });
  });
  return { removed: true, still_connected: Boolean(number.phone_number_id) };
}

/**
 * Part C: the ids Meta gives a number connected through the official route,
 * the environment variable holding its token, and when it was connected (as
 * Meta or the partner shows it). Never for a personal number.
 */
export async function setOfficialRoute(actor, id, raw = {}) {
  const number = await getStaffNumber(null, id);
  if (!number || number.state === 'REMOVED') throw notFound('Number not found');
  if (number.kind === 'PERSONAL') throw conflict('A personal number is never connected through the official route', { code: 'PERSONAL_NO_IDS' });
  const pnid = String(raw.phone_number_id || '').trim();
  const waba = String(raw.waba_id || '').trim();
  if (!/^\d{5,30}$/.test(pnid)) throw badRequest('The phone number id is the long number Meta shows for this number');
  if (!/^\d{5,30}$/.test(waba)) throw badRequest('The WhatsApp Business Account id is the long number Meta shows for the account');
  const tokenEnv = raw.token_env ? String(raw.token_env).trim() : null;
  if (tokenEnv && !/^WHATSAPP_[A-Z0-9_]*TOKEN$/.test(tokenEnv)) throw badRequest('The token name must start with WHATSAPP_ and end with TOKEN, for example WHATSAPP_STAFF_TOKEN');
  const company = String(process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  if (company && pnid === company) throw conflict('This is the company number\'s id. A staff number has its own', { code: 'COMPANY_ID' });
  const connectedAt = raw.connected_at ? new Date(raw.connected_at) : null;
  if (!connectedAt || Number.isNaN(connectedAt.getTime())) throw badRequest('Give the date and time the number was connected at Meta, as Meta or the partner shows it');
  if (connectedAt.getTime() > Date.now() + 5 * 60000) throw badRequest('The connection time cannot be in the future');
  try {
    await query(
      `UPDATE crm_wa_staff_numbers SET phone_number_id = $2, waba_id = $3, token_env = $4, connected_at = $5, history_by_partner = $6,
              business_app = TRUE, updated_at = now() WHERE id = $1`,
      [id, pnid, waba, tokenEnv, connectedAt, raw.history_by_partner === true],
    );
  } catch (err) {
    if (err.code === '23505') throw conflict('Another staff number already has this phone number id', { code: 'PNID_TAKEN' });
    throw err;
  }
  await recordAuditEvent(null, {
    action: 'WA_NUMBER_CONNECTED', entityType: 'WA_STAFF_NUMBER', entityId: id, actorId: actor.id,
    summary: `WhatsApp number ${last4(number.number_normalized)} given its official ids`, detail: { token_env: tokenEnv, history_by_partner: raw.history_by_partner === true },
  });
  return getStaffNumber(null, id);
}

// ---------------------------------------------------------------- "My WhatsApp"

async function heldByMe(user, id) {
  const number = await getStaffNumber(null, id);
  if (!number || number.state === 'REMOVED' || number.holder_user_id !== user.id) throw notFound('Number not found');
  return number;
}

export async function myWhatsApp(user) {
  const settings = await salesSettings();
  const c = chatSyncSettings(settings);
  if (!c.enabled) return { enabled: false };
  const ctx = await readerContext(user);
  const { rows } = await query(`${NUMBER_SELECT} WHERE n.state <> 'REMOVED' AND h.user_id = $1 ORDER BY n.id`, [user.id]);
  const numbers = [];
  for (const n of rows) numbers.push(await presentNumber(n, ctx, settings));
  const acked = await policyAcked(null, user.id, c.staffPolicy.version);
  const fill = (t) => String(t || '').replace(/\{chat_keep_months\}/g, String(c.keepMonths || ''));
  const { rows: mine } = await query(
    `SELECT m.lead_id, m.contact_id, l.ref, COALESCE(l.contact_name, l.organization_name) AS lead_name, ac.full_name AS contact_name,
            COUNT(*)::int AS messages, MAX(m.sent_at) AS last_at
       FROM crm_wa_chat_messages m LEFT JOIN crm_leads l ON l.id = m.lead_id LEFT JOIN account_contacts ac ON ac.id = m.contact_id
      WHERE m.user_id = $1 AND m.removed_at IS NULL
      GROUP BY m.lead_id, m.contact_id, l.ref, l.contact_name, l.organization_name, ac.full_name
      ORDER BY MAX(m.sent_at) DESC LIMIT 500`,
    [user.id],
  );
  const { rows: links } = await query(
    `SELECT k.id, k.staff_number_id, k.display_name, k.last_at, k.state FROM crm_wa_chat_links k
      WHERE k.user_id = $1 AND k.state IN ('OPEN', 'NOT_A_LEAD') ORDER BY k.state, k.last_at DESC NULLS LAST LIMIT 200`,
    [user.id],
  );
  return {
    enabled: true,
    extension_allowed: c.extensionAllowed,
    policy: { version: c.staffPolicy.version, en: fill(c.staffPolicy.en), hi: fill(c.staffPolicy.hi), acknowledged: acked },
    numbers,
    attributed: mine,
    chats_to_link: links.map((k) => ({ ...k, display_name: k.state === 'NOT_A_LEAD' ? null : k.display_name, last_at: k.state === 'NOT_A_LEAD' ? null : k.last_at })),
    do_not_sync: await listDoNotSync(user, { scope: 'PERSON' }),
  };
}

/** Switch on, after reading and ticking the current policy. */
export async function switchOnNumber(user, id, version) {
  const settings = await salesSettings();
  const c = chatSyncSettings(settings);
  if (!c.enabled) throw conflict('WhatsApp chat sync is switched off', { code: 'CHAT_SYNC_OFF' });
  const number = await heldByMe(user, id);
  if (number.kind === 'PERSONAL' && !c.allowPersonal) throw conflict('Personal numbers are not allowed at the moment', { code: 'PERSONAL_NOT_ALLOWED' });
  if (Number(version) !== c.staffPolicy.version) throw conflict('The staff WhatsApp policy has changed; read the new version first', { code: 'POLICY_CHANGED', version: c.staffPolicy.version });
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO crm_policy_acks (user_id, policy_key, version) VALUES ($1, 'WHATSAPP', $2) ON CONFLICT (user_id, policy_key, version) DO NOTHING`,
      [user.id, c.staffPolicy.version],
    );
    await client.query(
      `UPDATE crm_wa_staff_holders SET agreed_at = now(), agreed_version = $3, withdrawn_at = NULL, withdrawn_choice = NULL
        WHERE staff_number_id = $1 AND user_id = $2 AND to_date IS NULL`,
      [id, user.id, c.staffPolicy.version],
    );
    await client.query(`UPDATE crm_wa_staff_numbers SET state = 'ON', state_at = now(), updated_at = now() WHERE id = $1`, [id]);
    await recordAuditEvent(client, {
      action: 'WA_NUMBER_SWITCHED_ON', entityType: 'WA_STAFF_NUMBER', entityId: id, actorId: user.id,
      summary: `WhatsApp number ${last4(number.number_normalized)} switched on by its holder (policy version ${c.staffPolicy.version})`,
    });
  });
  return getStaffNumber(null, id);
}

/** Pause: nothing from the number is stored by any route; what arrives meanwhile is never fetched later. Works without checking in. */
export async function pauseNumber(user, id) {
  const number = await getStaffNumber(null, id);
  if (!number || number.state === 'REMOVED') throw notFound('Number not found');
  if (number.holder_user_id !== user.id && !hasPermission(user, 'crm.settings')) throw notFound('Number not found');
  if (number.state === 'DISCONNECTED') throw conflict('This number is disconnected', { code: 'DISCONNECTED' });
  await withTransaction(async (client) => {
    await client.query(`UPDATE crm_wa_staff_numbers SET state = 'PAUSED', state_at = now(), updated_at = now() WHERE id = $1`, [id]);
    await endExtSessions(client, { numberId: id }, 'NUMBER_PAUSED', user.id);
    await recordAuditEvent(client, {
      action: 'WA_NUMBER_PAUSED', entityType: 'WA_STAFF_NUMBER', entityId: id, actorId: user.id,
      summary: `WhatsApp number ${last4(number.number_normalized)} paused`,
    });
  });
  return getStaffNumber(null, id);
}

/** A personal number's holder takes agreement back, and keeps or removes what was synced. */
export async function withdrawAgreement(user, id, choice) {
  const number = await heldByMe(user, id);
  if (number.kind !== 'PERSONAL') throw conflict('Pause a company number instead', { code: 'COMPANY_NUMBER' });
  const keep = choice !== 'REMOVE';
  const tz = chatTimeZone(await salesSettings());
  let removed = 0;
  await withTransaction(async (client) => {
    await client.query(`UPDATE crm_wa_staff_numbers SET state = 'DISCONNECTED', state_at = now(), updated_at = now() WHERE id = $1`, [id]);
    await endExtSessions(client, { numberId: id }, 'AGREEMENT_WITHDRAWN', user.id);
    await client.query(
      `UPDATE crm_wa_staff_holders SET withdrawn_at = now(), withdrawn_choice = $3 WHERE staff_number_id = $1 AND user_id = $2 AND to_date IS NULL`,
      [id, user.id, keep ? 'KEEP' : 'REMOVE'],
    );
    if (!keep) removed = await removeMessages(client, tz, 'm.staff_number_id = $1 AND m.user_id = $2', [id, user.id], { by: user.id, reason: 'AGREEMENT_WITHDRAWN' });
    await recordAuditEvent(client, {
      action: 'WA_NUMBER_WITHDRAWN', entityType: 'WA_STAFF_NUMBER', entityId: id, actorId: user.id,
      summary: `Agreement taken back for WhatsApp number ${last4(number.number_normalized)}: synced chats ${keep ? 'kept' : `removed (${removed})`}`,
      detail: { choice: keep ? 'KEEP' : 'REMOVE', removed },
    });
  });
  return { disconnected: true, removed };
}

/** A person is deactivated: their numbers stop in the same step, and administrators are told. */
export async function onUserDeactivated(userId, actorId = null) {
  await endExtSessions(null, { userId }, 'USER_DEACTIVATED', actorId);
  const { rows } = await query(`${NUMBER_SELECT} WHERE n.state <> 'REMOVED' AND h.user_id = $1`, [userId]);
  if (!rows.length) return;
  await withTransaction(async (client) => {
    for (const n of rows) {
      const next = n.kind === 'PERSONAL' ? 'DISCONNECTED' : 'PAUSED';
      await client.query('UPDATE crm_wa_staff_numbers SET state = $2, state_at = now(), updated_at = now() WHERE id = $1', [n.id, next]);
      await recordAuditEvent(client, {
        action: next === 'PAUSED' ? 'WA_NUMBER_PAUSED' : 'WA_NUMBER_WITHDRAWN', entityType: 'WA_STAFF_NUMBER', entityId: n.id, actorId,
        summary: `WhatsApp number ${last4(n.number_normalized)} ${next === 'PAUSED' ? 'paused' : 'disconnected'}: its holder was deactivated`,
      });
    }
    const admins = await settingsPeople(client);
    await tellPeople(client, admins.map((a) => a.id), 'WhatsApp numbers stopped syncing',
      `${rows.length} WhatsApp number${rows.length === 1 ? '' : 's'} of a deactivated person stopped syncing. Hand a company number over on the WhatsApp numbers page.`);
  });
}

// ---------------------------------------------------------------- do-not-sync lists

async function dnsFor(runner, numberNormalized) {
  const { rows } = await run(runner).query(
    'SELECT scope, user_id FROM crm_wa_dns_entries WHERE number_normalized = $1 AND removed_at IS NULL', [numberNormalized],
  );
  return { company: rows.some((r) => r.scope === 'COMPANY'), persons: new Set(rows.filter((r) => r.scope === 'PERSON').map((r) => r.user_id)) };
}

/** A salesperson's list is seen by that person and the admin role; the company list by people with crm.settings. */
export async function listDoNotSync(user, { scope = 'PERSON', userId = null } = {}) {
  if (scope === 'COMPANY') {
    if (!hasPermission(user, 'crm.settings')) throw forbidden('The company do-not-sync list needs the CRM settings permission');
    const { rows } = await query(
      `SELECT d.id, d.number_normalized AS number, d.note, d.created_at, u.full_name AS added_by FROM crm_wa_dns_entries d
         LEFT JOIN users u ON u.id = d.created_by WHERE d.scope = 'COMPANY' AND d.removed_at IS NULL ORDER BY d.created_at DESC`,
    );
    return rows;
  }
  const whose = userId && userId !== user.id ? userId : user.id;
  if (whose !== user.id && !isAdmin(user)) throw forbidden('A salesperson\'s do-not-sync list is seen only by them and the admin role');
  const { rows } = await query(
    `SELECT id, number_normalized AS number, note, created_at FROM crm_wa_dns_entries
      WHERE scope = 'PERSON' AND user_id = $1 AND removed_at IS NULL ORDER BY created_at DESC`,
    [whose],
  );
  return rows;
}

/**
 * Adds a number to a list. It is never stored again by any route. Removing
 * what was already synced: a salesperson's entry removes only their own
 * messages; through the company list it needs the admin role and a reason,
 * and is audited as an erasure.
 */
export async function addDoNotSync(user, { scope = 'PERSON', number, note = null, removeExisting = false, reason = null }) {
  const n = normalizePhone(number);
  if (!n) throw badRequest('This is not a phone number');
  if (scope === 'COMPANY' && !hasPermission(user, 'crm.settings')) throw forbidden('The company do-not-sync list needs the CRM settings permission');
  if (scope === 'COMPANY' && removeExisting) {
    if (!isAdmin(user)) throw forbidden('Removing what was already synced through the company list needs the admin role');
    if (!String(reason || '').trim()) throw badRequest('Give a reason for removing what was already synced');
  }
  const tz = chatTimeZone(await salesSettings());
  return withTransaction(async (client) => {
    await client.query(
      `INSERT INTO crm_wa_dns_entries (scope, user_id, number_normalized, note, created_by) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
      [scope, scope === 'PERSON' ? user.id : null, n, note ? String(note).slice(0, 200) : null, user.id],
    );
    let removed = 0;
    if (removeExisting) {
      removed = scope === 'PERSON'
        ? await removeMessages(client, tz, 'm.other_number = $1 AND m.user_id = $2', [n, user.id], { by: user.id, reason: 'DO_NOT_SYNC' })
        : await removeMessages(client, tz, 'm.other_number = $1', [n], { by: user.id, reason: String(reason).slice(0, 300) });
    }
    await recordAuditEvent(client, {
      action: scope === 'COMPANY' && removeExisting ? 'WA_CHATS_ERASED' : 'WA_DO_NOT_SYNC_ADDED', entityType: 'WA_DO_NOT_SYNC', actorId: user.id,
      summary: `A number was added to the ${scope === 'COMPANY' ? 'company' : 'personal'} WhatsApp do-not-sync list${removeExisting ? `; ${removed} synced message${removed === 1 ? '' : 's'} removed` : ''}`,
      reason: scope === 'COMPANY' && removeExisting ? String(reason) : null, detail: { scope, removed },
    });
    return { added: true, removed };
  });
}

/** Taking a number off a list brings nothing back. */
export async function removeDoNotSync(user, id) {
  const { rows } = await query('SELECT * FROM crm_wa_dns_entries WHERE id = $1 AND removed_at IS NULL', [id]);
  const entry = rows[0];
  if (!entry) throw notFound('Entry not found');
  if (entry.scope === 'PERSON' && entry.user_id !== user.id) throw notFound('Entry not found');
  if (entry.scope === 'COMPANY' && !hasPermission(user, 'crm.settings')) throw notFound('Entry not found');
  await query('UPDATE crm_wa_dns_entries SET removed_at = now(), removed_by = $2 WHERE id = $1', [id, user.id]);
  await recordAuditEvent(null, {
    action: 'WA_DO_NOT_SYNC_REMOVED', entityType: 'WA_DO_NOT_SYNC', entityId: id, actorId: user.id,
    summary: `A number was taken off the ${entry.scope === 'COMPANY' ? 'company' : 'personal'} WhatsApp do-not-sync list`,
  });
  return { removed: true };
}

// ---------------------------------------------------------------- matching a chat to a lead

/**
 * The lead and contact a number belongs to, within what `user` may see:
 * a contact by its phone or WhatsApp number; a lead by its main number before
 * its WhatsApp number, then open leads first, then newest. Both are kept.
 * When several leads have the number: `preferLeadId` first (the lead where
 * "Fetch WhatsApp chat" was pressed), then the lead that already holds
 * `staffNumberId`'s chat with it, so a chat stays where it is.
 */
export async function matchChatParty(runner, otherNumber, user, { preferLeadId = null, staffNumberId = null } = {}) {
  if (!otherNumber || !user) return null;
  const scope = await crmScope(user);
  const p1 = [otherNumber];
  const push1 = (v) => { p1.push(v); return `$${p1.length}`; };
  const { rows: contacts } = await run(runner).query(
    `SELECT c.id AS contact_id, c.account_id, c.phone_normalized = $1 AS by_phone,
            (SELECT o.id FROM opportunities o WHERE o.account_id = c.account_id AND o.status = 'ACTIVE' AND o.is_archived = FALSE
               ORDER BY (o.id = a.primary_opportunity_id) DESC, o.updated_at DESC LIMIT 1) AS opportunity_id
       FROM account_contacts c JOIN accounts a ON a.id = c.account_id
      WHERE (c.phone_normalized = $1 OR c.whatsapp_normalized = $1) AND c.is_active = TRUE AND c.merged_into_id IS NULL
        AND a.is_archived = FALSE AND ${scopeCondition(scope, 'account', 'a', push1)}
      ORDER BY (c.phone_normalized = $1) DESC, c.is_primary DESC, c.id LIMIT 1`, p1,
  );
  const p2 = [otherNumber];
  const push2 = (v) => { p2.push(v); return `$${p2.length}`; };
  const { rows: leads } = await run(runner).query(
    `SELECT l.id, l.ref, l.phone_normalized = $1 AS by_phone, l.converted_account_id, l.converted_contact_id, l.converted_opportunity_id
       FROM crm_leads l
      WHERE (l.phone_normalized = $1 OR l.whatsapp_normalized = $1) AND l.merged_into_id IS NULL AND ${scopeCondition(scope, 'lead', 'l', push2)}
      ORDER BY (l.id = ${push2(preferLeadId)}::int) IS TRUE DESC,
               -- several leads share the number: the one that already holds this staff number's chat with it keeps it
               (l.id = (SELECT m.lead_id FROM crm_wa_chat_messages m WHERE m.staff_number_id = ${push2(staffNumberId)}::int AND m.other_number = $1
                          AND m.removed_at IS NULL AND m.lead_id IS NOT NULL ORDER BY m.sent_at DESC, m.id DESC LIMIT 1)) IS TRUE DESC,
               (l.phone_normalized = $1) DESC, (l.status IN ('NEW','CONTACTED','QUALIFYING','QUALIFIED','NURTURE')) DESC, l.captured_at DESC, l.id DESC
      LIMIT 6`, p2,
  );
  const lead = leads[0] || null;
  const contact = contacts[0] || null;
  if (!lead && !contact) return null;
  return {
    leadId: lead?.id ?? null,
    contactId: contact?.contact_id ?? lead?.converted_contact_id ?? null,
    accountId: contact?.account_id ?? lead?.converted_account_id ?? null,
    opportunityId: contact?.opportunity_id ?? lead?.converted_opportunity_id ?? null,
    matchedVia: lead ? (lead.by_phone ? 'LEAD_PHONE' : 'LEAD_WHATSAPP') : (contact.by_phone ? 'CONTACT_PHONE' : 'CONTACT_WHATSAPP'),
  };
}

// ---------------------------------------------------------------- storing

/**
 * Stores one chat's messages (one staff number, one other party) with the
 * repeat key. Items: { direction, kind, body, fileName, sentAt, otherName,
 * providerId, fromUserId, live, deleted, edited }. A chat file numbers
 * identical messages in a minute in file order; a webhook message takes over
 * the earliest stored identical one with no provider id, else the next place.
 * `dryRun` counts without writing (the import preview).
 */
export async function storeChat(client, {
  number, settings, otherNumber, match, route, importId = null, items, dryRun = false, viewer = null,
}) {
  const tz = chatTimeZone(settings);
  const c = chatSyncSettings(settings);
  const cutoff = c.keepMonths ? new Date(Date.now() - c.keepMonths * 30.4375 * 86400000) : null;
  const holders = await holdersOf(client, number.id);
  const dns = await dnsFor(client, otherNumber);
  const counts = { total: items.length, added: 0, already: 0, removed_before: 0, blocked: 0, too_old: 0 };
  const prepared = items.map((it) => {
    const sentAt = new Date(it.sentAt);
    const day = localDate(sentAt, tz);
    const kind = MESSAGE_KINDS.includes(it.kind) ? it.kind : 'OTHER';
    const body = it.deleted ? null : (it.body == null || it.body === '' ? null : String(it.body).slice(0, 65536));
    const hash = it.deleted ? sha('deleted') : textHash(kind, body);
    const minute = minuteOf(sentAt);
    return { ...it, sentAt, day, kind, body, hash, minute, userId: holderOn(holders, day), key: `${it.direction}|${minute.toISOString()}|${hash}` };
  });
  if (!prepared.length) return { counts, inserted: [], samples: [] };
  const minM = new Date(Math.min(...prepared.map((p) => p.minute.getTime())));
  const maxM = new Date(Math.max(...prepared.map((p) => p.minute.getTime())));
  const { rows: existing } = await client.query(
    `SELECT id, direction, minute_at, text_hash, place, provider_message_id, removed_at, kind, file_name FROM crm_wa_chat_messages
      WHERE staff_number_id = $1 AND other_number = $2 AND minute_at BETWEEN $3 AND $4 ORDER BY place`,
    [number.id, otherNumber, minM, maxM],
  );
  const index = new Map();
  for (const r of existing) {
    const k = `${r.direction}|${new Date(r.minute_at).toISOString()}|${r.text_hash}`;
    if (!index.has(k)) index.set(k, []);
    index.get(k).push(r);
  }
  const providerIds = prepared.filter((p) => p.providerId).map((p) => String(p.providerId));
  const knownIds = new Set();
  if (providerIds.length) {
    const { rows } = await client.query(
      'SELECT provider_message_id FROM crm_wa_chat_messages WHERE staff_number_id = $1 AND provider_message_id = ANY($2::text[])', [number.id, providerIds],
    );
    for (const r of rows) knownIds.add(r.provider_message_id);
  }
  const filePlace = new Map();
  const toInsert = [];
  const fills = [];
  for (const p of prepared) {
    if (dns.company || (p.userId && dns.persons.has(p.userId)) || (!p.userId && viewer && dns.persons.has(viewer.id) && route === 'FILE')) { counts.blocked += 1; continue; }
    if (cutoff && p.sentAt < cutoff) { counts.too_old += 1; continue; }
    const list = index.get(p.key) || [];
    if (p.providerId) {
      if (knownIds.has(String(p.providerId))) { counts.already += 1; continue; }
      const twin = list.find((r) => !r.provider_message_id);
      if (twin) {
        twin.provider_message_id = String(p.providerId);
        knownIds.add(twin.provider_message_id);
        fills.push({ id: twin.id, providerId: twin.provider_message_id, fromUserId: p.fromUserId || null, kind: p.kind, fileName: p.fileName || null, removed: Boolean(twin.removed_at) });
        if (twin.removed_at) counts.removed_before += 1; else counts.already += 1;
        continue;
      }
      const place = list.length ? Math.max(...list.map((r) => r.place)) + 1 : 0;
      const row = { direction: p.direction, minute_at: p.minute, text_hash: p.hash, place, provider_message_id: String(p.providerId), removed_at: null };
      list.push(row); index.set(p.key, list); knownIds.add(row.provider_message_id);
      toInsert.push({ ...p, place });
      continue;
    }
    const place = filePlace.get(p.key) || 0;
    filePlace.set(p.key, place + 1);
    const same = list.find((r) => r.place === place);
    if (same) {
      if (same.removed_at) counts.removed_before += 1;
      else {
        counts.already += 1;
        if ((same.kind === 'MEDIA' && p.kind !== 'MEDIA' && p.kind !== 'TEXT') || (!same.file_name && p.fileName)) {
          fills.push({ id: same.id, providerId: null, fromUserId: null, kind: p.kind, fileName: p.fileName || null, removed: false });
        }
      }
      continue;
    }
    list.push({ direction: p.direction, minute_at: p.minute, text_hash: p.hash, place, removed_at: null });
    index.set(p.key, list);
    toInsert.push({ ...p, place });
  }
  counts.added = toInsert.length;
  const samples = toInsert;
  if (dryRun) return { counts, inserted: [], samples };

  for (const f of fills) {
    await client.query(
      `UPDATE crm_wa_chat_messages
          SET provider_message_id = COALESCE(provider_message_id, $2),
              from_user_id = CASE WHEN removed_at IS NULL THEN COALESCE(from_user_id, $3) ELSE from_user_id END,
              kind = CASE WHEN removed_at IS NULL AND kind = 'MEDIA' AND $4 NOT IN ('MEDIA', 'TEXT') THEN $4 ELSE kind END,
              file_name = CASE WHEN removed_at IS NULL THEN COALESCE(file_name, $5) ELSE file_name END
        WHERE id = $1`,
      [f.id, f.providerId, f.fromUserId, f.kind, f.fileName],
    );
  }
  const inserted = [];
  for (let i = 0; i < toInsert.length; i += 1000) {
    const chunk = toInsert.slice(i, i + 1000);
    const col = (fn) => chunk.map(fn);
    const { rows } = await client.query(
      `INSERT INTO crm_wa_chat_messages (staff_number_id, lead_id, contact_id, account_id, opportunity_id, other_number, matched_via, route, import_id,
              user_id, other_name, direction, kind, body, file_name, sent_at, live, provider_message_id, from_user_id, minute_at, text_hash, place,
              deleted_at, edited_at)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9,
              u.user_id, u.other_name, u.direction, u.kind, u.body, u.file_name, u.sent_at, u.live, u.provider_id, u.from_user_id, u.minute_at, u.text_hash, u.place,
              CASE WHEN u.deleted THEN u.sent_at END, CASE WHEN u.edited THEN u.sent_at END
         FROM unnest($10::int[], $11::text[], $12::text[], $13::text[], $14::text[], $15::text[], $16::timestamptz[], $17::boolean[], $18::text[],
                     $19::text[], $20::timestamptz[], $21::text[], $22::int[], $23::boolean[], $24::boolean[])
              AS u(user_id, other_name, direction, kind, body, file_name, sent_at, live, provider_id, from_user_id, minute_at, text_hash, place, deleted, edited)
       ON CONFLICT DO NOTHING
       RETURNING id, lead_id, staff_number_id, sent_at, direction, live, user_id`,
      [number.id, match.leadId ?? null, match.contactId ?? null, match.accountId ?? null, match.opportunityId ?? null, otherNumber, match.matchedVia ?? null,
        route, importId,
        col((p) => p.userId), col((p) => (p.otherName ? String(p.otherName).slice(0, 120) : null)), col((p) => p.direction), col((p) => p.kind),
        col((p) => p.body), col((p) => (p.fileName ? String(p.fileName).slice(0, 200) : null)), col((p) => p.sentAt), col((p) => p.live === true),
        col((p) => (p.providerId ? String(p.providerId) : null)), col((p) => (p.fromUserId ? String(p.fromUserId) : null)), col((p) => p.minute),
        col((p) => p.hash), col((p) => p.place), col((p) => p.deleted === true), col((p) => p.edited === true)],
    );
    inserted.push(...rows);
  }
  counts.added = inserted.length;
  counts.already += toInsert.length - inserted.length;
  if (inserted.length) {
    const latest = inserted.reduce((a, b) => (new Date(a.sent_at) > new Date(b.sent_at) ? a : b));
    await client.query('UPDATE crm_wa_staff_numbers SET last_message_at = GREATEST(COALESCE(last_message_at, $2), $2) WHERE id = $1', [number.id, latest.sent_at]);
    if (match.leadId) {
      await rebuildSummaries(client, [match.leadId]);
      const days = [...new Set(inserted.map((r) => localDate(new Date(r.sent_at), tz)))];
      await refreshDayEntries(client, tz, days.map((day) => ({ leadId: match.leadId, numberId: number.id, day })));
      // only a live message moves the lead's clocks, forwards only
      for (const r of inserted.filter((x) => x.live)) await applyLive(client, match.leadId, r.direction, r.sent_at);
    }
  }
  return { counts, inserted, samples };
}

/** A live message changes the lead as a company-number message of the same direction does: one statement, forwards only. */
async function applyLive(client, leadId, direction, at) {
  const received = direction === 'INBOUND';
  await client.query(
    `UPDATE crm_leads SET last_activity_at = GREATEST(COALESCE(last_activity_at, $2), $2),
            last_contacted_at = CASE WHEN $3 THEN GREATEST(COALESCE(last_contacted_at, $2), $2) ELSE last_contacted_at END,
            last_incoming_at = CASE WHEN $3 THEN GREATEST(COALESCE(last_incoming_at, $2), $2) ELSE last_incoming_at END,
            first_response_at = COALESCE(first_response_at, $2),
            status = CASE WHEN status = 'NEW' THEN 'CONTACTED' ELSE status END
      WHERE id = $1`,
    [leadId, at, received],
  );
}

// ---------------------------------------------------------------- summaries and day entries

/** The chips and filters' table, made again from the leads' messages. */
export async function rebuildSummaries(client, leadIds) {
  const ids = [...new Set(leadIds.filter(Boolean))];
  if (!ids.length) return;
  await client.query('DELETE FROM crm_wa_chat_summaries WHERE lead_id = ANY($1::int[])', [ids]);
  await client.query(
    `INSERT INTO crm_wa_chat_summaries (lead_id, staff_number_id, user_id, other_number, messages, received, sent, first_at, last_at, last_direction)
     SELECT m.lead_id, m.staff_number_id, m.user_id, (array_agg(m.other_number ORDER BY m.sent_at DESC, m.id DESC))[1],
            COUNT(*), COUNT(*) FILTER (WHERE m.direction = 'INBOUND'), COUNT(*) FILTER (WHERE m.direction = 'OUTBOUND'),
            MIN(m.sent_at), MAX(m.sent_at), (array_agg(m.direction ORDER BY m.sent_at DESC, m.id DESC))[1]
       FROM crm_wa_chat_messages m WHERE m.lead_id = ANY($1::int[]) AND m.removed_at IS NULL
      GROUP BY m.lead_id, m.staff_number_id, m.user_id`,
    [ids],
  );
}

/**
 * One timeline entry per lead, staff number and company day, recounted each
 * time its messages change, removed when none are left. No actor, no words.
 */
export async function refreshDayEntries(client, tz, keys) {
  const seen = new Set();
  for (const k of keys) {
    const id = `${k.leadId}:${k.numberId}:${k.day}`;
    if (!k.leadId || seen.has(id)) continue;
    seen.add(id);
    const ref = `wachat:${k.numberId}:${k.day}`;
    const { rows } = await client.query(
      `SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE direction = 'INBOUND')::int AS received,
              COUNT(*) FILTER (WHERE direction = 'OUTBOUND')::int AS sent, MAX(sent_at) AS last_at
         FROM crm_wa_chat_messages WHERE lead_id = $1 AND staff_number_id = $2 AND removed_at IS NULL
          AND (sent_at AT TIME ZONE $3)::date = $4::date`,
      [k.leadId, k.numberId, tz, k.day],
    );
    const t = rows[0];
    if (!t.n) {
      await client.query(`DELETE FROM crm_lead_activities WHERE lead_id = $1 AND external_ref = $2 AND type = 'WHATSAPP_SYNC'`, [k.leadId, ref]);
      continue;
    }
    const { rows: lead } = await client.query('SELECT COALESCE(contact_name, organization_name, ref) AS name FROM crm_leads WHERE id = $1', [k.leadId]);
    const subject = `${t.n} WhatsApp message${t.n === 1 ? '' : 's'} with ${lead[0]?.name || 'this lead'}: ${t.received} received, ${t.sent} sent`;
    await client.query(
      `INSERT INTO crm_lead_activities (lead_id, type, direction, subject, external_ref, meta, occurred_at)
       VALUES ($1, 'WHATSAPP_SYNC', 'INTERNAL', $2, $3, $4, $5)
       ON CONFLICT (lead_id, external_ref) WHERE external_ref IS NOT NULL
       DO UPDATE SET subject = EXCLUDED.subject, meta = EXCLUDED.meta, occurred_at = EXCLUDED.occurred_at
       WHERE crm_lead_activities.type = 'WHATSAPP_SYNC'`,
      [k.leadId, subject, ref, { staff_number_id: k.numberId, day: k.day, messages: t.n, received: t.received, sent: t.sent }, t.last_at],
    );
  }
}

/** Every summary and day entry of these leads, made again from their messages. */
export async function rebuildLeadViews(client, tz, leadIds) {
  const ids = [...new Set(leadIds.filter(Boolean))];
  if (!ids.length) return;
  await rebuildSummaries(client, ids);
  await client.query(`DELETE FROM crm_lead_activities WHERE lead_id = ANY($1::int[]) AND type = 'WHATSAPP_SYNC'`, [ids]);
  const { rows } = await client.query(
    `SELECT DISTINCT lead_id, staff_number_id, (sent_at AT TIME ZONE $2)::date::text AS day
       FROM crm_wa_chat_messages WHERE lead_id = ANY($1::int[]) AND removed_at IS NULL`,
    [ids, tz],
  );
  await refreshDayEntries(client, tz, rows.map((r) => ({ leadId: r.lead_id, numberId: r.staff_number_id, day: r.day })));
}

/** After a lead merge (the last step of mergeRecords' lead branch). */
export async function rebuildAfterLeadMerge(client, survivorId, mergedId) {
  const tz = chatTimeZone(await salesSettings());
  await client.query('DELETE FROM crm_wa_chat_summaries WHERE lead_id = $1', [mergedId]);
  await client.query(`DELETE FROM crm_lead_activities WHERE lead_id = $1 AND type = 'WHATSAPP_SYNC'`, [mergedId]);
  // a message that stayed behind (none should: no unique index holds the lead) follows the survivor
  await client.query('UPDATE crm_wa_chat_messages SET lead_id = $2 WHERE lead_id = $1', [mergedId, survivorId]);
  await rebuildLeadViews(client, tz, [survivorId]);
}

/**
 * Removes messages: the words, file name and the other party's name go; the
 * repeat key and time stay, so the same message never comes back.
 */
export async function removeMessages(client, tz, whereSql, params, { by = null, reason = null } = {}) {
  const n = params.length;
  const { rows } = await client.query(
    `UPDATE crm_wa_chat_messages m SET removed_at = now(), removed_by = $${n + 1}, removed_reason = $${n + 2},
            body = NULL, file_name = NULL, other_name = NULL, from_user_id = NULL
      WHERE m.removed_at IS NULL AND ${whereSql}
      RETURNING m.lead_id, m.staff_number_id, m.sent_at`,
    [...params, by, reason ? String(reason).slice(0, 300) : null],
  );
  if (rows.length) {
    const leads = [...new Set(rows.map((r) => r.lead_id).filter(Boolean))];
    await rebuildSummaries(client, leads);
    await refreshDayEntries(client, tz, rows.filter((r) => r.lead_id).map((r) => ({ leadId: r.lead_id, numberId: r.staff_number_id, day: localDate(new Date(r.sent_at), tz) })));
  }
  return rows.length;
}

// ---------------------------------------------------------------- removal, erasure, keep-for

/** A salesperson removes chats attributed to them, on a lead or a contact, even one they can no longer open. */
export async function removeOwnChats(user, { leadId = null, contactId = null, messageIds = null }) {
  const tz = chatTimeZone(await salesSettings());
  if (!leadId && !contactId && !messageIds?.length) throw badRequest('Say which chats to remove');
  const conds = ['m.user_id = $1'];
  const params = [user.id];
  if (leadId) { params.push(Number(leadId)); conds.push(`m.lead_id = $${params.length}`); }
  if (contactId) { params.push(Number(contactId)); conds.push(`m.contact_id = $${params.length}`); }
  if (messageIds?.length) { params.push(messageIds.map(Number)); conds.push(`m.id = ANY($${params.length}::bigint[])`); }
  return withTransaction(async (client) => {
    const removed = await removeMessages(client, tz, conds.join(' AND '), params, { by: user.id, reason: 'OWN' });
    await recordAuditEvent(client, {
      action: 'WA_CHATS_REMOVED', entityType: leadId ? 'LEAD' : 'CONTACT', entityId: leadId || contactId || null, actorId: user.id,
      summary: `Removed ${removed} synced WhatsApp message${removed === 1 ? '' : 's'} attributed to them`, detail: { removed },
    });
    return { removed };
  });
}

/** The admin role erases the chats with a lead's or contact's numbers, with a reason; optionally never copies them again. */
export async function eraseChats(user, { leadId = null, contactId = null, reason, neverAgain = false }) {
  if (!isAdmin(user)) throw forbidden('Erasing synced chats needs the admin role');
  if (!String(reason || '').trim()) throw badRequest('Give a reason for the erasure');
  const tz = chatTimeZone(await salesSettings());
  let numbers = [];
  let label;
  if (leadId) {
    const { rows } = await query('SELECT ref, phone_normalized, whatsapp_normalized FROM crm_leads WHERE id = $1', [leadId]);
    if (!rows[0]) throw notFound('Lead not found');
    numbers = [rows[0].phone_normalized, rows[0].whatsapp_normalized].filter(Boolean);
    label = rows[0].ref;
  } else if (contactId) {
    const { rows } = await query('SELECT id, phone_normalized, whatsapp_normalized FROM account_contacts WHERE id = $1', [contactId]);
    if (!rows[0]) throw notFound('Contact not found');
    numbers = [rows[0].phone_normalized, rows[0].whatsapp_normalized].filter(Boolean);
    label = `contact ${rows[0].id}`;
  } else throw badRequest('Say which lead or contact');
  return withTransaction(async (client) => {
    const removed = await removeMessages(client, tz,
      leadId ? '(m.lead_id = $1 OR m.other_number = ANY($2::text[]))' : '(m.contact_id = $1 OR m.other_number = ANY($2::text[]))',
      [Number(leadId || contactId), numbers], { by: user.id, reason: String(reason) });
    if (neverAgain) {
      for (const n of numbers) {
        await client.query(
          `INSERT INTO crm_wa_dns_entries (scope, number_normalized, note, created_by) VALUES ('COMPANY', $1, $2, $3) ON CONFLICT DO NOTHING`,
          [n, `Erased from ${label}`, user.id],
        );
      }
    }
    await recordAuditEvent(client, {
      action: 'WA_CHATS_ERASED', entityType: leadId ? 'LEAD' : 'CONTACT', entityId: Number(leadId || contactId), actorId: user.id, reason: String(reason),
      summary: `Erased ${removed} synced WhatsApp message${removed === 1 ? '' : 's'} on ${label}${neverAgain ? '; the numbers are never copied again' : ''}`,
      detail: { removed, never_again: neverAgain },
    });
    return { removed, never_again: neverAgain };
  });
}

/** The daily job: messages past keep-for go (by their own time), chats to link go after 30 days, counts are kept. */
export async function runChatRetention(now = new Date()) {
  const settings = await salesSettings();
  const c = chatSyncSettings(settings);
  const tz = chatTimeZone(settings);
  const day = localDate(now, tz);
  let removed = 0;
  if (c.keepMonths) {
    removed = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `DELETE FROM crm_wa_chat_messages WHERE sent_at < $1::timestamptz - ($2 || ' months')::interval
         RETURNING lead_id, staff_number_id, sent_at`,
        [now, c.keepMonths],
      );
      if (!rows.length) return 0;
      const leads = [...new Set(rows.map((r) => r.lead_id).filter(Boolean))];
      await rebuildSummaries(client, leads);
      await refreshDayEntries(client, tz, rows.filter((r) => r.lead_id).map((r) => ({ leadId: r.lead_id, numberId: r.staff_number_id, day: localDate(new Date(r.sent_at), tz) })));
      const perNumber = new Map();
      for (const r of rows) perNumber.set(r.staff_number_id, (perNumber.get(r.staff_number_id) || 0) + 1);
      for (const [numberId, n] of perNumber) await bumpCount(client, { day, numberId, kind: 'KEEP_FOR_REMOVED', n });
      return rows.length;
    });
  }
  // chats to link: the name and time are kept at most 30 days
  const { rowCount: links } = await query(
    `DELETE FROM crm_wa_chat_links WHERE state = 'OPEN' AND COALESCE(last_at, created_at) < $1::timestamptz - interval '30 days'`, [now],
  );
  await query(`DELETE FROM crm_wa_chat_pending WHERE created_at < $1::timestamptz - interval '30 days'`, [now]);
  await query(`DELETE FROM crm_wa_chat_rate WHERE at < $1::timestamptz - interval '2 hours'`, [now]);
  return { removed, links_removed: links };
}

// ---------------------------------------------------------------- reading on the lead

const STOP_WORDS = /^(stop|unsubscribe|stop all|end|quit|रोकें|बंद करो|बंद करें|मत भेजो)[.!]*$/i;

function presentMessage(m, readable) {
  return {
    id: m.id, staff_number_id: m.staff_number_id, other_number_last4: last4(m.other_number), direction: m.direction, kind: m.kind,
    sent_at: m.sent_at, route: m.route, live: m.live, edited: Boolean(m.edited_at), deleted: Boolean(m.deleted_at),
    user_id: m.user_id, user_name: m.user_id ? m.user_name : null, earlier_holder: !m.user_id,
    readable,
    body: readable && !m.deleted_at ? m.body : null,
    file_name: readable ? m.file_name : null,
    other_name: readable ? m.other_name : null,
  };
}

async function numbersById(ids, ctx) {
  if (!ids.length) return new Map();
  const { rows } = await query(`${NUMBER_SELECT} WHERE n.id = ANY($1::int[])`, [ids]);
  return new Map(rows.map((n) => [n.id, { id: n.id, label: n.label, kind: n.kind, number: shownNumber(n, ctx), state: n.state }]));
}

/** The lead's chips: each salesperson and number that chatted with it, the last time and who wrote last. Never words. */
export async function chipsFor(leadIds, ctx) {
  if (!leadIds.length) return new Map();
  const { rows } = await query(
    `SELECT s.lead_id, s.staff_number_id, s.user_id, u.full_name AS user_name, s.messages, s.last_at, s.last_direction
       FROM crm_wa_chat_summaries s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.lead_id = ANY($1::int[]) ORDER BY s.last_at DESC NULLS LAST`,
    [leadIds],
  );
  const numbers = await numbersById([...new Set(rows.map((r) => r.staff_number_id))], ctx);
  const out = new Map();
  for (const r of rows) {
    if (!out.has(r.lead_id)) out.set(r.lead_id, []);
    out.get(r.lead_id).push({
      staff_number: numbers.get(r.staff_number_id) || null, user_id: r.user_id, user_name: r.user_id ? r.user_name : null,
      earlier_holder: !r.user_id, messages: r.messages, last_at: r.last_at, last_from: r.last_direction === 'INBOUND' ? 'them' : 'us',
    });
  }
  return out;
}

/**
 * The lead's synced chats, newest first, 100 at a time. The words only for
 * those the reading rule lets in; everyone else sees person, number, count
 * and times. A read of someone else's chat is recorded once a day.
 */
export async function leadChats(user, leadId, { before = null, limit = 100 } = {}) {
  const settings = await salesSettings();
  const c = chatSyncSettings(settings);
  if (!c.enabled) return { enabled: false };
  const tz = chatTimeZone(settings);
  const { rows: leads } = await query(
    `SELECT l.id, l.ref, l.owner_user_id, l.department_id, l.phone, l.phone_normalized, l.whatsapp_phone, l.whatsapp_normalized,
            COALESCE(l.contact_name, l.organization_name) AS name, ou.department_id AS owner_department_id
       FROM crm_leads l LEFT JOIN users ou ON ou.id = l.owner_user_id WHERE l.id = $1`,
    [leadId],
  );
  const lead = leads[0];
  if (!lead) throw notFound('Lead not found');
  const ctx = await readerContext(user);
  const params = [leadId];
  let cursor = '';
  if (before) {
    const [at, id] = String(before).split('|');
    if (at && id && !Number.isNaN(Date.parse(at)) && /^\d+$/.test(id)) {
      params.push(at, id);
      cursor = 'AND (m.sent_at, m.id) < ($2::timestamptz, $3::bigint)';
    }
  }
  const size = Math.min(Math.max(Number(limit) || 100, 1), 100);
  const { rows } = await query(
    `SELECT m.*, u.full_name AS user_name FROM crm_wa_chat_messages m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.lead_id = $1 AND m.removed_at IS NULL ${cursor} ORDER BY m.sent_at DESC, m.id DESC LIMIT ${size + 1}`,
    params,
  );
  const page = rows.slice(0, size);
  const rule = { ownerId: lead.owner_user_id, deptId: lead.department_id, ownerDeptId: lead.owner_department_id };
  const messages = page.map((m) => presentMessage(m, mayRead(ctx, { ...rule, attributedUserId: m.user_id })));
  const readOthers = page.filter((m, i) => messages[i].readable && m.user_id !== user.id).map((m) => m.user_id || 0);
  if (readOthers.length) await recordReads(user, { leadId, label: lead.ref }, readOthers, tz);
  const numbers = await numbersById([...new Set(page.map((m) => m.staff_number_id))], ctx);
  const leadNumbers = [lead.phone_normalized, lead.whatsapp_normalized].filter(Boolean);
  const { rows: elsewhere } = leadNumbers.length ? await query(
    `SELECT DISTINCT l.ref FROM crm_wa_chat_messages m JOIN crm_leads l ON l.id = m.lead_id
      WHERE m.other_number = ANY($1::text[]) AND m.lead_id <> $2 AND m.removed_at IS NULL AND l.merged_into_id IS NULL LIMIT 5`,
    [leadNumbers, leadId],
  ) : { rows: [] };
  const { rows: optedOut } = leadNumbers.length ? await query(
    `SELECT address FROM crm_optouts WHERE channel = 'WHATSAPP' AND address = ANY($1::text[]) AND lifted_at IS NULL`, [leadNumbers],
  ) : { rows: [] };
  const waNumber = lead.whatsapp_normalized || lead.phone_normalized;
  const { rows: notice } = await query(
    `SELECT occurred_at FROM crm_lead_activities WHERE lead_id = $1 AND type = 'PRIVACY_NOTICE_SHARED' ORDER BY occurred_at DESC LIMIT 1`, [leadId],
  );
  const stop = page.find((m, i) => messages[i].readable && m.direction === 'INBOUND' && STOP_WORDS.test(String(m.body || '').trim()));
  const myNumbers = await query(`${NUMBER_SELECT} WHERE n.state = 'ON' AND h.user_id = $1 ORDER BY n.id`, [user.id]);
  const usable = [];
  for (const n of myNumbers.rows) {
    if (await numberStores(null, n, settings)) usable.push({ id: n.id, label: n.label, kind: n.kind, number: shownNumber(n, ctx) });
  }
  return {
    enabled: true,
    lead: { id: lead.id, ref: lead.ref, name: lead.name, numbers: { phone: lead.phone ? last4(lead.phone_normalized) : null, whatsapp: lead.whatsapp_phone ? last4(lead.whatsapp_normalized) : null } },
    messages,
    numbers: Object.fromEntries(numbers),
    next_before: rows.length > size ? `${new Date(page[page.length - 1].sent_at).toISOString()}|${page[page.length - 1].id}` : null,
    chips: (await chipsFor([leadId], ctx)).get(leadId) || [],
    elsewhere: elsewhere.map((r) => r.ref),
    whatsapp_link: waNumber && !optedOut.some((o) => o.address === waNumber) ? `https://wa.me/${waNumber}` : null,
    whatsapp_opted_out: Boolean(waNumber && optedOut.some((o) => o.address === waNumber)),
    privacy_notice_sent_at: notice[0]?.occurred_at || null,
    stop_prompt: stop && waNumber && !optedOut.length ? { message_id: stop.id } : null,
    my_numbers: usable,
    // extension 2.1: "Fetch WhatsApp chat", for the person's own extension reading all chats
    extension_all_chats: c.extensionAllChats,
    fetch: fetchStatus(user.id, leadId),
    time_zone: tz,
  };
}

/** Synced chats with an organization's contacts (the deal's WhatsApp dialog, the organization page). The owner is the organization's. */
export async function accountChats(user, accountId, { limit = 100 } = {}) {
  const settings = await salesSettings();
  if (!chatSyncSettings(settings).enabled) return { enabled: false };
  const { rows: acc } = await query(
    `SELECT a.id, a.name, a.owner_user_id, a.department_id, ou.department_id AS owner_department_id
       FROM accounts a LEFT JOIN users ou ON ou.id = a.owner_user_id WHERE a.id = $1`, [accountId],
  );
  if (!acc[0]) throw notFound('Organization not found');
  const ctx = await readerContext(user);
  const { rows } = await query(
    `SELECT m.*, u.full_name AS user_name, ac.full_name AS contact_name FROM crm_wa_chat_messages m
       LEFT JOIN users u ON u.id = m.user_id LEFT JOIN account_contacts ac ON ac.id = m.contact_id
      WHERE m.account_id = $1 AND m.removed_at IS NULL ORDER BY m.sent_at DESC, m.id DESC LIMIT $2`,
    [accountId, Math.min(Math.max(Number(limit) || 100, 1), 100)],
  );
  const rule = { ownerId: acc[0].owner_user_id, deptId: acc[0].department_id, ownerDeptId: acc[0].owner_department_id };
  const messages = rows.map((m) => ({ ...presentMessage(m, mayRead(ctx, { ...rule, attributedUserId: m.user_id })), contact_id: m.contact_id, contact_name: m.contact_name, lead_id: m.lead_id }));
  const readOthers = rows.filter((m, i) => messages[i].readable && m.user_id !== user.id).map((m) => m.user_id || 0);
  if (readOthers.length) await recordReads(user, { contactId: rows[0]?.contact_id || null, label: `organization ${acc[0].id}` }, readOthers, chatTimeZone(settings));
  const numbers = await numbersById([...new Set(rows.map((m) => m.staff_number_id))], ctx);
  return { enabled: true, messages, numbers: Object.fromEntries(numbers) };
}

// ---------------------------------------------------------------- the report

/**
 * Per salesperson and number, in a date range: leads chatted with, messages
 * sent and received, and leads waiting longer than `waitingHours` for a
 * reply. Only the people the viewer may see in the agents report.
 */
export async function chatReport(user, { from, to, waitingHours } = {}) {
  const settings = await salesSettings();
  const c = chatSyncSettings(settings);
  if (!c.enabled) return { enabled: false };
  const tz = chatTimeZone(settings);
  const today = localDate(new Date(), tz);
  const f = /^\d{4}-\d{2}-\d{2}$/.test(String(from || '')) ? from : localDate(new Date(Date.now() - 29 * 86400000), tz);
  const t = /^\d{4}-\d{2}-\d{2}$/.test(String(to || '')) ? to : today;
  const hours = Number(waitingHours) > 0 ? Number(waitingHours) : c.waitingHours;
  const scope = await crmScope(user);
  const ctx = await readerContext(user);
  const params = [f, t, tz, hours];
  const push = (v) => { params.push(v); return `$${params.length}`; };
  const people = scope.all ? '' : `AND (x.user_id = ${push(scope.userId)}${scope.departmentIds?.length ? ` OR pu.department_id = ANY(${push(scope.departmentIds)}::int[])` : ''})`;
  const { rows } = await query(
    `WITH x AS (
       SELECT m.user_id, m.staff_number_id, COUNT(DISTINCT m.lead_id)::int AS leads,
              COUNT(*) FILTER (WHERE m.direction = 'OUTBOUND')::int AS sent, COUNT(*) FILTER (WHERE m.direction = 'INBOUND')::int AS received
         FROM crm_wa_chat_messages m
        WHERE m.removed_at IS NULL AND m.lead_id IS NOT NULL AND m.user_id IS NOT NULL
          AND (m.sent_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date
        GROUP BY m.user_id, m.staff_number_id),
     w AS (
       SELECT s.user_id, s.staff_number_id, COUNT(DISTINCT s.lead_id)::int AS waiting
         FROM crm_wa_chat_summaries s JOIN crm_leads l ON l.id = s.lead_id
        WHERE s.last_direction = 'INBOUND' AND s.last_at < now() - ($4 || ' hours')::interval AND l.merged_into_id IS NULL AND s.user_id IS NOT NULL
        GROUP BY s.user_id, s.staff_number_id)
     SELECT COALESCE(x.user_id, w.user_id) AS user_id, COALESCE(x.staff_number_id, w.staff_number_id) AS staff_number_id, pu.full_name AS user_name,
            COALESCE(x.leads, 0) AS leads, COALESCE(x.sent, 0) AS sent, COALESCE(x.received, 0) AS received, COALESCE(w.waiting, 0) AS waiting
       FROM x FULL JOIN w ON w.user_id = x.user_id AND w.staff_number_id = x.staff_number_id
       JOIN users pu ON pu.id = COALESCE(x.user_id, w.user_id)
      WHERE TRUE ${people.replace(/x\.user_id/g, 'COALESCE(x.user_id, w.user_id)')}
      ORDER BY pu.full_name, staff_number_id`,
    params,
  );
  const numbers = await numbersById([...new Set(rows.map((r) => r.staff_number_id))], ctx);
  return {
    enabled: true, from: f, to: t, waiting_hours: hours, time_zone: tz,
    rows: rows.map((r) => ({ ...r, staff_number: numbers.get(r.staff_number_id) || null })),
    note: 'These figures count only what was synced: chats brought in by chat file or automatic sync. A chat that was never brought in is not counted.',
  };
}

// ---------------------------------------------------------------- the staff number picker for filters

/** Staff numbers for the filter: by person, label and company digits; a personal number by its last four digits only, except for its holder and the admin role. */
export async function numberPicker(user, q = '') {
  const ctx = await readerContext(user);
  const { rows } = await query(`${NUMBER_SELECT} ORDER BY n.id`);
  const term = String(q || '').trim().toLowerCase();
  const digits = term.replace(/\D/g, '');
  const out = [];
  for (const n of rows) {
    const full = n.kind !== 'PERSONAL' || ctx.admin || n.holder_user_id === ctx.id;
    const searchableDigits = full ? n.number_normalized : n.number_normalized.slice(-4);
    const hit = !term
      || String(n.holder_name || '').toLowerCase().includes(term) || String(n.label || '').toLowerCase().includes(term)
      || (digits.length >= (full ? 3 : 4) && (full ? searchableDigits.includes(digits) : searchableDigits === digits.slice(-4) && digits.length === 4));
    if (hit) out.push({ id: n.id, label: n.label, number: shownNumber(n, ctx), kind: n.kind, holder_name: n.holder_name, state: n.state });
  }
  return out.slice(0, 50);
}

// ---------------------------------------------------------------- chat sync's timeline entries that are not messages

/** "WhatsApp opened" and "privacy notice sent": INTERNAL entries that change nothing on the lead. */
export async function noteLeadEntry(user, leadId, type) {
  if (!['WHATSAPP_OPENED', 'PRIVACY_NOTICE_SHARED'].includes(type)) throw badRequest('Unknown entry');
  const subject = type === 'WHATSAPP_OPENED' ? 'Opened the chat in WhatsApp' : 'Sent the privacy notice';
  const { rows } = await query(
    `INSERT INTO crm_lead_activities (lead_id, type, direction, subject, actor_id) VALUES ($1, $2, 'INTERNAL', $3, $4) RETURNING id, occurred_at`,
    [leadId, type, subject, user.id],
  );
  return rows[0];
}

export { userRow as chatUserRow, holdersOf as chatHolders, dnsFor as chatDnsFor, policyAcked as chatPolicyAcked };
