/**
 * Company library, phase 4: Collections (docs/LIBRARY.md "Collections",
 * docs/API.md "Company library, phase 4"). Under /library, behind the same
 * mount as the rest (check-in, the Library switch, library.view).
 *
 *   GET   /spaces/:id/collections              a space's collections (each with the reader's own count)
 *   POST  /collections                         make one (anyone who may add in the space)
 *   GET   /collections/:id                     one, with the documents the reader can see, in order
 *   PATCH /collections/:id                     rename it, change its description
 *   POST  /collections/:id/items               add documents of its space the caller can see
 *   POST  /collections/:id/items/:itemId/end   take one out (ended, kept)
 *   PUT   /collections/:id/order               a new order for the documents the caller can see
 *   POST  /collections/:id/archive             archive it (then only the space's managers see it)
 *   POST  /collections/:id/restore             bring it back
 *
 * A hidden collection or document answers exactly like one never used:
 * 404 { error: 'Not found' }. Visible but not allowed answers 403 with
 * details.code. The history holds ids only, never a name, a description, a
 * place's name or an address.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { HttpError, asyncHandler, notFound } from '../../lib/errors.js';
import {
  COLLECTIONS_PER_SPACE, COLLECTION_DESCRIPTION_MAX, COLLECTION_ITEMS_MAX, COLLECTION_NAME_MAX, collectionTextProblem,
} from '../../../../shared/libraryCollections.js';
import { NOT_FOUND, canManageSpace, idOf, itemVisibleSql, scopeFor, visibleItem, visibleSpace } from '../../services/library/access.js';
import { logActivity } from '../../services/library/activity.js';
import {
  canEditCollection, canMakeCollection, collectionDetail, collectionItemIds, reorderSlots, spaceCollections, visibleCollection,
} from '../../services/library/collections.js';

const router = Router();

const anId = z.number().int().positive().max(2147483647);
const blank = (v) => (typeof v === 'string' && v.trim() === '' ? null : v);
const refuse = (status, message, code) => new HttpError(status, message, { code });
const name = z.string({ required_error: 'Give the collection a name', invalid_type_error: 'Give the collection a name' })
  .trim().min(1, 'Give the collection a name').max(COLLECTION_NAME_MAX, `Keep the name to ${COLLECTION_NAME_MAX} characters`);
const description = z.preprocess(blank, z.string().trim()
  .max(COLLECTION_DESCRIPTION_MAX, `Keep the description to ${COLLECTION_DESCRIPTION_MAX} characters`).nullable().optional());
const itemIds = (max) => z.array(anId, { invalid_type_error: 'Choose the documents' })
  .min(1, 'Choose at least one document').max(max, `Choose up to ${max} documents at a time`);
const EDIT_WORDS = 'Only the space\'s managers and the person who made this collection can change it';

/** 400 HOLDS_ADDRESS for a web address in the name or description. */
function checkText(body) {
  const problem = collectionTextProblem({ name: body.name, description: body.description });
  if (problem && /web addresses/.test(problem)) throw refuse(400, problem, 'HOLDS_ADDRESS');
}

const mustEdit = (scope, user, coll) => {
  if (!canEditCollection(scope, user, coll)) throw refuse(403, EDIT_WORDS, 'NOT_EDITOR');
};

/** The answer after a change: the collection as the caller now sees it. */
async function answer(req, collId) {
  const scope = await scopeFor(req);
  const coll = await visibleCollection(scope, collId);
  return collectionDetail(scope, req.currentUser, coll);
}

/** How many live collections a space has. */
async function liveCount(c, spaceId) {
  const { rows: [{ n }] } = await c.query('SELECT COUNT(*)::int AS n FROM library_collections WHERE space_id = $1 AND archived_at IS NULL', [spaceId]);
  return n;
}

/**
 * Adds documents to a collection, in the order given, after the ones there.
 * Each must be a document the caller can see (404 otherwise, the same as an
 * id never used), in the collection's space (400 OTHER_SPACE) and not
 * archived (400 ITEM_ARCHIVED). One already in it is left where it is.
 * → the number added.
 */
async function addItems(c, req, scope, coll, ids) {
  const wanted = [...new Set(ids)];
  const items = [];
  for (const id of wanted) items.push(await visibleItem(scope, id, c));
  if (items.some((i) => i.space_id !== coll.space_id)) {
    throw refuse(400, 'A collection holds documents from its own space only', 'OTHER_SPACE');
  }
  if (items.some((i) => i.archived_at)) throw refuse(400, 'Restore an archived document before adding it', 'ITEM_ARCHIVED');
  // the caller's own count, so the limit never says anything about documents they cannot see
  const { ids: seen } = await collectionItemIds(scope, coll, c);
  const fresh = items.filter((i) => !seen.includes(i.id));
  if (seen.length + fresh.length > COLLECTION_ITEMS_MAX) {
    throw refuse(400, `A collection holds up to ${COLLECTION_ITEMS_MAX} documents`, 'TOO_MANY');
  }
  const { rows: [{ next }] } = await c.query(
    'SELECT COALESCE(max(position), -1) + 1 AS next FROM library_collection_items WHERE collection_id = $1 AND ended_at IS NULL',
    [coll.id],
  );
  let position = Number(next);
  let added = 0;
  for (const item of fresh) {
    const { rows: [made] } = await c.query(
      `INSERT INTO library_collection_items (collection_id, item_id, position, added_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (collection_id, item_id) WHERE ended_at IS NULL DO NOTHING RETURNING id`,
      [coll.id, item.id, position, req.currentUser.id],
    );
    if (!made) continue;
    position += 1;
    added += 1;
    await logActivity(c, {
      space_id: coll.space_id, folder_id: item.folder_id, item_id: item.id, actor_id: req.currentUser.id,
      action: 'COLLECTION_ITEM_ADDED', detail: { collection_id: coll.id },
    });
  }
  if (added) await c.query('UPDATE library_collections SET updated_at = now() WHERE id = $1', [coll.id]);
  return added;
}

// ---------------------------------------------------------------- a space's collections

/**
 * GET /spaces/:id/collections?archived=1 → { collections[{ id, name, description, space, count, position,
 * archived, can{ edit } }], can{ make } }. `count` is the caller's own: documents they cannot see are not counted.
 */
router.get('/spaces/:id/collections', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const space = await visibleSpace(scope, req.params.id);
  const archived = ['1', 'true'].includes(String(req.query.archived || ''));
  res.json({
    collections: await spaceCollections(scope, req.currentUser, space.id, { archived }),
    can: { make: canMakeCollection(scope, space.id) },
  });
}));

// ---------------------------------------------------------------- one collection

/**
 * POST /collections { space_id, name, description?, item_ids? } → 201 (the
 * answer of GET /collections/:id): anyone who may add in the space. At most
 * 50 live collections in a space (400 TOO_MANY).
 */
router.post('/collections', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const body = z.object({
    space_id: anId, name, description, item_ids: itemIds(COLLECTION_ITEMS_MAX).optional(),
  }).parse(req.body || {});
  const space = await visibleSpace(scope, body.space_id);
  if (!canMakeCollection(scope, space.id)) throw refuse(403, 'You can make a collection in a space where you can add documents', 'CANNOT_ADD');
  checkText(body);
  const id = await withTransaction(async (c) => {
    // one at a time per space, so the limit holds
    await c.query('SELECT id FROM library_spaces WHERE id = $1 FOR UPDATE', [space.id]);
    if (await liveCount(c, space.id) >= COLLECTIONS_PER_SPACE) {
      throw refuse(400, `A space holds up to ${COLLECTIONS_PER_SPACE} collections. Archive one first.`, 'TOO_MANY');
    }
    const { rows: [made] } = await c.query(
      `INSERT INTO library_collections (space_id, name, description, position, created_by)
       VALUES ($1, $2, $3, (SELECT COALESCE(max(position), -1) + 1 FROM library_collections WHERE space_id = $1 AND archived_at IS NULL), $4)
       RETURNING *`,
      [space.id, body.name, body.description ?? null, req.currentUser.id],
    );
    await logActivity(c, { space_id: space.id, actor_id: req.currentUser.id, action: 'COLLECTION_MADE', detail: { collection_id: made.id } });
    if (body.item_ids?.length) await addItems(c, req, scope, made, body.item_ids);
    return made.id;
  });
  res.status(201).json(await answer(req, id));
}));

/** GET /collections/:id → { collection, items[document rows], archived_hidden, can{ edit, add, archive, restore } }. */
router.get('/collections/:id', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const coll = await visibleCollection(scope, req.params.id);
  res.json(await collectionDetail(scope, req.currentUser, coll));
}));

/** PATCH /collections/:id { name?, description? } → the answer of GET. The history keeps which fields changed, never the words. */
router.patch('/collections/:id', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const coll = await visibleCollection(scope, req.params.id);
  mustEdit(scope, req.currentUser, coll);
  const body = z.object({ name: name.optional(), description }).parse(req.body || {});
  checkText(body);
  await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_collections WHERE id = $1 FOR UPDATE', [coll.id]);
    const fields = [];
    if (body.name !== undefined && body.name !== row.name) fields.push('name');
    if (body.description !== undefined && (body.description ?? null) !== (row.description ?? null)) fields.push('description');
    if (!fields.length) return;
    await c.query(
      'UPDATE library_collections SET name = $2, description = $3, updated_at = now() WHERE id = $1',
      [row.id, body.name ?? row.name, body.description !== undefined ? body.description ?? null : row.description],
    );
    await logActivity(c, { space_id: row.space_id, actor_id: req.currentUser.id, action: 'COLLECTION_CHANGED', detail: { collection_id: row.id, fields } });
  });
  res.json(await answer(req, coll.id));
}));

/** POST /collections/:id/items { item_ids[1..100] } → 201 when any was added (200 when all were in it already). */
router.post('/collections/:id/items', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const coll = await visibleCollection(scope, req.params.id);
  mustEdit(scope, req.currentUser, coll);
  if (coll.archived_at) throw refuse(400, 'Restore this collection before adding to it', 'ARCHIVED');
  const body = z.object({ item_ids: itemIds(COLLECTION_ITEMS_MAX) }).parse(req.body || {});
  const added = await withTransaction(async (c) => {
    await c.query('SELECT id FROM library_collections WHERE id = $1 FOR UPDATE', [coll.id]);
    return addItems(c, req, scope, coll, body.item_ids);
  });
  res.status(added ? 201 : 200).json({ ...(await answer(req, coll.id)), added });
}));

/**
 * POST /collections/:id/items/:itemId/end → the answer of GET: taken out of
 * the collection (the row is kept, ended). A document the caller cannot see,
 * or one not in it, answers 404.
 */
router.post('/collections/:id/items/:itemId/end', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const coll = await visibleCollection(scope, req.params.id);
  const itemId = idOf(req.params.itemId);
  if (!itemId) throw notFound(NOT_FOUND);
  const params = [coll.id, itemId];
  const visible = itemVisibleSql(scope, params);
  const { rows: [row] } = await query(
    `SELECT ci.id, i.id AS item_id, i.folder_id FROM library_collection_items ci JOIN library_items i ON i.id = ci.item_id
      WHERE ci.collection_id = $1 AND ci.item_id = $2 AND ci.ended_at IS NULL AND ${visible}`,
    params,
  );
  if (!row) throw notFound(NOT_FOUND);
  mustEdit(scope, req.currentUser, coll);
  await withTransaction(async (c) => {
    const { rowCount } = await c.query('UPDATE library_collection_items SET ended_at = now(), ended_by = $2 WHERE id = $1 AND ended_at IS NULL', [row.id, req.currentUser.id]);
    if (!rowCount) return;
    await c.query('UPDATE library_collections SET updated_at = now() WHERE id = $1', [coll.id]);
    await logActivity(c, {
      space_id: coll.space_id, folder_id: row.folder_id, item_id: row.item_id, actor_id: req.currentUser.id,
      action: 'COLLECTION_ITEM_REMOVED', detail: { collection_id: coll.id },
    });
  });
  res.json(await answer(req, coll.id));
}));

/**
 * PUT /collections/:id/order { item_ids } → the answer of GET: exactly the
 * documents the caller sees in it (400 ORDER_CHANGED otherwise: load it
 * again). Documents the caller cannot see keep their places.
 */
router.put('/collections/:id/order', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const coll = await visibleCollection(scope, req.params.id);
  mustEdit(scope, req.currentUser, coll);
  const body = z.object({ item_ids: z.array(anId).max(COLLECTION_ITEMS_MAX * 2) }).parse(req.body || {});
  await withTransaction(async (c) => {
    await c.query('SELECT id FROM library_collections WHERE id = $1 FOR UPDATE', [coll.id]);
    const { ids: seen } = await collectionItemIds(scope, coll, c);
    const wanted = body.item_ids;
    const same = wanted.length === seen.length && new Set(wanted).size === wanted.length && wanted.every((id) => seen.includes(id));
    if (!same) throw refuse(400, 'The collection changed while you were ordering it. Load it again, then try again.', 'ORDER_CHANGED');
    const { rows } = await c.query(
      'SELECT id, item_id, position FROM library_collection_items WHERE collection_id = $1 AND ended_at IS NULL ORDER BY position, id',
      [coll.id],
    );
    const slots = reorderSlots(rows, new Set(seen), wanted);
    let changed = false;
    for (const r of rows) {
      const position = slots.get(r.item_id);
      if (position === r.position) continue;
      changed = true;
      await c.query('UPDATE library_collection_items SET position = $2 WHERE id = $1', [r.id, position]);
    }
    if (!changed) return;
    await c.query('UPDATE library_collections SET updated_at = now() WHERE id = $1', [coll.id]);
    await logActivity(c, { space_id: coll.space_id, actor_id: req.currentUser.id, action: 'COLLECTION_REORDERED', detail: { collection_id: coll.id } });
  });
  res.json(await answer(req, coll.id));
}));

/** POST /collections/:id/archive → the answer of GET: only the space's managers see it now. Nothing is removed. */
router.post('/collections/:id/archive', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const coll = await visibleCollection(scope, req.params.id);
  mustEdit(scope, req.currentUser, coll);
  await withTransaction(async (c) => {
    const { rowCount } = await c.query('UPDATE library_collections SET archived_at = now(), archived_by = $2, updated_at = now() WHERE id = $1 AND archived_at IS NULL', [coll.id, req.currentUser.id]);
    if (rowCount) await logActivity(c, { space_id: coll.space_id, actor_id: req.currentUser.id, action: 'COLLECTION_ARCHIVED', detail: { collection_id: coll.id } });
  });
  // its maker who is not a manager no longer sees it: the same answer as for anyone else
  const after = await scopeFor(req);
  if (!canManageSpace(after, coll.space_id)) {
    res.json({ archived: true, collection: { id: coll.id, archived: true } });
    return;
  }
  res.json(await answer(req, coll.id));
}));

/** POST /collections/:id/restore → the answer of GET (the space's managers; 400 TOO_MANY when the space is full). */
router.post('/collections/:id/restore', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const coll = await visibleCollection(scope, req.params.id);
  mustEdit(scope, req.currentUser, coll);
  await withTransaction(async (c) => {
    await c.query('SELECT id FROM library_spaces WHERE id = $1 FOR UPDATE', [coll.space_id]);
    const { rows: [row] } = await c.query('SELECT * FROM library_collections WHERE id = $1 FOR UPDATE', [coll.id]);
    if (!row.archived_at) return;
    if (await liveCount(c, coll.space_id) >= COLLECTIONS_PER_SPACE) {
      throw refuse(400, `A space holds up to ${COLLECTIONS_PER_SPACE} collections. Archive one first.`, 'TOO_MANY');
    }
    await c.query('UPDATE library_collections SET archived_at = NULL, archived_by = NULL, updated_at = now() WHERE id = $1', [coll.id]);
    await logActivity(c, { space_id: coll.space_id, actor_id: req.currentUser.id, action: 'COLLECTION_RESTORED', detail: { collection_id: coll.id } });
  });
  res.json(await answer(req, coll.id));
}));

export default router;
