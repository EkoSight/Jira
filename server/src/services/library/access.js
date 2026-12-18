/**
 * The company library's one access rule (docs/LIBRARY_PLAN.md, "How the
 * server enforces it"). Every Library route and query asks this module, so
 * the rule is written once:
 *
 *   - libraryScope(user) runs two queries: the spaces the person can see with
 *     their part in each, then the folders they can see (one recursive walk,
 *     three levels at most, that stops at a folder they cannot see);
 *   - visibleSpace / visibleFolder / visibleItem return the row or throw
 *     notFound('Not found'), the same answer for "hidden" and "no such number";
 *   - canAddIn / canEditItem / canManageSpace run only after those;
 *   - owner_user_id and created_by never grant anything on their own.
 *
 * Super admins see every space as Manages. Everyone else must be active and
 * hold library.view; they see the spaces open to everyone, and the spaces with
 * an unended grant to them by name or to their department. Archived spaces and
 * folders count only for the space's managers. A more private folder shows to
 * its space's managers and to the people on its own list (and on the list of
 * every more private folder above it).
 *
 * Counting people (effective access) counts active people holding
 * library.view with a grant that reaches them; super admins are counted apart.
 */
import { pool } from '../../db/pool.js';
import { notFound } from '../../lib/errors.js';
import { canManageAccount, hasPermission, isSuperAdmin } from '../../lib/permissions.js';

export const ROLE_RANK = Object.freeze({ VIEW: 1, ADD: 2, MANAGE: 3 });
const RANK_ROLE = [null, 'VIEW', 'ADD', 'MANAGE'];
export const MAX_FOLDER_DEPTH = 3;
/** What a reader is shown instead of the name of a place they cannot see. */
export const HIDDEN_PLACE = "a place you can't see";
/** The one answer for a hidden or never-used id. */
export const NOT_FOUND = 'Not found';

const MAX_INT = 2147483647;
const runner = (c) => c || pool;
const higher = (a, b) => (ROLE_RANK[a] || 0) >= (ROLE_RANK[b] || 0) ? a : b;

/**
 * An id from the client: a positive whole number that fits the column, else
 * null (which every visible* helper answers with the same 404).
 * idOf('12') → 12; idOf('12abc') → null; idOf(99999999999) → null
 */
export function idOf(value) {
  let n = null;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && /^\d{1,10}$/.test(value)) n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= MAX_INT ? n : null;
}

/** Whether a person may use the Library at all: active, and holding library.view (super admins always). */
export const canUseLibrary = (user) => Boolean(user) && user.is_active !== false && hasPermission(user, 'library.view');

function emptyScope(user) {
  return {
    userId: user?.id ?? null,
    isSuper: false,
    canUse: false,
    spaces: new Map(),
    spaceRows: new Map(),
    spaceIds: [],
    folders: new Map(),
    folderIds: [],
  };
}

/**
 * What `user` can see in the Library, from two queries:
 * {
 *   userId, isSuper, canUse,
 *   spaces:    Map(spaceId → 'VIEW' | 'ADD' | 'MANAGE'),
 *   spaceRows: Map(spaceId → { id, name, audience, everyone_can_add, expected_sharing, archived }),
 *   spaceIds:  [spaceId],
 *   folders:   Map(folderId → { id, space_id, parent_id, name, is_private, archived, position, depth }),
 *   folderIds: [folderId],
 * }
 * `user` needs id, role, department_id, is_active, extra_permissions and
 * revoked_permissions (req.currentUser has them, so does a users row).
 */
export async function libraryScope(user, c) {
  const scope = emptyScope(user);
  if (!user || user.is_active === false) return scope;
  const superAdmin = isSuperAdmin(user);
  if (!superAdmin && !hasPermission(user, 'library.view')) return scope;
  scope.isSuper = superAdmin;
  scope.canUse = true;
  const db = runner(c);

  // 1. the spaces, and the person's part in each
  const { rows: spaces } = superAdmin
    ? await db.query(`SELECT id, name, audience, everyone_can_add, expected_sharing, archived_at, 3 AS grant_rank FROM library_spaces`)
    : await db.query(
      `SELECT s.id, s.name, s.audience, s.everyone_can_add, s.expected_sharing, s.archived_at, g.grant_rank
         FROM library_spaces s
         LEFT JOIN LATERAL (
           SELECT max(CASE a.role WHEN 'MANAGE' THEN 3 WHEN 'ADD' THEN 2 ELSE 1 END) AS grant_rank
             FROM library_space_access a
            WHERE a.space_id = s.id AND a.ended_at IS NULL
              AND (a.user_id = $1 OR (a.department_id IS NOT NULL AND a.department_id = $2))
         ) g ON TRUE
        WHERE s.audience = 'EVERYONE' OR g.grant_rank IS NOT NULL`,
      [user.id, user.department_id ?? null],
    );
  for (const s of spaces) {
    const base = s.audience === 'EVERYONE' ? (s.everyone_can_add ? 2 : 1) : 0;
    const rank = Math.max(base, Number(s.grant_rank) || 0);
    if (!rank) continue;
    // an archived space disappears for everyone but its managers
    if (s.archived_at && rank < 3) continue;
    scope.spaces.set(s.id, RANK_ROLE[rank]);
    scope.spaceRows.set(s.id, {
      id: s.id, name: s.name, audience: s.audience, everyone_can_add: s.everyone_can_add,
      expected_sharing: s.expected_sharing, archived: Boolean(s.archived_at),
    });
  }
  scope.spaceIds = [...scope.spaces.keys()];
  if (!scope.spaceIds.length) return scope;

  // 2. the folders: one walk down from the top folders of those spaces, which
  // stops at a folder the person cannot see
  const managed = scope.spaceIds.filter((id) => scope.spaces.get(id) === 'MANAGE');
  const seen = `(f.space_id = ANY($2::int[]) OR (f.archived_at IS NULL AND (NOT f.is_private OR EXISTS (
      SELECT 1 FROM library_folder_access fa WHERE fa.folder_id = f.id AND fa.user_id = $3 AND fa.ended_at IS NULL))))`;
  const { rows: folders } = await db.query(
    `WITH RECURSIVE walk AS (
       SELECT f.id, f.space_id, f.parent_id, f.name, f.is_private, f.archived_at, f.position, 1 AS depth
         FROM library_folders f
        WHERE f.parent_id IS NULL AND f.space_id = ANY($1::int[]) AND ${seen}
       UNION
       SELECT f.id, f.space_id, f.parent_id, f.name, f.is_private, f.archived_at, f.position, w.depth + 1
         FROM library_folders f
         JOIN walk w ON f.parent_id = w.id AND f.space_id = w.space_id
        WHERE w.depth < ${MAX_FOLDER_DEPTH} AND ${seen}
     )
     SELECT id, space_id, parent_id, name, is_private, archived_at IS NOT NULL AS archived, position, depth FROM walk`,
    [scope.spaceIds, managed, user.id],
  );
  for (const f of folders) scope.folders.set(f.id, f);
  scope.folderIds = [...scope.folders.keys()];
  return scope;
}

/** The caller's scope, worked out once per request (pass fresh after a change that alters it). */
export async function scopeFor(req, { fresh = false, client } = {}) {
  if (!fresh && req.libraryScope) return req.libraryScope;
  req.libraryScope = await libraryScope(req.currentUser, client);
  return req.libraryScope;
}

// ---------------------------------------------------------------- the place tests

/** The person's part in a space: 'VIEW', 'ADD', 'MANAGE' or null. */
export const spaceRole = (scope, spaceId) => scope.spaces.get(Number(spaceId)) || null;
export const canManageSpace = (scope, spaceId) => spaceRole(scope, spaceId) === 'MANAGE';

/** Whether the place (a space, and optionally a folder in it) is visible to the scope's person. */
export function canSeePlace(scope, spaceId, folderId = null) {
  if (!scope.spaces.has(Number(spaceId))) return false;
  if (folderId === null || folderId === undefined) return true;
  const f = scope.folders.get(Number(folderId));
  return Boolean(f) && f.space_id === Number(spaceId);
}

/** The visible folders from the top of the space down to `folderId` (empty for none). */
export function folderChain(scope, folderId) {
  const chain = [];
  let f = folderId ? scope.folders.get(Number(folderId)) : null;
  while (f) {
    chain.unshift(f);
    f = f.parent_id ? scope.folders.get(f.parent_id) : null;
  }
  return chain;
}

/**
 * "Limited place" (docs/LIBRARY_PLAN.md, "Limited places"): not everyone who
 * uses the Library can see it. Its space is Limited or archived, or a folder
 * above it (or it) is more private or archived. The one test, used everywhere.
 * isLimitedPlace({ audience: 'EVERYONE' }, [{ is_private: true }]) → true
 */
export function isLimitedPlace(space, chain = []) {
  if (!space) return true;
  if (space.audience !== 'EVERYONE' || space.archived || space.archived_at) return true;
  return chain.some((f) => f.is_private || f.archived || f.archived_at);
}

/** The same test through the scope, for a place the person can see. */
export const limitedPlace = (scope, spaceId, folderId = null) => isLimitedPlace(scope.spaceRows.get(Number(spaceId)), folderChain(scope, folderId));

/** The same test from the database, for any place whoever asks (a hook, a notice). */
export async function placeIsLimited(spaceId, folderId = null, c) {
  const state = await placeState(c, spaceId, folderId);
  return isLimitedPlace(state.space, state.chain);
}

// ---------------------------------------------------------------- rows, or 404

/** The space row if the person can see it, else 404 'Not found'. */
export async function visibleSpace(scope, id, c) {
  const sid = idOf(id);
  if (!sid || !scope.spaces.has(sid)) throw notFound(NOT_FOUND);
  const { rows } = await runner(c).query('SELECT * FROM library_spaces WHERE id = $1', [sid]);
  if (!rows[0]) throw notFound(NOT_FOUND);
  return rows[0];
}

/** The folder row if the person can see it (its space and every folder above it), else 404. */
export async function visibleFolder(scope, id, c) {
  const fid = idOf(id);
  if (!fid || !scope.folders.has(fid)) throw notFound(NOT_FOUND);
  const { rows } = await runner(c).query('SELECT * FROM library_folders WHERE id = $1', [fid]);
  if (!rows[0] || !canSeePlace(scope, rows[0].space_id, rows[0].id)) throw notFound(NOT_FOUND);
  return rows[0];
}

/**
 * The condition every Library query about documents adds:
 * space_id = ANY($spaces) AND (folder_id IS NULL OR folder_id = ANY($folders)).
 * Pushes two parameters.
 */
export function itemVisibleSql(scope, params, alias = 'i') {
  params.push(scope.spaceIds, scope.folderIds);
  const s = `$${params.length - 1}::int[]`;
  const f = `$${params.length}::int[]`;
  return `(${alias}.space_id = ANY(${s}) AND (${alias}.folder_id IS NULL OR ${alias}.folder_id = ANY(${f})))`;
}

/** The document row if the person can see where it sits, else 404 'Not found'. */
export async function visibleItem(scope, id, c) {
  const iid = idOf(id);
  if (!iid || !scope.canUse) throw notFound(NOT_FOUND);
  const params = [iid];
  const visible = itemVisibleSql(scope, params);
  const { rows } = await runner(c).query(`SELECT i.* FROM library_items i WHERE i.id = $1 AND ${visible}`, params);
  if (!rows[0]) throw notFound(NOT_FOUND);
  return rows[0];
}

// ---------------------------------------------------------------- what the person may do (after visible*)

/**
 * Whether the person may add documents and folders here: Can add or Manages in
 * the space (or "Everyone can add"), the place not archived, and any folder
 * one they can see (for a more private folder, that means on its list).
 */
export function canAddIn(scope, spaceId, folderId = null) {
  const role = spaceRole(scope, spaceId);
  if (!role || ROLE_RANK[role] < ROLE_RANK.ADD) return false;
  if (scope.spaceRows.get(Number(spaceId))?.archived) return false;
  if (folderId === null || folderId === undefined) return true;
  if (!canSeePlace(scope, spaceId, folderId)) return false;
  return !folderChain(scope, folderId).some((f) => f.archived);
}

/**
 * Editing a document, a new version, Fix this link, archiving: its owner, the
 * person who added it, and the space's managers, each only while they can
 * see it.
 */
export function canEditItem(scope, user, item) {
  if (!item || !user || !canSeePlace(scope, item.space_id, item.folder_id)) return false;
  if (canManageSpace(scope, item.space_id)) return true;
  return item.owner_user_id === user.id || item.created_by === user.id;
}

/** Renaming a folder: the space's managers and the folder's maker, while they can see it. */
export function canRenameFolder(scope, user, folder) {
  if (!folder || !canSeePlace(scope, folder.space_id, folder.id)) return false;
  return canManageSpace(scope, folder.space_id) || folder.created_by === user.id;
}

// ---------------------------------------------------------------- who can see a place (effective access)

/**
 * Everyone who could hold library access: active people. `eligible` are those
 * holding library.view (role defaults, plus extra, minus taken away), super
 * admins left out; `superAdmins` are counted apart.
 */
export async function loadPeople(c) {
  const { rows } = await runner(c).query(
    `SELECT id, full_name, avatar_color, role, department_id, extra_permissions, revoked_permissions, is_active
       FROM users WHERE is_active ORDER BY full_name, id`,
  );
  const superAdmins = rows.filter((u) => isSuperAdmin(u));
  const eligible = rows.filter((u) => !isSuperAdmin(u) && hasPermission(u, 'library.view'));
  return { all: rows, eligible, superAdmins, byId: new Map(rows.map((u) => [u.id, u])) };
}

/**
 * Everything that decides who can see a place, read from the database:
 * { space: { id, audience, everyone_can_add, archived }, grants: [{ user_id, department_id, role }],
 *   chain: [{ id, is_private, archived, people: Set(userId) }] (top folder first) }.
 * A missing space gives { space: null }.
 */
export async function placeState(c, spaceId, folderId = null) {
  const db = runner(c);
  const { rows: [space] } = await db.query('SELECT id, audience, everyone_can_add, archived_at FROM library_spaces WHERE id = $1', [spaceId]);
  if (!space) return { space: null, grants: [], chain: [] };
  const { rows: grants } = await db.query(
    'SELECT user_id, department_id, role FROM library_space_access WHERE space_id = $1 AND ended_at IS NULL',
    [spaceId],
  );
  const chain = folderId ? await folderChainState(db, spaceId, folderId) : [];
  return {
    space: { id: space.id, audience: space.audience, everyone_can_add: space.everyone_can_add, archived: Boolean(space.archived_at) },
    grants,
    chain,
  };
}

/** The folders from the top of the space down to `folderId`, each with its own named list. */
export async function folderChainState(c, spaceId, folderId) {
  const { rows } = await runner(c).query(
    `WITH RECURSIVE up AS (
       SELECT id, parent_id, is_private, archived_at, 0 AS n FROM library_folders WHERE id = $1 AND space_id = $2
       UNION ALL
       SELECT f.id, f.parent_id, f.is_private, f.archived_at, up.n + 1
         FROM library_folders f JOIN up ON f.id = up.parent_id
        WHERE up.n < 10
     )
     SELECT up.id, up.is_private, up.archived_at IS NOT NULL AS archived, up.n,
            COALESCE((SELECT array_agg(fa.user_id) FROM library_folder_access fa
                       WHERE fa.folder_id = up.id AND fa.ended_at IS NULL), '{}') AS people
       FROM up ORDER BY up.n DESC`,
    [folderId, spaceId],
  );
  return rows.map((r) => ({ id: r.id, is_private: r.is_private, archived: r.archived, people: new Set(r.people) }));
}

/**
 * Who among `people` (loadPeople().eligible) can see a place in `state`, and
 * their part: Map(userId → 'VIEW' | 'ADD' | 'MANAGE'). Super admins are not in
 * it; they see every place.
 */
export function audienceOf(people, state) {
  const out = new Map();
  if (!state?.space) return out;
  const { space, grants = [], chain = [] } = state;
  const base = space.audience === 'EVERYONE' ? (space.everyone_can_add ? 'ADD' : 'VIEW') : null;
  const byUser = new Map();
  const byDept = new Map();
  for (const g of grants) {
    if (g.user_id) byUser.set(g.user_id, higher(byUser.get(g.user_id), g.role));
    else if (g.department_id) byDept.set(g.department_id, higher(byDept.get(g.department_id), g.role));
  }
  for (const u of people) {
    let role = base;
    if (byUser.has(u.id)) role = higher(role, byUser.get(u.id));
    if (u.department_id && byDept.has(u.department_id)) role = higher(role, byDept.get(u.department_id));
    if (!role) continue;
    const manages = role === 'MANAGE';
    if (space.archived && !manages) continue;
    if (!manages && chain.some((f) => f.archived || (f.is_private && !f.people.has(u.id)))) continue;
    out.set(u.id, role);
  }
  return out;
}

/** How many people can see a place now: { count, people: Map, super_admins }. */
export async function effectiveAudience(spaceId, folderId = null, c, people) {
  const loaded = people || await loadPeople(c);
  const state = await placeState(c, spaceId, folderId);
  const audience = audienceOf(loaded.eligible, state);
  return { count: audience.size, people: audience, super_admins: loaded.superAdmins.length };
}

/**
 * Who would gain and who would lose sight of a place between two states, for
 * previews and 409 answers. `documents` is how many documents the caller can
 * see that the change reaches (the caller passes it; see countDocuments).
 * Names are people's names only, never a place's.
 * → { adds, removes, sample_adds[≤5 names], sample_removes[≤5 names], gained[ids], lost[ids], documents }
 */
export function accessChange(people, beforeState, afterState, { documents = 0 } = {}) {
  const before = audienceOf(people.eligible, beforeState);
  const after = audienceOf(people.eligible, afterState);
  const gained = [...after.keys()].filter((id) => !before.has(id));
  const lost = [...before.keys()].filter((id) => !after.has(id));
  const name = (id) => people.byId.get(id)?.full_name;
  return {
    adds: gained.length,
    removes: lost.length,
    sample_adds: gained.slice(0, 5).map(name),
    sample_removes: lost.slice(0, 5).map(name),
    gained,
    lost,
    documents,
    before,
    after,
  };
}

/** The 409 body for a change that would let more people see something. */
export const widensBody = (change) => ({ code: 'WIDENS_ACCESS', adds: change.adds, sample: change.sample_adds, documents: change.documents });

/** The plain words for that 409. "6 more people will be able to see everything here: Ravi, Meera and 4 others. Confirm to save." */
export function widensMessage(change, what = 'it') {
  const people = change.adds === 1 ? '1 more person' : `${change.adds} more people`;
  const names = change.sample_adds.filter(Boolean);
  const others = change.adds - names.length;
  const list = names.length ? `: ${names.join(', ')}${others > 0 ? ` and ${others} other${others === 1 ? '' : 's'}` : ''}` : '';
  return `${people} will be able to see ${what}${list}. Confirm to save.`;
}

/**
 * How many documents the person can see in a space (or in a folder and the
 * folders below it), leaving out those under a more private folder below the
 * starting point: those keep their own list whatever changes above them.
 */
export function countDocumentsSql(scope, params, { spaceId, folderId = null }) {
  const below = [...scope.folders.values()].filter((f) => f.space_id === Number(spaceId));
  const children = new Map();
  for (const f of below) {
    if (!children.has(f.parent_id)) children.set(f.parent_id, []);
    children.get(f.parent_id).push(f);
  }
  // the folders reached from the start without passing a more private one
  const reach = [];
  const walk = (parent) => {
    for (const f of children.get(parent) || []) {
      if (f.is_private) continue;
      reach.push(f.id);
      walk(f.id);
    }
  };
  if (folderId) {
    reach.push(Number(folderId));
    walk(Number(folderId));
  } else {
    walk(null);
  }
  const visible = itemVisibleSql(scope, params);
  params.push(Number(spaceId), reach);
  const sp = `$${params.length - 1}`;
  const fo = `$${params.length}::int[]`;
  return `SELECT COUNT(*)::int AS n FROM library_items i WHERE ${visible} AND i.space_id = ${sp}
            AND (${folderId ? 'FALSE' : 'i.folder_id IS NULL'} OR i.folder_id = ANY(${fo}))`;
}

export async function countDocuments(scope, place, c) {
  const params = [];
  const sql = countDocumentsSql(scope, params, place);
  const { rows } = await runner(c).query(sql, params);
  return rows[0].n;
}

/**
 * How many active people, not super admins and not already able to see the
 * place afterwards, could reset the password of someone who gains access
 * (user.edit and a higher role: admins, and managers for members and viewers).
 */
export function resettersOf(people, gainedIds, after) {
  const gainedPeople = gainedIds.map((id) => people.byId.get(id)).filter(Boolean);
  let n = 0;
  for (const a of people.all) {
    if (isSuperAdmin(a) || after.has(a.id) || gainedIds.includes(a.id)) continue;
    if (!hasPermission(a, 'user.edit')) continue;
    if (gainedPeople.some((p) => canManageAccount(a, p))) n += 1;
  }
  return n;
}

/** How many active people, not super admins, can move others into a department (user.edit, or user.create for new people). */
export function departmentMovers(people) {
  return people.all.filter((a) => !isSuperAdmin(a) && (hasPermission(a, 'user.edit') || hasPermission(a, 'user.create'))).length;
}
