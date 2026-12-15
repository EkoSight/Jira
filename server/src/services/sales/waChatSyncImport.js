/**
 * Part B of WhatsApp chat sync (docs/WHATSAPP_CHAT_SYNC.md): a salesperson
 * brings one exported chat into a lead. The browser opens a .zip itself and
 * sends only the chat text; the server reads it in memory, keeps no file,
 * shows a preview, and saves in one transaction. Bringing the same chat in
 * again adds only what is new.
 */
import { query, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { recordAuditEvent } from '../audit.js';
import { normalizePhone, salesSettings } from './core.js';
import { fingerprint, parseChatExport, senderIsNumber } from './waChatSyncParse.js';
import {
  chatDnsFor, chatSyncSettings, chatTimeZone, getStaffNumber, last4, numberStores, storeChat,
} from './waChatSync.js';

export const FILES_PER_HOUR = 30;

function refusal(code, message, status = 422) {
  const err = conflict(message, { code });
  err.status = status;
  return err;
}

const sample = (m) => ({
  sent_at: m.sentAt ?? m.at ?? null, direction: m.direction, kind: m.kind, body: m.body ? String(m.body).slice(0, 300) : null, file_name: m.fileName, deleted: m.deleted,
});

/**
 * Reads the chat against the lead and the person's number. `save` false is
 * the preview; true saves. Both count the same way, so the preview's figures
 * are what is saved.
 */
export async function importChatFile(user, leadId, input, { save = false } = {}) {
  const settings = await salesSettings();
  const c = chatSyncSettings(settings);
  const tz = chatTimeZone(settings);
  if (!c.enabled) throw refusal('CHAT_SYNC_OFF', 'WhatsApp chat sync is switched off', 409);
  const { rows: rate } = await query(`SELECT COUNT(*)::int AS n FROM crm_wa_chat_rate WHERE user_id = $1 AND at > now() - interval '1 hour'`, [user.id]);
  if (rate[0].n >= FILES_PER_HOUR) throw refusal('RATE', `At most ${FILES_PER_HOUR} chat files an hour can be brought in. Try again later.`, 429);
  const text = String(input.text ?? '');
  if (!text.trim()) throw refusal('NOT_EXPORT', 'The chat file is empty.');

  const number = input.numberId ? await getStaffNumber(null, Number(input.numberId)) : null;
  if (!number || number.state === 'REMOVED' || number.holder_user_id !== user.id) throw badRequest('Choose one of your WhatsApp numbers');
  if (!(await numberStores(null, number, settings))) {
    throw refusal('NUMBER_NOT_ON', 'This number is not switched on. Open My WhatsApp, read the policy and switch it on first.', 409);
  }
  const { rows: leads } = await query(
    `SELECT id, ref, COALESCE(contact_name, organization_name) AS name, phone_normalized, whatsapp_normalized,
            converted_account_id, converted_contact_id, converted_opportunity_id, merged_into_id
       FROM crm_leads WHERE id = $1`, [leadId],
  );
  const lead = leads[0];
  if (!lead || lead.merged_into_id) throw notFound('Lead not found');

  const parsed = parseChatExport(text, tz);
  if (!parsed.ok) throw refusal(parsed.code, parsed.message, parsed.code === 'TOO_BIG' ? 413 : 422);
  const future = parsed.messages.find((m) => m.at.getTime() > Date.now() + 86400000);
  if (future) throw refusal('FUTURE', 'A message in this file is dated more than a day in the future. Check the phone\'s date and time, then export the chat again.');

  // which sender is the salesperson; the other one is the lead
  const senders = parsed.senders;
  const ownName = input.ownName === '' ? '' : (input.ownName ?? null);
  const needs = {};
  if (ownName === null) needs.own_name = true;
  else if (ownName !== '' && !senders.includes(ownName)) throw badRequest('Choose your own name from the names in the file');
  const other = ownName === null ? null : senders.find((s) => s !== ownName) || null;
  const numbers = { phone: lead.phone_normalized, whatsapp: lead.whatsapp_normalized };
  let otherNumber = null;
  let matchedVia = null;
  let otherName = null;
  const otherIsNumber = other && senderIsNumber(other);
  if (otherIsNumber) {
    const n = normalizePhone(other);
    if (n !== numbers.phone && n !== numbers.whatsapp) throw refusal('WRONG_NUMBER', `This chat is with ${last4(n)}, not this lead.`);
    otherNumber = n;
    matchedVia = n === numbers.phone ? 'FILE_PHONE' : 'FILE_WHATSAPP';
  } else if (ownName !== null) {
    // the file names a person: the salesperson confirms it is this lead, and which of its numbers
    otherName = other;
    if (!numbers.phone && !numbers.whatsapp) {
      throw refusal('NO_NUMBER', 'This lead has no phone number, so a chat that shows only a name cannot be tied to it. Add the lead\'s number first.');
    }
    if (numbers.phone && numbers.whatsapp && numbers.phone !== numbers.whatsapp) {
      if (!['phone', 'whatsapp'].includes(input.numberChoice)) needs.number_choice = true;
      else otherNumber = numbers[input.numberChoice];
    } else otherNumber = numbers.phone || numbers.whatsapp;
    if (input.nameTicked !== true) needs.name_tick = true;
    matchedVia = 'FILE_NAME';
  }
  if (otherNumber) {
    const dns = await chatDnsFor(null, otherNumber);
    if (dns.company || dns.persons.has(user.id)) throw refusal('DO_NOT_SYNC', 'This number is on a do-not-sync list, so its chats are not copied.');
  }
  const items = parsed.messages.map((m) => ({
    direction: ownName !== null && m.sender === ownName ? 'OUTBOUND' : 'INBOUND',
    kind: m.kind, body: m.body, fileName: m.fileName, sentAt: m.at, otherName, deleted: m.deleted, edited: m.edited, live: false,
  }));
  const fp = fingerprint(text);
  const base = {
    file_name: input.fileName ? String(input.fileName).slice(0, 200) : null,
    fingerprint: fp, format: parsed.format, day_first: parsed.dayFirst, year_first: parsed.yearFirst, time_zone: tz,
    senders, own_name: ownName, other: otherIsNumber ? { number: last4(otherNumber) } : (otherName ? { name: otherName } : null),
    lead: { id: lead.id, ref: lead.ref, name: lead.name, phone: numbers.phone ? last4(numbers.phone) : null, whatsapp: numbers.whatsapp ? last4(numbers.whatsapp) : null },
    staff_number: { id: number.id, label: number.label },
    first_at: parsed.messages[0].at, last_at: parsed.messages[parsed.messages.length - 1].at,
    not_stored: parsed.skipped,
    warnings: [
      `Times are read as ${tz} time.`,
      ...(number.phone_number_id ? ['This number also syncs automatically. A message that came both ways is matched only when the two times fall in the same minute; otherwise it can show twice.'] : []),
    ],
  };
  const match = {
    leadId: lead.id, contactId: lead.converted_contact_id, accountId: lead.converted_account_id, opportunityId: lead.converted_opportunity_id, matchedVia,
  };
  if (Object.keys(needs).length || !otherNumber) {
    if (save) throw badRequest('Answer the questions in the preview first', { needs });
    return { ...base, needs, counts: { messages: items.length }, first: items.slice(0, 3).map(sample), last: items.slice(-3).map(sample) };
  }
  const store = (client, importId) => storeChat(client, {
    number, settings, otherNumber, match, route: 'FILE', items, dryRun: !save, viewer: user, importId,
  });
  if (!save) {
    const r = await store({ query }, null);
    return { ...base, needs: {}, counts: countsOut(items.length, r.counts), first: items.slice(0, 3).map(sample), last: items.slice(-3).map(sample) };
  }
  return withTransaction(async (client) => {
    const { rows: imp } = await client.query(
      `INSERT INTO crm_wa_chat_imports (staff_number_id, user_id, lead_id, file_name, fingerprint, own_name, other_name, name_ticked, other_number, first_at, last_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [number.id, user.id, lead.id, base.file_name, fp, ownName || null, otherName, input.nameTicked === true, otherNumber, base.first_at, base.last_at],
    );
    const r = await store(client, imp[0].id);
    const counts = countsOut(items.length, r.counts);
    await client.query('UPDATE crm_wa_chat_imports SET counts = $2 WHERE id = $1', [imp[0].id, counts]);
    await client.query('INSERT INTO crm_wa_chat_rate (user_id) VALUES ($1)', [user.id]);
    await recordAuditEvent(client, {
      action: 'WA_CHAT_IMPORTED', entityType: 'LEAD', entityId: lead.id, actorId: user.id,
      summary: `Chat file brought into ${lead.ref} from WhatsApp number ${last4(number.number_normalized)}: ${counts.new} new of ${counts.messages}`,
      detail: { counts, name_ticked: input.nameTicked === true, staff_number_id: number.id, import_id: imp[0].id },
    });
    return { ...base, needs: {}, saved: true, import_id: imp[0].id, counts };
  });
}

const countsOut = (messages, c) => ({
  messages, new: c.added, already: c.already, removed_before: c.removed_before, too_old: c.too_old, blocked: c.blocked,
});
