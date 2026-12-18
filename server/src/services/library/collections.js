/**
 * Company library, phase 4: Collections (docs/LIBRARY.md, "Collections").
 *
 * A collection is a named group of documents inside one space ("Investor
 * pack"), in an order its makers choose. It is not an outside link: it is
 * read only inside TaskFlow, under the Library's one rule.
 *
 *   - It belongs to one space for good, so it shows to the people who can
 *     see that space (an archived collection to the space's managers only).
 *     Hidden and never-used ids answer the same 404.
 *   - It holds documents of that space only. Each reader sees, and counts,
 *     only the documents in it they can see where those documents sit now:
 *     one in a more private folder is left out for everyone not on its
 *     list, and so is its place in the count. A document moved to another
 *     space is left out for everyone.
 *   - Archived documents are left out of the list and counted apart
 *     (archived_hidden), among the ones the reader can see.
 *   - Who makes one: anyone who may add in the space (Can add, Manages, or
 *     everyone when "Everyone can add" is on). Who changes one: the space's
 *     managers, and its maker while they may still add in the space. Being
 *     its maker never lets anyone see a document.
 *
 * The history holds ids only: never a collection's name or description, a
 * place's name or an address.
 */
import { pool } from '../../db/pool.js';
import { notFound } from '../../lib/errors.js';
import { likePatterns } from '../../../../shared/librarySearch.js';
import { NOT_FOUND, canAddIn, canManageSpace, idOf, itemVisibleSql } from './access.js';
import { itemRows } from './rows.js';

const runner = (c) => c || pool;

/** Whether the person can see the collection: its space, and (archived) only as one of its managers. */
export function canSeeCollection(scope, coll) {
  if (!coll || !scope.spaces.has(coll.space_id)) return false;
  return !coll.archived_at || canManageSpace(scope, coll.space_id);
}

/** Whether the person may make a collection in the space. */
export const canMakeCollection = (scope, spaceId) => canAddIn(scope, spaceId);

/** Whether the person may change the collection: the space's managers, or its maker while they may add there. */
export function canEditCollection(scope, user, coll) {
  if (!canSeeCollection(scope, coll)) return false;
  if (canManageSpace(scope, coll.space_id)) return true;
  return Boolean(user) && coll.created_by === user.id && canAddIn(scope, coll.space_id);
}

/** The collection row if the person can see it, else 404 'Not found' (the same as an id never used). */
export async function visibleCollection(scope, id, c) {
  const cid = idOf(id);
  if (!cid || !scope.canUse) throw notFound(NOT_FOUND);
  const { rows: [coll] } = await runner(c).query('SELECT * FROM library_collections WHERE id = $1', [cid]);
  if (!canSeeCollection(scope, coll)) throw notFound(NOT_FOUND);
  return coll;
}

/**
 * The documents in a collection the person can see, in order:
 * → { ids (not archived), archived_hidden }. One query.
 */
export async function collectionItemIds(scope, coll, c) {
  const params = [coll.id, coll.space_id];
  const visible = itemVisibleSql(scope, params);
  const { rows } = await runner(c).query(
    `SELECT ci.item_id, i.archived_at IS NOT NULL AS archived
       FROM library_collection_items ci JOIN library_items i ON i.id = ci.item_id
      WHERE ci.collection_id = $1 AND ci.ended_at IS NULL AND i.space_id = $2 AND ${visible}
      ORDER BY ci.position, ci.id`,
    params,
  );
  return { ids: rows.filter((r) => !r.archived).map((r) => r.item_id), archived_hidden: rows.filter((r) => r.archived).length };
}

/** A collection as lists show it: { id, name, description, space{ id, name }, count, position, archived, can{ edit } }. */
function card(scope, user, r) {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    space: { id: r.space_id, name: scope.spaceRows.get(r.space_id)?.name ?? null },
    count: Number(r.n) || 0,
    position: r.position,
    archived: Boolean(r.archived_at),
    can: { edit: canEditCollection(scope, user, r) },
  };
}

/**
 * The SQL of a reader's own count of a collection's documents (visible, in
 * its space, not archived). Pushes the visibility parameters.
 */
function countSql(scope, params) {
  const visible = itemVisibleSql(scope, params);
  return `(SELECT COUNT(*)::int FROM library_collection_items ci JOIN library_items i ON i.id = ci.item_id
            WHERE ci.collection_id = c.id AND ci.ended_at IS NULL AND i.space_id = c.space_id AND i.archived_at IS NULL AND ${visible})`;
}

/**
 * The collections of a space the person can see, in order, each with the
 * reader's own count. `archived` adds the archived ones (managers only).
 */
export async function spaceCollections(scope, user, spaceId, { archived = false } = {}, c) {
  if (!scope.spaces.has(Number(spaceId))) return [];
  const withArchived = archived && canManageSpace(scope, spaceId);
  const params = [Number(spaceId)];
  const n = countSql(scope, params);
  const { rows } = await runner(c).query(
    `SELECT c.*, ${n} AS n FROM library_collections c
      WHERE c.space_id = $1 ${withArchived ? '' : 'AND c.archived_at IS NULL'}
      ORDER BY c.archived_at IS NOT NULL, c.position, c.id LIMIT 200`,
    params,
  );
  return rows.filter((r) => canSeeCollection(scope, r)).map((r) => card(scope, user, r));
}

/**
 * Search: collections whose name holds every word, in spaces the person can
 * see (never archived ones). → [{ id, name, description, space, count, … }]
 */
export async function matchingCollections(scope, user, words, { spaceId = null, limit = 6 } = {}, c) {
  if (!words.length || !scope.spaceIds.length) return [];
  const params = [scope.spaceIds, spaceId];
  const n = countSql(scope, params);
  const where = words.map((w) => { params.push(likePatterns(w)); return `c.name ILIKE ANY($${params.length}::text[])`; });
  params.push(limit);
  const { rows } = await runner(c).query(
    `SELECT c.*, ${n} AS n FROM library_collections c
      WHERE c.space_id = ANY($1::int[]) AND ($2::int IS NULL OR c.space_id = $2::int) AND c.archived_at IS NULL AND ${where.join(' AND ')}
      ORDER BY c.name, c.id LIMIT $${params.length}`,
    params,
  );
  return rows.filter((r) => canSeeCollection(scope, r)).map((r) => card(scope, user, r));
}

/**
 * GET /collections/:id: { collection{ …card, created_by, created_at, updated_at },
 * items[document rows], archived_hidden, can{ edit } }.
 */
export async function collectionDetail(scope, user, coll, c) {
  const db = runner(c);
  const { ids, archived_hidden: archivedHidden } = await collectionItemIds(scope, coll, db);
  const items = await itemRows(user, scope, ids, db);
  const { rows: [maker] } = coll.created_by
    ? await db.query('SELECT id, full_name FROM users WHERE id = $1', [coll.created_by])
    : { rows: [] };
  const edit = canEditCollection(scope, user, coll);
  return {
    collection: {
      ...card(scope, user, { ...coll, n: items.length }),
      created_by: maker ? { id: maker.id, full_name: maker.full_name } : null,
      created_at: coll.created_at,
      updated_at: coll.updated_at,
      archived_at: coll.archived_at,
    },
    items,
    archived_hidden: archivedHidden,
    can: { edit, add: edit && !coll.archived_at, archive: edit && !coll.archived_at, restore: edit && Boolean(coll.archived_at) },
  };
}

/**
 * A new order for the documents the person can see, keeping every other
 * document (one they cannot see) where it was: the visible ones take the
 * places the visible ones held, in the order asked.
 * reorderSlots([{ item_id: 1, position: 0 }, { item_id: 9, position: 1 }, { item_id: 2, position: 2 }], new Set([1, 2]), [2, 1])
 *   → Map(2 → 0, 9 → 1, 1 → 2)
 */
export function reorderSlots(rows, visibleIds, wanted) {
  const order = rows.map((r) => r.item_id);
  const slots = order.map((id, i) => (visibleIds.has(id) ? i : -1)).filter((i) => i >= 0);
  const next = [...order];
  wanted.forEach((id, k) => { next[slots[k]] = id; });
  return new Map(next.map((id, i) => [id, i]));
}
