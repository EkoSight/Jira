/**
 * More private folders (docs/LIBRARY_PLAN.md, "The structure", "Folder
 * settings", "Who may see what"): a folder's own list of named people,
 * picked from those who can see where it sits. Departments are never used
 * here, so no department move can open a private folder.
 *
 * Who sees a more private folder and what is in it: the people who see its
 * space AND are on its list AND on the list of every more private folder
 * above it; or the space's managers; or super admins. libraryScope
 * (access.js) already walks the folders that way, and every Library query
 * goes through it; this module works out the lists themselves, their
 * previews and the effective list by name.
 *
 * A change to a folder is compared folder by folder, for it and every
 * folder below it, exactly as audienceOf compares a place, so the preview's
 * numbers are the numbers that change.
 */
import { pool } from '../../db/pool.js';
import { badRequest } from '../../lib/errors.js';
import { audienceOf, itemVisibleSql, loadPeople, placeState } from './access.js';

const runner = (c) => c || pool;
const MAX_WALK = 10;

/**
 * Every folder of a space with its own named list (unended rows):
 * Map(id → { id, parent_id, name, is_private, archived, people: Set(userId) }).
 */
export async function folderTree(c, spaceId) {
  const { rows } = await runner(c).query(
    `SELECT f.id, f.parent_id, f.name, f.is_private, f.archived_at IS NOT NULL AS archived,
            COALESCE((SELECT array_agg(fa.user_id ORDER BY fa.user_id) FROM library_folder_access fa
                       WHERE fa.folder_id = f.id AND fa.ended_at IS NULL), '{}') AS people
       FROM library_folders f WHERE f.space_id = $1`,
    [spaceId],
  );
  return new Map(rows.map((r) => [r.id, { ...r, people: new Set(r.people) }]));
}

/**
 * The chain from the top of the space down to `folderId` (top first), as
 * audienceOf reads it. `override` replaces one folder's privacy and list.
 */
export function chainIn(tree, folderId, override = null) {
  const chain = [];
  let f = folderId ? tree.get(Number(folderId)) : null;
  for (let n = 0; f && n < MAX_WALK; n += 1) {
    const x = override && f.id === override.id ? { ...f, ...override } : f;
    chain.unshift({ id: x.id, name: x.name, is_private: x.is_private, archived: x.archived, people: x.people });
    f = f.parent_id ? tree.get(f.parent_id) : null;
  }
  return chain;
}

/** The folder and every folder below it, top first. */
export function folderAndBelowIn(tree, folderId) {
  const children = new Map();
  for (const f of tree.values()) {
    if (!children.has(f.parent_id)) children.set(f.parent_id, []);
    children.get(f.parent_id).push(f.id);
  }
  const out = [];
  const walk = (id, depth) => {
    out.push(id);
    if (depth >= MAX_WALK) return;
    for (const child of children.get(id) || []) walk(child, depth + 1);
  };
  if (tree.has(Number(folderId))) walk(Number(folderId), 0);
  return out;
}

/** Who sees a place in this space now: audienceOf over the tree. */
export const audienceIn = (people, space, tree, folderId, override = null) => audienceOf(people.eligible, { ...space, chain: chainIn(tree, folderId, override) });

/**
 * Everything a folder's people page and its preview need, read once:
 * { people, space (placeState of the space), tree }.
 */
export async function folderContext(c, spaceId) {
  const people = await loadPeople(c);
  const space = await placeState(c, spaceId, null);
  const tree = await folderTree(c, spaceId);
  return { people, space, tree };
}

const named = (people, ids) => ids.map((id) => people.byId.get(id)?.full_name).filter(Boolean);

/**
 * The effective list of one folder, by name, from an audience
 * (Map(userId → role)): effective[{ id, full_name, avatar_color, role }]
 * (managers included), managers[{ id, full_name }] ("Also visible to the
 * space's managers: Ana, Sam"). Super admins are counted apart.
 */
export function effectiveList(people, audience) {
  const effective = [...audience]
    .map(([id, role]) => ({ id, full_name: people.byId.get(id)?.full_name ?? null, avatar_color: people.byId.get(id)?.avatar_color ?? null, role }))
    .filter((p) => p.full_name !== null)
    .sort((a, b) => a.full_name.localeCompare(b.full_name) || a.id - b.id);
  return {
    effective,
    managers: effective.filter((p) => p.role === 'MANAGE').map((p) => ({ id: p.id, full_name: p.full_name })),
  };
}

/**
 * What changing a folder's privacy or list would change, for the preview,
 * the 409 and the change itself:
 * { adds, removes, sample_adds[≤5], sample_removes[≤5], gained[ids], lost[ids],
 *   documents (what the caller can see that anyone newly reaches), before, after (the folder's own audiences) }.
 * `next` is { is_private, people: Set(userId) }.
 */
export async function folderChange(c, scope, ctx, folder, next) {
  const { people, space, tree } = ctx;
  const override = { id: folder.id, is_private: next.is_private, people: next.people };
  const gained = new Set();
  const lost = new Set();
  const reached = [];
  let before = new Map();
  let after = new Map();
  for (const id of folderAndBelowIn(tree, folder.id)) {
    const was = audienceIn(people, space, tree, id);
    const now = audienceIn(people, space, tree, id, override);
    if (id === folder.id) { before = was; after = now; }
    let reachedHere = false;
    for (const u of now.keys()) if (!was.has(u)) { gained.add(u); reachedHere = true; }
    for (const u of was.keys()) if (!now.has(u)) lost.add(u);
    if (reachedHere) reached.push(id);
  }
  let documents = 0;
  if (reached.length) {
    const params = [reached];
    const visible = itemVisibleSql(scope, params);
    const { rows: [{ n }] } = await runner(c).query(`SELECT COUNT(*)::int AS n FROM library_items i WHERE i.folder_id = ANY($1::int[]) AND ${visible}`, params);
    documents = n;
  }
  const gainedIds = [...gained];
  const lostIds = [...lost].filter((id) => !gained.has(id));
  return {
    adds: gainedIds.length,
    removes: lostIds.length,
    sample_adds: named(people, gainedIds.slice(0, 5)),
    sample_removes: named(people, lostIds.slice(0, 5)),
    gained: gainedIds,
    lost: lostIds,
    documents,
    before,
    after,
  };
}

/**
 * Checks a requested list for a folder. Named people only, never a
 * department; each new name must be on the team, switched on, and able to
 * see where the folder sits (its space and every more private folder above
 * it). People already on the list stay on it as they are, even while they
 * cannot see the place above (for example after leaving the space), so
 * sending the list back unchanged never fails. Turning More private off
 * takes an empty list.
 * → Set(userId)
 */
export async function checkFolderList(c, ctx, folder, { is_private: isPrivate, people: ids, departments }) {
  if (departments !== undefined) throw badRequest('A more private folder takes named people only, never a department. Name the people.', { code: 'NAMED_PEOPLE_ONLY' });
  const wanted = [...new Set(ids)];
  if (!isPrivate) {
    if (wanted.length) throw badRequest('A folder that is not more private has the space\'s people. Leave the list empty to turn More private off.');
    return new Set();
  }
  const current = ctx.tree.get(folder.id)?.people ?? new Set();
  const fresh = wanted.filter((id) => !current.has(id));
  if (!fresh.length) return new Set(wanted);
  const { rows } = await runner(c).query('SELECT id, full_name, is_active FROM users WHERE id = ANY($1::int[])', [fresh]);
  if (rows.length !== fresh.length) throw badRequest('Choose people who are on the team');
  const off = rows.filter((u) => !u.is_active);
  if (off.length) throw badRequest(`${off.map((u) => u.full_name).join(', ')} ${off.length === 1 ? 'is' : 'are'} switched off. Switch them on from the Team page first.`);
  const superAdmins = new Set(ctx.people.superAdmins.map((u) => u.id));
  const inSpace = audienceOf(ctx.people.eligible, { ...ctx.space, chain: [] });
  const above = chainIn(ctx.tree, folder.parent_id);
  const outside = [];
  const blocked = new Map();
  for (const u of rows) {
    if (superAdmins.has(u.id)) continue;
    if (!inSpace.has(u.id)) { outside.push(u.full_name); continue; }
    if (inSpace.get(u.id) === 'MANAGE') continue;
    // the first folder above that keeps them out: more private without them, or archived
    const stop = above.find((f) => f.archived || (f.is_private && !f.people.has(u.id)));
    if (stop) {
      if (!blocked.has(stop.id)) blocked.set(stop.id, { folder: stop, names: [] });
      blocked.get(stop.id).names.push(u.full_name);
    }
  }
  if (outside.length) {
    throw badRequest(`${outside.join(', ')} ${outside.length === 1 ? "isn't" : "aren't"} in this space. Add them to the space first, then to this folder.`);
  }
  if (blocked.size) {
    const [{ folder: stop, names }] = blocked.values();
    const why = stop.archived ? `can't see ${stop.name} while it is archived` : `${names.length === 1 ? "isn't" : "aren't"} on the list of ${stop.name}, the more private folder above this one`;
    throw badRequest(`${names.join(', ')} ${why}. Add them there first.`);
  }
  return new Set(wanted);
}

/**
 * The people page of a folder, for anyone who can see it:
 * { folder{ id, name, is_private, archived }, is_private, effective[], managers[],
 *   private_above[{ id, name }], count, super_admins, people[]|null }.
 * `people` is the folder's own list (unended rows), each { id, full_name,
 * avatar_color, can_see }, for the space's managers only (null for others,
 * and [] for a folder that is not more private).
 */
export async function folderPeople(c, { folder, manages }) {
  const ctx = await folderContext(c, folder.space_id);
  const audience = audienceIn(ctx.people, ctx.space, ctx.tree, folder.id);
  const { effective, managers } = effectiveList(ctx.people, audience);
  const own = ctx.tree.get(folder.id);
  let listed = null;
  if (manages) {
    listed = [];
    if (own?.is_private && own.people.size) {
      const { rows } = await runner(c).query('SELECT id, full_name, avatar_color, is_active FROM users WHERE id = ANY($1::int[]) ORDER BY full_name, id', [[...own.people]]);
      const superAdmins = new Set(ctx.people.superAdmins.map((u) => u.id));
      listed = rows.map((u) => ({ id: u.id, full_name: u.full_name, avatar_color: u.avatar_color, can_see: audience.has(u.id) || (u.is_active && superAdmins.has(u.id)) }));
    }
  }
  return {
    folder: { id: folder.id, name: folder.name, is_private: Boolean(own?.is_private), archived: Boolean(own?.archived) },
    is_private: Boolean(own?.is_private),
    effective,
    managers,
    private_above: chainIn(ctx.tree, folder.parent_id).filter((f) => f.is_private).map((f) => ({ id: f.id, name: f.name })),
    count: effective.length,
    super_admins: ctx.people.superAdmins.length,
    people: listed,
  };
}

/**
 * "More private · 3 people" for the folders a space page lists: the
 * effective count of each more private folder among `folderIds` (managers
 * included, super admins apart), Map(folderId → n).
 */
export async function privateCounts(c, spaceId, folderIds) {
  const out = new Map();
  if (!folderIds.length) return out;
  const ctx = await folderContext(c, spaceId);
  for (const id of folderIds) out.set(id, audienceIn(ctx.people, ctx.space, ctx.tree, id).size);
  return out;
}
