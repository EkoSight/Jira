/**
 * Needs a look, the reasons worked out from the data (docs/LIBRARY_PLAN.md,
 * "Needs a look", "From 1b"). Nothing is stored: each reason is worked out
 * when the list is read, so it goes away as soon as the data no longer says
 * so (the sharing recorded again, a new version, another owner, the draft
 * made Current or archived, the department grant removed). They have no
 * Resolved button for that reason; Resolved belongs to the stored flags.
 *
 *   WIDER_AT_GOOGLE          the recorded sharing at Google or Canva is wider than the space expects
 *   PAST_END_DATE            its end date (expires_on) has passed and no version was added after it
 *                            (the link it was first saved with does not count, even when saved after the end date)
 *   OWNER_SWITCHED_OFF       its owner was switched off ("Give to…")
 *   OWNER_CANNOT_SEE         its owner can no longer see it ("Give to…")
 *   OLD_DRAFT                a draft for more than 60 days (no version added since)
 *   DEPARTMENT_SWITCHED_OFF  a grant to a switched-off department, which still works for the people in it
 *
 * Only documents the reader can see are looked at (the visibility condition
 * is in the one query), archived documents are left out, and the reader must
 * manage the space. A handful of queries for the whole space, whatever its
 * size; nothing is asked per document.
 */
import { pool } from '../../db/pool.js';
import { fieldLabel } from '../../../../shared/libraryKinds.js';
import { dateIn, orgCalendar } from '../availability.js';
import { canManageSpace, itemVisibleSql } from './access.js';
import { audienceIn, folderContext } from './privacy.js';
import { sharingAgainst } from './rows.js';
import { dateFormat } from '../../../../shared/dateFormat.js';

const runner = (c) => c || pool;

export const DRAFT_DAYS = 60;
const MAX_REASONS = 300;
const MAX_DOCUMENTS = 5000;

export const REASON_CODES = Object.freeze([
  'WIDER_AT_GOOGLE', 'PAST_END_DATE', 'OWNER_SWITCHED_OFF', 'OWNER_CANNOT_SEE', 'OLD_DRAFT', 'DEPARTMENT_SWITCHED_OFF',
]);

const SHARING_WORDS = { RESTRICTED: 'Restricted', DOMAIN: 'Anyone at the company with the link', ANYONE_WITH_LINK: 'Anyone with the link', PUBLIC: 'Published on the web' };
const EXPECTED_WORDS = { RESTRICTED: 'Restricted', DOMAIN: 'Within the company', ANYONE_WITH_LINK: 'Anyone with the link' };
const ROLE_WORDS = { VIEW: 'Can view', ADD: 'Can add', MANAGE: 'Manages' };

const dayWords = (day) => dateFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${day}T00:00:00Z`));
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

/**
 * The reasons for one space, for a reader who manages it (else []):
 * [{ code, text, tone, item{ id, title }|null, facts{…}, actions[] }].
 * `today` (YYYY-MM-DD, the company's day) can be given for tests.
 */
export async function needsLookReasons(scope, spaceId, { client, today = null } = {}) {
  const sid = Number(spaceId);
  if (!canManageSpace(scope, sid)) return [];
  const db = runner(client);
  const { timezone } = await orgCalendar();
  const day = today || dateIn(timezone);
  const params = [sid, timezone, DRAFT_DAYS];
  const visible = itemVisibleSql(scope, params);
  params.push(MAX_DOCUMENTS);
  const { rows: items } = await db.query(
    `SELECT i.id, i.title, i.kind, i.status, i.folder_id, i.owner_user_id, i.source_sharing, i.expires_on,
            s.expected_sharing,
            (v.added_at AT TIME ZONE $2::text)::date::text AS version_added_on,
            (v.version_no > 1 OR v.added_at > i.created_at + interval '1 minute') AS later_version,
            (GREATEST(i.created_at, COALESCE(v.added_at, i.created_at)) AT TIME ZONE $2::text)::date::text AS draft_since,
            GREATEST(i.created_at, COALESCE(v.added_at, i.created_at)) < now() - make_interval(days => $3::int) AS old_draft,
            o.full_name AS owner_name, o.is_active AS owner_active
       FROM library_items i
       JOIN library_spaces s ON s.id = i.space_id
       LEFT JOIN library_versions v ON v.item_id = i.id AND v.superseded_at IS NULL AND v.withdrawn_at IS NULL
       LEFT JOIN users o ON o.id = i.owner_user_id
      WHERE i.space_id = $1 AND i.archived_at IS NULL AND ${visible}
      ORDER BY i.title, i.id
      LIMIT $${params.length}`,
    params,
  );
  const ctx = await folderContext(db, sid);
  const superAdmins = new Set(ctx.people.superAdmins.map((u) => u.id));
  const audiences = new Map();
  const audienceAt = (folderId) => {
    const key = folderId ?? 0;
    if (!audiences.has(key)) audiences.set(key, audienceIn(ctx.people, ctx.space, ctx.tree, folderId));
    return audiences.get(key);
  };

  const out = [];
  const push = (reason) => { if (out.length < MAX_REASONS) out.push(reason); };
  for (const i of items) {
    const item = { id: i.id, title: i.title };
    const against = sharingAgainst(i.source_sharing, i.expected_sharing);
    if (against.wider) {
      push({
        code: 'WIDER_AT_GOOGLE', tone: 'amber', item,
        text: `Recorded as ${SHARING_WORDS[i.source_sharing]} at Google or Canva; this space expects ${EXPECTED_WORDS[i.expected_sharing]}`,
        facts: { sharing: i.source_sharing, expected: i.expected_sharing },
        actions: ['CHANGE_SHARING', 'MOVE'],
      });
    }
    // the link it was saved with is not a newer version: a document saved after it ended still needs a look
    if (i.expires_on && i.expires_on < day && (!i.version_added_on || !i.later_version || i.version_added_on <= i.expires_on)) {
      const label = fieldLabel(i.kind, 'expires_on');
      push({
        code: 'PAST_END_DATE', tone: 'amber', item,
        text: `Past its end date (${label} ${dayWords(i.expires_on)}), with no newer version`,
        facts: { expires_on: i.expires_on, label, days_past: daysBetween(i.expires_on, day) },
        actions: ['NEW_VERSION', 'EDIT', 'ARCHIVE'],
      });
    }
    if (i.owner_user_id) {
      const owner = { id: i.owner_user_id, full_name: i.owner_name };
      if (i.owner_active === false) {
        push({
          code: 'OWNER_SWITCHED_OFF', tone: 'grey', item,
          text: `Its owner, ${i.owner_name}, was switched off`,
          facts: { owner },
          actions: ['GIVE_TO'],
        });
      } else if (!superAdmins.has(i.owner_user_id) && !audienceAt(i.folder_id).has(i.owner_user_id)) {
        push({
          code: 'OWNER_CANNOT_SEE', tone: 'grey', item,
          text: `Its owner, ${i.owner_name}, can no longer see it`,
          facts: { owner },
          actions: ['GIVE_TO'],
        });
      }
    }
    if (i.status === 'DRAFT' && i.old_draft) {
      const days = daysBetween(i.draft_since, day);
      push({
        code: 'OLD_DRAFT', tone: 'grey', item,
        text: `A draft for ${days} days, with no version added since ${dayWords(i.draft_since)}`,
        facts: { since: i.draft_since, days },
        actions: ['MARK_CURRENT', 'ARCHIVE'],
      });
    }
  }

  // grants to switched-off departments: they keep working for the people still in them
  const { rows: depts } = await db.query(
    `SELECT a.department_id, a.role, d.name,
            (SELECT COUNT(*)::int FROM users u WHERE u.department_id = a.department_id AND u.is_active AND u.role <> 'super_admin') AS people
       FROM library_space_access a JOIN departments d ON d.id = a.department_id
      WHERE a.space_id = $1 AND a.ended_at IS NULL AND d.is_active = FALSE
      ORDER BY d.name, a.department_id`,
    [sid],
  );
  for (const d of depts) {
    const people = d.people === 1 ? '1 person' : `${d.people} people`;
    push({
      code: 'DEPARTMENT_SWITCHED_OFF', tone: 'amber', item: null,
      text: `${d.name} was switched off, but its grant here (${ROLE_WORDS[d.role]}) still works for the ${people} in it`,
      facts: { department: { id: d.department_id, name: d.name }, role: d.role, people: d.people },
      actions: ['REMOVE_FROM_SPACE'],
    });
  }
  return out;
}

