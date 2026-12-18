/**
 * The Library home's 1b lists (docs/LIBRARY_PLAN.md, "Library home"):
 * Featured, New in your spaces and Coming up. Each is one query with the
 * visibility condition from libraryScope (itemVisibleSql), then the one row
 * shape (itemRows), so a hidden document never shows and nothing is worked
 * out per space. Archived documents, and documents in an archived space or
 * folder, are left out of all three (livePlaceSql).
 */
import { pool } from '../../db/pool.js';
import { itemVisibleSql } from './access.js';
import { companyDay, livePlaceSql, nextDateSql } from './dates.js';
import { itemRows } from './rows.js';

const runner = (c) => c || pool;

export const FEATURED_LIMIT = 8;
export const NEW_DAYS = 14;
export const NEW_LIMIT = 10;
/** Coming up looks this many days ahead: the plan's "in the next 60 days". */
export const COMING_UP_DAYS = 60;
export const COMING_UP_LIMIT = 10;

const DAY_MS = 86_400_000;
const daysFrom = (today, day) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);

/**
 * Featured: what the managers of the spaces the person can see have
 * featured, at most 8, by position (lowest first, across spaces), then the
 * most recently changed. → document rows.
 */
export async function featuredFor(viewer, scope, c) {
  if (!scope.canUse || !scope.spaceIds.length) return [];
  const params = [];
  const visible = itemVisibleSql(scope, params);
  const live = livePlaceSql(scope, params);
  params.push(FEATURED_LIMIT);
  const { rows } = await runner(c).query(
    `SELECT i.id FROM library_items i
      WHERE i.is_featured AND i.archived_at IS NULL AND ${visible} AND ${live}
      ORDER BY COALESCE(i.featured_position, 10000), i.updated_at DESC, i.id DESC
      LIMIT $${params.length}`,
    params,
  );
  return itemRows(viewer, scope, rows.map((r) => r.id), c);
}

/**
 * New in your spaces: Current documents whose current version was added in
 * the last 14 days, in places the person can see, newest first, at most 10.
 * Left out: what the person did themselves (they added the document, or this
 * version of it), drafts, and archived documents. A withdrawn version never
 * counts (it is never current). Each row adds
 * { news: { what: 'ADDED' | 'NEW_VERSION', label, at, by{ id, full_name }|null, version_no } }.
 */
export async function newInSpaces(viewer, scope, c) {
  if (!scope.canUse || !scope.spaceIds.length) return [];
  const params = [viewer.id, NEW_DAYS];
  const visible = itemVisibleSql(scope, params);
  const live = livePlaceSql(scope, params);
  params.push(NEW_LIMIT);
  const { rows } = await runner(c).query(
    `SELECT i.id, v.version_no, v.added_at, v.added_by, u.full_name AS added_by_name
       FROM library_items i
       JOIN library_versions v ON v.item_id = i.id AND v.superseded_at IS NULL AND v.withdrawn_at IS NULL
       LEFT JOIN users u ON u.id = v.added_by
      WHERE i.archived_at IS NULL AND i.status = 'CURRENT' AND ${visible} AND ${live}
        AND v.added_at >= now() - make_interval(days => $2::int)
        AND v.added_by IS DISTINCT FROM $1::int
        AND (v.version_no > 1 OR i.created_by IS DISTINCT FROM $1::int)
      ORDER BY v.added_at DESC, i.id DESC
      LIMIT $${params.length}`,
    params,
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  return (await itemRows(viewer, scope, rows.map((r) => r.id), c)).map((row) => {
    const r = byId.get(row.id);
    const added = r.version_no === 1;
    return {
      ...row,
      news: {
        what: added ? 'ADDED' : 'NEW_VERSION',
        label: added ? 'Added' : `New version (v${r.version_no})`,
        at: r.added_at,
        by: r.added_by ? { id: r.added_by, full_name: r.added_by_name } : null,
        version_no: r.version_no,
      },
    };
  });
}

/**
 * Coming up (shown only when there is something): Current documents with a
 * date that matters for their kind (notice, end or valid until, review by,
 * next fee due) from today to 60 days ahead, that the person owns or that sit
 * in a space they manage, among those they can see. Nearest first, then by
 * title, at most 10. A document shows once, with its nearest date. Each row
 * adds { coming: { date, label, in_days } } (label in the kind's words, "Renew or
 * give notice by", "Ends on", "Valid until"…; in_days 0 is today).
 */
export async function comingUp(viewer, scope, c) {
  if (!scope.canUse || !scope.spaceIds.length) return [];
  const managed = scope.spaceIds.filter((id) => scope.spaces.get(id) === 'MANAGE');
  const today = await companyDay(scope);
  const params = [viewer.id, managed, today, COMING_UP_DAYS];
  const next = nextDateSql(params, '$3');
  const visible = itemVisibleSql(scope, params);
  const live = livePlaceSql(scope, params);
  params.push(COMING_UP_LIMIT);
  const { rows } = await runner(c).query(
    `SELECT i.id FROM library_items i
      WHERE i.archived_at IS NULL AND i.status = 'CURRENT' AND ${visible} AND ${live}
        AND (i.owner_user_id = $1::int OR i.space_id = ANY($2::int[]))
        AND ${next} <= $3::date + $4::int
      ORDER BY ${next}, lower(i.title), i.id
      LIMIT $${params.length}`,
    params,
  );
  // the row's own next date is worked out by the same rule for the same day (shared nextDate)
  return (await itemRows(viewer, scope, rows.map((r) => r.id), c))
    .filter((row) => row.next_date)
    .map((row) => ({ ...row, coming: { date: row.next_date, label: row.next_date_label, in_days: daysFrom(today, row.next_date) } }));
}
