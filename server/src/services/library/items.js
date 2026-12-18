/**
 * Library documents (docs/LIBRARY_PLAN.md, "What a document is", "Documents"):
 * the pieces the document routes share. Visibility always comes from
 * services/library/access.js (libraryScope, itemVisibleSql, visibleItem); this
 * module never decides who sees what on its own.
 *
 *   - linkFacts(url): the server's own address check (assertUsableLink), then
 *     the shared detector (shared/libraryLinks.js). TaskFlow never fetches it.
 *   - sameFileMatches / sameTitle: "Already in the library?", looking only in
 *     places the caller can see, and never at withdrawn versions.
 *   - flagSameFileWider: after a link is saved, the same file (by match key)
 *     saved where people outside this place can see it raises SAME_FILE_WIDER
 *     on the narrower space. The person saving is never told.
 *   - itemDetail: GET /items/:id, with withdrawn versions for managers only.
 *   - entryText: plain words for a history entry, from names already looked
 *     up through the reader's scope ("a place you can't see" otherwise).
 */
import { pool } from '../../db/pool.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { hasPermission, isSuperAdmin } from '../../lib/permissions.js';
import { assertUsableLink } from '../resources.js';
import { addressProblem, cleanUrl, detectLink, linkLabel } from '../../../../shared/libraryLinks.js';
import { KIND_CODES, kindLabel, noticeDate } from '../../../../shared/libraryKinds.js';
import { FILLER_WORDS, foldWord } from '../../../../shared/librarySearch.js';
import {
  NOT_FOUND, audienceOf, canEditItem, canManageSpace, canSeePlace, folderChain, idOf, itemVisibleSql, libraryScope,
  limitedPlace, loadPeople, placeState,
} from './access.js';
import { KEY_DATE_LABELS, RECORD_WORDS, dayWords } from '../../../../shared/libraryWork.js';
import { CHANNEL_WORDS, itemClaims } from './claims.js';
import { REPORT_WORDS, raiseFlag } from './flags.js';
import { itemRows } from './rows.js';

const runner = (c) => c || pool;

/** What the sharing at Google or Canva can be recorded as. */
export const ITEM_SHARING = Object.freeze(['UNKNOWN', 'RESTRICTED', 'DOMAIN', 'ANYONE_WITH_LINK', 'PUBLIC']);
export const SHARING_WORDS = Object.freeze({
  UNKNOWN: 'Not checked',
  RESTRICTED: 'Restricted',
  DOMAIN: 'Anyone at the company with the link',
  ANYONE_WITH_LINK: 'Anyone with the link',
  PUBLIC: 'Published on the web',
});
export const ITEM_STATUSES = Object.freeze(['DRAFT', 'CURRENT']);
export const USED_ACTIONS = Object.freeze(['OPEN', 'COPY', 'EMAIL', 'SHARE']);
export { KIND_CODES };

/** The columns a person may set on a document (POST /items, PATCH /items/:id). Never the place or the version. */
export const ITEM_COLUMNS = Object.freeze([
  'title', 'description', 'kind', 'tags', 'status', 'owner_user_id', 'counterparty', 'reference_no', 'jurisdiction',
  'signed_on', 'filed_on', 'effective_on', 'granted_on', 'expires_on', 'review_on', 'notice_days', 'details',
]);
/** The fields whose before and after the history keeps (ids, codes and dates only). */
export const TRACKED_COLUMNS = Object.freeze([
  'status', 'owner_user_id', 'kind', 'signed_on', 'filed_on', 'effective_on', 'granted_on', 'expires_on', 'review_on', 'notice_days',
]);

// ---------------------------------------------------------------- the address

/** The stored form of a pasted address: trimmed, with the tabs and line breaks a browser would drop removed. */
const storedForm = (url) => String(url ?? '').trim().replace(/[\t\n\r]/g, '');

/**
 * The server's check, then the detector. Throws 400 with the plain reason
 * for an address that cannot be saved.
 * linkFacts('https://docs.google.com/presentation/d/1AbCdEfGhIjK/edit') →
 *   { url: '<as pasted>', detected: { link_type: 'GOOGLE_SLIDES', match_key: 'google:1AbCdEfGhIjK', … } }
 */
export function linkFacts(url) {
  const stored = storedForm(url);
  if (!stored) throw badRequest('Paste the link to the document');
  const checked = assertUsableLink(stored);
  if (!checked.ok) throw badRequest(checked.reason);
  const detected = detectLink(stored);
  if (!detected) throw badRequest(addressProblem(stored) || 'That does not look like a web address');
  return { url: stored, detected };
}

/**
 * "Also in Drive" (1b): a space's or folder's own Google Drive folder. The
 * same address check as a document's link (assertUsableLink, then the shared
 * detector), and it must be a Drive folder with its folder id
 * (DRIVE_FOLDER, gfolder:<id>). TaskFlow never fetches it. → the address as
 * pasted (trimmed); 400 in plain words otherwise.
 */
export function driveFolderAddress(url) {
  const { url: stored, detected } = linkFacts(url);
  if (detected.link_type !== 'DRIVE_FOLDER' || !detected.match_key.startsWith('gfolder:')) {
    throw badRequest(`Also in Drive takes the link of a Google Drive folder, and this is ${/^[AEIOU]/.test(detected.label) ? 'an' : 'a'} ${detected.label}. Open the folder in Drive and copy its address.`);
  }
  return stored;
}

/** How a history entry records a change to "Also in Drive": never the address. */
export const driveChange = (before, after) => (!before ? 'SET' : !after ? 'CLEARED' : 'CHANGED');

/**
 * What the recorded sharing becomes when a link is saved. A Google link
 * "published on the web" says so in its own address; an answer a person gives
 * is recorded with who gave it and when; "Not checked" records nothing.
 */
export function sharingFor({ given, published, by, current = null, keyChanged = false }) {
  if (published) return { source_sharing: 'PUBLIC', source_sharing_how: 'ADDRESS', source_sharing_by: null, stamp: true };
  if (given && given !== 'UNKNOWN') return { source_sharing: given, source_sharing_how: 'PERSON', source_sharing_by: by, stamp: true };
  if (given === 'UNKNOWN' || !current) return { source_sharing: 'UNKNOWN', source_sharing_how: null, source_sharing_by: null, stamp: false };
  // a link to another file, or one that is no longer published: what was
  // recorded was about something else, so it reads "Not checked" again
  if (keyChanged || current.source_sharing_how === 'ADDRESS') {
    return { source_sharing: 'UNKNOWN', source_sharing_how: null, source_sharing_by: null, stamp: false };
  }
  return null;
}

// ---------------------------------------------------------------- places, as the caller may see them

/** A place's path in the caller's scope: { space{ id, name }, path[{ id, name }], place: 'Space › Folder' }. */
export function placeOf(scope, spaceId, folderId = null) {
  const space = scope.spaceRows.get(Number(spaceId));
  const path = folderChain(scope, folderId).map((f) => ({ id: f.id, name: f.name }));
  return {
    space: space ? { id: space.id, name: space.name } : null,
    path,
    place: [space?.name, ...path.map((f) => f.name)].filter(Boolean).join(' › '),
  };
}

// ---------------------------------------------------------------- "Already in the library?"

/**
 * Documents the caller can see that hold the same file (match key) in a
 * version that is not withdrawn. Copies in places they cannot see are never
 * found. can_add_version: whether the caller may add a version to it (its
 * owner, the person who added it and the space's managers).
 * → [{ id, title, version_no, version_id, current, archived, can_add_version, space, path, place }]
 */
export async function sameFileMatches(scope, matchKey, { excludeItemId = null, limit = 10, client } = {}) {
  if (!matchKey || !scope.canUse || !scope.spaceIds.length) return [];
  const params = [matchKey, excludeItemId];
  const visible = itemVisibleSql(scope, params);
  params.push(limit);
  const { rows } = await runner(client).query(
    `SELECT * FROM (
       SELECT DISTINCT ON (i.id) i.id, i.title, i.space_id, i.folder_id, i.archived_at, i.updated_at,
              i.owner_user_id, i.created_by, v.id AS version_id, v.version_no, (v.superseded_at IS NULL) AS current
         FROM library_versions v JOIN library_items i ON i.id = v.item_id
        WHERE v.match_key = $1 AND v.withdrawn_at IS NULL AND ($2::int IS NULL OR i.id <> $2::int) AND ${visible}
        ORDER BY i.id, (v.superseded_at IS NULL) DESC, v.version_no DESC
     ) m ORDER BY m.archived_at IS NOT NULL, m.updated_at DESC, m.id DESC LIMIT $${params.length}`,
    params,
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    version_no: r.version_no,
    version_id: r.version_id,
    current: r.current,
    archived: Boolean(r.archived_at),
    can_add_version: canEditItem(scope, { id: scope.userId }, r),
    ...placeOf(scope, r.space_id, r.folder_id),
  }));
}

const TITLE_NOISE = new Set([...FILLER_WORDS, 'draft', 'copy', 'updated', 'revised', 'version', 'v']);
const titleWords = (title) => (String(title || '').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+(?:&[\p{L}\p{N}]+)*/gu) || [])
  .filter((w) => !TITLE_NOISE.has(w) && !/^v?\d+([.-]\d+)*$/.test(w))
  .map(foldWord);

/**
 * A title's first words, for "Add as a new version of Investor deck (v7)?":
 * version marks, numbers and filler are left out, plurals folded, the first
 * two words kept. titleStart('Investor deck v8 (final)') → 'investor deck'
 */
export const titleStart = (title) => titleWords(title).slice(0, 2).join(' ');

/**
 * Current documents of the same kind in the same folder (or the top of the
 * space) whose title starts with the same words, among those the caller can see.
 * can_add_version as for sameFileMatches.
 * → [{ id, title, kind, version{ id, no, label }|null, can_add_version, space, path, place }]
 */
export async function sameTitle(scope, { spaceId, folderId = null, kind = null, title }, client) {
  const start = titleStart(title);
  if (!start || !spaceId || !canSeePlace(scope, spaceId, folderId)) return [];
  const params = [spaceId, folderId, kind];
  const visible = itemVisibleSql(scope, params);
  const { rows } = await runner(client).query(
    `SELECT i.id, i.title, i.kind, i.space_id, i.folder_id, i.owner_user_id, i.created_by, v.id AS version_id, v.version_no, v.label
       FROM library_items i
       LEFT JOIN library_versions v ON v.item_id = i.id AND v.superseded_at IS NULL AND v.withdrawn_at IS NULL
      WHERE i.space_id = $1 AND i.folder_id IS NOT DISTINCT FROM $2::int AND ($3::text IS NULL OR i.kind = $3::text)
        AND i.status = 'CURRENT' AND i.archived_at IS NULL AND ${visible}
      ORDER BY i.updated_at DESC, i.id DESC LIMIT 200`,
    params,
  );
  return rows
    .filter((r) => {
      const other = titleStart(r.title);
      if (!other) return false;
      // one word against one word, two against two
      const n = Math.min(start.split(' ').length, other.split(' ').length);
      return start.split(' ').slice(0, n).join(' ') === other.split(' ').slice(0, n).join(' ');
    })
    .slice(0, 5)
    .map((r) => ({
      id: r.id,
      title: r.title,
      kind: r.kind,
      version: r.version_id ? { id: r.version_id, no: r.version_no, label: r.label } : null,
      can_add_version: canEditItem(scope, { id: scope.userId }, r),
      ...placeOf(scope, r.space_id, r.folder_id),
    }));
}

// ---------------------------------------------------------------- the owner

/** Whether `userId` could see the place: active, using the Library, and allowed there (super admins always). */
export async function canSeeAsOwner(c, userId, spaceId, folderId = null) {
  const id = idOf(userId);
  if (!id) return false;
  const { rows: [u] } = await runner(c).query('SELECT * FROM users WHERE id = $1', [id]);
  if (!u || !u.is_active) return false;
  if (!isSuperAdmin(u) && !hasPermission(u, 'library.view')) return false;
  const scope = await libraryScope(u, c);
  return canSeePlace(scope, spaceId, folderId);
}

// ---------------------------------------------------------------- the same file in a wider place

async function raiseSameFileOnce(c, { mine, other, actorId }) {
  const { rows } = await c.query(
    `SELECT 1 FROM library_flags WHERE kind = 'SAME_FILE_WIDER' AND item_id = $1 AND other_item_id = $2 AND resolved_at IS NULL LIMIT 1`,
    [mine.id, other.id],
  );
  if (rows.length) return false;
  await raiseFlag(c, {
    space_id: mine.space_id, folder_id: mine.folder_id, item_id: mine.id, other_item_id: other.id,
    kind: 'SAME_FILE_WIDER', raised_by: actorId,
  });
  return true;
}

/**
 * After a link is saved (added, a new version, fixed, restored, or the
 * document moved): every other document holding the same file in a version
 * that is not withdrawn is compared by who can see it. When people outside
 * one place can see the other copy, the narrower place's space gets a
 * SAME_FILE_WIDER item naming the wider copy. Needs a look shows it only to
 * readers who can see that copy (and always to super admins). Nothing comes
 * back to the person saving. Returns how many items were raised.
 */
export async function flagSameFileWider(c, { itemId, matchKeys, actorId }) {
  const keys = [...new Set((matchKeys || []).filter(Boolean))];
  if (!keys.length) return 0;
  const { rows: [mine] } = await c.query('SELECT id, space_id, folder_id FROM library_items WHERE id = $1', [itemId]);
  if (!mine) return 0;
  const { rows: copies } = await c.query(
    `SELECT DISTINCT i.id, i.space_id, i.folder_id
       FROM library_versions v JOIN library_items i ON i.id = v.item_id
      WHERE v.match_key = ANY($1::text[]) AND v.withdrawn_at IS NULL AND i.id <> $2
      ORDER BY i.id LIMIT 50`,
    [keys, mine.id],
  );
  if (!copies.length) return 0;
  const people = await loadPeople(c);
  const seen = new Map();
  const audienceAt = async (spaceId, folderId) => {
    const key = `${spaceId}:${folderId ?? ''}`;
    if (!seen.has(key)) seen.set(key, audienceOf(people.eligible, await placeState(c, spaceId, folderId)));
    return seen.get(key);
  };
  const outside = (a, b) => [...a.keys()].some((id) => !b.has(id));
  const here = await audienceAt(mine.space_id, mine.folder_id);
  let raised = 0;
  for (const other of copies) {
    const there = await audienceAt(other.space_id, other.folder_id);
    if (outside(there, here) && await raiseSameFileOnce(c, { mine, other, actorId })) raised += 1;
    if (outside(here, there) && await raiseSameFileOnce(c, { mine: other, other: mine, actorId })) raised += 1;
  }
  return raised;
}

// ---------------------------------------------------------------- reading a document

/** A version as the document page lists it. Withdrawn details only for the space's managers. */
function versionRow(v, { manages }) {
  const row = {
    id: v.id,
    no: v.version_no,
    label: v.label,
    note: v.note,
    link_type: v.link_type,
    type_label: v.link_type ? linkLabel(v.link_type, v.url ? detectLink(v.url)?.site : null) : null,
    url: v.url ? (cleanUrl(v.url) || v.url) : null,
    added_at: v.added_at,
    added_by: v.added_by ? { id: v.added_by, full_name: v.added_by_name } : null,
    current: v.superseded_at === null,
    superseded_at: v.superseded_at,
    superseded_by: v.superseded_by ? { id: v.superseded_by, full_name: v.superseded_by_name } : null,
  };
  if (manages) {
    Object.assign(row, {
      withdrawn: Boolean(v.withdrawn_at),
      withdrawn_at: v.withdrawn_at,
      withdrawn_by: v.withdrawn_by ? { id: v.withdrawn_by, full_name: v.withdrawn_by_name } : null,
      withdrawn_reason: v.withdrawn_reason,
    });
  }
  return row;
}

/** The versions of one document, current first; withdrawn ones only when `manages`. */
export async function itemVersions(itemId, { manages }, client) {
  const { rows } = await runner(client).query(
    `SELECT v.*, ua.full_name AS added_by_name, us.full_name AS superseded_by_name, uw.full_name AS withdrawn_by_name
       FROM library_versions v
       LEFT JOIN users ua ON ua.id = v.added_by
       LEFT JOIN users us ON us.id = v.superseded_by
       LEFT JOIN users uw ON uw.id = v.withdrawn_by
      WHERE v.item_id = $1 ${manages ? '' : 'AND v.withdrawn_at IS NULL'}
      ORDER BY (v.superseded_at IS NULL) DESC, v.version_no DESC`,
    [itemId],
  );
  return rows.map((v) => versionRow(v, { manages }));
}

/**
 * GET /items/:id: { item, versions[], claims[], people_summary{ audience,
 * limited, private, count, super_admins }, can{ edit, add_version, fix, withdraw, move,
 * archive, restore, feature, history } }, or 404 'Not found'.
 */
export async function itemDetail(viewer, scope, id, client) {
  const [row] = await itemRows(viewer, scope, [id], client);
  if (!row) throw notFound(NOT_FOUND);
  const db = runner(client);
  const { rows: [more] } = await db.query(
    `SELECT i.space_id, i.folder_id, i.owner_user_id, i.created_by, i.description, i.counterparty, i.reference_no, i.jurisdiction,
            i.signed_on, i.filed_on, i.effective_on, i.granted_on, i.expires_on, i.review_on, i.notice_days, i.details,
            i.updated_at, i.archived_at, i.archived_by, cb.full_name AS created_by_name, ab.full_name AS archived_by_name,
            s.audience
       FROM library_items i
       JOIN library_spaces s ON s.id = i.space_id
       LEFT JOIN users cb ON cb.id = i.created_by
       LEFT JOIN users ab ON ab.id = i.archived_by
      WHERE i.id = $1`,
    [row.id],
  );
  const manages = canManageSpace(scope, more.space_id);
  const editable = canEditItem(scope, viewer, more);
  const people = await loadPeople(db);
  const audience = audienceOf(people.eligible, await placeState(db, more.space_id, more.folder_id));
  return {
    item: {
      ...row,
      kind_label: kindLabel(row.kind),
      place: placeOf(scope, more.space_id, more.folder_id).place,
      description: more.description,
      counterparty: more.counterparty,
      reference_no: more.reference_no,
      jurisdiction: more.jurisdiction,
      signed_on: more.signed_on,
      filed_on: more.filed_on,
      effective_on: more.effective_on,
      granted_on: more.granted_on,
      expires_on: more.expires_on,
      review_on: more.review_on,
      notice_days: more.notice_days,
      notice_on: noticeDate(more),
      details: more.details || {},
      created_by: more.created_by ? { id: more.created_by, full_name: more.created_by_name } : null,
      updated_at: more.updated_at,
      archived_at: more.archived_at,
      archived_by: more.archived_by ? { id: more.archived_by, full_name: more.archived_by_name } : null,
    },
    versions: await itemVersions(row.id, { manages }, db),
    // "Sent (recorded)": the recipient and note only for the recorder, the owner and the space's managers
    claims: (await itemClaims(scope, viewer, { id: row.id, space_id: more.space_id, owner_user_id: more.owner_user_id }, { limit: 50, client: db })).claims,
    people_summary: {
      audience: more.audience,
      limited: limitedPlace(scope, more.space_id, more.folder_id),
      // a more private or archived place (or archived space): only its space's managers (and, with 1b, a folder's own list)
      private: Boolean(scope.spaceRows.get(more.space_id)?.archived) || folderChain(scope, more.folder_id).some((f) => f.is_private || f.archived),
      count: audience.size,
      super_admins: people.superAdmins.length,
    },
    can: {
      edit: editable,
      add_version: editable,
      fix: editable,
      withdraw: manages,
      move: editable,
      archive: editable,
      restore: editable,
      // Feature (1b): the space's managers and super admins
      feature: manages,
      history: manages || more.owner_user_id === viewer.id,
    },
  };
}

// ---------------------------------------------------------------- history in words

/** "Investors › Data room"; a space the reader cannot see is named once, never with a folder after it. */
const placeWords = (space, folder) => {
  if (space && space.id === null) return space.name;
  return [space?.name, ...(folder ? [folder.name] : [])].filter(Boolean).join(' › ');
};
const aRecord = (type) => {
  const w = (RECORD_WORDS[type] || 'record').toLowerCase();
  return `${/^[aeiou]/.test(w) ? 'an' : 'a'} ${w}`;
};
const typeWords = (type, host) => (type ? `${linkLabel(type)}${host ? ` (${host})` : ''}` : (host || 'a link'));

/**
 * Plain words for one history entry of a document, from names readActivity
 * has already looked up through the reader's scope.
 * entryText({ action: 'ITEM_MOVED', detail: { from_space: { name: "a place you can't see" }, to_space: { name: 'Sample Brand kit' } } })
 *   → "Moved from a place you can't see to Sample Brand kit"
 */
export function entryText(entry) {
  const d = entry.detail || {};
  switch (entry.action) {
    case 'ITEM_ADDED':
      return `Added as ${typeWords(d.link_type, d.host)}${d.batch ? ', with others in one go' : ''}`;
    case 'ITEM_EDITED': {
      const parts = [];
      const changes = d.changes || {};
      if (changes.status) parts.push(`status from ${changes.status.from === 'DRAFT' ? 'Draft' : 'Current'} to ${changes.status.to === 'DRAFT' ? 'Draft' : 'Current'}`);
      if (changes.kind) parts.push(`kind from ${kindLabel(changes.kind.from)} to ${kindLabel(changes.kind.to)}`);
      if (changes.owner_user_id) parts.push('the owner');
      const dates = Object.keys(changes).filter((k) => k.endsWith('_on') || k === 'notice_days' || k === 'details.next_fee_due');
      if (dates.length) parts.push(dates.length === 1 ? 'a date' : 'the dates');
      const others = (d.fields || []).filter((f) => !Object.keys(changes).includes(f));
      if (others.length) parts.push(others.map((f) => f.replace(/_/g, ' ')).join(', '));
      return parts.length ? `Changed ${parts.join('; ')}` : 'Edited';
    }
    case 'SHARING_RECORDED':
      return `Recorded the sharing at Google or Canva as ${SHARING_WORDS[d.to] || 'Not checked'}${d.from ? ` (was ${SHARING_WORDS[d.from] || 'Not checked'})` : ''}`;
    case 'ITEM_MOVED':
      return `Moved from ${placeWords(d.from_space, d.from_folder) || 'the top of its space'} to ${placeWords(d.to_space, d.to_folder) || 'the top of its space'}${d.widened ? ', which let more people see it' : ''}`;
    case 'VERSION_ADDED':
      return `Added version ${d.version_no ?? ''}: ${typeWords(d.link_type, d.host)}`.replace('version :', 'a version:');
    case 'LINK_FIXED':
      return `Fixed the link of version ${d.version_no ?? ''}: ${typeWords(d.from_link_type, d.from_host)} to ${typeWords(d.to_link_type, d.to_host)}`;
    case 'VERSION_EDITED':
      return `Changed the label or note of version ${d.version_no ?? ''}`;
    case 'VERSION_WITHDRAWN':
      return `Withdrew version ${d.version_no ?? ''}${d.now_current_no ? `; version ${d.now_current_no} is current again` : d.now_current_no === null ? '; no link is left' : ''}`;
    case 'VERSION_RESTORED':
      return `Restored version ${d.version_no ?? ''}${d.current ? ' as the current one' : ''}`;
    case 'ITEM_ARCHIVED':
      return 'Archived';
    case 'ITEM_RESTORED':
      return 'Restored from the archive';
    case 'ITEM_FEATURED':
      return 'Featured in its space';
    case 'ITEM_UNFEATURED':
      return 'No longer featured';
    case 'CLAIM_RECORDED':
      return `Recorded as sent (${CHANNEL_WORDS[d.channel] || 'another way'}). TaskFlow did not send anything`;
    case 'PROBLEM_REPORTED':
      return `Reported a problem: ${REPORT_WORDS[d.reason] || 'something else'}`;
    case 'FLAG_CLEARED':
      return `A report (${REPORT_WORDS[d.reason] || 'a problem'}) was cleared when ${d.how === 'NEW_VERSION' ? 'a new version was added' : 'the link was fixed'}`;
    case 'FLAG_RESOLVED':
      return 'A Needs a look item about it was resolved';
    case 'KEY_DATE_ADDED':
      return `Added a key date: ${KEY_DATE_LABELS[d.kind] || 'Other'}${d.due_on ? ` on ${dayWords(d.due_on)}` : ''}`;
    case 'KEY_DATE_CHANGED':
      return 'Changed a key date';
    case 'KEY_DATE_DONE':
      return `Marked a key date done: ${KEY_DATE_LABELS[d.kind] || 'Other'}`;
    case 'KEY_DATE_REOPENED':
      return `Reopened a key date: ${KEY_DATE_LABELS[d.kind] || 'Other'}`;
    case 'KEY_DATE_ENDED':
      return `Removed a key date: ${KEY_DATE_LABELS[d.kind] || 'Other'}`;
    case 'RECORD_LINKED':
      return `Linked to ${aRecord(d.entity_type)}`;
    case 'RECORD_UNLINKED':
      return `No longer linked to ${aRecord(d.entity_type)}`;
    case 'COLLECTION_ITEM_ADDED':
      return 'Added to a collection';
    case 'COLLECTION_ITEM_REMOVED':
      return 'Taken out of a collection';
    case 'ITEM_SENT': {
      const n = Array.isArray(d.people) ? d.people.length : 0;
      return `Sent to ${n === 1 ? 'a colleague' : `${n} colleagues`} as a notice in TaskFlow`;
    }
    default:
      return entry.action ? entry.action.toLowerCase().replace(/_/g, ' ').replace(/^./, (ch) => ch.toUpperCase()) : 'Changed';
  }
}
