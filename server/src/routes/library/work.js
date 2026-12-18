/**
 * Company library, phase 3: the library where the work is (docs/LIBRARY.md,
 * docs/API.md "Company library, phase 3"). Under /library, behind the same
 * mount as the rest (check-in, the Library switch, library.view).
 *
 *   GET  /dates                                the Dates view
 *   GET  /items/:id/work                       a document's key dates, follow, links
 *   POST /items/:id/dates                      a key date (patents and trademarks; the document's editors)
 *   PATCH /items/:id/dates/:dateId             change it, or mark it done / not done
 *   POST /items/:id/dates/:dateId/end          remove it from the document (ended, kept)
 *   PUT|DELETE /items/:id/watch                follow / stop following its dates (yourself only)
 *   GET  /items/:id/links                      Where it's used (records the caller can see)
 *   POST /items/:id/links                      link it to a record the caller can see
 *   POST /items/:id/links/:linkId/end          unlink (who linked it, the document's editors)
 *   GET  /records/search                       records the caller can see, for the link picker
 *   GET  /records/:type/:id/documents          the Documents card on a record
 *   GET  /items/:id/send/people                Send to a colleague: who can be picked
 *   POST /items/:id/send                       a bell notice to each (never Chat, never email)
 *   GET  /checkups                             Check-ups across the spaces the caller manages
 *   GET  /items/:id/also-linked                (4) Also linked from: where its address already appears
 *
 * A hidden document, record or key date answers exactly like one never used:
 * 404 { error: 'Not found' }. Visible but not allowed answers 403 in plain
 * words, with details.code. The history holds ids and codes, never a note,
 * an address or a place's name.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { HttpError, asyncHandler, notFound } from '../../lib/errors.js';
import { makeLimiter } from '../../lib/limits.js';
import { notify } from '../../services/activity.js';
import { searchLinks } from '../../services/todos/links.js';
import { canSeeRecord } from '../../services/workspace/access.js';
import { replanRecord } from '../../services/workspace/reminders.js';
import '../../services/library/reminders.js';
import {
  KEY_DATE_KINDS, KEY_NOTE_MAX, LINK_RECORD_TYPES, RECORD_WORDS, REMIND_DAYS_MAX, hasKeyDates,
} from '../../../../shared/libraryWork.js';
import { kindLabel } from '../../../../shared/libraryKinds.js';
import { NOT_FOUND, canEditItem, idOf, scopeFor, visibleItem, visibleSpace } from '../../services/library/access.js';
import { logActivity } from '../../services/library/activity.js';
import { companyDay } from '../../services/library/dates.js';
import { alsoLinkedFrom } from '../../services/library/alsoLinked.js';
import {
  DATES_WITHIN_MAX, checkups, dateRows, documentAudience, isWatching, itemLinks, keyDatesOf, recordDocuments, visibleRecord,
} from '../../services/library/work.js';

const router = Router();

const anId = z.number().int().positive().max(2147483647);
const validDay = (s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const day = z.string({ required_error: 'Choose the date' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'Write dates as 2027-03-31').refine(validDay, 'That date does not exist');
const blank = (v) => (typeof v === 'string' && v.trim() === '' ? null : v);
const oneValue = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
const refuse = (status, message, code) => new HttpError(status, message, { code });
const noAddress = (value, what) => {
  if (typeof value === 'string' && value.includes('://')) throw refuse(400, `Leave web addresses out of the ${what}`, 'HOLDS_ADDRESS');
};
const replan = (id) => replanRecord('LIBRARY_ITEM', id);
const EDIT_WORDS = 'Only the document\'s owner, the person who added it and the space\'s managers can change its key dates';

// ---------------------------------------------------------------- the Dates view

/**
 * GET /dates?within=90&space_id=&mine=1: every date that matters, nearest
 * first, from today to `within` days ahead (1 to 365), for the documents the
 * caller can see; key dates not marked done stay 60 days after they pass.
 */
router.get('/dates', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const withinValue = oneValue(req.query.within);
  const within = withinValue === undefined ? 90 : Number(withinValue);
  if (!Number.isInteger(within) || within < 1 || within > DATES_WITHIN_MAX) throw refuse(400, `Choose a number of days from 1 to ${DATES_WITHIN_MAX}`, 'BAD_WITHIN');
  const spaceParam = oneValue(req.query.space_id);
  const space = spaceParam === undefined || spaceParam === '' ? null : await visibleSpace(scope, String(spaceParam));
  const mine = ['1', 'true'].includes(oneValue(req.query.mine));
  res.json({
    today: await companyDay(scope),
    within,
    dates: await dateRows(req.currentUser, scope, { within, spaceId: space?.id ?? null, mine }),
  });
}));

// ---------------------------------------------------------------- one document's work

/** GET /items/:id/work: key dates, whether the caller follows its dates, and Where it's used. */
router.get('/items/:id/work', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const today = await companyDay(scope);
  const editor = canEditItem(scope, req.currentUser, item);
  res.json({
    key_dates: hasKeyDates(item.kind) || await hasAnyKeyDate(item.id) ? await keyDatesOf(item.id, today) : [],
    watching: await isWatching(item.id, req.currentUser.id),
    links: await itemLinks(req.currentUser, scope, item),
    can: { add_dates: editor && hasKeyDates(item.kind), edit_dates: editor, link: true, follow: true },
  });
}));

async function hasAnyKeyDate(itemId) {
  const { rows } = await query('SELECT 1 FROM library_item_dates WHERE item_id = $1 AND ended_at IS NULL LIMIT 1', [itemId]);
  return rows.length > 0;
}

const keyDateBody = {
  kind: z.enum(KEY_DATE_KINDS, { errorMap: () => ({ message: 'Choose what the date is: filing, examination, reply due, hearing, renewal, fee due or other' }) }),
  due_on: day,
  remind_days: z.number({ invalid_type_error: 'Say how many days before to remind' }).int().min(0, `Remind 0 to ${REMIND_DAYS_MAX} days before`).max(REMIND_DAYS_MAX, `Remind 0 to ${REMIND_DAYS_MAX} days before`),
  note: z.preprocess(blank, z.string().trim().max(KEY_NOTE_MAX, `Keep the note to ${KEY_NOTE_MAX} characters`).nullable()),
};

/** The key date, visible because its document is, else 404. */
async function visibleKeyDate(item, dateId, c) {
  const id = idOf(dateId);
  if (!id) throw notFound(NOT_FOUND);
  const { rows: [k] } = await (c || { query }).query('SELECT * FROM library_item_dates WHERE id = $1 AND item_id = $2 AND ended_at IS NULL', [id, item.id]);
  if (!k) throw notFound(NOT_FOUND);
  return k;
}

const answerDates = async (req, item) => ({ key_dates: await keyDatesOf(item.id, await companyDay(await scopeFor(req))) });

/**
 * POST /items/:id/dates { kind, due_on, remind_days?, note? } → 201 { key_date, key_dates }:
 * a patent's or trademark's key date, with its own reminder (14 days before
 * unless chosen). The document's editors. Another kind of document answers
 * 400 KEY_DATES_KIND.
 */
router.post('/items/:id/dates', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  if (!canEditItem(scope, req.currentUser, item)) throw refuse(403, EDIT_WORDS, 'NOT_EDITOR');
  if (!hasKeyDates(item.kind)) throw refuse(400, `Key dates are kept for patents and trademarks; this is ${/^[AEIOU]/.test(kindLabel(item.kind)) ? 'an' : 'a'} ${kindLabel(item.kind)}`, 'KEY_DATES_KIND');
  const body = z.object({ ...keyDateBody, remind_days: keyDateBody.remind_days.optional(), note: keyDateBody.note.optional() }).parse(req.body || {});
  noAddress(body.note, 'note');
  const id = await withTransaction(async (c) => {
    const { rows: [k] } = await c.query(
      `INSERT INTO library_item_dates (item_id, kind, due_on, remind_days, note, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [item.id, body.kind, body.due_on, body.remind_days ?? 14, body.note ?? null, req.currentUser.id],
    );
    // the kind and the date only: never the note
    await logActivity(c, {
      space_id: item.space_id, folder_id: item.folder_id, item_id: item.id, actor_id: req.currentUser.id, action: 'KEY_DATE_ADDED',
      detail: { key_date_id: k.id, kind: body.kind, due_on: body.due_on, remind_days: body.remind_days ?? 14 },
    });
    return k.id;
  });
  await replan(item.id);
  const out = await answerDates(req, item);
  res.status(201).json({ key_date: out.key_dates.find((k) => k.id === id), ...out });
}));

/** PATCH /items/:id/dates/:dateId { kind?, due_on?, remind_days?, note?, done? } → { key_date, key_dates }. */
router.patch('/items/:id/dates/:dateId', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const k = await visibleKeyDate(item, req.params.dateId);
  if (!canEditItem(scope, req.currentUser, item)) throw refuse(403, EDIT_WORDS, 'NOT_EDITOR');
  const body = z.object({
    kind: keyDateBody.kind.optional(), due_on: day.optional(), remind_days: keyDateBody.remind_days.optional(), note: keyDateBody.note.optional(),
    done: z.boolean().optional(),
  }).parse(req.body || {});
  noAddress(body.note, 'note');
  await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_item_dates WHERE id = $1 FOR UPDATE', [k.id]);
    const changes = {};
    for (const key of ['kind', 'due_on', 'remind_days']) {
      if (body[key] !== undefined && body[key] !== row[key]) changes[key] = { from: row[key], to: body[key] };
    }
    const noteChanged = body.note !== undefined && (body.note ?? null) !== (row.note ?? null);
    const doneChanged = body.done !== undefined && body.done !== Boolean(row.done_at);
    if (!Object.keys(changes).length && !noteChanged && !doneChanged) return;
    await c.query(
      `UPDATE library_item_dates SET kind = $2, due_on = $3, remind_days = $4, note = $5,
              done_at = CASE WHEN $6::boolean IS NULL THEN done_at WHEN $6 THEN COALESCE(done_at, now()) ELSE NULL END,
              done_by = CASE WHEN $6::boolean IS NULL THEN done_by WHEN $6 THEN COALESCE(done_by, $7) ELSE NULL END,
              updated_at = now()
        WHERE id = $1`,
      [row.id, body.kind ?? row.kind, body.due_on ?? row.due_on, body.remind_days ?? row.remind_days,
        body.note !== undefined ? body.note ?? null : row.note, doneChanged ? body.done : null, req.currentUser.id],
    );
    const base = { space_id: item.space_id, folder_id: item.folder_id, item_id: item.id, actor_id: req.currentUser.id };
    if (Object.keys(changes).length || noteChanged) {
      await logActivity(c, { ...base, action: 'KEY_DATE_CHANGED', detail: { key_date_id: row.id, changes, ...(noteChanged ? { note_changed: true } : {}) } });
    }
    if (doneChanged) await logActivity(c, { ...base, action: body.done ? 'KEY_DATE_DONE' : 'KEY_DATE_REOPENED', detail: { key_date_id: row.id, kind: body.kind ?? row.kind } });
  });
  await replan(item.id);
  const out = await answerDates(req, item);
  res.json({ key_date: out.key_dates.find((x) => x.id === k.id) || null, ...out });
}));

/** POST /items/:id/dates/:dateId/end → { key_dates }: taken off the document; the row is kept, ended. */
router.post('/items/:id/dates/:dateId/end', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const k = await visibleKeyDate(item, req.params.dateId);
  if (!canEditItem(scope, req.currentUser, item)) throw refuse(403, EDIT_WORDS, 'NOT_EDITOR');
  await withTransaction(async (c) => {
    const { rowCount } = await c.query('UPDATE library_item_dates SET ended_at = now(), ended_by = $2, updated_at = now() WHERE id = $1 AND ended_at IS NULL', [k.id, req.currentUser.id]);
    if (rowCount) {
      await logActivity(c, {
        space_id: item.space_id, folder_id: item.folder_id, item_id: item.id, actor_id: req.currentUser.id, action: 'KEY_DATE_ENDED',
        detail: { key_date_id: k.id, kind: k.kind, due_on: k.due_on },
      });
    }
  });
  await replan(item.id);
  res.json(await answerDates(req, item));
}));

// ---------------------------------------------------------------- following its dates (yourself only)

/**
 * PUT /items/:id/watch → { watching: true }: the caller also gets this
 * document's date reminders, while they can see it. Following never lets
 * anyone see anything. DELETE stops it.
 */
router.put('/items/:id/watch', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  await query(
    `INSERT INTO library_item_watchers (item_id, user_id, added_by) VALUES ($1, $2, $2)
     ON CONFLICT (item_id, user_id) DO UPDATE SET ended_at = NULL, added_at = CASE WHEN library_item_watchers.ended_at IS NULL THEN library_item_watchers.added_at ELSE now() END`,
    [item.id, req.currentUser.id],
  );
  await replan(item.id);
  res.json({ watching: true });
}));

router.delete('/items/:id/watch', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  await query('UPDATE library_item_watchers SET ended_at = now() WHERE item_id = $1 AND user_id = $2 AND ended_at IS NULL', [item.id, req.currentUser.id]);
  await replan(item.id);
  res.json({ watching: false });
}));

// ---------------------------------------------------------------- Where it's used

router.get('/items/:id/links', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  res.json({ links: await itemLinks(req.currentUser, scope, item) });
}));

const linkBody = z.object({
  entity_type: z.enum(LINK_RECORD_TYPES, { errorMap: () => ({ message: 'Choose a record to link to' }) }),
  entity_id: anId,
});

/** Links a visible document to a visible record, once (a second time is the same link). */
async function addLink(req, scope, item, record) {
  const id = await withTransaction(async (c) => {
    const { rows: [made] } = await c.query(
      `INSERT INTO library_item_links (item_id, entity_type, entity_id, added_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (item_id, entity_type, entity_id) WHERE ended_at IS NULL DO NOTHING RETURNING id`,
      [item.id, record.type, record.id, req.currentUser.id],
    );
    if (!made) return null;
    await logActivity(c, {
      space_id: item.space_id, folder_id: item.folder_id, item_id: item.id, actor_id: req.currentUser.id, action: 'RECORD_LINKED',
      detail: { link_id: made.id, entity_type: record.type, entity_id: record.id },
    });
    return made.id;
  });
  return id;
}

/**
 * POST /items/:id/links { entity_type, entity_id } → 201 { links }: anyone
 * who can see both the document and the record. A record the caller cannot
 * see answers 404, the same as one that does not exist.
 */
router.post('/items/:id/links', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const body = linkBody.parse(req.body || {});
  const record = await visibleRecord(req.currentUser, body.entity_type, body.entity_id);
  const made = await addLink(req, scope, item, record);
  res.status(made ? 201 : 200).json({ links: await itemLinks(req.currentUser, scope, item) });
}));

/** The live link of a visible document, to a record the caller can see; else 404. */
async function visibleLink(req, item, linkId) {
  const id = idOf(linkId);
  if (!id) throw notFound(NOT_FOUND);
  const { rows: [l] } = await query('SELECT * FROM library_item_links WHERE id = $1 AND item_id = $2 AND ended_at IS NULL', [id, item.id]);
  if (!l || !(await canSeeRecord(req.currentUser, l.entity_type, l.entity_id))) throw notFound(NOT_FOUND);
  return l;
}

async function endLink(req, scope, item, link) {
  if (!canEditItem(scope, req.currentUser, item) && link.added_by !== req.currentUser.id) {
    throw refuse(403, 'Only the person who linked it, the document\'s owner, the person who added it and the space\'s managers can unlink it', 'NOT_EDITOR');
  }
  await withTransaction(async (c) => {
    const { rowCount } = await c.query('UPDATE library_item_links SET ended_at = now(), ended_by = $2 WHERE id = $1 AND ended_at IS NULL', [link.id, req.currentUser.id]);
    if (rowCount) {
      await logActivity(c, {
        space_id: item.space_id, folder_id: item.folder_id, item_id: item.id, actor_id: req.currentUser.id, action: 'RECORD_UNLINKED',
        detail: { link_id: link.id, entity_type: link.entity_type, entity_id: link.entity_id },
      });
    }
  });
}

router.post('/items/:id/links/:linkId/end', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  await endLink(req, scope, item, await visibleLink(req, item, req.params.linkId));
  res.json({ links: await itemLinks(req.currentUser, scope, item) });
}));

/**
 * GET /records/search?q=&type=: records the caller can see whose name
 * matches, a few of each kind, for "Link to a record". Each through its own
 * module's rule.
 */
router.get('/records/search', asyncHandler(async (req, res) => {
  const q = String(oneValue(req.query.q) || '').slice(0, 100);
  const typeParam = oneValue(req.query.type) || null;
  if (typeParam && !LINK_RECORD_TYPES.includes(typeParam)) throw refuse(400, 'Choose a kind of record from the list', 'BAD_TYPE');
  const results = (await searchLinks(req.currentUser, q, { type: typeParam })).filter((r) => LINK_RECORD_TYPES.includes(r.type));
  const text = q.trim();
  if (text.length >= 2) {
    const like = `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    const extra = [
      ['ACCOUNT', 'SELECT id, name AS label FROM accounts WHERE name ILIKE $1 ORDER BY id DESC LIMIT 20'],
      ['LEAD', `SELECT id, COALESCE(organization_name, contact_name, ref) AS label FROM crm_leads
                 WHERE organization_name ILIKE $1 OR contact_name ILIKE $1 OR ref ILIKE $1 ORDER BY id DESC LIMIT 20`],
    ];
    for (const [type, sql] of extra) {
      if (typeParam && typeParam !== type) continue;
      let n = 0;
      for (const r of (await query(sql, [like])).rows) {
        if (n >= 6) break;
        if (await canSeeRecord(req.currentUser, type, r.id)) { results.push({ type, id: r.id, label: r.label, word: RECORD_WORDS[type].toLowerCase() }); n += 1; }
      }
    }
  }
  res.json({ results: results.map((r) => ({ ...r, word: RECORD_WORDS[r.type] })) });
}));

/** GET /records/:type/:id/documents → { record{ type, id, label }, documents[] }: the Documents card. */
router.get('/records/:type/:id/documents', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const record = await visibleRecord(req.currentUser, String(req.params.type).toUpperCase(), idOf(req.params.id));
  res.json({ record: { type: record.type, id: record.id, label: record.label }, documents: await recordDocuments(req.currentUser, scope, record) });
}));

/** POST /records/:type/:id/documents { item_id } → 201: the same link, made from the record's side. */
router.post('/records/:type/:id/documents', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const record = await visibleRecord(req.currentUser, String(req.params.type).toUpperCase(), idOf(req.params.id));
  const body = z.object({ item_id: anId }).parse(req.body || {});
  const item = await visibleItem(scope, body.item_id);
  const made = await addLink(req, scope, item, record);
  res.status(made ? 201 : 200).json({ documents: await recordDocuments(req.currentUser, scope, record) });
}));

router.post('/records/:type/:id/documents/:linkId/end', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const record = await visibleRecord(req.currentUser, String(req.params.type).toUpperCase(), idOf(req.params.id));
  const id = idOf(req.params.linkId);
  const { rows: [l] } = id
    ? await query('SELECT * FROM library_item_links WHERE id = $1 AND entity_type = $2 AND entity_id = $3 AND ended_at IS NULL', [id, record.type, record.id])
    : { rows: [] };
  if (!l) throw notFound(NOT_FOUND);
  const item = await visibleItem(scope, l.item_id);
  await endLink(req, scope, item, l);
  res.json({ documents: await recordDocuments(req.currentUser, scope, record) });
}));

// ---------------------------------------------------------------- Send to a colleague

/** The one notice type Send to a colleague adds. It stays in the bell: never relayed to Chat, never emailed. */
export const SENT_NOTICE = 'library_sent';
export const SENDS_PER_HOUR = 30;
const sendLimit = makeLimiter({ max: SENDS_PER_HOUR, windowMs: 60 * 60_000 });

/**
 * GET /items/:id/send/people?q= → { people[{ id, full_name, avatar_color, department }] }:
 * the people who can see the document now (and only them), apart from the
 * caller, by name.
 */
router.get('/items/:id/send/people', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const q = String(oneValue(req.query.q) || '').trim().toLowerCase().slice(0, 100);
  const audience = [...(await documentAudience(item, req.currentUser.id)).values()]
    .filter((p) => !q || p.full_name.toLowerCase().includes(q))
    .sort((a, b) => a.full_name.localeCompare(b.full_name) || a.id - b.id)
    .slice(0, 50);
  const { rows: depts } = await query('SELECT id, name FROM departments WHERE id = ANY($1::int[])', [[...new Set(audience.map((p) => p.department_id).filter(Boolean))]]);
  const deptName = new Map(depts.map((d) => [d.id, d.name]));
  res.json({ people: audience.map((p) => ({ id: p.id, full_name: p.full_name, avatar_color: p.avatar_color, department: p.department_id ? deptName.get(p.department_id) || null : null })) });
}));

/**
 * POST /items/:id/send { user_ids[1..20], note? } → { sent, message }: one
 * bell notice to each, "Ana Sample sent you a document: …", with the note.
 * Everyone picked must be able to see the document now (400 CANNOT_SEE
 * otherwise, naming nobody). The bell checks again when it is read. 30 an
 * hour per person (429). The history keeps who, never the note.
 */
router.post('/items/:id/send', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const body = z.object({
    user_ids: z.array(anId).min(1, 'Choose at least one colleague').max(20, 'Send to up to 20 people at a time'),
    note: z.preprocess(blank, z.string().trim().max(300, 'Keep the note to 300 characters').nullable().optional()),
  }).parse(req.body || {});
  noAddress(body.note, 'note');
  const ids = [...new Set(body.user_ids)];
  if (ids.includes(req.currentUser.id)) throw refuse(400, 'Choose someone other than yourself', 'SELF');
  const audience = await documentAudience(item, req.currentUser.id);
  if (ids.some((id) => !audience.has(id))) throw refuse(400, 'Only people who can see this document can be picked', 'CANNOT_SEE');
  const key = String(req.currentUser.id);
  if (sendLimit.blocked(key)) {
    const wait = sendLimit.waitMinutes(key);
    throw refuse(429, `You have sent ${SENDS_PER_HOUR} documents in the last hour. Try again in ${wait === 1 ? '1 minute' : `${wait} minutes`}.`, 'TOO_MANY');
  }
  sendLimit.hit(key);
  await withTransaction(async (c) => {
    for (const userId of ids) {
      await notify(c, {
        userId, type: SENT_NOTICE, title: `${req.currentUser.full_name} sent you a document: ${item.title}`,
        body: body.note ? body.note.replace(/\s+/g, ' ') : null, entityType: 'LIBRARY_ITEM', entityId: item.id,
      });
    }
    await logActivity(c, {
      space_id: item.space_id, folder_id: item.folder_id, item_id: item.id, actor_id: req.currentUser.id, action: 'ITEM_SENT',
      detail: { people: ids.map((id) => ({ user_id: id })) },
    });
  });
  res.json({ sent: ids.length, message: ids.length === 1 ? 'Sent. It is in their bell in TaskFlow.' : `Sent to ${ids.length} people. It is in their bells in TaskFlow.` });
}));

// ---------------------------------------------------------------- Also linked from (4)

/**
 * GET /items/:id/also-linked → { hits[{ type, id, word, label, url, where[], where_words[], current }] }:
 * the records elsewhere in TaskFlow whose own link columns hold the same
 * file (by its match key), each only when the caller can see that record
 * under its own rule. Read-only; nothing is stored. A hidden document is 404.
 */
router.get('/items/:id/also-linked', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  res.json(await alsoLinkedFrom(req.currentUser, item));
}));

// ---------------------------------------------------------------- Check-ups

/** GET /checkups: Needs a look and the coming dates across the spaces the caller manages (an empty list for anyone else). */
router.get('/checkups', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  res.json(await checkups(req.currentUser, scope));
}));

export default router;
