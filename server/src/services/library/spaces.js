/**
 * Spaces and their people: the cards on the Library home, a space's page,
 * its people list, and the before-and-after states that previews and 409
 * answers compare. Every function takes the caller's scope; nothing here
 * decides visibility on its own (services/library/access.js does).
 */
import { pool } from '../../db/pool.js';
import { badRequest } from '../../lib/errors.js';
import {
  accessChange, audienceOf, canAddIn, canManageSpace, countDocuments, itemVisibleSql, loadPeople, placeState, ROLE_RANK,
} from './access.js';
import { cleanUrl } from '../../../../shared/libraryLinks.js';
import { withoutAddress } from './activity.js';
import { openFlagCount } from './flags.js';
import { privateCounts } from './privacy.js';
import { needsLookReasons } from './reasons.js';

const runner = (c) => c || pool;

/**
 * The home page's cards for every space the person can see:
 * { id, name, description, icon, color, audience, my_role, people_count|null,
 *   item_count, updated_at, archived }. people_count is for Limited spaces
 * (effective access, super admins counted apart); item_count counts the
 * documents the person can see that are not archived.
 */
export async function spaceCards(scope, c, ids = scope.spaceIds) {
  if (!ids.length) return [];
  const db = runner(c);
  const { rows: spaces } = await db.query(
    `SELECT id, name, description, icon, color, position, audience, everyone_can_add, archived_at, updated_at
       FROM library_spaces WHERE id = ANY($1::int[])`,
    [ids],
  );
  const params = [ids];
  const visible = itemVisibleSql(scope, params);
  const { rows: counts } = await db.query(
    `SELECT i.space_id, COUNT(*) FILTER (WHERE i.archived_at IS NULL)::int AS n, max(i.updated_at) AS last
       FROM library_items i WHERE i.space_id = ANY($1::int[]) AND ${visible} GROUP BY i.space_id`,
    params,
  );
  const byCount = new Map(counts.map((r) => [r.space_id, r]));
  const limited = spaces.filter((s) => s.audience !== 'EVERYONE').map((s) => s.id);
  const peopleCount = new Map();
  if (limited.length) {
    const people = await loadPeople(db);
    const { rows: grants } = await db.query(
      'SELECT space_id, user_id, department_id, role FROM library_space_access WHERE ended_at IS NULL AND space_id = ANY($1::int[])',
      [limited],
    );
    for (const s of spaces.filter((x) => limited.includes(x.id))) {
      const state = {
        space: { id: s.id, audience: s.audience, everyone_can_add: s.everyone_can_add, archived: Boolean(s.archived_at) },
        grants: grants.filter((g) => g.space_id === s.id),
        chain: [],
      };
      peopleCount.set(s.id, audienceOf(people.eligible, state).size);
    }
  }
  return spaces
    .map((s) => {
      const count = byCount.get(s.id);
      const last = count?.last && new Date(count.last) > new Date(s.updated_at) ? count.last : s.updated_at;
      return {
        id: s.id,
        name: s.name,
        description: s.description,
        icon: s.icon,
        color: s.color,
        position: s.position,
        audience: s.audience,
        my_role: scope.spaces.get(s.id),
        people_count: s.audience === 'EVERYONE' ? null : peopleCount.get(s.id) ?? 0,
        item_count: count?.n ?? 0,
        updated_at: last,
        archived: Boolean(s.archived_at),
      };
    })
    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.position - b.position || a.name.localeCompare(b.name) || a.id - b.id);
}

/**
 * The owners of the documents the person can see in these spaces (archived
 * ones too), for the Owner filter: [{ id, full_name }] by name. Only people
 * already shown as an owner on a row they can see are listed.
 */
export async function visibleOwners(scope, ids = scope.spaceIds, c) {
  if (!ids.length) return [];
  const params = [ids];
  const visible = itemVisibleSql(scope, params);
  const { rows } = await runner(c).query(
    `SELECT DISTINCT u.id, u.full_name FROM library_items i JOIN users u ON u.id = i.owner_user_id
      WHERE i.space_id = ANY($1::int[]) AND ${visible}
      ORDER BY u.full_name, u.id LIMIT 500`,
    params,
  );
  return rows.map((r) => ({ id: r.id, full_name: r.full_name }));
}

/** The folders of one space the person can see, each with what is in it that they can see. */
export async function spaceFolders(scope, user, spaceId, c) {
  const folders = [...scope.folders.values()].filter((f) => f.space_id === Number(spaceId));
  if (!folders.length) return [];
  const params = [folders.map((f) => f.id)];
  const visible = itemVisibleSql(scope, params);
  const { rows: counts } = await runner(c).query(
    `SELECT i.folder_id, COUNT(*)::int AS n FROM library_items i
      WHERE i.folder_id = ANY($1::int[]) AND i.archived_at IS NULL AND ${visible} GROUP BY i.folder_id`,
    params,
  );
  const { rows: extra } = await runner(c).query('SELECT id, description, created_by, source_url FROM library_folders WHERE id = ANY($1::int[])', [params[0]]);
  const byCount = new Map(counts.map((r) => [r.folder_id, r.n]));
  const byExtra = new Map(extra.map((r) => [r.id, r]));
  const manages = canManageSpace(scope, spaceId);
  // "More private · 3 people": only for folders the person can see (these are)
  const privateCount = await privateCounts(c, Number(spaceId), folders.filter((f) => f.is_private).map((f) => f.id));
  return folders
    .map((f) => ({
      id: f.id,
      parent_id: f.parent_id,
      name: f.name,
      description: byExtra.get(f.id)?.description ?? null,
      // "Also in Drive" (1b): the folder's own Drive folder, for anyone who can see the folder
      source_url: byExtra.get(f.id)?.source_url ? (cleanUrl(byExtra.get(f.id).source_url) || null) : null,
      position: f.position,
      depth: f.depth,
      is_private: f.is_private,
      people_count: f.is_private ? privateCount.get(f.id) ?? 0 : null,
      archived: f.archived,
      item_count: byCount.get(f.id) ?? 0,
      folder_count: folders.filter((x) => x.parent_id === f.id).length,
      can: {
        rename: manages || byExtra.get(f.id)?.created_by === user.id,
        manage: manages,
        add: canAddIn(scope, spaceId, f.id),
      },
    }))
    .sort((a, b) => a.depth - b.depth || a.position - b.position || a.name.localeCompare(b.name) || a.id - b.id);
}

/** A space's own fields for its page. The starter mark is shown to super admins only. */
export async function spaceDetail(scope, row, c) {
  const [card] = await spaceCards(scope, c, [row.id]);
  return {
    space: {
      ...card,
      everyone_can_add: row.everyone_can_add,
      expected_sharing: row.expected_sharing,
      // "Also in Drive" (1b): its clean form, for anyone who can see the space
      source_url: row.source_url ? (cleanUrl(row.source_url) || null) : null,
      archived_at: row.archived_at,
      created_at: row.created_at,
      ...(scope.isSuper ? { starter_key: row.starter_key } : {}),
    },
    my_role: scope.spaces.get(row.id),
    // open Needs a look items (flags), and the reasons worked out from the data (1b); null for non-managers
    needs_look: await openFlagCount(scope, row.id, c),
    needs_look_reasons: canManageSpace(scope, row.id) ? (await needsLookReasons(scope, row.id, { client: c })).length : null,
    can: { add: canAddIn(scope, row.id), manage: canManageSpace(scope, row.id) },
  };
}

/**
 * Who is in a space, for anyone who can see it:
 * { audience, people[{ id, full_name, avatar_color, role, uses_library, super_admin }],
 *   departments[{ id, name, role, switched_off, people[{ id, full_name, avatar_color, uses_library, super_admin }] }],
 *   super_admins }.
 * Only active people are listed. uses_library is false for someone on the
 * list who lacks library.view (they see nothing until it is given back).
 */
export async function spacePeople(spaceId, c) {
  const db = runner(c);
  const people = await loadPeople(db);
  const eligible = new Set(people.eligible.map((u) => u.id));
  const { rows: [space] } = await db.query('SELECT audience FROM library_spaces WHERE id = $1', [spaceId]);
  const { rows: grants } = await db.query(
    `SELECT a.user_id, a.department_id, a.role, d.name AS department_name, d.is_active AS department_active
       FROM library_space_access a LEFT JOIN departments d ON d.id = a.department_id
      WHERE a.space_id = $1 AND a.ended_at IS NULL`,
    [spaceId],
  );
  // super_admin: named on the space, but counted apart (they see every space), as the card and the lock count
  const person = (u, extra = {}) => ({
    id: u.id, full_name: u.full_name, avatar_color: u.avatar_color, ...extra,
    uses_library: eligible.has(u.id) || u.role === 'super_admin', super_admin: u.role === 'super_admin',
  });
  const named = grants
    .filter((g) => g.user_id && people.byId.has(g.user_id))
    .map((g) => person(people.byId.get(g.user_id), { role: g.role }))
    .sort((a, b) => ROLE_RANK[b.role] - ROLE_RANK[a.role] || a.full_name.localeCompare(b.full_name));
  const departments = grants
    .filter((g) => g.department_id)
    .map((g) => ({
      id: g.department_id,
      name: g.department_name,
      role: g.role,
      switched_off: g.department_active === false,
      people: people.all.filter((u) => u.department_id === g.department_id && u.role !== 'super_admin').map((u) => person(u)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { audience: space?.audience ?? null, people: named, departments, super_admins: people.superAdmins.length };
}

// ---------------------------------------------------------------- checking a people list

/**
 * Checks a requested people list against the database and the space's rules:
 * people must exist and be switched on; departments must exist, never
 * Manages, and only in spaces that do not expect Restricted (400 otherwise).
 * Duplicates keep the higher part. → { people: [{ user_id, role }], departments: [{ department_id, role, name }] }
 */
export async function checkGrants(c, { people = [], departments = [] }, { expectedSharing }) {
  const db = runner(c);
  if (departments.some((d) => d.role === 'MANAGE')) throw badRequest('A department can view or add, never manage. Name the people who manage it.');
  if (departments.length && expectedSharing === 'RESTRICTED') {
    throw badRequest('A space that expects Restricted takes named people only. Add the people by name, or change what it expects at Google first.', { code: 'NAMED_PEOPLE_ONLY' });
  }
  const byUser = new Map();
  for (const p of people) byUser.set(p.user_id, (ROLE_RANK[p.role] || 0) >= (ROLE_RANK[byUser.get(p.user_id)] || 0) ? p.role : byUser.get(p.user_id));
  const byDept = new Map();
  for (const d of departments) byDept.set(d.department_id, (ROLE_RANK[d.role] || 0) >= (ROLE_RANK[byDept.get(d.department_id)] || 0) ? d.role : byDept.get(d.department_id));
  if (byUser.size) {
    const { rows } = await db.query('SELECT id, full_name, is_active FROM users WHERE id = ANY($1::int[])', [[...byUser.keys()]]);
    if (rows.length !== byUser.size) throw badRequest('Choose people who are on the team');
    const off = rows.filter((u) => !u.is_active);
    if (off.length) throw badRequest(`${off.map((u) => u.full_name).join(', ')} ${off.length === 1 ? 'is' : 'are'} switched off. Switch them on from the Team page first.`);
  }
  const names = new Map();
  if (byDept.size) {
    const { rows } = await db.query('SELECT id, name FROM departments WHERE id = ANY($1::int[])', [[...byDept.keys()]]);
    if (rows.length !== byDept.size) throw badRequest('Choose departments that exist');
    // the name is copied into the history: made safe there (a department is named on the Team page)
    for (const r of rows) names.set(r.id, withoutAddress(r.name));
  }
  return {
    people: [...byUser].map(([user_id, role]) => ({ user_id, role })),
    departments: [...byDept].map(([department_id, role]) => ({ department_id, role, name: names.get(department_id) })),
  };
}

/** A space's state with a different people list (for previews and the change itself). */
export function withGrants(state, { people, departments }) {
  return {
    ...state,
    grants: [
      ...people.map((p) => ({ user_id: p.user_id, department_id: null, role: p.role })),
      ...departments.map((d) => ({ user_id: null, department_id: d.department_id, role: d.role })),
    ],
  };
}

/** A space's state with other rules (audience, everyone can add, archived). */
export const withSpace = (state, changes) => ({ ...state, space: { ...state.space, ...changes } });

/**
 * The top folders of a space that each newly added person would see, by name:
 * "Ana will see Pitch decks, Investor updates, Data room and Financial model."
 */
export async function foldersFor(c, spaceId, gainedIds, after, people) {
  if (!gainedIds.length) return [];
  const { rows: tops } = await runner(c).query(
    `SELECT f.id, f.name, f.is_private, f.archived_at IS NOT NULL AS archived,
            COALESCE(array_agg(fa.user_id) FILTER (WHERE fa.user_id IS NOT NULL), '{}') AS listed
       FROM library_folders f LEFT JOIN library_folder_access fa ON fa.folder_id = f.id AND fa.ended_at IS NULL
      WHERE f.space_id = $1 AND f.parent_id IS NULL
      GROUP BY f.id ORDER BY f.position, f.name, f.id`,
    [spaceId],
  );
  // a manager sees every top folder, archived ones too (as someone raised to Manages is told)
  return gainedIds.slice(0, 50).map((id) => ({
    user_id: id,
    full_name: people.byId.get(id)?.full_name ?? null,
    folders: tops
      .filter((f) => after.get(id) === 'MANAGE' || (!f.archived && (!f.is_private || f.listed.includes(id))))
      .map((f) => ({ id: f.id, name: f.name, ...(f.archived ? { archived: true } : {}) })),
  }));
}

/** Everything a space change is compared on, read inside the change's transaction. */
export async function spaceState(c, spaceId) {
  return placeState(c, spaceId, null);
}

/**
 * Every folder of a space that not everyone in the space sees: more private
 * or archived, or below one. Each comes with its chain from the top (each
 * folder with its own named list), as placeState gives it.
 * → [{ id, parent_id, name, chain }]
 */
export async function guardedFolders(c, spaceId) {
  const { rows } = await runner(c).query(
    `SELECT f.id, f.parent_id, f.name, f.is_private, f.archived_at IS NOT NULL AS archived,
            COALESCE((SELECT array_agg(fa.user_id) FROM library_folder_access fa
                       WHERE fa.folder_id = f.id AND fa.ended_at IS NULL), '{}') AS people
       FROM library_folders f WHERE f.space_id = $1`,
    [spaceId],
  );
  const byId = new Map(rows.map((r) => [r.id, { ...r, people: new Set(r.people) }]));
  const out = [];
  for (const f of byId.values()) {
    const chain = [];
    for (let x = f, n = 0; x && n < 10; x = x.parent_id ? byId.get(x.parent_id) : null, n += 1) {
      chain.unshift({ id: x.id, is_private: x.is_private, archived: x.archived, people: x.people });
    }
    if (chain.some((x) => x.is_private || x.archived)) out.push({ id: f.id, parent_id: f.parent_id, name: f.name, chain });
  }
  return out;
}

/**
 * What a change to a space's people or rules changes, for previews, 409
 * answers and the change itself, so the numbers shown are the numbers that
 * change. The top of the space is compared as accessChange compares it, and
 * so is every more private and archived folder in it: someone raised to
 * Manages, who already sees the top, gains those folders, and counts.
 * → accessChange's answer (before/after are the top of the space) where
 *   adds/gained also count people who gain only such folders, removes/lost
 *   people who lose only such folders, `documents` counts the documents the
 *   caller can see that anyone newly reaches, and
 *   folder_gains: Map(userId → [{ id, name }]) the top-most such folders
 *   gained by people who already saw the space.
 */
export async function spaceChange(c, scope, people, before, after) {
  const top = accessChange(people, before, after);
  const guarded = await guardedFolders(c, before.space.id);
  const gained = [...top.gained];
  const lost = [...top.lost];
  const reached = new Set();
  const folderGains = new Map();
  for (const g of guarded) {
    const was = audienceOf(people.eligible, { ...before, chain: g.chain });
    const now = audienceOf(people.eligible, { ...after, chain: g.chain });
    for (const id of now.keys()) {
      if (was.has(id)) continue;
      reached.add(g.id);
      if (top.gained.includes(id)) continue;
      if (!gained.includes(id)) gained.push(id);
      if (!folderGains.has(id)) folderGains.set(id, new Set());
      folderGains.get(id).add(g.id);
    }
    for (const id of was.keys()) if (!now.has(id) && !lost.includes(id)) lost.push(id);
  }
  // the documents newly reached: the open part of the space when anyone gains
  // the space itself, and the folders gained beyond it
  const guardedIds = new Set(guarded.map((g) => g.id));
  const params = [];
  const visible = itemVisibleSql(scope, params);
  params.push(before.space.id, top.adds > 0, [...guardedIds], [...reached]);
  const n = params.length;
  const { rows: [{ count }] } = await runner(c).query(
    `SELECT COUNT(*)::int AS count FROM library_items i
      WHERE ${visible} AND i.space_id = $${n - 3}
        AND (($${n - 2}::boolean AND (i.folder_id IS NULL OR NOT (i.folder_id = ANY($${n - 1}::int[]))))
             OR i.folder_id = ANY($${n}::int[]))`,
    params,
  );
  const byGuarded = new Map(guarded.map((g) => [g.id, g]));
  const folder_gains = new Map();
  for (const [id, set] of folderGains) {
    // only the top-most: a folder whose parent the person also gains goes with it
    const tops = [...set].map((fid) => byGuarded.get(fid)).filter((g) => !(g.parent_id && set.has(g.parent_id)));
    folder_gains.set(id, tops.map((g) => ({ id: g.id, name: g.name })));
  }
  const name = (id) => people.byId.get(id)?.full_name;
  return {
    ...top,
    adds: gained.length,
    removes: lost.length,
    sample_adds: gained.slice(0, 5).map(name),
    sample_removes: lost.slice(0, 5).map(name),
    gained,
    lost,
    documents: count,
    folder_gains,
  };
}

export { countDocuments };
