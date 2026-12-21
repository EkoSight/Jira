/**
 * WhatsApp chat sync's routes (docs/WHATSAPP_CHAT_SYNC.md).
 *
 * Two routers:
 *   - `myWhatsAppRoutes` at /sales/my-whatsapp, mounted before the check-in
 *     guard: pausing, removing one's own chats and the do-not-sync list must
 *     work without checking in for the day. Signed in, with crm.view.
 *   - `chatSyncRoutes` at /sales, behind the same guards as the rest of the CRM.
 */
import express, { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, conflict, forbidden, notFound } from '../lib/errors.js';
import { requirePermission } from '../middleware/auth.js';
import { query } from '../db/pool.js';
import { assertVisible, salesSettings } from '../services/sales/core.js';
import { WHATSAPP_NOTICE_SUGGESTED, noticeMissing, publishedNotice } from '../services/sales/callingCare.js';
import {
  KEEP_SUGGESTED_MONTHS, STAFF_POLICY_SUGGESTED, accountChats, addDoNotSync, addStaffNumber, chatReport, chatSyncSettings,
  editStaffNumber, eraseChats, handOverNumber, leadChats, listDoNotSync, listStaffNumbers, myWhatsApp, noteLeadEntry, numberPicker,
  pauseNumber, publishedWhatsappParagraph, removeDoNotSync, removeOwnChats, removeStaffNumber, setOfficialRoute, switchOnBlockers,
  switchOnNumber, withdrawAgreement,
} from '../services/sales/waChatSync.js';
import { importChatFile } from '../services/sales/waChatSyncImport.js';
import { linkChat, notALead, requestHistory, undoNotALead } from '../services/sales/waChatSyncWebhook.js';
import { createPairingCode, endExtensionSession, listExtensionSessions, moveChatsToLead } from '../services/sales/waChatSyncExtension.js';
import { extensionPackage } from '../services/sales/waChatSyncExtensionPackage.js';
import { queueFetch } from '../services/sales/waChatSyncFetch.js';
import { config } from '../config.js';
import { canWorkLead, visibleLead } from './sales.js';

const settingsOnly = requirePermission('crm.settings');
const id = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw notFound('Not found');
  return n;
};

async function chatSyncOn() {
  if (!chatSyncSettings(await salesSettings()).enabled) throw conflict('WhatsApp chat sync is switched off', { code: 'CHAT_SYNC_OFF' });
}

// ---------------------------------------------------------------- My WhatsApp (no check-in needed)

export const myWhatsAppRoutes = Router();

myWhatsAppRoutes.get('/', asyncHandler(async (req, res) => res.json(await myWhatsApp(req.currentUser))));

myWhatsAppRoutes.post('/numbers/:id/on', asyncHandler(async (req, res) => {
  const { version } = z.object({ version: z.number().int() }).parse(req.body || {});
  await switchOnNumber(req.currentUser, id(req.params.id), version);
  res.json(await myWhatsApp(req.currentUser));
}));

myWhatsAppRoutes.post('/numbers/:id/pause', asyncHandler(async (req, res) => {
  await pauseNumber(req.currentUser, id(req.params.id));
  res.json(await myWhatsApp(req.currentUser));
}));

myWhatsAppRoutes.post('/numbers/:id/withdraw', asyncHandler(async (req, res) => {
  const { choice } = z.object({ choice: z.enum(['KEEP', 'REMOVE']) }).parse(req.body || {});
  res.json(await withdrawAgreement(req.currentUser, id(req.params.id), choice));
}));

myWhatsAppRoutes.get('/do-not-sync', asyncHandler(async (req, res) => {
  res.json({ entries: await listDoNotSync(req.currentUser, { scope: 'PERSON' }) });
}));

myWhatsAppRoutes.post('/do-not-sync', asyncHandler(async (req, res) => {
  const data = z.object({ number: z.string().min(1).max(40), note: z.string().max(200).nullable().optional(), remove_existing: z.boolean().optional() }).parse(req.body || {});
  res.status(201).json(await addDoNotSync(req.currentUser, { scope: 'PERSON', number: data.number, note: data.note, removeExisting: data.remove_existing === true }));
}));

myWhatsAppRoutes.post('/do-not-sync/:id/remove', asyncHandler(async (req, res) => res.json(await removeDoNotSync(req.currentUser, id(req.params.id)))));

/** A chat with no number: "Not a lead" removes its name and time at once; undo offers it again. */
myWhatsAppRoutes.post('/links/:id/not-a-lead', asyncHandler(async (req, res) => res.json(await notALead(req.currentUser, id(req.params.id)))));
myWhatsAppRoutes.post('/links/:id/undo', asyncHandler(async (req, res) => res.json(await undoNotALead(req.currentUser, id(req.params.id)))));

/** A salesperson removes chats attributed to them, even on a lead they can no longer open. */
myWhatsAppRoutes.post('/remove', asyncHandler(async (req, res) => {
  const data = z.object({
    lead_id: z.number().int().positive().nullable().optional(), contact_id: z.number().int().positive().nullable().optional(),
    message_ids: z.array(z.coerce.number().int().positive()).max(500).optional(),
  }).parse(req.body || {});
  res.json(await removeOwnChats(req.currentUser, { leadId: data.lead_id, contactId: data.contact_id, messageIds: data.message_ids }));
}));

// Part D: the WhatsApp Web extension. A one-time code to pair it with one of my numbers; my sign-ins.
myWhatsAppRoutes.post('/numbers/:id/extension-code', requirePermission('crm.activity.log'), asyncHandler(async (req, res) => {
  res.status(201).json(await createPairingCode(req.currentUser, id(req.params.id)));
}));

myWhatsAppRoutes.get('/extension-sessions', asyncHandler(async (req, res) => {
  res.json({ sessions: await listExtensionSessions({ userId: req.currentUser.id }) });
}));

myWhatsAppRoutes.post('/extension-sessions/:id/end', asyncHandler(async (req, res) => res.json(await endExtensionSession(req.currentUser, id(req.params.id)))));

/** The extension as a .zip, made for this server's address. */
myWhatsAppRoutes.get('/extension.zip', requirePermission('crm.activity.log'), asyncHandler(async (req, res) => {
  await chatSyncOn();
  if (!chatSyncSettings(await salesSettings()).extensionAllowed) throw conflict('The WhatsApp Web extension is not allowed', { code: 'EXTENSION_OFF' });
  const apiBase = `${req.protocol}://${req.get('host')}${config.apiPrefix}`;
  const pkg = extensionPackage(apiBase);
  res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${pkg.fileName}"`, 'Cache-Control': 'no-store' });
  res.send(pkg.zip);
}));

// ---------------------------------------------------------------- settings, numbers, report (behind check-in)

const router = Router();
export default router;

/** The chat sync card in Settings: always there for people with crm.settings. */
router.get('/wa-chat/settings', settingsOnly, asyncHandler(async (req, res) => {
  const settings = await salesSettings();
  const calls = settings.calls || {};
  res.json({
    settings: chatSyncSettings(settings),
    blockers: switchOnBlockers(settings),
    notice: {
      draft_paragraph: calls.privacyNotice?.whatsapp || { en: '', hi: '' },
      published_paragraph: publishedWhatsappParagraph(settings),
      published: Boolean(publishedNotice(calls)),
      missing: noticeMissing(calls),
    },
    suggested: { staff_policy: STAFF_POLICY_SUGGESTED, customer_paragraph: WHATSAPP_NOTICE_SUGGESTED, keep_months: KEEP_SUGGESTED_MONTHS },
  });
}));

router.get('/wa-chat/numbers', settingsOnly, asyncHandler(async (req, res) => {
  res.json(await listStaffNumbers(req.currentUser, { includeRemoved: req.query.removed === '1' }));
}));

/** Suggestions for a person's number: their profile phone and the SIM numbers of phones they use. */
router.get('/wa-chat/numbers/suggestions', settingsOnly, asyncHandler(async (req, res) => {
  const userId = id(req.query.user_id);
  const { rows: u } = await query('SELECT phone FROM users WHERE id = $1', [userId]);
  const { rows: sims } = await query(
    `SELECT DISTINCT sim_number FROM crm_call_devices WHERE signed_in_user_id = $1 AND sim_number IS NOT NULL AND sim_number <> ''`, [userId],
  );
  res.json({ suggestions: [...new Set([u[0]?.phone, ...sims.map((s) => s.sim_number)].filter(Boolean))] });
}));

const numberBody = z.object({
  number: z.string().min(6).max(40), label: z.string().max(80).nullable().optional(), kind: z.enum(['COMPANY', 'PERSONAL']).default('COMPANY'),
  business_app: z.boolean().optional(), user_id: z.number().int().positive(), from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

router.post('/wa-chat/numbers', settingsOnly, asyncHandler(async (req, res) => {
  const data = numberBody.parse(req.body || {});
  const n = await addStaffNumber(req.currentUser, data);
  res.status(201).json({ id: n.id });
}));

router.patch('/wa-chat/numbers/:id', settingsOnly, asyncHandler(async (req, res) => {
  const data = z.object({ label: z.string().max(80).nullable().optional(), business_app: z.boolean().optional() }).parse(req.body || {});
  const n = await editStaffNumber(req.currentUser, id(req.params.id), data);
  res.json({ id: n.id });
}));

router.post('/wa-chat/numbers/:id/hand-over', settingsOnly, asyncHandler(async (req, res) => {
  const data = z.object({ user_id: z.number().int().positive(), from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.body || {});
  const n = await handOverNumber(req.currentUser, id(req.params.id), data);
  res.json({ id: n.id });
}));

router.post('/wa-chat/numbers/:id/pause', settingsOnly, asyncHandler(async (req, res) => {
  await pauseNumber(req.currentUser, id(req.params.id));
  res.json({ paused: true });
}));

router.post('/wa-chat/numbers/:id/remove', settingsOnly, asyncHandler(async (req, res) => res.json(await removeStaffNumber(req.currentUser, id(req.params.id)))));

/** Part C: the official route's ids for a company number. */
router.post('/wa-chat/numbers/:id/official', settingsOnly, asyncHandler(async (req, res) => {
  const data = z.object({
    phone_number_id: z.string().max(40), waba_id: z.string().max(40), token_env: z.string().max(80).nullable().optional(),
    connected_at: z.string().max(40), history_by_partner: z.boolean().optional(),
  }).parse(req.body || {});
  const n = await setOfficialRoute(req.currentUser, id(req.params.id), data);
  res.json({ id: n.id });
}));

/** Part C: the one history import, within 24 hours of connecting, where TaskFlow holds the token. */
router.post('/wa-chat/numbers/:id/history', settingsOnly, asyncHandler(async (req, res) => res.json(await requestHistory(req.currentUser, id(req.params.id)))));

/** Part C: ties a chat with no number to a lead or contact the salesperson may see. */
router.post('/wa-chat/links/:id/link', requirePermission('crm.activity.log'), asyncHandler(async (req, res) => {
  await chatSyncOn();
  const data = z.object({
    lead_id: z.number().int().positive().optional(), contact_id: z.number().int().positive().optional(), number_choice: z.enum(['phone', 'whatsapp']).optional(),
  }).refine((d) => Boolean(d.lead_id) !== Boolean(d.contact_id), { message: 'Choose a lead or a contact' }).parse(req.body || {});
  let lead = null;
  let contact = null;
  if (data.lead_id) lead = await visibleLead(req, data.lead_id);
  else {
    const { rows } = await query('SELECT id, account_id, phone_normalized, whatsapp_normalized FROM account_contacts WHERE id = $1 AND is_active = TRUE', [data.contact_id]);
    if (!rows[0]) throw notFound('Contact not found');
    await assertVisible(req.currentUser, 'account', rows[0].account_id, 'Organization');
    contact = rows[0];
  }
  res.json(await linkChat(req.currentUser, id(req.params.id), { lead, contact, numberChoice: data.number_choice || null }));
}));

/** Part D: every open WhatsApp Web extension sign-in, for the settings card; End stops one at once. */
router.get('/wa-chat/extension-sessions', settingsOnly, asyncHandler(async (req, res) => res.json({ sessions: await listExtensionSessions() })));
router.post('/wa-chat/extension-sessions/:id/end', settingsOnly, asyncHandler(async (req, res) => res.json(await endExtensionSession(req.currentUser, id(req.params.id)))));

router.get('/wa-chat/do-not-sync', asyncHandler(async (req, res) => {
  const scope = req.query.scope === 'COMPANY' ? 'COMPANY' : 'PERSON';
  res.json({ entries: await listDoNotSync(req.currentUser, { scope, userId: req.query.user_id ? Number(req.query.user_id) : null }) });
}));

router.post('/wa-chat/do-not-sync', settingsOnly, asyncHandler(async (req, res) => {
  const data = z.object({
    number: z.string().min(1).max(40), note: z.string().max(200).nullable().optional(), remove_existing: z.boolean().optional(), reason: z.string().max(300).nullable().optional(),
  }).parse(req.body || {});
  res.status(201).json(await addDoNotSync(req.currentUser, { scope: 'COMPANY', number: data.number, note: data.note, removeExisting: data.remove_existing === true, reason: data.reason }));
}));

router.post('/wa-chat/do-not-sync/:id/remove', settingsOnly, asyncHandler(async (req, res) => res.json(await removeDoNotSync(req.currentUser, id(req.params.id)))));

router.get('/wa-chat/report', asyncHandler(async (req, res) => {
  res.json(await chatReport(req.currentUser, { from: req.query.from, to: req.query.to, waitingHours: req.query.waiting_hours }));
}));

router.get('/wa-chat/number-picker', asyncHandler(async (req, res) => {
  await chatSyncOn();
  res.json({ numbers: await numberPicker(req.currentUser, req.query.q) });
}));

// ---------------------------------------------------------------- on the lead

router.get('/leads/:id/wa-chats', asyncHandler(async (req, res) => {
  const lead = await visibleLead(req, id(req.params.id));
  res.json(await leadChats(req.currentUser, lead.id, { before: req.query.before || null }));
}));

// chat files come as plain text (the browser opens a .zip itself): at most 5 MB, read in memory, never kept
const chatText = express.text({ type: 'text/plain', limit: '5mb' });
function readChatText(req, res, next) {
  const type = String(req.headers['content-type'] || '').toLowerCase();
  if (type.includes('zip') || type.includes('octet-stream') || type.includes('multipart')) {
    return res.status(415).json({ error: 'Send the chat text, not the .zip. Open the zip on the phone or let TaskFlow read it in the browser.', code: 'ZIP' });
  }
  return chatText(req, res, (err) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'This chat file is larger than 5 MB. Export the chat again without media, or export a shorter part.', code: 'TOO_BIG' });
    if (err) return next(err);
    if (typeof req.body !== 'string') return res.status(415).json({ error: 'Send the chat file as text/plain.', code: 'NOT_TEXT' });
    if (req.body.startsWith('PK\u0003\u0004')) return res.status(415).json({ error: 'This is a .zip. TaskFlow reads the chat text out of it in the browser; send that text.', code: 'ZIP' });
    return next();
  });
}

const importMeta = (q) => ({
  numberId: Number(q.number_id) || null,
  ownName: q.own_name === undefined ? null : String(q.own_name).slice(0, 80),
  numberChoice: q.number_choice ? String(q.number_choice) : null,
  nameTicked: q.name_ticked === '1' || q.name_ticked === 'true',
  fileName: q.file_name ? String(q.file_name).slice(0, 200) : null,
});

async function importGuard(req) {
  const lead = await visibleLead(req, id(req.params.id));
  if (!canWorkLead(req.currentUser, lead)) throw forbidden('Only someone who can work this lead can add a chat to it');
  return lead;
}

router.post('/leads/:id/wa-chats/preview', requirePermission('crm.activity.log'), readChatText, asyncHandler(async (req, res) => {
  const lead = await importGuard(req);
  res.json(await importChatFile(req.currentUser, lead.id, { ...importMeta(req.query), text: req.body }, { save: false }));
}));

router.post('/leads/:id/wa-chats/import', requirePermission('crm.activity.log'), readChatText, asyncHandler(async (req, res) => {
  const lead = await importGuard(req);
  res.status(201).json(await importChatFile(req.currentUser, lead.id, { ...importMeta(req.query), text: req.body }, { save: true }));
}));

router.post('/leads/:id/wa-chats/erase', asyncHandler(async (req, res) => {
  const lead = await visibleLead(req, id(req.params.id));
  const data = z.object({ reason: z.string().min(3).max(300), never_again: z.boolean().optional() }).parse(req.body || {});
  res.json(await eraseChats(req.currentUser, { leadId: lead.id, reason: data.reason, neverAgain: data.never_again === true }));
}));

/** "Message on WhatsApp" was used: an INTERNAL entry that changes nothing on the lead. */
router.post('/leads/:id/wa-chats/opened', requirePermission('crm.activity.log'), asyncHandler(async (req, res) => {
  await chatSyncOn();
  const lead = await visibleLead(req, id(req.params.id));
  res.status(201).json(await noteLeadEntry(req.currentUser, lead.id, 'WHATSAPP_OPENED'));
}));

/**
 * "Fetch WhatsApp chat" (extension 2.1): asks the person's own WhatsApp Web
 * extension, reading all chats, to fetch this lead's chat now.
 */
router.post('/leads/:id/wa-chats/fetch', requirePermission('crm.activity.log'), asyncHandler(async (req, res) => {
  const c = chatSyncSettings(await salesSettings());
  if (!c.enabled) throw conflict('WhatsApp chat sync is switched off', { code: 'CHAT_SYNC_OFF' });
  if (!c.extensionAllChats) throw conflict('"Read all chats" is not switched on for the WhatsApp Web extension', { code: 'ALL_CHATS_OFF' });
  const lead = await visibleLead(req, id(req.params.id));
  const numbers = [lead.whatsapp_normalized, lead.phone_normalized].filter((n) => /^\d{8,15}$/.test(String(n || '')));
  if (!numbers.length) throw conflict('This lead has no phone number to look for', { code: 'NO_NUMBER' });
  const { rows: sessions } = await query(
    `SELECT browser_label, last_used_at, staff_number_id FROM crm_wa_ext_sessions WHERE user_id = $1 AND ended_at IS NULL AND expires_at > now() ORDER BY last_used_at DESC`,
    [req.currentUser.id],
  );
  if (!sessions.length) throw conflict('Your WhatsApp Web extension is not signed in. Pair it in My WhatsApp.', { code: 'NO_EXTENSION' });
  // several leads with the number: what is already in TaskFlow moves to this one now
  await moveChatsToLead(req.currentUser, lead.id, numbers, sessions.map((s) => s.staff_number_id));
  const f = queueFetch(req.currentUser.id, lead.id, numbers);
  res.status(202).json({ queued: true, id: f.id, sessions: sessions.map((s) => ({ label: s.browser_label, last_used_at: s.last_used_at })) });
}));

/** The salesperson sent the privacy notice (the existing share button): recorded with its time. */
router.post('/leads/:id/privacy-notice-sent', requirePermission('crm.activity.log'), asyncHandler(async (req, res) => {
  const lead = await visibleLead(req, id(req.params.id));
  res.status(201).json(await noteLeadEntry(req.currentUser, lead.id, 'PRIVACY_NOTICE_SHARED'));
}));

// ---------------------------------------------------------------- organizations and contacts

router.get('/accounts/:id/wa-chats', asyncHandler(async (req, res) => {
  const accountId = id(req.params.id);
  await assertVisible(req.currentUser, 'account', accountId, 'Organization');
  res.json(await accountChats(req.currentUser, accountId));
}));

router.post('/contacts/:id/wa-chats/erase', asyncHandler(async (req, res) => {
  const contactId = id(req.params.id);
  const { rows } = await query('SELECT account_id FROM account_contacts WHERE id = $1', [contactId]);
  if (!rows[0]) throw notFound('Contact not found');
  await assertVisible(req.currentUser, 'account', rows[0].account_id, 'Organization');
  const data = z.object({ reason: z.string().min(3).max(300), never_again: z.boolean().optional() }).parse(req.body || {});
  res.json(await eraseChats(req.currentUser, { contactId, reason: data.reason, neverAgain: data.never_again === true }));
}));

