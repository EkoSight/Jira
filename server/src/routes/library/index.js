/**
 * The company library's API, under /library (docs/LIBRARY_PLAN.md, "Phase 1
 * API"). router.js mounts it behind requireAttendance, the Library switch
 * (404 while off) and library.view.
 *
 * Any request for a hidden or missing id answers 404 { error: 'Not found' };
 * a write on something visible but not the caller's answers 403 in plain
 * words. Every list goes through services/library/access.js.
 *
 * This file: GET /access and GET /home. Spaces and Needs a look are in
 * spaces.js, folders in folders.js, documents and search in items.js.
 */
import { Router } from 'express';
import { query } from '../../db/pool.js';
import { asyncHandler } from '../../lib/errors.js';
import { hasPermission } from '../../lib/permissions.js';
import { STARTER_SPACES } from '../../../../shared/libraryStarter.js';
import { itemVisibleSql, scopeFor } from '../../services/library/access.js';
import { itemRows } from '../../services/library/rows.js';
import { spaceCards, visibleOwners } from '../../services/library/spaces.js';
import spaceRoutes from './spaces.js';
import folderRoutes from './folders.js';
import itemRoutes from './items.js';

const router = Router();

/** The starters a super admin has not made yet: [{ key, name }]. */
export async function startersLeft() {
  const { rows } = await query('SELECT starter_key FROM library_spaces WHERE starter_key IS NOT NULL');
  const made = new Set(rows.map((r) => r.starter_key));
  return STARTER_SPACES.filter((s) => !made.has(s.key)).map((s) => ({ key: s.key, name: s.name }));
}

/**
 * What the menu needs: whether the person sees any space or may make one.
 * can_set_up and starters_left are filled for super admins only, so nobody
 * else learns which starters exist.
 */
router.get('/access', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const left = scope.isSuper ? await startersLeft() : [];
  res.json({
    has_spaces: scope.spaces.size > 0,
    can_make_space: hasPermission(req.currentUser, 'library.manage'),
    can_set_up: scope.isSuper && left.length > 0,
    starters_left: left,
  });
}));

const RECENT_DAYS = 30;

/**
 * The Library home: the spaces, the person's own stars and Recent (what they
 * opened or copied in the last 30 days, read by nobody else). New in your
 * spaces, Featured and Coming up arrive with 1b and are empty lists until then.
 */
router.get('/home', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const me = req.currentUser.id;
  let starred = [];
  let recent = [];
  if (scope.spaceIds.length) {
    const p1 = [me];
    const v1 = itemVisibleSql(scope, p1);
    const { rows: stars } = await query(
      `SELECT st.item_id FROM library_stars st JOIN library_items i ON i.id = st.item_id
        WHERE st.user_id = $1 AND i.archived_at IS NULL AND ${v1}
        ORDER BY st.created_at DESC, st.item_id DESC LIMIT 50`,
      p1,
    );
    const p2 = [me, RECENT_DAYS];
    const v2 = itemVisibleSql(scope, p2);
    const { rows: opens } = await query(
      `SELECT o.item_id, max(o.last_at) AS last_at FROM library_opens o JOIN library_items i ON i.id = o.item_id
        WHERE o.user_id = $1 AND o.day >= CURRENT_DATE - $2::int AND i.archived_at IS NULL AND ${v2}
        GROUP BY o.item_id ORDER BY max(o.last_at) DESC, o.item_id DESC LIMIT 20`,
      p2,
    );
    starred = await itemRows(req.currentUser, scope, stars.map((r) => r.item_id));
    const opened = new Map(opens.map((r) => [r.item_id, r.last_at]));
    recent = (await itemRows(req.currentUser, scope, opens.map((r) => r.item_id))).map((row) => ({ ...row, last_used_at: opened.get(row.id) }));
  }
  res.json({
    spaces: await spaceCards(scope),
    owners: await visibleOwners(scope),
    starred,
    recent,
    new_in_spaces: [],
    featured: [],
    coming_up: [],
  });
}));

router.use(spaceRoutes);
router.use(folderRoutes);
router.use(itemRoutes);

export default router;
