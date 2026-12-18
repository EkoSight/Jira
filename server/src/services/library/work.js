/**
 * Company library, phase 3: the library where the work is (docs/LIBRARY.md,
 * "Dates", "Where it's used", "Send to a colleague", "Check-ups").
 *
 * Every function here starts from the reader's own scope
 * (services/library/access.js) and, for records elsewhere in TaskFlow, from
 * that record's own rule (canSeeRecord, services/workspace/access.js). So:
 *
 *   - the Dates view lists only documents the reader can see, in places that
 *     are not archived;
 *   - a link between a document and a record shows only to people who can
 *     see both; a record they cannot see is left out, never counted;
 *   - Send to a colleague offers, and accepts, only people who can see the
 *     document now;
 *   - Check-ups cover the spaces the reader manages, and nothing else.
 *
 * Nothing here gives anyone access to anything.
 */
import { pool } from '../../db/pool.js';
import { notFound } from '../../lib/errors.js';
import { datesAhead } from '../../../../shared/libraryKinds.js';
import {
  KEY_DATE_LABELS, RECORD_WORDS, addDaysTo, daysUntil, hasKeyDates, isLinkRecordType, workTitle,
} from '../../../../shared/libraryWork.js';
import { canSeeRecord, recordLabel } from '../workspace/access.js';
import {
  NOT_FOUND, audienceOf, canEditItem, canManageSpace, itemVisibleSql, loadPeople, placeState,
} from './access.js';
import { companyDay, livePlaceSql } from './dates.js';
import { listFlags } from './flags.js';
import { needsLookReasons } from './reasons.js';
import { itemRows } from './rows.js';

const runner = (c) => c || pool;

// ---------------------------------------------------------------- key dates

/** A key date as the document page and the Dates view show it. */
export function keyDateRow(k, today) {
  return {
    id: k.id,
    kind: k.kind,
    label: KEY_DATE_LABELS[k.kind] || KEY_DATE_LABELS.OTHER,
    due_on: k.due_on,
    in_days: daysUntil(today, k.due_on),
    remind_days: k.remind_days,
    note: k.note,
    done: Boolean(k.done_at),
    done_at: k.done_at,
    done_by: k.done_by ? { id: k.done_by, full_name: k.done_by_name } : null,
    created_by: k.created_by ? { id: k.created_by, full_name: k.created_by_name } : null,
  };
}

/** The live (not ended) key dates of one document, nearest first, done ones last. */
export async function keyDatesOf(itemId, today, c) {
  const { rows } = await runner(c).query(
    `SELECT d.*, db.full_name AS done_by_name, cb.full_name AS created_by_name
       FROM library_item_dates d
       LEFT JOIN users db ON db.id = d.done_by
       LEFT JOIN users cb ON cb.id = d.created_by
      WHERE d.item_id = $1 AND d.ended_at IS NULL
      ORDER BY d.done_at IS NOT NULL, d.due_on, d.id`,
    [itemId],
  );
  return rows.map((k) => keyDateRow(k, today));
}

// ---------------------------------------------------------------- the Dates view

export const DATES_WITHIN_MAX = 365;
const DATES_LIMIT = 300;
const CANDIDATES = 5000;
/** Key dates not marked done stay on the Dates view this many days after they pass. */
export const OVERDUE_DAYS = 60;

/**
 * GET /dates: every date that matters, from today to `within` days ahead
 * (key dates not done also for the last 60 days, marked overdue), for the
 * documents the reader can see in places that are not archived. Draft and
 * Current; archived documents are left out. `mine` keeps the documents the
 * reader looks after or follows; `spaceId` one space they can see.
 * → [{ key, source, label, date, in_days, overdue, key_date|null, item (document row), work_title }]
 * work_title is what Make a task and Add to my to-dos suggest: general in a limited place.
 */
export async function dateRows(viewer, scope, { within = 90, spaceId = null, mine = false } = {}, c) {
  if (!scope.canUse || !scope.spaceIds.length) return [];
  const db = runner(c);
  const today = await companyDay(scope);
  const until = addDaysTo(today, within);
  const since = addDaysTo(today, -OVERDUE_DAYS);
  const params = [today, until, since, spaceId, mine ? viewer.id : null];
  const visible = itemVisibleSql(scope, params);
  const live = livePlaceSql(scope, params);
  params.push(CANDIDATES);
  const { rows: items } = await db.query(
    `SELECT i.id, i.title, i.kind, i.expires_on, i.notice_days, i.review_on, i.details
       FROM library_items i
      WHERE i.archived_at IS NULL AND ${visible} AND ${live}
        AND ($4::int IS NULL OR i.space_id = $4::int)
        AND ($5::int IS NULL OR i.owner_user_id = $5::int
             OR EXISTS (SELECT 1 FROM library_item_watchers w WHERE w.item_id = i.id AND w.user_id = $5::int AND w.ended_at IS NULL))
        AND (i.expires_on >= $1::date OR i.review_on BETWEEN $1::date AND $2::date OR i.details ? 'next_fee_due'
             OR EXISTS (SELECT 1 FROM library_item_dates d WHERE d.item_id = i.id AND d.ended_at IS NULL AND d.done_at IS NULL
                          AND d.due_on BETWEEN $3::date AND $2::date))
      ORDER BY i.id LIMIT $${params.length}`,
    params,
  );
  if (!items.length) return [];
  const found = [];
  for (const i of items) {
    for (const d of datesAhead(i, today)) {
      if (d.date <= until) found.push({ itemId: i.id, source: d.key, label: d.label, date: d.date, key_date: null });
    }
  }
  const { rows: keys } = await db.query(
    `SELECT d.*, NULL AS done_by_name, NULL AS created_by_name FROM library_item_dates d
      WHERE d.item_id = ANY($1::int[]) AND d.ended_at IS NULL AND d.done_at IS NULL AND d.due_on BETWEEN $2::date AND $3::date`,
    [items.map((i) => i.id), since, until],
  );
  for (const k of keys) found.push({ itemId: k.item_id, source: 'key', label: KEY_DATE_LABELS[k.kind] || KEY_DATE_LABELS.OTHER, date: k.due_on, key_date: keyDateRow(k, today) });
  const byId = new Map((await itemRows(viewer, scope, [...new Set(found.map((f) => f.itemId))], c)).map((r) => [r.id, r]));
  return found
    .filter((f) => byId.has(f.itemId))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : byId.get(a.itemId).title.localeCompare(byId.get(b.itemId).title) || a.itemId - b.itemId))
    .slice(0, DATES_LIMIT)
    .map((f) => {
      const item = byId.get(f.itemId);
      const inDays = daysUntil(today, f.date);
      const keyKind = f.key_date?.kind ?? null;
      return {
        key: f.key_date ? `key:${f.key_date.id}` : `${f.source}:${f.itemId}`,
        source: f.source,
        label: f.label,
        date: f.date,
        in_days: inDays,
        overdue: inDays < 0,
        key_date: f.key_date,
        item,
        work_title: workTitle({ source: f.source, key_kind: keyKind, title: item.title, limited: item.limited }),
      };
    });
}

// ---------------------------------------------------------------- following a document's dates

/** Whether the person follows the document's dates. */
export async function isWatching(itemId, userId, c) {
  const { rows } = await runner(c).query('SELECT 1 FROM library_item_watchers WHERE item_id = $1 AND user_id = $2 AND ended_at IS NULL', [itemId, userId]);
  return rows.length > 0;
}

// ---------------------------------------------------------------- links to records ("Where it's used")

/** The record's name and address, read only after canSeeRecord said yes. */
async function describe(type, id) {
  const label = await recordLabel(type, id);
  return label ? { label: label.label, url: label.url } : null;
}

/**
 * The records a document is linked to that the reader can see; the rest are
 * left out (never counted). The caller has already checked the document.
 * → [{ id, entity_type, entity_id, word, label, url, added_by{ id, full_name }|null, added_at, can_end }]
 */
export async function itemLinks(viewer, scope, item, c) {
  const { rows } = await runner(c).query(
    `SELECT l.*, u.full_name AS added_by_name FROM library_item_links l LEFT JOIN users u ON u.id = l.added_by
      WHERE l.item_id = $1 AND l.ended_at IS NULL ORDER BY l.added_at DESC, l.id DESC LIMIT 200`,
    [item.id],
  );
  const editor = canEditItem(scope, viewer, item);
  const out = [];
  for (const l of rows) {
    if (!(await canSeeRecord(viewer, l.entity_type, l.entity_id))) continue;
    const d = await describe(l.entity_type, l.entity_id);
    if (!d) continue;
    out.push({
      id: l.id,
      entity_type: l.entity_type,
      entity_id: l.entity_id,
      word: RECORD_WORDS[l.entity_type],
      ...d,
      added_by: l.added_by ? { id: l.added_by, full_name: l.added_by_name } : null,
      added_at: l.added_at,
      can_end: editor || l.added_by === viewer.id,
    });
  }
  return out;
}

/**
 * The record, if the reader can see it: { type, id, label, url }, else 404
 * 'Not found' (the same answer for a record that does not exist, one of a
 * kind that cannot be linked, and one the reader cannot see).
 */
export async function visibleRecord(viewer, type, id) {
  const n = Number(id);
  if (!isLinkRecordType(type) || !Number.isInteger(n) || n <= 0 || n > 2147483647) throw notFound(NOT_FOUND);
  if (!(await canSeeRecord(viewer, type, n))) throw notFound(NOT_FOUND);
  const d = await describe(type, n);
  if (!d) throw notFound(NOT_FOUND);
  return { type, id: n, ...d };
}

/**
 * The documents linked to a record that the reader can see (the "Documents"
 * card). The caller has already checked the record.
 * → [document row + { link_id, linked_at, can_end }]
 */
export async function recordDocuments(viewer, scope, record, c) {
  if (!scope.canUse || !scope.spaceIds.length) return [];
  const params = [record.type, record.id];
  const visible = itemVisibleSql(scope, params);
  const { rows } = await runner(c).query(
    `SELECT l.id AS link_id, l.added_at, l.added_by, i.id, i.space_id, i.folder_id, i.owner_user_id, i.created_by
       FROM library_item_links l JOIN library_items i ON i.id = l.item_id
      WHERE l.entity_type = $1 AND l.entity_id = $2 AND l.ended_at IS NULL AND ${visible}
      ORDER BY i.archived_at IS NOT NULL, l.added_at DESC, l.id DESC LIMIT 100`,
    params,
  );
  const docs = new Map((await itemRows(viewer, scope, rows.map((r) => r.id), c)).map((d) => [d.id, d]));
  return rows.filter((r) => docs.has(r.id)).map((r) => ({
    ...docs.get(r.id),
    link_id: r.link_id,
    linked_at: r.added_at,
    can_end: canEditItem(scope, viewer, r) || r.added_by === viewer.id,
  }));
}

// ---------------------------------------------------------------- Send to a colleague

/**
 * The people who can see a document now, apart from `exceptId`: the people
 * its place reaches (effective access) and the super admins, active only.
 * → Map(userId → { id, full_name, avatar_color, department_id })
 */
export async function documentAudience(item, exceptId = null, c) {
  const people = await loadPeople(c);
  const audience = audienceOf(people.eligible, await placeState(c, item.space_id, item.folder_id));
  const out = new Map();
  for (const id of [...audience.keys(), ...people.superAdmins.map((u) => u.id)]) {
    if (id === exceptId) continue;
    const u = people.byId.get(id);
    if (u) out.set(id, { id: u.id, full_name: u.full_name, avatar_color: u.avatar_color, department_id: u.department_id });
  }
  return out;
}

// ---------------------------------------------------------------- Check-ups

const SOON_DAYS = 30;

/**
 * Check-ups: the spaces the reader manages (not archived), each with what
 * Needs a look holds there and how many dates come in the next 30 days, and
 * the worked-out reasons across them, the most pressing kinds first.
 * → { spaces[{ space{ id, name }, needs_look, flags, reasons, by_code{}, dates_soon, no_link }],
 *     reasons[{ …reason, space{ id, name } }] (at most 200), totals{ needs_look, dates_soon, no_link } }
 */
export async function checkups(viewer, scope, c) {
  const managed = scope.spaceIds.filter((id) => canManageSpace(scope, id) && !scope.spaceRows.get(id)?.archived);
  if (!managed.length) return { spaces: [], reasons: [], totals: { needs_look: 0, dates_soon: 0, no_link: 0 } };
  const db = runner(c);
  const today = await companyDay(scope);
  const soon = await dateRows(viewer, scope, { within: SOON_DAYS }, c);
  const params = [managed];
  const visible = itemVisibleSql(scope, params);
  const { rows: noLink } = await db.query(
    `SELECT i.space_id, COUNT(*)::int AS n FROM library_items i
      WHERE i.space_id = ANY($1::int[]) AND i.archived_at IS NULL AND ${visible}
        AND NOT EXISTS (SELECT 1 FROM library_versions v WHERE v.item_id = i.id AND v.superseded_at IS NULL AND v.withdrawn_at IS NULL)
      GROUP BY i.space_id`,
    params,
  );
  const noLinkBy = new Map(noLink.map((r) => [r.space_id, r.n]));
  const ORDER = ['WIDER_AT_GOOGLE', 'PAST_END_DATE', 'OWNER_SWITCHED_OFF', 'OWNER_CANNOT_SEE', 'DEPARTMENT_SWITCHED_OFF', 'OLD_DRAFT'];
  const spaces = [];
  const reasons = [];
  for (const id of managed) {
    const flags = await listFlags(scope, id, { client: c });
    const found = await needsLookReasons(scope, id, { client: c, today });
    const byCode = {};
    for (const r of found) byCode[r.code] = (byCode[r.code] || 0) + 1;
    const space = { id, name: scope.spaceRows.get(id).name };
    for (const r of found) reasons.push({ ...r, space });
    spaces.push({
      space,
      needs_look: flags.length + found.length,
      flags: flags.length,
      reasons: found.length,
      by_code: byCode,
      dates_soon: soon.filter((d) => d.item.space.id === id).length,
      no_link: noLinkBy.get(id) || 0,
    });
  }
  spaces.sort((a, b) => b.needs_look - a.needs_look || b.dates_soon - a.dates_soon || a.space.name.localeCompare(b.space.name));
  reasons.sort((a, b) => ORDER.indexOf(a.code) - ORDER.indexOf(b.code) || a.space.name.localeCompare(b.space.name));
  return {
    spaces,
    reasons: reasons.slice(0, 200),
    totals: {
      needs_look: spaces.reduce((n, s) => n + s.needs_look, 0),
      dates_soon: spaces.reduce((n, s) => n + s.dates_soon, 0),
      no_link: spaces.reduce((n, s) => n + s.no_link, 0),
    },
  };
}

export { hasKeyDates };
