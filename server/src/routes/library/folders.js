/**
 * Library folders: make one (Can add), rename it (the space's managers and
 * the folder's maker), move it within its space, archive and restore it (the
 * space's managers), and (1b) make it more private with its own list of
 * named people (the space's managers; its effective list for anyone who can
 * see it). A folder stays in its space for good and sits at most three
 * levels deep. Hidden folders answer 404 'Not found' before any other check.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { asyncHandler, badRequest, conflict, forbidden } from '../../lib/errors.js';
import {
  MAX_FOLDER_DEPTH, accessChange, canAddIn, canManageSpace, canRenameFolder, countDocuments, folderChain, folderChainState,
  loadPeople, placeState, scopeFor, visibleFolder, visibleSpace, widensBody, widensMessage,
} from '../../services/library/access.js';
import { logActivity } from '../../services/library/activity.js';
import {
  checkFolderList, effectiveList, folderChange, folderContext, folderPeople,
} from '../../services/library/privacy.js';
import { spaceFolders } from '../../services/library/spaces.js';
import { driveChange, driveFolderAddress } from '../../services/library/items.js';

const router = Router();

const folderName = z.string().trim().min(1, 'Give the folder a name').max(120);
const description = z.string().trim().max(1000).nullable().optional();
const anId = z.number().int().positive().max(2147483647);

const noAddress = (text, what) => {
  if (typeof text === 'string' && text.includes('://')) throw badRequest(`Leave web addresses out of the ${what}`);
};

/** A folder as the space page lists it, after a change. */
async function answerFolder(req, folderId, spaceId) {
  const scope = await scopeFor(req, { fresh: true });
  const folders = await spaceFolders(scope, req.currentUser, spaceId);
  return { folder: folders.find((f) => f.id === folderId) || null };
}

/** How many levels a folder and the folders below it take (1 for a folder with none below). */
async function heightOf(c, folderId) {
  const { rows: [{ h }] } = await c.query(
    `WITH RECURSIVE down AS (
       SELECT id, 1 AS h FROM library_folders WHERE id = $1
       UNION ALL
       SELECT f.id, down.h + 1 FROM library_folders f JOIN down ON f.parent_id = down.id WHERE down.h < 10
     ) SELECT max(h) AS h FROM down`,
    [folderId],
  );
  return Number(h) || 1;
}

/**
 * The new parent's line up to the top of the space, read under FOR UPDATE so
 * two moves cannot cross. Refuses a folder under itself or under its own
 * child, and another space. → depth of the new parent (1 for a top folder).
 */
async function lockedAncestors(c, folder, parentId) {
  let depth = 0;
  let next = parentId;
  while (next) {
    const { rows: [p] } = await c.query('SELECT id, parent_id, space_id FROM library_folders WHERE id = $1 FOR UPDATE', [next]);
    if (!p || p.space_id !== folder.space_id) throw badRequest('A folder stays in its space');
    if (p.id === folder.id) throw badRequest('A folder cannot go inside itself or inside a folder within it');
    depth += 1;
    if (depth > MAX_FOLDER_DEPTH + 1) throw badRequest(`Folders go ${MAX_FOLDER_DEPTH} levels deep at most`);
    next = p.parent_id;
  }
  return depth;
}

// ---------------------------------------------------------------- make one

router.post('/folders', asyncHandler(async (req, res) => {
  const body = z.object({ space_id: anId, parent_id: anId.nullable().optional(), name: folderName, description }).parse(req.body || {});
  const scope = await scopeFor(req);
  const space = await visibleSpace(scope, body.space_id);
  const parent = body.parent_id ? await visibleFolder(scope, body.parent_id) : null;
  if (parent && parent.space_id !== space.id) throw badRequest('That folder is in another space');
  if (!canAddIn(scope, space.id, parent?.id ?? null)) {
    if (scope.spaceRows.get(space.id)?.archived || (parent && folderChain(scope, parent.id).some((f) => f.archived))) {
      throw forbidden('This place is archived. Restore it before adding to it.');
    }
    throw forbidden('You can see this space but not add to it. Ask one of its managers.');
  }
  noAddress(body.name, 'name');
  const parentDepth = parent ? scope.folders.get(parent.id).depth : 0;
  if (parentDepth >= MAX_FOLDER_DEPTH) throw badRequest(`Folders go ${MAX_FOLDER_DEPTH} levels deep at most`);
  const folderId = await withTransaction(async (c) => {
    if (parent) await lockedAncestors(c, { id: 0, space_id: space.id }, parent.id);
    const { rows: [{ n }] } = await c.query(
      'SELECT COALESCE(max(position), -1) + 1 AS n FROM library_folders WHERE space_id = $1 AND parent_id IS NOT DISTINCT FROM $2',
      [space.id, parent?.id ?? null],
    );
    const { rows: [folder] } = await c.query(
      'INSERT INTO library_folders (space_id, parent_id, name, description, position, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      [space.id, parent?.id ?? null, body.name, body.description ?? null, n, req.currentUser.id],
    );
    await logActivity(c, {
      space_id: space.id, folder_id: folder.id, actor_id: req.currentUser.id, action: 'FOLDER_CREATED',
      detail: { parent_id: parent?.id ?? null },
    });
    return folder.id;
  });
  res.status(201).json(await answerFolder(req, folderId, space.id));
}));

// ---------------------------------------------------------------- rename, move

const folderChanges = z.object({
  name: folderName.optional(),
  description,
  position: z.number().int().min(0).max(10000).optional(),
  parent_id: anId.nullable().optional(),
  // "Also in Drive" (1b): the folder's own Google Drive folder, or null (or '') to clear it
  source_url: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string({ invalid_type_error: 'Paste the link of a Google Drive folder' }).max(2048, 'That address is too long to save').nullable().optional()),
  confirm_widen: z.boolean().optional(),
});

/**
 * { name?, description? } for the space's managers and the folder's maker;
 * { position?, parent_id?, confirm_widen? } and (1b) { source_url } ("Also in
 * Drive": a Google Drive folder's link, null to clear) for the managers only,
 * within the same space. Moving it out from under a more private folder lets more people
 * see it: 409 WIDENS_ACCESS until confirm_widen.
 */
router.patch('/folders/:id', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const folder = await visibleFolder(scope, req.params.id);
  const body = folderChanges.parse(req.body || {});
  const renames = body.name !== undefined || body.description !== undefined;
  const moves = body.position !== undefined || body.parent_id !== undefined;
  const drive = body.source_url !== undefined;
  if (!renames && !moves && !drive) throw badRequest('Nothing to change');
  if (renames && !canRenameFolder(scope, req.currentUser, folder)) throw forbidden('Only the space\'s managers and the person who made this folder can rename it');
  if (moves && !canManageSpace(scope, folder.space_id)) throw forbidden('Only the space\'s managers can move a folder');
  if (drive && !canManageSpace(scope, folder.space_id)) throw forbidden('Only the space\'s managers can set its Drive folder');
  if (body.source_url) body.source_url = driveFolderAddress(body.source_url);
  noAddress(body.name, 'name');
  const newParent = body.parent_id === undefined ? undefined : body.parent_id;
  if (newParent) {
    // a folder the caller cannot see answers like one that does not exist
    const p = await visibleFolder(scope, newParent);
    if (p.space_id !== folder.space_id) throw badRequest('A folder stays in its space');
  }
  const result = await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_folders WHERE id = $1 FOR UPDATE', [folder.id]);
    const parentChanges = newParent !== undefined && newParent !== row.parent_id;
    let change = { adds: 0, removes: 0 };
    if (parentChanges) {
      const parentDepth = await lockedAncestors(c, row, newParent);
      if (parentDepth + await heightOf(c, row.id) > MAX_FOLDER_DEPTH) throw badRequest(`Folders go ${MAX_FOLDER_DEPTH} levels deep at most`);
      const people = await loadPeople(c);
      const before = await placeState(c, row.space_id, row.id);
      const own = before.chain[before.chain.length - 1];
      const after = { ...before, chain: [...(newParent ? await folderChainState(c, row.space_id, newParent) : []), own] };
      change = accessChange(people, before, after, { documents: await countDocuments(scope, { spaceId: row.space_id, folderId: row.id }, c) });
      if (change.adds > 0 && body.confirm_widen !== true) throw conflict(widensMessage(change, 'this folder and what is in it'), widensBody(change));
    }
    const fields = [];
    const params = [];
    const set = (column, value) => { params.push(value); fields.push(`${column} = $${params.length}`); };
    if (body.name !== undefined && body.name !== row.name) set('name', body.name);
    if (body.description !== undefined && body.description !== row.description) set('description', body.description);
    if (body.position !== undefined && body.position !== row.position) set('position', body.position);
    if (drive && (body.source_url ?? null) !== (row.source_url ?? null)) set('source_url', body.source_url ?? null);
    if (parentChanges) set('parent_id', newParent);
    if (fields.length) {
      params.push(row.id);
      await c.query(`UPDATE library_folders SET ${fields.join(', ')}, updated_at = now() WHERE id = $${params.length}`, params);
      const changed = fields.map((f) => f.split(' = ')[0]);
      await logActivity(c, {
        space_id: row.space_id, folder_id: row.id, actor_id: req.currentUser.id,
        action: parentChanges ? 'FOLDER_MOVED' : 'FOLDER_CHANGED',
        detail: {
          fields: changed,
          // that the Drive folder changed, never its address
          ...(changed.includes('source_url') ? { drive_folder: driveChange(row.source_url, body.source_url) } : {}),
          ...(parentChanges ? { from_parent_id: row.parent_id, to_parent_id: newParent, gained: change.adds, lost: change.removes, widened: change.adds > 0 } : {}),
        },
      });
    }
    return { adds: change.adds, removes: change.removes };
  });
  res.json({ ...(await answerFolder(req, folder.id, folder.space_id)), change: result });
}));

// ---------------------------------------------------------------- archive, restore (the space's managers)

/**
 * Archiving a folder hides it and everything in it from everyone but the
 * space's managers. While it still holds documents that are not archived the
 * answer is 409 FOLDER_HAS_DOCUMENTS { documents } ("move them first"), unless
 * with_documents: true archives the folder with them inside.
 */
router.post('/folders/:id/archive', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const folder = await visibleFolder(scope, req.params.id);
  if (!canManageSpace(scope, folder.space_id)) throw forbidden('Only the space\'s managers can archive a folder');
  const body = z.object({ with_documents: z.boolean().optional() }).parse(req.body || {});
  await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_folders WHERE id = $1 FOR UPDATE', [folder.id]);
    if (row.archived_at) return;
    const { rows: [{ n }] } = await c.query(
      `WITH RECURSIVE down AS (
         SELECT id, 1 AS h FROM library_folders WHERE id = $1
         UNION ALL
         SELECT f.id, down.h + 1 FROM library_folders f JOIN down ON f.parent_id = down.id WHERE down.h < 10
       ) SELECT COUNT(*)::int AS n FROM library_items i WHERE i.folder_id IN (SELECT id FROM down) AND i.archived_at IS NULL`,
      [row.id],
    );
    if (n > 0 && body.with_documents !== true) {
      throw conflict(`This folder still holds ${n === 1 ? '1 document' : `${n} documents`}. Move ${n === 1 ? 'it' : 'them'} first, or archive the folder with ${n === 1 ? 'it' : 'them'} inside.`, {
        code: 'FOLDER_HAS_DOCUMENTS', documents: n,
      });
    }
    await c.query('UPDATE library_folders SET archived_at = now(), archived_by = $2, updated_at = now() WHERE id = $1', [row.id, req.currentUser.id]);
    await logActivity(c, { space_id: row.space_id, folder_id: row.id, actor_id: req.currentUser.id, action: 'FOLDER_ARCHIVED', detail: { documents_inside: n } });
  });
  res.json(await answerFolder(req, folder.id, folder.space_id));
}));

// ---------------------------------------------------------------- more private (1b): its own list of named people

const folderPeopleBody = z.object({
  is_private: z.boolean({ required_error: 'Say whether the folder is more private', invalid_type_error: 'Say whether the folder is more private' }),
  // user ids, or { user_id } as a space's list takes them
  people: z.array(z.union([anId, z.object({ user_id: anId }).passthrough()]), { invalid_type_error: 'Choose people from the list' })
    .max(500, 'Up to 500 people').default([]),
  departments: z.unknown().optional(),
  confirm_widen: z.boolean().optional(),
});

/** The request's list: ids, without repeats; a department (even an empty-looking one) only as an empty list. */
function readFolderPeople(raw) {
  const body = folderPeopleBody.parse(raw || {});
  const departments = body.departments === undefined || (Array.isArray(body.departments) && body.departments.length === 0) ? undefined : body.departments;
  return {
    is_private: body.is_private,
    people: [...new Set(body.people.map((p) => (typeof p === 'number' ? p : p.user_id)))],
    departments,
    confirm_widen: body.confirm_widen === true,
  };
}

const mustManageFolder = (scope, folder) => {
  if (!canManageSpace(scope, folder.space_id)) throw forbidden('Only the space\'s managers can make a folder more private or change its list');
};

/**
 * GET /folders/:id/people: who can see this folder, by name, for anyone who
 * can see it. Its own list (people) is for the space's managers.
 */
router.get('/folders/:id/people', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const folder = await visibleFolder(scope, req.params.id);
  res.json(await folderPeople(null, { folder, manages: canManageSpace(scope, folder.space_id) }));
}));

/**
 * POST /folders/:id/people/preview: what PUT would change, worked out exactly
 * as the change itself works it out, saving nothing.
 */
router.post('/folders/:id/people/preview', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const folder = await visibleFolder(scope, req.params.id);
  mustManageFolder(scope, folder);
  const body = readFolderPeople(req.body);
  const ctx = await folderContext(null, folder.space_id);
  const list = await checkFolderList(null, ctx, folder, body);
  const change = await folderChange(null, scope, ctx, folder, { is_private: body.is_private, people: list });
  const { effective, managers } = effectiveList(ctx.people, change.after);
  res.json({
    is_private: body.is_private,
    adds: change.adds,
    removes: change.removes,
    sample_adds: change.sample_adds,
    sample_removes: change.sample_removes,
    documents: change.documents,
    effective,
    managers,
    super_admins: ctx.people.superAdmins.length,
  });
}));

/**
 * PUT /folders/:id/people { is_private, people[], confirm_widen? } (the
 * space's managers): the folder's whole list. Making it more private, or
 * taking people off, only narrows and saves at once (the answer says who
 * lost access); turning it off or adding people widens: 409 WIDENS_ACCESS
 * until confirm_widen. Names left off end (BY_MANAGER) and keep their rows.
 */
router.put('/folders/:id/people', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const folder = await visibleFolder(scope, req.params.id);
  mustManageFolder(scope, folder);
  const body = readFolderPeople(req.body);
  const change = await withTransaction(async (c) => {
    // the space first, then the folder: a change to the space's own list waits, so both count the same people
    await c.query('SELECT id FROM library_spaces WHERE id = $1 FOR UPDATE', [folder.space_id]);
    const { rows: [row] } = await c.query('SELECT * FROM library_folders WHERE id = $1 FOR UPDATE', [folder.id]);
    const ctx = await folderContext(c, row.space_id);
    const list = await checkFolderList(c, ctx, row, body);
    const delta = await folderChange(c, scope, ctx, row, { is_private: body.is_private, people: list });
    if (delta.adds > 0 && !body.confirm_widen) throw conflict(widensMessage(delta, 'this folder and what is in it'), widensBody(delta));
    const current = ctx.tree.get(row.id)?.people ?? new Set();
    const removed = [...current].filter((id) => !list.has(id));
    const added = [...list].filter((id) => !current.has(id));
    const privacyChanged = row.is_private !== body.is_private;
    if (privacyChanged) await c.query('UPDATE library_folders SET is_private = $2, updated_at = now() WHERE id = $1', [row.id, body.is_private]);
    if (removed.length) {
      await c.query(
        `UPDATE library_folder_access SET ended_at = now(), ended_by = $3, end_reason = 'BY_MANAGER'
          WHERE folder_id = $1 AND ended_at IS NULL AND user_id = ANY($2::int[])`,
        [row.id, removed, req.currentUser.id],
      );
    }
    for (const userId of added) {
      await c.query('INSERT INTO library_folder_access (folder_id, user_id, granted_by) VALUES ($1, $2, $3)', [row.id, userId, req.currentUser.id]);
    }
    if (privacyChanged || removed.length || added.length) {
      if (!privacyChanged) await c.query('UPDATE library_folders SET updated_at = now() WHERE id = $1', [row.id]);
      await logActivity(c, {
        space_id: row.space_id, folder_id: row.id, actor_id: req.currentUser.id, action: 'FOLDER_PEOPLE_CHANGED',
        detail: {
          ...(privacyChanged ? { private: { from: row.is_private, to: body.is_private } } : {}),
          ...(added.length ? { added: added.map((user_id) => ({ user_id })) } : {}),
          ...(removed.length ? { removed: removed.map((user_id) => ({ user_id })) } : {}),
          gained: delta.adds, lost: delta.removes, widened: delta.adds > 0,
        },
      });
    }
    return { adds: delta.adds, removes: delta.removes, sample_removes: delta.sample_removes };
  });
  // answerFolder works the caller's scope out afresh; the people page follows it
  const answered = await answerFolder(req, folder.id, folder.space_id);
  const fresh = await scopeFor(req);
  const { rows: [now] } = await query('SELECT * FROM library_folders WHERE id = $1', [folder.id]);
  res.json({ ...answered, people: await folderPeople(null, { folder: now, manages: canManageSpace(fresh, folder.space_id) }), change });
}));

/** Restoring counts as widening: 409 WIDENS_ACCESS until confirm_widen when anyone would see it again. */
router.post('/folders/:id/restore', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const folder = await visibleFolder(scope, req.params.id);
  if (!canManageSpace(scope, folder.space_id)) throw forbidden('Only the space\'s managers can restore a folder');
  const body = z.object({ confirm_widen: z.boolean().optional() }).parse(req.body || {});
  const result = await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_folders WHERE id = $1 FOR UPDATE', [folder.id]);
    if (!row.archived_at) return { adds: 0, removes: 0 };
    const people = await loadPeople(c);
    const before = await placeState(c, row.space_id, row.id);
    const chain = before.chain.map((f) => (f.id === row.id ? { ...f, archived: false } : f));
    const change = accessChange(people, before, { ...before, chain }, { documents: await countDocuments(scope, { spaceId: row.space_id, folderId: row.id }, c) });
    if (change.adds > 0 && body.confirm_widen !== true) throw conflict(widensMessage(change, 'this folder and what is in it again'), widensBody(change));
    await c.query('UPDATE library_folders SET archived_at = NULL, archived_by = NULL, updated_at = now() WHERE id = $1', [row.id]);
    await logActivity(c, { space_id: row.space_id, folder_id: row.id, actor_id: req.currentUser.id, action: 'FOLDER_RESTORED', detail: { gained: change.adds, widened: change.adds > 0 } });
    return { adds: change.adds, removes: change.removes };
  });
  res.json({ ...(await answerFolder(req, folder.id, folder.space_id)), change: result });
}));

export default router;
