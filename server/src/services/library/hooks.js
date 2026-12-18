/**
 * Hooks from the Team page (docs/LIBRARY_PLAN.md, "Hooks from the Team
 * page"). Each is called by one added line in routes/users.js.
 *
 * They only write library rows (grants ended, flags for Needs a look, history
 * entries). They never change the users routes' answers, checks or team audit
 * rows, and they never throw into them: a failure is logged with the hook's
 * name and the error's message only (never a request body), and the Team
 * page's change stands.
 *
 * The users routes write with single autocommit statements (no transaction),
 * so each hook runs after the person's change is already saved, in a
 * transaction of its own: a hook's rows are all written or none are.
 */
import { query, withTransaction } from '../../db/pool.js';
import { hasPermission, isSuperAdmin } from '../../lib/permissions.js';
import { libraryScope } from './access.js';
import { logActivity, withoutAddress } from './activity.js';
import { raiseFlag } from './flags.js';

async function safely(name, fn) {
  try {
    return await fn();
  } catch (err) {
    console.error(`[taskflow] library: ${name} did not finish:`, err?.message || String(err));
    return null;
  }
}

async function departmentOf(c, id) {
  if (!id) return null;
  const { rows } = await c.query('SELECT id, name FROM departments WHERE id = $1', [id]);
  // the name goes into the history and Needs a look, which refuse '://': kept readable instead
  return rows[0] ? { id: rows[0].id, name: withoutAddress(rows[0].name) } : { id, name: null };
}

const limitedSpaces = (scope) => [...scope.spaces.keys()].filter((id) => scope.spaceRows.get(id)?.audience !== 'EVERYONE');

/**
 * The same person as if they held library.view. What they would see with it
 * is what comes back the moment it is given back, so changes made while it is
 * taken away (a department move, a password reset) are compared on it too.
 */
const withLibrary = (u) => u && ({
  ...u,
  extra_permissions: [...new Set([...(u.extra_permissions || []), 'library.view'])],
  revoked_permissions: (u.revoked_permissions || []).filter((k) => k !== 'library.view'),
});

/**
 * Whether giving library.view back is already shown: an open "can see this
 * space" item raised while the key was taken away ("will see this space once
 * they can use the Library again") names this person there, and they have
 * lost nothing there since. Only a gain that library.view alone explains
 * (cause PERMISSIONS) is folded into it; every other gain (a move, a switch
 * back on, a new person) is shown on its own, so in, out and in again shows
 * both moves in.
 */
async function openGainFlag(c, spaceId, userId, cause) {
  if (cause !== 'PERMISSIONS') return false;
  const { rows } = await c.query(
    `SELECT 1 FROM library_flags g
      WHERE g.space_id = $1 AND g.subject_user_id = $2 AND g.kind = 'ACCESS_GAINED_BY_DEPARTMENT' AND g.resolved_at IS NULL
        AND g.note LIKE '%"uses_library":false%'
        AND NOT EXISTS (SELECT 1 FROM library_activity a
                         WHERE a.space_id = g.space_id AND a.created_at > g.raised_at
                           AND a.action IN ('ACCESS_LOST_BY_DEPARTMENT', 'ACCESS_LOST_FROM_TEAM_PAGE')
                           AND a.detail->>'subject_user_id' = $2::text)
      LIMIT 1`,
    [spaceId, userId],
  );
  return rows.length > 0;
}

/**
 * After a department or "active" change (and role or permission changes) in
 * PATCH /users/:id, and after POST /users. Compares the limited spaces the
 * person could see before and after, and those they would see with
 * library.view (which comes back with the key). For each space gained it
 * writes a history entry and a Needs a look item (a move, a switch back on,
 * a new person, or library.view given back); for each one lost, a history
 * entry, and a Needs a look item when a department move explains it.
 * `before` is the users row before the change (null for a new person);
 * `after` the row after it.
 */
export function libraryOnPersonChanged({ userId, before, after, actorId }) {
  return safely('libraryOnPersonChanged', async () => {
    if (!userId || !after) return;
    // switched off: libraryOnUserDeactivated ends the grants and raises the flags
    if (after.is_active === false) return;
    // super admins see every space through their role
    if ((before && isSuperAdmin(before)) || isSuperAdmin(after)) return;
    const created = !before;
    const switchedOn = Boolean(before) && before.is_active === false;
    const fromDept = before?.department_id ?? null;
    const toDept = after.department_id ?? null;
    const moved = !created && fromDept !== toDept;
    await withTransaction(async (c) => {
      const none = { spaces: new Map(), spaceRows: new Map() };
      const scopeOf = (u) => (u ? libraryScope({ ...u, id: userId }, c) : none);
      const newIn = (was, now) => limitedSpaces(now).filter((id) => !was.spaces.has(id));
      // what they see, and what they would see with library.view
      const wasSeen = await scopeOf(before);
      const nowSeen = await scopeOf(after);
      const wasHeld = await scopeOf(withLibrary(before));
      const nowHeld = await scopeOf(withLibrary(after));
      const gained = [...new Set([...newIn(wasSeen, nowSeen), ...newIn(wasHeld, nowHeld)])];
      const lost = [...new Set([...newIn(nowSeen, wasSeen), ...newIn(nowHeld, wasHeld)])];
      if (!gained.length && !lost.length) return;
      // what the change itself explains (as if library.view were held on both
      // sides); the rest of a gain or a loss is library.view given or taken
      const heldGained = new Set(newIn(wasHeld, nowHeld));
      const heldLost = new Set(newIn(nowHeld, wasHeld));

      const { rows: grants } = await c.query(
        `SELECT space_id, user_id, department_id FROM library_space_access
          WHERE ended_at IS NULL AND space_id = ANY($1::int[]) AND (user_id = $2 OR department_id = ANY($3::int[]))`,
        [[...gained, ...lost], userId, [fromDept, toDept].filter(Boolean)],
      );
      const named = new Set(grants.filter((g) => g.user_id === userId).map((g) => g.space_id));
      const byDept = (spaceId, dept) => Boolean(dept) && grants.some((g) => g.space_id === spaceId && g.department_id === dept);
      const from = await departmentOf(c, fromDept);
      const to = await departmentOf(c, toDept);
      const cause = created ? 'NEW_PERSON' : switchedOn ? 'SWITCHED_ON' : moved ? 'MOVED' : 'PERMISSIONS';

      for (const spaceId of gained) {
        const viaDepartment = byDept(spaceId, toDept) && !named.has(spaceId);
        // a gain only library.view explains is put down to it, even in a save that also moves them
        const causeHere = heldGained.has(spaceId) ? cause : 'PERMISSIONS';
        // uses_library false: gained while library.view is taken away, so they see it once it is given back
        const facts = {
          cause: causeHere, from_department: from, to_department: to,
          ...(viaDepartment ? {} : { via: 'NAMED' }),
          ...(nowSeen.spaces.has(spaceId) ? {} : { uses_library: false }),
        };
        await logActivity(c, {
          space_id: spaceId, actor_id: actorId,
          action: viaDepartment ? 'ACCESS_GAINED_BY_DEPARTMENT' : 'ACCESS_GAINED_FROM_TEAM_PAGE',
          detail: { subject_user_id: userId, ...facts },
        });
        // every space gained from the Team page is shown to its managers (once while it is open)
        if (!(await openGainFlag(c, spaceId, userId, causeHere))) {
          await raiseFlag(c, { space_id: spaceId, kind: 'ACCESS_GAINED_BY_DEPARTMENT', subject_user_id: userId, raised_by: actorId, facts });
        }
      }
      for (const spaceId of lost) {
        const viaDepartment = byDept(spaceId, fromDept) && !named.has(spaceId);
        // a loss only library.view taken away explains is not the move's: history, no item
        const flagged = viaDepartment && moved && heldLost.has(spaceId);
        const causeHere = heldLost.has(spaceId) ? cause : 'PERMISSIONS';
        const facts = { cause: causeHere, from_department: from, to_department: to };
        await logActivity(c, {
          space_id: spaceId, actor_id: actorId,
          action: flagged ? 'ACCESS_LOST_BY_DEPARTMENT' : 'ACCESS_LOST_FROM_TEAM_PAGE',
          detail: { subject_user_id: userId, ...facts },
        });
        if (flagged) await raiseFlag(c, { space_id: spaceId, kind: 'ACCESS_LOST_BY_DEPARTMENT', subject_user_id: userId, raised_by: actorId, facts });
      }
    });
  });
}

/**
 * Beside each onUserDeactivated() call: ends every named library grant the
 * person holds (spaces and more private folders), end_reason SWITCHED_OFF and
 * ended_by the person who switched them off, and raises "was switched off;
 * their access was ended" with Add back for each place. Switching them back
 * on restores nothing.
 */
export function libraryOnUserDeactivated(userId, actorId) {
  return safely('libraryOnUserDeactivated', async () => {
    if (!userId) return;
    await withTransaction(async (c) => {
      const { rows: spaces } = await c.query(
        `UPDATE library_space_access SET ended_at = now(), ended_by = $2, end_reason = 'SWITCHED_OFF'
          WHERE user_id = $1 AND ended_at IS NULL RETURNING id, space_id, role`,
        [userId, actorId ?? null],
      );
      const { rows: folders } = await c.query(
        `UPDATE library_folder_access fa SET ended_at = now(), ended_by = $2, end_reason = 'SWITCHED_OFF'
           FROM library_folders f
          WHERE f.id = fa.folder_id AND fa.user_id = $1 AND fa.ended_at IS NULL
          RETURNING fa.id, fa.folder_id, f.space_id`,
        [userId, actorId ?? null],
      );
      for (const g of spaces) {
        await logActivity(c, {
          space_id: g.space_id, actor_id: actorId,
          action: 'GRANT_ENDED', detail: { subject_user_id: userId, role: g.role, end_reason: 'SWITCHED_OFF', grant_no: g.id },
        });
        await raiseFlag(c, { space_id: g.space_id, kind: 'MEMBER_SWITCHED_OFF', subject_user_id: userId, raised_by: actorId, facts: { role: g.role } });
      }
      for (const g of folders) {
        await logActivity(c, {
          space_id: g.space_id, folder_id: g.folder_id, actor_id: actorId,
          action: 'FOLDER_GRANT_ENDED', detail: { subject_user_id: userId, end_reason: 'SWITCHED_OFF', grant_no: g.id },
        });
        await raiseFlag(c, { space_id: g.space_id, folder_id: g.folder_id, kind: 'MEMBER_SWITCHED_OFF', subject_user_id: userId, raised_by: actorId, facts: { role: 'FOLDER' } });
      }
    });
  });
}

/**
 * In issueAndSend() and in PATCH /users/:id when another person changes the
 * sign-in email or the password. For each limited place the person can see
 * (or would see once library.view is given back)
 * (a Limited space, or a space open to everyone where they see a more private
 * folder) it records MEMBER_ACCOUNT_RESET and shows it under Needs a look.
 * Someone who sees only open places raises nothing. `what` is 'PASSWORD' or
 * 'EMAIL'.
 */
export function libraryOnAccountReset({ userId, actorId, what = 'PASSWORD' }) {
  return safely('libraryOnAccountReset', async () => {
    if (!userId || userId === actorId) return;
    const { rows: [person] } = await query('SELECT * FROM users WHERE id = $1', [userId]);
    if (!person || person.is_active === false || isSuperAdmin(person)) return;
    await withTransaction(async (c) => {
      // what they would see with library.view: taking it away before a reset
      // and giving it back after must not hide the reset
      const scope = await libraryScope(withLibrary(person), c);
      const places = new Set(limitedSpaces(scope));
      for (const f of scope.folders.values()) if (f.is_private) places.add(f.space_id);
      // uses_library false: they see these places once library.view is given back, not now
      const facts = { what, ...(hasPermission(person, 'library.view') ? {} : { uses_library: false }) };
      for (const spaceId of places) {
        await logActivity(c, { space_id: spaceId, actor_id: actorId, action: 'MEMBER_ACCOUNT_RESET', detail: { subject_user_id: userId, ...facts } });
        await raiseFlag(c, { space_id: spaceId, kind: 'MEMBER_ACCOUNT_RESET', subject_user_id: userId, raised_by: actorId, facts });
      }
    });
  });
}
