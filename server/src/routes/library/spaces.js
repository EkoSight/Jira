/**
 * Library spaces: the starter set-up, making a space, its page and rules, its
 * people (with the preview), archive and restore, its history, and Needs a
 * look. Hidden spaces answer 404 'Not found' before any other check; a space
 * the caller can see but not manage answers 403 in plain words.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { asyncHandler, badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { hasPermission, isSuperAdmin } from '../../lib/permissions.js';
import {
  EXPECTED_SHARING, SPACE_AUDIENCES, SPACE_COLORS, SPACE_ICONS, STARTER_KEYS, starterByKey,
} from '../../../../shared/libraryStarter.js';
import { cleanUrl } from '../../../../shared/libraryLinks.js';
import { driveChange, driveFolderAddress } from '../../services/library/items.js';
import {
  NOT_FOUND, canManageSpace, departmentMovers, idOf, loadPeople, resettersOf, scopeFor,
  visibleSpace, widensBody, widensMessage,
} from '../../services/library/access.js';
import { logActivity, readActivity, withoutAddress } from '../../services/library/activity.js';
import { listFlags, visibleFlag } from '../../services/library/flags.js';
import { needsLookReasons } from '../../services/library/reasons.js';
import {
  checkGrants, foldersFor, spaceCards, spaceChange, spaceDetail, spaceFolders, spacePeople, spaceState, visibleOwners, withGrants, withSpace,
} from '../../services/library/spaces.js';

const router = Router();

const ROLE = z.enum(['VIEW', 'ADD', 'MANAGE']);
const personGrant = z.object({ user_id: z.number().int().positive().max(2147483647), role: ROLE });
const departmentGrant = z.object({ department_id: z.number().int().positive().max(2147483647), role: ROLE });
const name = z.string().trim().min(1, 'Give it a name').max(80);
const description = z.string().trim().max(1000).nullable().optional();

const mustManage = (scope, spaceId) => {
  if (!canManageSpace(scope, spaceId)) throw forbidden('Only the managers of this space can change it');
};
const mustNotHoldAddress = (text, what) => {
  if (typeof text === 'string' && text.includes('://')) throw badRequest(`Leave web addresses out of the ${what}`);
};

/** Fresh scope and the space's card, for an answer after a change. */
async function answerSpace(req, spaceId) {
  const scope = await scopeFor(req, { fresh: true });
  if (!scope.spaces.has(spaceId)) return null;
  const { rows: [row] } = await query('SELECT * FROM library_spaces WHERE id = $1', [spaceId]);
  return spaceDetail(scope, row);
}

// ---------------------------------------------------------------- the starter set-up (super admins)

/**
 * "Create these spaces": the starters ticked (all when none are named) that
 * are not made yet, with their folders; others are skipped without a word.
 * The caller becomes each space's manager; Limited spaces start with only
 * them and the other super admins (who see every space anyway).
 */
router.post('/spaces/starter', asyncHandler(async (req, res) => {
  if (!isSuperAdmin(req.currentUser)) throw forbidden('Only a super admin sets up the starter spaces');
  const body = z.object({
    spaces: z.array(z.object({ key: z.enum(STARTER_KEYS), name: name.optional() })).max(STARTER_KEYS.length).optional(),
  }).parse(req.body || {});
  const wanted = body.spaces ?? STARTER_KEYS.map((key) => ({ key }));
  // a new name is checked as POST /spaces checks it, before anything is made
  for (const s of wanted) mustNotHoldAddress(s.name, 'name');
  const made = await withTransaction(async (c) => {
    const ids = [];
    for (const { key, name: rename } of wanted) {
      const s = starterByKey(key);
      const { rows: [space] } = await c.query(
        `INSERT INTO library_spaces (name, description, icon, color, position, audience, everyone_can_add, expected_sharing, starter_key, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (starter_key) DO NOTHING RETURNING id`,
        [rename || s.name, s.description, s.icon, s.color, STARTER_KEYS.indexOf(key), s.audience, s.everyone_can_add, s.expected_sharing, key, req.currentUser.id],
      );
      if (!space) continue;
      await c.query(`INSERT INTO library_space_access (space_id, user_id, role, granted_by) VALUES ($1, $2, 'MANAGE', $2)`, [space.id, req.currentUser.id]);
      let position = 0;
      for (const f of s.folders) {
        await c.query(
          'INSERT INTO library_folders (space_id, name, description, position, is_private, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
          [space.id, f.name, f.description, position, Boolean(f.private_hint), req.currentUser.id],
        );
        position += 1;
      }
      await logActivity(c, {
        space_id: space.id, actor_id: req.currentUser.id, action: 'SPACE_CREATED',
        detail: { from_starter: true, audience: s.audience, expected_sharing: s.expected_sharing, folders: s.folders.length, managers: [req.currentUser.id] },
      });
      ids.push(space.id);
    }
    return ids;
  });
  const scope = await scopeFor(req, { fresh: true });
  res.status(made.length ? 201 : 200).json({ spaces: await spaceCards(scope, undefined, made) });
}));

// ---------------------------------------------------------------- making a space (library.manage)

const newSpace = z.object({
  name,
  description,
  icon: z.enum(SPACE_ICONS).nullable().optional(),
  color: z.enum(SPACE_COLORS).nullable().optional(),
  audience: z.enum(SPACE_AUDIENCES),
  everyone_can_add: z.boolean().optional(),
  expected_sharing: z.enum(EXPECTED_SHARING).optional(),
  people: z.array(personGrant).max(500).optional(),
  departments: z.array(departmentGrant).max(100).optional(),
  folders_from_starter: z.enum(STARTER_KEYS).optional(),
});

/**
 * A plain space: no starter mark. The maker is added as Manages; a starter's
 * folder list can be copied. A Limited space that expects Restricted takes
 * named people only.
 */
router.post('/spaces', asyncHandler(async (req, res) => {
  if (!hasPermission(req.currentUser, 'library.manage')) throw forbidden('Making a library space needs "Make library spaces" on your Team page');
  const body = newSpace.parse(req.body || {});
  mustNotHoldAddress(body.name, 'name');
  const expected = body.expected_sharing ?? (body.audience === 'EVERYONE' ? 'DOMAIN' : 'RESTRICTED');
  const grants = await checkGrants(null, { people: body.people ?? [], departments: body.departments ?? [] }, { expectedSharing: expected });
  // the maker manages it
  const people = grants.people.filter((p) => p.user_id !== req.currentUser.id);
  people.push({ user_id: req.currentUser.id, role: 'MANAGE' });
  const starter = body.folders_from_starter ? starterByKey(body.folders_from_starter) : null;
  const spaceId = await withTransaction(async (c) => {
    const { rows: [{ n }] } = await c.query('SELECT COALESCE(max(position), -1) + 1 AS n FROM library_spaces');
    const { rows: [space] } = await c.query(
      `INSERT INTO library_spaces (name, description, icon, color, position, audience, everyone_can_add, expected_sharing, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [body.name, body.description ?? null, body.icon ?? null, body.color ?? null, n, body.audience,
        body.audience === 'EVERYONE' && body.everyone_can_add === true, expected, req.currentUser.id],
    );
    for (const p of people) {
      await c.query('INSERT INTO library_space_access (space_id, user_id, role, granted_by) VALUES ($1, $2, $3, $4)', [space.id, p.user_id, p.role, req.currentUser.id]);
    }
    for (const d of grants.departments) {
      await c.query('INSERT INTO library_space_access (space_id, department_id, role, granted_by) VALUES ($1, $2, $3, $4)', [space.id, d.department_id, d.role, req.currentUser.id]);
    }
    let position = 0;
    for (const f of starter?.folders ?? []) {
      await c.query(
        'INSERT INTO library_folders (space_id, name, description, position, is_private, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
        [space.id, f.name, f.description, position, Boolean(f.private_hint), req.currentUser.id],
      );
      position += 1;
    }
    await logActivity(c, {
      space_id: space.id, actor_id: req.currentUser.id, action: 'SPACE_CREATED',
      detail: {
        audience: body.audience, expected_sharing: expected, everyone_can_add: body.audience === 'EVERYONE' && body.everyone_can_add === true,
        folders: starter?.folders.length ?? 0,
        people: people.map((p) => ({ user_id: p.user_id, role: p.role })),
        departments: grants.departments.map((d) => ({ department_id: d.department_id, department_name: d.name, role: d.role })),
      },
    });
    return space.id;
  });
  res.status(201).json(await answerSpace(req, spaceId));
}));

// ---------------------------------------------------------------- a space

router.get('/spaces/:id', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const space = await visibleSpace(scope, req.params.id);
  const detail = await spaceDetail(scope, space);
  res.json({ ...detail, folders: await spaceFolders(scope, req.currentUser, space.id), owners: await visibleOwners(scope, [space.id]) });
}));

const spaceChanges = z.object({
  name: name.optional(),
  description,
  icon: z.enum(SPACE_ICONS).nullable().optional(),
  color: z.enum(SPACE_COLORS).nullable().optional(),
  position: z.number().int().min(0).max(10000).optional(),
  audience: z.enum(SPACE_AUDIENCES).optional(),
  everyone_can_add: z.boolean().optional(),
  expected_sharing: z.enum(EXPECTED_SHARING).optional(),
  // "Also in Drive" (1b): a Google Drive folder's link, or null (or '') to clear it
  source_url: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string({ invalid_type_error: 'Paste the link of a Google Drive folder' }).max(2048, 'That address is too long to save').nullable().optional()),
  confirm_widen: z.boolean().optional(),
  convert_departments: z.boolean().optional(),
});

/**
 * A space's rules. Limited → Everyone needs confirm_widen when anyone would
 * gain access. Changing to Restricted while departments are granted answers
 * 409 NAMED_PEOPLE_ONLY, unless convert_departments: the department grants
 * end (CONVERTED) and their people are added by name instead, which changes
 * nobody's access.
 */
router.patch('/spaces/:id', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const space = await visibleSpace(scope, req.params.id);
  mustManage(scope, space.id);
  const body = spaceChanges.parse(req.body || {});
  mustNotHoldAddress(body.name, 'name');
  if (body.source_url) body.source_url = driveFolderAddress(body.source_url);
  const result = await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_spaces WHERE id = $1 FOR UPDATE', [space.id]);
    const next = {
      audience: body.audience ?? row.audience,
      everyone_can_add: body.everyone_can_add ?? row.everyone_can_add,
      expected_sharing: body.expected_sharing ?? row.expected_sharing,
    };
    if (next.audience !== 'EVERYONE') next.everyone_can_add = false;

    // a space that expects Restricted takes named people only
    let converted = null;
    if (next.expected_sharing === 'RESTRICTED') {
      const { rows: depts } = await c.query(
        `SELECT a.id, a.department_id, a.role, d.name,
                (SELECT COUNT(*)::int FROM users u WHERE u.department_id = a.department_id AND u.is_active AND u.role <> 'super_admin') AS people
           FROM library_space_access a JOIN departments d ON d.id = a.department_id
          WHERE a.space_id = $1 AND a.ended_at IS NULL AND a.department_id IS NOT NULL ORDER BY d.name`,
        [row.id],
      );
      if (depts.length && body.convert_departments !== true) {
        const n = depts.reduce((sum, d) => sum + d.people, 0);
        throw conflict(`A space that expects Restricted takes named people only. Add the ${n === 1 ? '1 person' : `${n} people`} in ${depts.map((d) => d.name).join(' and ')} by name instead?`, {
          code: 'NAMED_PEOPLE_ONLY',
          departments: depts.map((d) => ({ id: d.department_id, name: d.name, role: d.role, people: d.people })),
        });
      }
      if (depts.length) converted = depts;
    }

    const people = await loadPeople(c);
    const before = await spaceState(c, row.id);
    const after = withSpace(before, { audience: next.audience, everyone_can_add: next.everyone_can_add });
    const change = await spaceChange(c, scope, people, before, after);
    if (change.adds > 0 && body.confirm_widen !== true) {
      throw conflict(widensMessage(change, 'everything in this space'), widensBody(change));
    }

    if (converted) {
      const rank = { VIEW: 1, ADD: 2, MANAGE: 3 };
      for (const d of converted) {
        await c.query(`UPDATE library_space_access SET ended_at = now(), ended_by = $2, end_reason = 'CONVERTED' WHERE id = $1`, [d.id, req.currentUser.id]);
        // the people in it, by name, with the department's part unless they already have a higher one
        const { rows: members } = await c.query(
          `SELECT u.id, a.id AS grant_id, a.role
             FROM users u LEFT JOIN library_space_access a ON a.space_id = $1 AND a.user_id = u.id AND a.ended_at IS NULL
            WHERE u.department_id = $2 AND u.is_active AND u.role <> 'super_admin'`,
          [row.id, d.department_id],
        );
        for (const m of members) {
          if (m.grant_id && rank[m.role] >= rank[d.role]) continue;
          if (m.grant_id) await c.query(`UPDATE library_space_access SET ended_at = now(), ended_by = $2, end_reason = 'CONVERTED' WHERE id = $1`, [m.grant_id, req.currentUser.id]);
          await c.query('INSERT INTO library_space_access (space_id, user_id, role, granted_by) VALUES ($1, $2, $3, $4)', [row.id, m.id, d.role, req.currentUser.id]);
        }
      }
      await logActivity(c, {
        space_id: row.id, actor_id: req.currentUser.id, action: 'DEPARTMENTS_CONVERTED',
        detail: { departments: converted.map((d) => ({ department_id: d.department_id, department_name: withoutAddress(d.name), role: d.role, people: d.people })) },
      });
    }

    const fields = [];
    const params = [];
    const set = (column, value) => { params.push(value); fields.push(`${column} = $${params.length}`); };
    for (const key of ['name', 'description', 'icon', 'color', 'position', 'source_url']) {
      if (body[key] !== undefined && body[key] !== row[key]) set(key, body[key]);
    }
    for (const key of ['audience', 'everyone_can_add', 'expected_sharing']) {
      if (next[key] !== row[key]) set(key, next[key]);
    }
    if (fields.length) {
      params.push(row.id);
      await c.query(`UPDATE library_spaces SET ${fields.join(', ')}, updated_at = now() WHERE id = $${params.length}`, params);
      const changed = fields.map((f) => f.split(' = ')[0]);
      const detail = { fields: changed };
      for (const key of ['audience', 'everyone_can_add', 'expected_sharing']) {
        if (changed.includes(key)) detail[key] = { from: row[key], to: next[key] };
      }
      if (change.adds || change.removes) Object.assign(detail, { gained: change.adds, lost: change.removes, widened: change.adds > 0 });
      // that the Drive folder changed, never its address
      if (changed.includes('source_url')) detail.drive_folder = driveChange(row.source_url, body.source_url);
      await logActivity(c, { space_id: row.id, actor_id: req.currentUser.id, action: 'SPACE_CHANGED', detail });
    }
    return { adds: change.adds, removes: change.removes };
  });
  res.json({ ...(await answerSpace(req, space.id)), change: result });
}));

// ---------------------------------------------------------------- its people

router.get('/spaces/:id/people', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const space = await visibleSpace(scope, req.params.id);
  res.json(await spacePeople(space.id));
}));

const peopleBody = z.object({
  people: z.array(personGrant).max(500),
  departments: z.array(departmentGrant).max(100).default([]),
  confirm_widen: z.boolean().optional(),
});

/**
 * What a new people list (and, for the preview, a new audience) would change,
 * worked out exactly as the change itself works it out.
 */
async function peopleChange(c, scope, req, space, body) {
  const grants = await checkGrants(c, body, { expectedSharing: space.expected_sharing });
  if (!scope.isSuper && !grants.people.some((p) => p.user_id === req.currentUser.id && p.role === 'MANAGE')) {
    throw badRequest('You cannot take away your own Manages here. Ask another manager or a super admin.');
  }
  const people = await loadPeople(c);
  const before = await spaceState(c, space.id);
  let after = withGrants(before, grants);
  if (body.audience) after = withSpace(after, { audience: body.audience, everyone_can_add: body.audience === 'EVERYONE' && Boolean(body.everyone_can_add ?? space.everyone_can_add) });
  // the more private and archived folders count too: someone raised to Manages sees them
  const change = await spaceChange(c, scope, people, before, after);
  return { grants, people, before, change };
}

router.post('/spaces/:id/people/preview', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const space = await visibleSpace(scope, req.params.id);
  mustManage(scope, space.id);
  const body = peopleBody.extend({ audience: z.enum(SPACE_AUDIENCES).optional(), everyone_can_add: z.boolean().optional() }).parse(req.body || {});
  const { change, people, grants } = await peopleChange(null, scope, req, space, body);
  const limited = (body.audience ?? space.audience) !== 'EVERYONE';
  res.json({
    adds: change.adds,
    removes: change.removes,
    sample_adds: change.sample_adds,
    sample_removes: change.sample_removes,
    documents: change.documents,
    folders_for: [
      ...await foldersFor(null, space.id, change.gained.filter((id) => !change.folder_gains.has(id)), change.after, people),
      // people who already see the space and gain more private or archived folders in it
      ...[...change.folder_gains].slice(0, 50).map(([id, folders]) => ({ user_id: id, full_name: people.byId.get(id)?.full_name ?? null, folders })),
    ].slice(0, 50),
    can_be_reset_by: limited ? resettersOf(people, change.gained, change.after) : 0,
    can_move_people_in: grants.departments.length ? departmentMovers(people) : 0,
  });
}));

/**
 * The space's whole list: named people and departments, each with their
 * part. Grants left out end (BY_MANAGER) and keep their rows; a changed part
 * ends the old grant and starts a new one. When anyone would gain access the
 * answer is 409 WIDENS_ACCESS until confirm_widen.
 */
router.put('/spaces/:id/people', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const space = await visibleSpace(scope, req.params.id);
  mustManage(scope, space.id);
  const body = peopleBody.parse(req.body || {});
  const change = await withTransaction(async (c) => {
    await c.query('SELECT id FROM library_spaces WHERE id = $1 FOR UPDATE', [space.id]);
    const { grants, change: delta } = await peopleChange(c, scope, req, space, body);
    if (delta.adds > 0 && body.confirm_widen !== true) throw conflict(widensMessage(delta, 'everything in this space'), widensBody(delta));
    const { rows: current } = await c.query(
      `SELECT a.id, a.user_id, a.department_id, a.role, d.name AS department_name
         FROM library_space_access a LEFT JOIN departments d ON d.id = a.department_id
        WHERE a.space_id = $1 AND a.ended_at IS NULL`,
      [space.id],
    );
    const wantPeople = new Map(grants.people.map((p) => [p.user_id, p.role]));
    const wantDepts = new Map(grants.departments.map((d) => [d.department_id, d]));
    const log = { added: [], removed: [], changed: [], departments_added: [], departments_removed: [], departments_changed: [] };
    const end = (id) => c.query(`UPDATE library_space_access SET ended_at = now(), ended_by = $2, end_reason = 'BY_MANAGER' WHERE id = $1`, [id, req.currentUser.id]);
    for (const g of current) {
      if (g.user_id) {
        const role = wantPeople.get(g.user_id);
        if (!role) { await end(g.id); log.removed.push({ user_id: g.user_id, role: g.role }); } else if (role !== g.role) { await end(g.id); log.changed.push({ user_id: g.user_id, from: g.role, to: role }); } else wantPeople.delete(g.user_id);
      } else {
        const want = wantDepts.get(g.department_id);
        // a department's name comes from the Team page: kept readable, never as an address
        const deptName = withoutAddress(g.department_name);
        if (!want) { await end(g.id); log.departments_removed.push({ department_id: g.department_id, department_name: deptName, role: g.role }); } else if (want.role !== g.role) { await end(g.id); log.departments_changed.push({ department_id: g.department_id, department_name: deptName, from: g.role, to: want.role }); } else wantDepts.delete(g.department_id);
      }
    }
    const changedUsers = new Set(log.changed.map((x) => x.user_id));
    for (const [userId, role] of wantPeople) {
      await c.query('INSERT INTO library_space_access (space_id, user_id, role, granted_by) VALUES ($1, $2, $3, $4)', [space.id, userId, role, req.currentUser.id]);
      if (!changedUsers.has(userId)) log.added.push({ user_id: userId, role });
    }
    const changedDepts = new Set(log.departments_changed.map((x) => x.department_id));
    for (const [deptId, d] of wantDepts) {
      await c.query('INSERT INTO library_space_access (space_id, department_id, role, granted_by) VALUES ($1, $2, $3, $4)', [space.id, deptId, d.role, req.currentUser.id]);
      if (!changedDepts.has(deptId)) log.departments_added.push({ department_id: deptId, department_name: d.name, role: d.role });
    }
    const touched = Object.values(log).some((list) => list.length);
    if (touched) {
      await c.query('UPDATE library_spaces SET updated_at = now() WHERE id = $1', [space.id]);
      await logActivity(c, {
        space_id: space.id, actor_id: req.currentUser.id, action: 'PEOPLE_CHANGED',
        detail: { ...Object.fromEntries(Object.entries(log).filter(([, list]) => list.length)), gained: delta.adds, lost: delta.removes, widened: delta.adds > 0 },
      });
    }
    return { adds: delta.adds, removes: delta.removes };
  });
  await scopeFor(req, { fresh: true });
  res.json({ ...(await spacePeople(space.id)), change });
}));

// ---------------------------------------------------------------- archive and restore

/** Archiving hides the space from everyone but its managers and the super admins. It only narrows. */
router.post('/spaces/:id/archive', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const space = await visibleSpace(scope, req.params.id);
  mustManage(scope, space.id);
  await withTransaction(async (c) => {
    const { rows } = await c.query(
      'UPDATE library_spaces SET archived_at = now(), archived_by = $2, updated_at = now() WHERE id = $1 AND archived_at IS NULL RETURNING id',
      [space.id, req.currentUser.id],
    );
    if (rows[0]) await logActivity(c, { space_id: space.id, actor_id: req.currentUser.id, action: 'SPACE_ARCHIVED' });
  });
  res.json(await answerSpace(req, space.id));
}));

/** Restoring lets its people see it again: a widening, so it needs confirm_widen when anyone gains access. */
router.post('/spaces/:id/restore', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const space = await visibleSpace(scope, req.params.id);
  mustManage(scope, space.id);
  const body = z.object({ confirm_widen: z.boolean().optional() }).parse(req.body || {});
  const result = await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_spaces WHERE id = $1 FOR UPDATE', [space.id]);
    if (!row.archived_at) return { adds: 0, removes: 0 };
    const people = await loadPeople(c);
    const before = await spaceState(c, row.id);
    const change = await spaceChange(c, scope, people, before, withSpace(before, { archived: false }));
    if (change.adds > 0 && body.confirm_widen !== true) throw conflict(widensMessage(change, 'this space again'), widensBody(change));
    await c.query('UPDATE library_spaces SET archived_at = NULL, archived_by = NULL, updated_at = now() WHERE id = $1', [row.id]);
    await logActivity(c, { space_id: row.id, actor_id: req.currentUser.id, action: 'SPACE_RESTORED', detail: { gained: change.adds, widened: change.adds > 0 } });
    return { adds: change.adds, removes: change.removes };
  });
  res.json({ ...(await answerSpace(req, space.id)), change: result });
}));

// ---------------------------------------------------------------- history and Needs a look (managers, super admins)

router.get('/spaces/:id/activity', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const space = await visibleSpace(scope, req.params.id);
  if (!canManageSpace(scope, space.id)) throw forbidden('The history of a space is for its managers');
  const cursor = req.query.cursor === undefined ? null : idOf(String(req.query.cursor));
  if (req.query.cursor !== undefined && !cursor) throw badRequest('That page marker is not one TaskFlow gave');
  res.json(await readActivity(req.currentUser, { space_id: space.id, cursor, limit: Number(req.query.limit) || 50 }, { scope }));
}));

router.get('/spaces/:id/needs-look', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const space = await visibleSpace(scope, req.params.id);
  if (!canManageSpace(scope, space.id)) throw forbidden('Needs a look is for the managers of this space');
  const resolved = req.query.resolved === '1';
  // the reasons are worked out from the data now (wider at Google, past its end date, an owner who
  // can no longer see it, an old draft, a switched-off department); they are never "resolved"
  res.json({
    flags: await listFlags(scope, space.id, { resolved }),
    reasons: resolved ? [] : await needsLookReasons(scope, space.id),
  });
}));

/** Resolved, with an optional note, which is recorded. */
router.post('/flags/:id/resolve', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const flagId = idOf(req.params.id);
  // a flag shows only to the space's managers, and only when what it names is visible to them
  const flag = flagId ? await visibleFlag(scope, flagId) : null;
  if (!flag) throw notFound(NOT_FOUND);
  const body = z.object({ note: z.string().trim().max(500).optional() }).parse(req.body || {});
  mustNotHoldAddress(body.note, 'note');
  if (!flag.resolved_at) {
    await withTransaction(async (c) => {
      const { rows: [done] } = await c.query(
        `UPDATE library_flags SET resolved_at = now(), resolved_by = $2, resolution = $3
          WHERE id = $1 AND resolved_at IS NULL RETURNING id, space_id, folder_id, item_id, kind, subject_user_id`,
        [flag.id, req.currentUser.id, body.note || null],
      );
      if (done) {
        await logActivity(c, {
          space_id: done.space_id, folder_id: done.folder_id, item_id: done.item_id, actor_id: req.currentUser.id, action: 'FLAG_RESOLVED',
          detail: { flag_id: done.id, kind: done.kind, subject_user_id: done.subject_user_id, ...(body.note ? { note: body.note } : {}) },
        });
      }
    });
  }
  res.json({ flag: await visibleFlag(scope, flag.id) });
}));

export default router;
