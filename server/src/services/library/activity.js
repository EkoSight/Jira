/**
 * The Library's history (library_activity, append-only by trigger).
 *
 * - Written in the same transaction as the change (pass the transaction's client).
 * - Never holds an address: any string with '://' in it is refused, so a link
 *   pasted by mistake can be contained. Versions are recorded by id, link
 *   type and host.
 * - Never holds a place's name: rows carry space, folder and document ids,
 *   and names are looked up when the history is read, through the reader's
 *   own scope. A place the reader cannot see reads "a place you can't see";
 *   an entry about a document shows only to readers who can see that
 *   document now.
 */
import { pool } from '../../db/pool.js';
import { HIDDEN_PLACE, canManageSpace, canSeePlace, libraryScope } from './access.js';

const runner = (c) => c || pool;

/** Throws when anything in `value` looks like an address. assertNoAddress({ host: 'docs.google.com' }) passes. */
export function assertNoAddress(value, where = 'detail') {
  if (typeof value === 'string') {
    if (value.includes('://')) throw new Error(`library history refuses an address in ${where}`);
    return;
  }
  if (Array.isArray(value)) value.forEach((v, i) => assertNoAddress(v, `${where}[${i}]`));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) assertNoAddress(v, `${where}.${k}`);
}

/**
 * One history entry. `c` is the transaction's client, so the entry and the
 * change commit together.
 * logActivity(c, { space_id: 4, actor_id: 7, action: 'SPACE_RENAMED', detail: { fields: ['name'] } })
 */
export async function logActivity(c, {
  space_id: spaceId = null, folder_id: folderId = null, item_id: itemId = null, version_id: versionId = null,
  actor_id: actorId = null, action, detail = {},
}) {
  if (!action || typeof action !== 'string') throw new Error('library history needs an action');
  assertNoAddress(action, 'action');
  assertNoAddress(detail);
  const { rows } = await runner(c).query(
    `INSERT INTO library_activity (space_id, folder_id, item_id, version_id, actor_id, action, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [spaceId, folderId, itemId, versionId, actorId, action, JSON.stringify(detail || {})],
  );
  return rows[0].id;
}

// keys in `detail` that name a place or a document by id
const SPACE_KEY = /(^|_)space_id$/;
const FOLDER_KEY = /(^|_)(folder|parent)_id$/;
const ITEM_KEY = /(^|_)item_id$/;

/**
 * History actions about Needs a look items: for the space's managers and
 * super admins only (a report, and a report cleared by a fixed link or a new
 * version, included; never shown to the document's owner).
 */
export const FLAG_ACTIONS = Object.freeze(['FLAG_RESOLVED', 'PROBLEM_REPORTED', 'FLAG_CLEARED']);

/**
 * The people an entry's detail names by id: subject_user_id, and user_id in
 * the lists of a people change (added, changed, removed, people), plus managers.
 * peopleIn({ subject_user_id: 4, added: [{ user_id: 7 }] }) → [4, 7]
 */
function peopleIn(detail) {
  const ids = new Set();
  if (!detail || typeof detail !== 'object') return [];
  if (Number.isInteger(detail.subject_user_id)) ids.add(detail.subject_user_id);
  for (const key of ['added', 'changed', 'removed', 'people']) {
    for (const g of Array.isArray(detail[key]) ? detail[key] : []) if (Number.isInteger(g?.user_id)) ids.add(g.user_id);
  }
  for (const id of Array.isArray(detail.managers) ? detail.managers : []) if (Number.isInteger(id)) ids.add(id);
  return [...ids];
}

/**
 * A name from outside the Library (a department's, say) made safe to keep in
 * the history and in Needs a look, which refuse anything with '://'. It stays
 * readable: 'Sample Sales ://x' → 'Sample Sales :/ /x'.
 */
export function withoutAddress(text) {
  if (typeof text !== 'string') return text;
  let out = text;
  for (let prev; prev !== out;) { prev = out; out = out.replaceAll('://', ':/ /'); }
  return out;
}

function placeName(scope, kind, id, names) {
  if (id === null || id === undefined) return null;
  if (kind === 'space') return scope.spaces.has(id) ? { id, name: names.spaces.get(id) ?? scope.spaceRows.get(id)?.name } : { id: null, name: HIDDEN_PLACE };
  const f = scope.folders.get(id);
  return f ? { id, name: f.name } : { id: null, name: HIDDEN_PLACE };
}

/**
 * The history a reader may see, newest first, names worked out now through
 * their scope.
 * filter: { space_id?, item_id?, cursor? (an entry id: older ones come back), limit? (≤ 100, default 50),
 *           withFlags? (false leaves out the entries about Needs a look items) }
 * → { entries[{ id, at, action, actor{ id, full_name }|null, space{ id, name }|null,
 *     folder{ id, name }|null, item{ id, title }|null, version_id, detail,
 *     people{ [userId]: full_name } }], next_cursor }
 * A place the reader cannot see is { id: null, name: "a place you can't see" };
 * an entry about a document the reader cannot see now is left out, and so is
 * one about a Needs a look item the reader could not see in Needs a look.
 */
export async function readActivity(viewer, filter = {}, { scope: given, client } = {}) {
  const db = runner(client);
  const scope = given || await libraryScope(viewer, client);
  const limit = Math.min(Math.max(Number(filter.limit) || 50, 1), 100);
  const params = [];
  const where = [];
  if (filter.space_id) { params.push(filter.space_id); where.push(`a.space_id = $${params.length}`); }
  if (filter.item_id) { params.push(filter.item_id); where.push(`a.item_id = $${params.length}`); }
  if (filter.cursor) { params.push(filter.cursor); where.push(`a.id < $${params.length}`); }
  // what Needs a look holds is for the space's managers and the super admins
  // (the document's owner reads its history too, without these)
  if (filter.withFlags === false) { params.push(FLAG_ACTIONS); where.push(`a.action <> ALL($${params.length}::text[])`); }
  params.push(limit + 1);
  const { rows } = await db.query(
    `SELECT a.*, u.full_name AS actor_name
       FROM library_activity a LEFT JOIN users u ON u.id = a.actor_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY a.id DESC LIMIT $${params.length}`,
    params,
  );
  const more = rows.length > limit;
  const page = rows.slice(0, limit);

  // every document the page names, to check it is visible now and to give its title
  const itemIds = new Set();
  for (const r of page) {
    if (r.item_id) itemIds.add(r.item_id);
    for (const [k, v] of Object.entries(r.detail || {})) if (ITEM_KEY.test(k) && Number.isInteger(v)) itemIds.add(v);
  }
  const items = new Map();
  if (itemIds.size) {
    const { rows: found } = await db.query('SELECT id, title, space_id, folder_id FROM library_items WHERE id = ANY($1::int[])', [[...itemIds]]);
    for (const i of found) if (canSeePlace(scope, i.space_id, i.folder_id)) items.set(i.id, i);
  }
  const { rows: spaceNames } = scope.spaceIds.length
    ? await db.query('SELECT id, name FROM library_spaces WHERE id = ANY($1::int[])', [scope.spaceIds])
    : { rows: [] };
  const names = { spaces: new Map(spaceNames.map((s) => [s.id, s.name])) };

  // a resolved Needs a look item shows only where the item itself would: to
  // the space's managers, when every place and document it names is visible
  // to them now (the same rule as listFlags, so a copy they cannot see is
  // never hinted at, nor the note written about it)
  const flagIds = [...new Set(page.filter((r) => FLAG_ACTIONS.includes(r.action)).map((r) => r.detail?.flag_id).filter(Number.isInteger))];
  const flags = new Map();
  if (flagIds.length) {
    const { rows: found } = await db.query('SELECT id, space_id, folder_id, item_id, other_item_id FROM library_flags WHERE id = ANY($1::int[])', [flagIds]);
    const flagItemIds = [...new Set(found.flatMap((f) => [f.item_id, f.other_item_id]).filter(Boolean))];
    const { rows: flagItems } = flagItemIds.length
      ? await db.query('SELECT id, space_id, folder_id FROM library_items WHERE id = ANY($1::int[])', [flagItemIds])
      : { rows: [] };
    const byItem = new Map(flagItems.map((i) => [i.id, i]));
    const seen = (id) => {
      const i = byItem.get(id);
      return Boolean(i) && canSeePlace(scope, i.space_id, i.folder_id);
    };
    for (const f of found) {
      const ok = canManageSpace(scope, f.space_id)
        && (!f.item_id || seen(f.item_id))
        && (!f.other_item_id || seen(f.other_item_id))
        && (!f.folder_id || canSeePlace(scope, f.space_id, f.folder_id));
      if (ok) flags.set(f.id, f);
    }
  }

  // the people the page names by id, switched-off people included, so a line
  // about someone switched off still says who
  const userIds = new Set();
  for (const r of page) for (const id of peopleIn(r.detail)) userIds.add(id);
  const { rows: named } = userIds.size
    ? await db.query('SELECT id, full_name FROM users WHERE id = ANY($1::int[])', [[...userIds]])
    : { rows: [] };
  const nameById = new Map(named.map((u) => [u.id, u.full_name]));

  const entries = [];
  for (const r of page) {
    if (r.item_id && !items.has(r.item_id)) continue;
    if (FLAG_ACTIONS.includes(r.action) && !flags.has(r.detail?.flag_id)) continue;
    const detail = {};
    for (const [k, v] of Object.entries(r.detail || {})) {
      if (SPACE_KEY.test(k) && (Number.isInteger(v) || v === null)) detail[k.replace(/_id$/, '')] = placeName(scope, 'space', v, names);
      else if (FOLDER_KEY.test(k) && (Number.isInteger(v) || v === null)) detail[k.replace(/_id$/, '')] = placeName(scope, 'folder', v, names);
      else if (ITEM_KEY.test(k) && (Number.isInteger(v) || v === null)) {
        // another document named in the entry: only if the reader can see it now
        detail[k.replace(/_id$/, '')] = v !== null && items.has(v) ? { id: v, title: items.get(v).title } : null;
      } else detail[k] = v;
    }
    entries.push({
      id: Number(r.id),
      at: r.created_at,
      action: r.action,
      actor: r.actor_id ? { id: r.actor_id, full_name: r.actor_name } : null,
      space: r.space_id ? placeName(scope, 'space', r.space_id, names) : null,
      folder: r.folder_id ? placeName(scope, 'folder', r.folder_id, names) : null,
      item: r.item_id ? { id: r.item_id, title: items.get(r.item_id).title } : null,
      version_id: r.version_id,
      detail,
      people: Object.fromEntries(peopleIn(r.detail).filter((id) => nameById.has(id)).map((id) => [id, nameById.get(id)])),
    });
  }
  return { entries, next_cursor: more ? Number(page[page.length - 1].id) : null };
}
