/**
 * The one shape of a document row, used by home (Starred, Recent), lists and
 * search, so every surface shows the same fields under the same rule:
 *
 * { id, title, kind, status, space{ id, name }, folder{ id, name }|null,
 *   path[{ id, name }] (the folders from the top of the space down to its own),
 *   version{ id, no, label, link_type, url, added_at }|null,
 *   owner{ id, full_name, avatar_color }|null,
 *   sharing{ value, how, by_name, at, wider, narrower },
 *   next_date|null, next_date_label|null, notice_on|null,
 *   tags[], starred, featured, archived, created_at,
 *   limited (the limited-place test for where it sits), can{ edit, move, archive } }
 *
 * - Only documents the viewer can see come back (the visibility condition is
 *   in the query itself); ids they cannot see are left out silently.
 * - `version` is the current version: a withdrawn version is never current,
 *   so it never appears here. With no current version it is null ("No link").
 * - `url` is the clean form (what Open, Copy and Share use): for Google
 *   addresses /u/N/ and authuser= are removed.
 * - `wider` / `narrower` compare the recorded sharing at Google or Canva with
 *   what the space expects; "Not checked" is neither.
 * - `next_date` is the nearest date that matters for the document's kind,
 *   today or later in the company's time zone: "Renew or give notice by",
 *   "Ends on" / "Valid until", "Review by" or "Next fee due"
 *   (shared/libraryKinds.js, nextDate and DATE_SOURCES); `next_date_label`
 *   names it in the kind's words. `notice_on` is "Renew or give notice by"
 *   (Ends on minus the notice period), worked out, never typed, whether or
 *   not it has passed.
 */
import { pool } from '../../db/pool.js';
import { cleanUrl } from '../../../../shared/libraryLinks.js';
import { datesAhead, noticeDate } from '../../../../shared/libraryKinds.js';
import { canEditItem, folderChain, itemVisibleSql, limitedPlace } from './access.js';
import { companyDay } from './dates.js';

const SHARING_RANK = { RESTRICTED: 0, DOMAIN: 1, ANYONE_WITH_LINK: 2, PUBLIC: 3 };
const runner = (c) => c || pool;

/** Whether the recorded sharing is wider or narrower than the space expects. */
export function sharingAgainst(value, expected) {
  const v = SHARING_RANK[value];
  const e = SHARING_RANK[expected];
  if (v === undefined || e === undefined) return { wider: false, narrower: false };
  return { wider: v > e, narrower: v < e };
}

/**
 * The nearest date that matters for the kind, today or later:
 * { key, label, date } or null (the shared rule, datesAhead).
 */
export const nextDateOf = (item, today) => datesAhead(item, today)[0] ?? null;

/** Turn one joined row (see itemRows) into the document row shape. `today` is the company's day. */
export function documentRow(r, { viewer, scope, today }) {
  const chain = folderChain(scope, r.folder_id);
  const editable = canEditItem(scope, viewer, r);
  const next = nextDateOf(r, today);
  return {
    id: r.id,
    title: r.title,
    kind: r.kind,
    status: r.status,
    space: { id: r.space_id, name: r.space_name },
    folder: r.folder_id ? { id: r.folder_id, name: r.folder_name } : null,
    path: chain.map((f) => ({ id: f.id, name: f.name })),
    version: r.version_id ? {
      id: r.version_id,
      no: r.version_no,
      label: r.version_label,
      link_type: r.link_type,
      url: r.url ? (cleanUrl(r.url) || r.url) : null,
      added_at: r.version_added_at,
    } : null,
    owner: r.owner_user_id ? { id: r.owner_user_id, full_name: r.owner_name, avatar_color: r.owner_color } : null,
    sharing: {
      value: r.source_sharing,
      how: r.source_sharing_how,
      by_name: r.sharing_by_name || null,
      at: r.source_sharing_at,
      ...sharingAgainst(r.source_sharing, r.expected_sharing),
    },
    next_date: next?.date ?? null,
    next_date_label: next?.label ?? null,
    notice_on: noticeDate(r),
    tags: r.tags || [],
    starred: Boolean(r.starred),
    featured: Boolean(r.is_featured),
    archived: Boolean(r.archived_at),
    created_at: r.created_at,
    // not everyone who uses the Library can see where it sits: the copy and share words say more
    limited: limitedPlace(scope, r.space_id, r.folder_id),
    can: { edit: editable, move: editable, archive: editable },
  };
}

/**
 * The document rows for `ids`, in the order given, for documents `viewer`
 * can see (others are left out). `scope` is libraryScope(viewer).
 * itemRows(req.currentUser, scope, [12, 9]) → [row12, row9]
 */
export async function itemRows(viewer, scope, ids, c) {
  const wanted = [...new Set((ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 2147483647))];
  if (!wanted.length || !scope.canUse) return [];
  const params = [wanted, viewer.id];
  const visible = itemVisibleSql(scope, params);
  const { rows } = await runner(c).query(
    `SELECT i.id, i.title, i.kind, i.status, i.space_id, i.folder_id, i.owner_user_id, i.created_by,
            i.source_sharing, i.source_sharing_how, i.source_sharing_at, i.expires_on, i.notice_days, i.review_on, i.details,
            i.tags, i.is_featured, i.archived_at, i.created_at,
            s.name AS space_name, s.expected_sharing, f.name AS folder_name,
            v.id AS version_id, v.version_no, v.label AS version_label, v.link_type, v.url, v.added_at AS version_added_at,
            o.full_name AS owner_name, o.avatar_color AS owner_color, sb.full_name AS sharing_by_name,
            EXISTS (SELECT 1 FROM library_stars st WHERE st.user_id = $2 AND st.item_id = i.id) AS starred
       FROM library_items i
       JOIN library_spaces s ON s.id = i.space_id
       LEFT JOIN library_folders f ON f.id = i.folder_id
       LEFT JOIN library_versions v ON v.item_id = i.id AND v.superseded_at IS NULL AND v.withdrawn_at IS NULL
       LEFT JOIN users o ON o.id = i.owner_user_id
       LEFT JOIN users sb ON sb.id = i.source_sharing_by
      WHERE i.id = ANY($1::int[]) AND ${visible}`,
    params,
  );
  const today = rows.length ? await companyDay(scope) : null;
  const byId = new Map(rows.map((r) => [r.id, documentRow(r, { viewer, scope, today })]));
  return wanted.map((id) => byId.get(id)).filter(Boolean);
}
