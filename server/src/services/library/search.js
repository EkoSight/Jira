/**
 * Finding documents (docs/LIBRARY_PLAN.md, "Search", and GET /items): one
 * query with the visibility condition from libraryScope, whatever the filters
 * and however many spaces the person can see. Nothing is worked out per
 * space in a loop.
 *
 * Words come from shared/librarySearch.js: filler dropped, plurals folded.
 * EVERY word must match one of: title, tags, kind (its label and search words,
 * through kindsMatching), space name, folder path, other party, reference no.,
 * description. ILIKE with % and _ escaped (likePatterns). Folder paths are
 * matched against the folders the person can see only, so a hidden folder's
 * name never makes a result (and a visible document's folders are all visible:
 * the scope's walk stops at a folder the person cannot see).
 *
 * Rank: a word in the title 10, in the kind, place or tags 4, elsewhere 1;
 * the person's own star +3, their own open or copy in the last 30 days +2,
 * Featured +1. Pages are keyset cursors, so a page never repeats or skips a
 * row that stays where it was.
 */
import { pool } from '../../db/pool.js';
import { badRequest } from '../../lib/errors.js';
import { kindsMatching, likePatterns, wordForms } from '../../../../shared/librarySearch.js';
import { folderChain, itemVisibleSql } from './access.js';
import { companyDay, nextDateSql } from './dates.js';

const runner = (c) => c || pool;
const RECENT_DAYS = 30;

export const SEARCH_SORTS = Object.freeze(['relevance', 'updated', 'title', 'date']);
export const LIST_SORTS = Object.freeze(['newest', 'title', 'date']);

const includesAny = (text, forms) => {
  const t = String(text || '').toLowerCase();
  return forms.some((f) => t.includes(f));
};

/** The visible folders whose path (the folder or any folder above it) holds the word. */
export function foldersMatchingPath(scope, word) {
  const forms = wordForms(word);
  const out = [];
  for (const f of scope.folders.values()) {
    if (folderChain(scope, f.id).some((x) => includesAny(x.name, forms))) out.push(f.id);
  }
  return out;
}

/** A visible folder and every visible folder below it. */
export function folderAndBelow(scope, folderId) {
  const id = Number(folderId);
  return [...scope.folders.values()].filter((f) => folderChain(scope, f.id).some((x) => x.id === id)).map((f) => f.id);
}

/**
 * "Go to folder": visible folders where every word is in the folder's path or
 * its space's name, and at least one is in the folder's own name.
 * → [{ id, name, space{ id, name }, path[{ id, name }] }]
 */
export function matchingFolders(scope, words, { spaceId = null, within = null, archived = false, limit = 8 } = {}) {
  if (!words.length) return [];
  const below = within ? new Set(folderAndBelow(scope, within)) : null;
  const found = [];
  for (const f of scope.folders.values()) {
    if (spaceId && f.space_id !== Number(spaceId)) continue;
    if (below && (!below.has(f.id) || f.id === Number(within))) continue;
    const chain = folderChain(scope, f.id);
    if (!archived && chain.some((x) => x.archived)) continue;
    const space = scope.spaceRows.get(f.space_id);
    if (!space || (!archived && space.archived)) continue;
    let own = 0;
    const every = words.every((w) => {
      const forms = wordForms(w);
      if (includesAny(f.name, forms)) { own += 1; return true; }
      return chain.some((x) => includesAny(x.name, forms)) || includesAny(space.name, forms);
    });
    if (every && own > 0) found.push({ f, chain, space, own });
  }
  return found
    .sort((a, b) => b.own - a.own || a.f.depth - b.f.depth || a.f.name.localeCompare(b.f.name) || a.f.id - b.f.id)
    .slice(0, limit)
    .map(({ f, chain, space }) => ({
      id: f.id,
      name: f.name,
      space: { id: space.id, name: space.name },
      path: chain.map((x) => ({ id: x.id, name: x.name })),
    }));
}

// ---------------------------------------------------------------- page markers

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day as YYYY-MM-DD ('2027-02-31' is not). */
const isDay = (text) => typeof text === 'string' && DAY.test(text) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;
const TS = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(\.\d{1,6})?[+-](\d{2})(?::(\d{2}))?$/;
const isId = (n) => Number.isInteger(n) && n > 0 && n <= 2147483647;

/**
 * A time as PostgreSQL writes it, and a real one: the shape alone lets
 * '2026-02-31 10:00:00+00' through, which the database then refuses.
 * isTime('2026-03-01 10:00:00.5+05:30') → true; isTime('2026-02-31 10:00:00+00') → false
 */
export function isTime(text) {
  const m = typeof text === 'string' ? TS.exec(text) : null;
  if (!m) return false;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const offHours = Number(m[8]);
  const offMinutes = Number(m[9] ?? 0);
  if (year < 1 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return false;
  if (offHours > 15 || offMinutes > 59) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCFullYear(year);
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function encodeCursor(parts) {
  return Buffer.from(JSON.stringify(parts)).toString('base64url');
}

/** A page marker TaskFlow gave for this sort, or 400. */
export function decodeCursor(text, sort) {
  if (text === undefined || text === null || text === '') return null;
  const refuse = () => badRequest('That page marker is not one TaskFlow gave');
  if (typeof text !== 'string' || text.length > 1200 || !/^[A-Za-z0-9_-]+$/.test(text)) throw refuse();
  let parts;
  try { parts = JSON.parse(Buffer.from(text, 'base64url').toString('utf8')); } catch { throw refuse(); }
  if (!Array.isArray(parts) || parts[0] !== sort) throw refuse();
  const [, a, b, c] = parts;
  const valid = {
    relevance: () => Number.isInteger(a) && Math.abs(a) < 1e6 && isTime(b) && isId(c),
    updated: () => isTime(a) && isId(b),
    newest: () => Number.isInteger(a) && a >= 0 && a <= 20000 && isTime(b) && isId(c),
    date: () => isDay(a) && typeof b === 'string' && b.length <= 400 && isId(c),
    title: () => typeof a === 'string' && a.length <= 400 && isId(b),
  }[sort];
  if (!valid || !valid()) throw refuse();
  return parts.slice(1);
}

// ---------------------------------------------------------------- the one query

/**
 * The documents matching words and filters, among those `viewer` can see.
 *   place: { spaceId?, folderId?, exact? } — exact: that folder only (or, with
 *          no folderId, the top of the space); otherwise the folder and the
 *          folders below it, or the whole space
 *   filters: { kind?, type? (link type of the current version), status?,
 *              sharing?, ownerId?, tag?, starred?, hasDateWithin? }
 *   sort: relevance | updated | title (search), newest | title | date (lists).
 *         newest: newest first; with featuredFirst (a space's or folder's
 *         list), the Featured documents come first, by their position.
 *         date: the nearest next date first (documents without one last),
 *         then title, then id (the next date as on the rows: see dates.js)
 *   filters.hasDateWithin: n days: the next date falls today or within n days
 * → { ids (in order), total, archived_hidden, next_cursor }
 * total counts every match the person can see (archived ones only when
 * asked for); archived_hidden counts the visible archived matches left out.
 */
export async function findItems(viewer, scope, {
  words = [], place = {}, filters = {}, sort = 'relevance', limit = 30, cursor = null, archived = false, featuredFirst = false,
} = {}, client) {
  if (!scope.canUse || !scope.spaceIds.length) return { ids: [], total: 0, archived_hidden: 0, next_cursor: null };
  const params = [];
  const p = (value) => { params.push(value); return `$${params.length}`; };
  const where = [itemVisibleSql(scope, params)];
  const me = p(viewer.id);
  const today = p(await companyDay(scope));
  const nextOn = nextDateSql(params, today);

  // the place
  if (place.exact) {
    where.push(`i.space_id = ${p(place.spaceId)}::int`);
    where.push(place.folderId ? `i.folder_id = ${p(place.folderId)}::int` : 'i.folder_id IS NULL');
  } else {
    if (place.spaceId) where.push(`i.space_id = ${p(place.spaceId)}::int`);
    if (place.folderId) where.push(`i.folder_id = ANY(${p(folderAndBelow(scope, place.folderId))}::int[])`);
  }

  // the filters
  if (filters.kind) where.push(`i.kind = ${p(filters.kind)}::text`);
  if (filters.type) where.push(`v.link_type = ${p(filters.type)}::text`);
  if (filters.status) where.push(`i.status = ${p(filters.status)}::text`);
  if (filters.sharing) where.push(`i.source_sharing = ${p(filters.sharing)}::text`);
  if (filters.ownerId) where.push(`i.owner_user_id = ${p(filters.ownerId)}::int`);
  if (filters.tag) where.push(`EXISTS (SELECT 1 FROM unnest(i.tags) t WHERE lower(t) = lower(${p(filters.tag)}::text))`);
  if (filters.starred) where.push(`EXISTS (SELECT 1 FROM library_stars st WHERE st.user_id = ${me}::int AND st.item_id = i.id)`);
  // the next date is never before today, so "within n days" is "no later than today + n"
  if (filters.hasDateWithin) where.push(`${nextOn} <= ${today}::date + ${p(filters.hasDateWithin)}::int`);

  // the words: every one must match somewhere
  const scores = [];
  for (const word of words) {
    const pats = p(likePatterns(word));
    const kinds = p(kindsMatching(word));
    const folders = p(foldersMatchingPath(scope, word));
    const inTitle = `(i.title ILIKE ANY(${pats}::text[]))`;
    const inKindPlaceTags = `(i.kind = ANY(${kinds}::text[]) OR s.name ILIKE ANY(${pats}::text[]) OR i.folder_id = ANY(${folders}::int[])
                             OR array_to_string(i.tags, ' ') ILIKE ANY(${pats}::text[]))`;
    const inRest = `(i.counterparty ILIKE ANY(${pats}::text[]) OR i.reference_no ILIKE ANY(${pats}::text[]) OR i.description ILIKE ANY(${pats}::text[]))`;
    where.push(`(${inTitle} OR ${inKindPlaceTags} OR ${inRest})`);
    scores.push(`(CASE WHEN ${inTitle} THEN 10 WHEN ${inKindPlaceTags} THEN 4 ELSE 1 END)`);
  }
  const recentDays = p(RECENT_DAYS);
  scores.push(`(CASE WHEN EXISTS (SELECT 1 FROM library_stars st WHERE st.user_id = ${me}::int AND st.item_id = i.id) THEN 3 ELSE 0 END)`);
  scores.push(`(CASE WHEN EXISTS (SELECT 1 FROM library_opens o WHERE o.user_id = ${me}::int AND o.item_id = i.id AND o.day >= CURRENT_DATE - ${recentDays}::int) THEN 2 ELSE 0 END)`);
  scores.push('(CASE WHEN i.is_featured THEN 1 ELSE 0 END)');

  // the order and the page marker
  const key = sort;
  const ORDER = {
    relevance: 'm.score DESC, m.updated_at DESC, m.id DESC',
    updated: 'm.updated_at DESC, m.id DESC',
    title: 'lower(m.title) ASC, m.id ASC',
    newest: 'm.feat_key DESC, m.created_at DESC, m.id DESC',
    date: 'm.date_key ASC, lower(m.title) ASC, m.id ASC',
  };
  const order = ORDER[key];
  if (!order) throw badRequest('Sort by one of: relevance, updated, title, newest, date');
  let after = '';
  const at = decodeCursor(cursor, sort);
  if (at) {
    if (key === 'relevance') after = `AND (m.score, m.updated_at, m.id) < (${p(at[0])}::int, ${p(at[1])}::timestamptz, ${p(at[2])}::int)`;
    else if (key === 'updated') after = `AND (m.updated_at, m.id) < (${p(at[0])}::timestamptz, ${p(at[1])}::int)`;
    else if (key === 'newest') after = `AND (m.feat_key, m.created_at, m.id) < (${p(at[0])}::int, ${p(at[1])}::timestamptz, ${p(at[2])}::int)`;
    else if (key === 'date') after = `AND (m.date_key, lower(m.title), m.id) > (${p(at[0])}::date, ${p(at[1])}::text, ${p(at[2])}::int)`;
    else after = `AND (lower(m.title), m.id) > (${p(at[0])}::text, ${p(at[1])}::int)`;
  }
  // Featured first in a space's or folder's list: a higher key for a lower position (positions are 0 to 10000)
  const featKey = featuredFirst
    ? 'CASE WHEN i.is_featured AND i.archived_at IS NULL THEN 20000 - LEAST(COALESCE(i.featured_position, 10000), 10000) ELSE 0 END'
    : '0';
  const take = p(limit + 1);
  const shown = archived ? 'TRUE' : 'NOT m.archived';

  const { rows } = await runner(client).query(
    `WITH matched AS (
       SELECT i.id, i.title, i.created_at, i.updated_at, i.archived_at IS NOT NULL AS archived,
              (${scores.join(' + ')})::int AS score,
              (${featKey})::int AS feat_key, COALESCE(${nextOn}, DATE '9999-12-31') AS date_key
         FROM library_items i
         JOIN library_spaces s ON s.id = i.space_id
         LEFT JOIN library_versions v ON v.item_id = i.id AND v.superseded_at IS NULL AND v.withdrawn_at IS NULL
        WHERE ${where.join('\n          AND ')}
     ), counted AS (
       SELECT COUNT(*) FILTER (WHERE ${archived ? 'TRUE' : 'NOT archived'})::int AS total,
              COUNT(*) FILTER (WHERE archived)::int AS archived_count
         FROM matched
     )
     SELECT counted.total, counted.archived_count, page.*
       FROM counted
       LEFT JOIN LATERAL (
         SELECT m.id, m.score, m.feat_key, m.date_key::text AS date_text, m.created_at::text AS created_key, m.updated_at::text AS updated_key, lower(m.title) AS title_key,
                row_number() OVER (ORDER BY ${order}) AS ord
           FROM matched m
          WHERE ${shown} ${after}
          ORDER BY ${order}
          LIMIT ${take}::int
       ) page ON TRUE
      ORDER BY page.ord`,
    params,
  );
  const head = rows[0] || { total: 0, archived_count: 0 };
  const page = rows.filter((r) => r.id !== null);
  const more = page.length > limit;
  const kept = page.slice(0, limit);
  const last = kept[kept.length - 1];
  let next = null;
  if (more && last) {
    if (key === 'relevance') next = encodeCursor([sort, last.score, last.updated_key, last.id]);
    else if (key === 'updated') next = encodeCursor([sort, last.updated_key, last.id]);
    else if (key === 'newest') next = encodeCursor([sort, last.feat_key, last.created_key, last.id]);
    else if (key === 'date') next = encodeCursor([sort, last.date_text, last.title_key, last.id]);
    else next = encodeCursor([sort, last.title_key, last.id]);
  }
  return {
    ids: kept.map((r) => r.id),
    total: head.total,
    archived_hidden: archived ? 0 : head.archived_count,
    next_cursor: next,
  };
}
