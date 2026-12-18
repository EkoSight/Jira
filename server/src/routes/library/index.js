/**
 * The company library's API, under /library (docs/LIBRARY_PLAN.md, "Phase 1
 * API"). router.js mounts it behind requireAttendance, the Library switch
 * (404 while off) and library.view.
 *
 * Any request for a hidden or missing id answers 404 { error: 'Not found' };
 * a write on something visible but not the caller's answers 403 in plain
 * words. Every list goes through services/library/access.js.
 *
 * This file: GET /access, GET /home and (1b) POST /ask. Spaces and Needs a
 * look are in spaces.js, folders in folders.js, documents and search in
 * items.js, (3) the work around documents and (4) Also linked from in
 * work.js, and (4) Collections in collections.js.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { HttpError, asyncHandler } from '../../lib/errors.js';
import { makeLimiter } from '../../lib/limits.js';
import { hasPermission, isSuperAdmin } from '../../lib/permissions.js';
import { notify } from '../../services/activity.js';
import { STARTER_SPACES } from '../../../../shared/libraryStarter.js';
import { canUseLibrary, itemVisibleSql, scopeFor } from '../../services/library/access.js';
import { itemRows } from '../../services/library/rows.js';
import { spaceCards, visibleOwners } from '../../services/library/spaces.js';
import { comingUp, featuredFor, newInSpaces } from '../../services/library/home.js';
import spaceRoutes from './spaces.js';
import folderRoutes from './folders.js';
import itemRoutes from './items.js';
import workRoutes from './work.js';
import collectionRoutes from './collections.js';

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
 * opened or copied in the last 30 days, read by nobody else), and (1b) New in
 * your spaces, Featured and Coming up (services/library/home.js), each only
 * from what the person can see.
 */
router.get('/home', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const me = req.currentUser.id;
  let starred = [];
  let recent = [];
  let news = [];
  let featured = [];
  let coming = [];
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
    news = await newInSpaces(req.currentUser, scope);
    featured = await featuredFor(req.currentUser, scope);
    coming = await comingUp(req.currentUser, scope);
  }
  res.json({
    spaces: await spaceCards(scope),
    owners: await visibleOwners(scope),
    starred,
    recent,
    new_in_spaces: news,
    featured,
    coming_up: coming,
  });
}));

// ---------------------------------------------------------------- Ask for it (1b)

/** The one notice type Ask for it adds. It stays in the app: never relayed to Chat, never emailed. */
export const ASK_NOTICE = 'library_ask';
export const ASKS_PER_HOUR = 5;
const askLimit = makeLimiter({ max: ASKS_PER_HOUR, windowMs: 60 * 60_000 });

/**
 * Who hears an Ask for it: every active person who holds library.manage and
 * can use the Library (role defaults, plus extras, minus what was taken
 * away; super admins always), apart from the asker.
 */
export async function askRecipients(askerId) {
  const { rows } = await query(
    `SELECT id, role, extra_permissions, revoked_permissions, is_active FROM users WHERE is_active AND id <> $1 ORDER BY id`,
    [askerId],
  );
  return rows.filter((u) => isSuperAdmin(u) || (hasPermission(u, 'library.manage') && hasPermission(u, 'library.view'))).map((u) => u.id);
}

/**
 * POST /ask { words } → 204, for anyone who can use the Library: "Nothing
 * called … that you can see. Ask for it". One plain in-app notice to the
 * library managers, with the asker's name and the words as typed. It names
 * no space, and nothing about what the asker searched or could not see.
 * Five an hour per person (429 after that). The words go into the notice
 * only, never into the Library's history.
 */
router.post('/ask', asyncHandler(async (req, res) => {
  const body = z.object({
    words: z.string({ required_error: 'Say what you are looking for', invalid_type_error: 'Say what you are looking for' })
      .trim().min(2, 'Say what you are looking for').max(300, 'Keep it to 300 characters'),
  }).parse(req.body || {});
  const me = req.currentUser;
  // the mount already asks for library.view; this keeps the rule beside the route
  if (!canUseLibrary(me)) throw new HttpError(403, 'The Library is not open to you');
  const key = String(me.id);
  if (askLimit.blocked(key)) {
    const wait = askLimit.waitMinutes(key);
    throw new HttpError(429, `You have asked ${ASKS_PER_HOUR} times in the last hour. Try again in ${wait === 1 ? '1 minute' : `${wait} minutes`}.`);
  }
  askLimit.hit(key);
  const words = body.words.replace(/\s+/g, ' ');
  for (const userId of await askRecipients(me.id)) {
    await notify(null, { userId, type: ASK_NOTICE, title: `${me.full_name} is looking for a document`, body: words });
  }
  res.status(204).end();
}));

router.use(spaceRoutes);
router.use(folderRoutes);
router.use(itemRoutes);
// (3) the library where the work is: dates, key dates, links to records, Send to a colleague, Check-ups
router.use(workRoutes);
// (4) Collections: named groups of documents inside one space
router.use(collectionRoutes);

export default router;
