/**
 * Library documents and search (docs/LIBRARY_PLAN.md, "Phase 1 API",
 * "Overview and search" and "Documents"), with 1b's Feature, Report a
 * problem and Sent (recorded). Ask for it is in index.js.
 *
 * Every handler resolves visibility first (visibleItem / visibleSpace /
 * visibleFolder, or the visibility condition inside the one query) and only
 * then checks what the caller may do. Hidden and never-used ids answer the
 * same 404 { error: 'Not found' }; visible but not allowed answers 403 in
 * plain words. No request field accepts file_id (the zod schemas leave it
 * out, so it is stripped). The history never holds an address: versions are
 * recorded by id, link type and host.
 */
import { randomInt } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { HttpError, asyncHandler, badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { isSuperAdmin } from '../../lib/permissions.js';
import { hostOf, isLinkType } from '../../../../shared/libraryLinks.js';
import { FIELD_LABELS, detailKeys, fieldLabel, kindDateProblem, kindLabel, suggestKind } from '../../../../shared/libraryKinds.js';
import { searchWords } from '../../../../shared/librarySearch.js';
import {
  NOT_FOUND, audienceOf, canAddIn, canEditItem, canManageSpace, folderChain, idOf, itemVisibleSql, loadPeople, placeState,
  scopeFor, visibleFolder, visibleItem, visibleSpace, widensBody, widensMessage,
} from '../../services/library/access.js';
import { logActivity, readActivity } from '../../services/library/activity.js';
import { CLAIM_CHANNELS, CLAIM_WORDS, itemClaims, oneClaim } from '../../services/library/claims.js';
import { REPORT_REASONS, clearReports, reportProblem } from '../../services/library/flags.js';
import {
  ITEM_SHARING, ITEM_STATUSES, KIND_CODES, TRACKED_COLUMNS, USED_ACTIONS, canSeeAsOwner, entryText, flagSameFileWider,
  itemDetail, linkFacts, placeOf, sameFileMatches, sameTitle, sharingFor,
} from '../../services/library/items.js';
import { itemRows } from '../../services/library/rows.js';
import { LIST_SORTS, SEARCH_SORTS, findItems, matchingFolders } from '../../services/library/search.js';
import { matchingCollections } from '../../services/library/collections.js';
import { replanRecord } from '../../services/workspace/reminders.js';
import '../../services/library/reminders.js';

const router = Router();

/**
 * Plans the date reminders again for documents whose dates, owner, place or
 * archive state may have changed. A failed plan is logged, never an error
 * for the request: the reminder worker's sweep plans them again.
 */
async function replanDocs(ids) {
  for (const id of new Set(ids)) await replanRecord('LIBRARY_ITEM', id);
}

// ---------------------------------------------------------------- the fields a request may carry

const anId = z.number().int().positive().max(2147483647);
const blank = (v) => (typeof v === 'string' && v.trim() === '' ? null : v);
const optText = (max, what) => z.preprocess(blank, z.string().trim().max(max, `Keep ${what} to ${max} characters`).nullable().optional());
const validDay = (s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const optDay = z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Write dates as 2027-03-31').refine(validDay, 'That date does not exist').nullable().optional());
const title = z.string({ required_error: 'Give it a title a colleague would search for' }).trim()
  .min(1, 'Give it a title a colleague would search for').max(200, 'Keep the title to 200 characters');
const kind = z.enum(KIND_CODES, { errorMap: () => ({ message: 'Choose a kind from the list' }) });
const status = z.enum(ITEM_STATUSES, { errorMap: () => ({ message: 'Choose Draft or Current' }) });
const sharing = z.enum(ITEM_SHARING, { errorMap: () => ({ message: 'Choose how it is shared from the list' }) });
const url = z.string({ required_error: 'Paste the link to the document' }).max(10000, 'That address is too long to save');

/** Everything about a document except its place and its versions. */
const documentFields = {
  title: title.optional(),
  kind: kind.optional(),
  status: status.optional(),
  owner_user_id: anId.nullable().optional(),
  source_sharing: sharing.optional(),
  description: optText(1000, 'the description'),
  tags: z.array(z.string().trim().min(1).max(40, 'Keep each tag to 40 characters')).max(20, 'Up to 20 tags').optional(),
  counterparty: optText(200, 'the other party'),
  reference_no: optText(120, 'the reference no.'),
  jurisdiction: optText(120, 'the office or jurisdiction'),
  signed_on: optDay,
  filed_on: optDay,
  effective_on: optDay,
  granted_on: optDay,
  expires_on: optDay,
  review_on: optDay,
  notice_days: z.preprocess(blank, z.number().int().min(0, 'A notice period is 0 to 3650 days').max(3650, 'A notice period is 0 to 3650 days').nullable().optional()),
  // the keys a kind keeps in details (Class for a trademark, Next fee due for a patent); any
  // other key is refused in plain words once the kind is known (checkKindFields)
  details: z.object({ class: optText(40, 'the class'), next_fee_due: optDay }).passthrough().optional(),
};

/** The per-kind fields a bulk row may carry beside its title and link (1b). */
const kindColumns = {
  counterparty: documentFields.counterparty,
  reference_no: documentFields.reference_no,
  jurisdiction: documentFields.jurisdiction,
  signed_on: optDay,
  filed_on: optDay,
  effective_on: optDay,
  granted_on: optDay,
  expires_on: optDay,
  review_on: optDay,
  notice_days: documentFields.notice_days,
  details: documentFields.details,
};

const newItem = z.object({
  space_id: anId,
  folder_id: anId.nullable().optional(),
  url,
  ...documentFields,
  title,
  version_label: optText(80, 'the version label'),
  version_note: optText(500, 'the version note'),
  confirm_duplicate: z.boolean().optional(),
});
const bulkRow = z.object({
  title,
  url,
  kind: kind.optional(),
  folder_id: anId.nullable().optional(),
  confirm_duplicate: z.boolean().optional(),
  ...kindColumns,
});
const itemChanges = z.object(documentFields);
const idList = (what) => z.array(anId).min(1, `Choose at least one document to ${what}`).max(100, `Choose up to 100 documents to ${what} at a time`);

// ---------------------------------------------------------------- small helpers

const noAddress = (value, what) => {
  const list = Array.isArray(value) ? value : [value];
  if (list.some((v) => typeof v === 'string' && v.includes('://'))) throw badRequest(`Leave web addresses out of the ${what}`);
};

/** Tags as typed, trimmed, without repeats (case does not matter). */
function cleanTags(tags) {
  const out = [];
  for (const t of tags || []) {
    const tag = t.replace(/\s+/g, ' ').trim();
    if (tag && !out.some((x) => x.toLowerCase() === tag.toLowerCase())) out.push(tag);
  }
  return out;
}

/** The details a kind keeps beside the columns (Class, Next fee due), without empty values. */
const cleanDetails = (details) => Object.fromEntries(Object.entries(details || {}).filter(([, v]) => v !== null && v !== undefined && v !== ''));

/**
 * The per-kind rules (1b), once the kind is known: details hold only the
 * kind's own keys (Class for a trademark, Next fee due for a patent), and it
 * cannot end before it starts. `dates` are the dates it will have after the
 * change. Throws 400 in plain words.
 */
function checkKindFields(kindCode, details, dates) {
  if (details && typeof details === 'object') {
    const allowed = detailKeys(kindCode);
    const given = (v) => v !== null && v !== undefined && v !== '';
    for (const key of Object.keys(details)) {
      if (allowed.includes(key) || !given(details[key])) continue;
      const label = FIELD_LABELS[`details.${key}`];
      if (!label) throw badRequest(`${key.slice(0, 40)} is not a detail TaskFlow keeps`);
      const kinds = KIND_CODES.filter((k) => detailKeys(k).includes(key)).map(kindLabel);
      throw badRequest(`${label} is kept only for the kind ${kinds.join(' or ')}`);
    }
  }
  const problem = kindDateProblem({ kind: kindCode, ...dates });
  if (problem) throw badRequest(problem);
}

/** The place, visible to the caller: { space, folder|null }, or 404; a folder in another space is 400. */
async function visiblePlace(scope, spaceId, folderId, c) {
  const space = await visibleSpace(scope, spaceId, c);
  let folder = null;
  if (folderId !== null && folderId !== undefined) {
    folder = await visibleFolder(scope, folderId, c);
    if (folder.space_id !== space.id) throw badRequest('That folder is in another space');
  }
  return { space, folder };
}

function addProblem(scope, space, folder) {
  if (canAddIn(scope, space.id, folder?.id ?? null)) return null;
  if (scope.spaceRows.get(space.id)?.archived || (folder && folderChain(scope, folder.id).some((f) => f.archived))) {
    return 'This place is archived. Restore it before adding to it.';
  }
  return 'You can see this place but not add to it. Ask one of its managers.';
}

const mustAdd = (scope, space, folder) => {
  const problem = addProblem(scope, space, folder);
  if (problem) throw forbidden(problem);
};

const EDIT_WORDS = 'Only the document\'s owner, the person who added it and the space\'s managers can change it';
const mustEdit = (scope, user, item) => {
  if (!canEditItem(scope, user, item)) throw forbidden(EDIT_WORDS);
};
const mustManage = (scope, item, what) => {
  if (!canManageSpace(scope, item.space_id)) throw forbidden(`Only the space's managers can ${what}`);
};

/** "Already here: Investor deck (v7) in Investors › Pitch decks", or for several, the first and a count. */
function alreadyHereWords(matches) {
  const first = matches[0];
  const v = first.version_no > 1 ? ` (v${first.version_no})` : '';
  const more = matches.length > 1 ? ` and ${matches.length - 1} more` : '';
  return `Already here: ${first.title}${v} in ${first.place}${more}. Open it, add this as a new version, or save anyway.`;
}

/** The version being looked at: it must belong to the document, and a withdrawn one exists only for managers. */
async function visibleVersion(scope, item, versionId, c) {
  const vid = idOf(versionId);
  if (!vid) throw notFound(NOT_FOUND);
  const { rows: [v] } = await (c || { query }).query('SELECT * FROM library_versions WHERE id = $1 AND item_id = $2', [vid, item.id]);
  if (!v || (v.withdrawn_at && !canManageSpace(scope, item.space_id))) throw notFound(NOT_FOUND);
  return v;
}

/** The answer after a change to one document: what GET /items/:id gives. */
const answer = async (req, itemId) => itemDetail(req.currentUser, await scopeFor(req), itemId);

/** Writes the recorded sharing when a saved link changes it (see sharingFor). */
async function applySharing(c, itemId, next) {
  if (!next) return;
  await c.query(
    `UPDATE library_items SET source_sharing = $2, source_sharing_how = $3, source_sharing_by = $4,
            source_sharing_at = CASE WHEN $5::boolean THEN now() ELSE NULL END
      WHERE id = $1`,
    [itemId, next.source_sharing, next.source_sharing_how, next.source_sharing_by, next.stamp],
  );
}

// ---------------------------------------------------------------- reading the filters

const truthy = (v) => v === '1' || v === 'true';
const oneValue = (v) => (Array.isArray(v) ? v[v.length - 1] : v);

/** The list and search filters from the query string; an unknown value answers 400. */
function readFilters(q) {
  const filters = {};
  const kindValue = oneValue(q.kind);
  if (kindValue) {
    if (!KIND_CODES.includes(kindValue)) throw badRequest('Choose a kind from the list');
    filters.kind = kindValue;
  }
  const typeValue = oneValue(q.type);
  if (typeValue) {
    if (!isLinkType(typeValue)) throw badRequest('Choose a link type from the list');
    filters.type = typeValue;
  }
  const statusValue = oneValue(q.status);
  if (statusValue) {
    if (!ITEM_STATUSES.includes(statusValue)) throw badRequest('Choose Draft or Current');
    filters.status = statusValue;
  }
  const sharingValue = oneValue(q.sharing);
  if (sharingValue) {
    if (!ITEM_SHARING.includes(sharingValue)) throw badRequest('Choose how it is shared from the list');
    filters.sharing = sharingValue;
  }
  const owner = oneValue(q.owner_id);
  if (owner) {
    filters.ownerId = idOf(String(owner));
    if (!filters.ownerId) throw badRequest('Choose an owner from the list');
  }
  const tag = oneValue(q.tag);
  if (typeof tag === 'string' && tag.trim()) {
    if (tag.length > 40) throw badRequest('Keep each tag to 40 characters');
    filters.tag = tag.trim();
  }
  if (truthy(oneValue(q.starred))) filters.starred = true;
  const within = oneValue(q.has_date_within);
  if (within) {
    const n = Number(within);
    if (!Number.isInteger(n) || n < 1 || n > 3650) throw badRequest('Choose a number of days from 1 to 3650');
    filters.hasDateWithin = n;
  }
  return filters;
}

const readLimit = (value, { fallback, max }) => {
  const n = Number(oneValue(value));
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
};

/** The place in a list or search: a folder (and its space) or a space, each visible to the caller, or 404. */
async function readPlace(scope, q) {
  const spaceParam = oneValue(q.space_id);
  const folderParam = oneValue(q.folder_id);
  let space = null;
  let folder = null;
  if (folderParam !== undefined && folderParam !== '') {
    folder = await visibleFolder(scope, String(folderParam));
    space = await visibleSpace(scope, folder.space_id);
  }
  if (spaceParam !== undefined && spaceParam !== '') {
    const s = await visibleSpace(scope, String(spaceParam));
    if (space && s.id !== space.id) throw badRequest('That folder is in another space');
    space = s;
  }
  return { space, folder };
}

// ---------------------------------------------------------------- search

/**
 * GET /search: one box for titles, kinds, tags and places (never the words
 * inside documents). Matching folders come first ("Go to folder"); filters
 * for documents leave them out. Archived documents are left out unless
 * archived=1, and counted in archived_hidden. (4) Collections whose name
 * holds every word, in spaces the caller can see, come with the folders
 * ("Go to collection"), each with the caller's own count.
 */
router.get('/search', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const q = typeof oneValue(req.query.q) === 'string' ? oneValue(req.query.q).slice(0, 200) : '';
  const words = searchWords(q);
  const { space, folder } = await readPlace(scope, req.query);
  const filters = readFilters(req.query);
  const sort = oneValue(req.query.sort) || 'relevance';
  if (!SEARCH_SORTS.includes(sort)) throw badRequest('Sort by relevance, updated, title or date');
  const archived = truthy(oneValue(req.query.archived));
  const cursor = oneValue(req.query.cursor) || null;
  const limit = readLimit(req.query.limit, { fallback: 30, max: 50 });
  const found = await findItems(req.currentUser, scope, {
    words, place: { spaceId: space?.id, folderId: folder?.id }, filters, sort, limit, cursor, archived,
  });
  const documentFilters = Object.keys(filters).length > 0;
  res.json({
    words,
    folders: cursor || documentFilters ? [] : matchingFolders(scope, words, { spaceId: space?.id, within: folder?.id, archived }),
    collections: cursor || documentFilters || folder ? [] : await matchingCollections(scope, req.currentUser, words, { spaceId: space?.id ?? null }),
    items: await itemRows(req.currentUser, scope, found.ids),
    total: found.total,
    archived_hidden: found.archived_hidden,
    next_cursor: found.next_cursor,
  });
}));

// ---------------------------------------------------------------- documents: lists

/**
 * GET /items: a space's or a folder's documents. With folder_id, that folder;
 * with space_id alone, the documents at the top of the space (not in a
 * folder); with neither, every document the caller can see. within=1 takes
 * the folders below too (the whole space, or the folder and its folders),
 * for a space's filters ("Not checked" across a big import), still only what
 * the caller can see.
 * sort: newest (default; in a space's or folder's list the Featured documents
 * come first, by their position) | title | date (the nearest next date first,
 * documents without one last, then by title). has_date_within=<days> keeps
 * the documents whose next date falls today or within that many days.
 */
router.get('/items', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const { space, folder } = await readPlace(scope, req.query);
  const filters = readFilters(req.query);
  const sort = oneValue(req.query.sort) || 'newest';
  if (!LIST_SORTS.includes(sort)) throw badRequest('Sort by newest, title or date');
  const archived = truthy(oneValue(req.query.archived));
  const within = truthy(oneValue(req.query.within));
  const found = await findItems(req.currentUser, scope, {
    place: space ? (within ? { spaceId: space.id, folderId: folder?.id } : { exact: true, spaceId: space.id, folderId: folder?.id ?? null }) : {},
    filters,
    sort,
    limit: readLimit(req.query.limit, { fallback: 50, max: 100 }),
    cursor: oneValue(req.query.cursor) || null,
    archived,
    featuredFirst: Boolean(space),
  });
  res.json({
    items: await itemRows(req.currentUser, scope, found.ids),
    total: found.total,
    archived_hidden: found.archived_hidden,
    next_cursor: found.next_cursor,
  });
}));

// ---------------------------------------------------------------- "Already in the library?"

/**
 * POST /items/check-url (a POST, so pasted addresses stay out of server
 * logs). What the address is, and what in the places the caller can see
 * already holds the same file (never a withdrawn version), or has a title
 * that starts the same way in the same folder.
 */
router.post('/items/check-url', asyncHandler(async (req, res) => {
  const body = z.object({
    url,
    title: z.string().max(200).optional(),
    space_id: anId.optional(),
    folder_id: anId.nullable().optional(),
    kind: kind.optional(),
  }).parse(req.body || {});
  const scope = await scopeFor(req);
  const place = body.space_id ? await visiblePlace(scope, body.space_id, body.folder_id ?? null) : null;
  if (!place && body.folder_id) throw badRequest('Choose the space as well as the folder');
  const link = linkFacts(body.url);
  const d = link.detected;
  const suggested = suggestKind({ link_type: d.link_type, title: body.title || '', folderName: place?.folder?.name || '' });
  res.json({
    link_type: d.link_type,
    label: d.label,
    clean_url: d.clean_url,
    published: d.published,
    canva_edit: d.canva_edit,
    site: d.site,
    suggested_kind: suggested,
    matches: await sameFileMatches(scope, d.match_key),
    same_title: place && body.title
      ? await sameTitle(scope, { spaceId: place.space.id, folderId: place.folder?.id ?? null, kind: body.kind ?? null, title: body.title })
      : [],
  });
}));

// ---------------------------------------------------------------- adding

/**
 * One document and its first version, in the caller's transaction, with its
 * history entry. → the new document's id.
 */
async function insertItem(c, { user, space, folder, fields, link, versionLabel = null, versionNote = null, batch = null, duplicate = false }) {
  const d = link.detected;
  const shared = sharingFor({ given: fields.source_sharing, published: d.published, by: user.id });
  const { rows: [item] } = await c.query(
    `INSERT INTO library_items (space_id, folder_id, title, description, kind, tags, status, owner_user_id,
        source_sharing, source_sharing_how, source_sharing_by, source_sharing_at,
        counterparty, reference_no, jurisdiction, signed_on, filed_on, effective_on, granted_on, expires_on, review_on,
        notice_days, details, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CASE WHEN $12::boolean THEN now() END,
        $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24)
     RETURNING id`,
    [space.id, folder?.id ?? null, fields.title, fields.description ?? null, fields.kind, fields.tags ?? [], fields.status ?? 'CURRENT',
      fields.owner_user_id ?? user.id, shared.source_sharing, shared.source_sharing_how, shared.source_sharing_by, shared.stamp,
      fields.counterparty ?? null, fields.reference_no ?? null, fields.jurisdiction ?? null, fields.signed_on ?? null, fields.filed_on ?? null,
      fields.effective_on ?? null, fields.granted_on ?? null, fields.expires_on ?? null, fields.review_on ?? null,
      fields.notice_days ?? null, JSON.stringify(cleanDetails(fields.details)), user.id],
  );
  const { rows: [version] } = await c.query(
    `INSERT INTO library_versions (item_id, version_no, label, note, url, link_type, match_key, added_by)
     VALUES ($1, 1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [item.id, versionLabel, versionNote, link.url, d.link_type, d.match_key, user.id],
  );
  await logActivity(c, {
    space_id: space.id, folder_id: folder?.id ?? null, item_id: item.id, version_id: version.id, actor_id: user.id, action: 'ITEM_ADDED',
    detail: {
      link_type: d.link_type, host: d.host, version_no: 1, kind: fields.kind, status: fields.status ?? 'CURRENT',
      ...(shared.stamp ? { sharing: shared.source_sharing, sharing_how: shared.source_sharing_how } : {}),
      ...(batch ? { batch } : {}),
      ...(duplicate ? { saved_anyway: true } : {}),
    },
  });
  await flagSameFileWider(c, { itemId: item.id, matchKeys: [d.match_key], actorId: user.id });
  return item.id;
}

/** The fields of a new document, checked: no addresses in the title or tags, a kind (suggested when none is given). */
function newFields(body, { link, folderName }) {
  noAddress(body.title, 'title');
  noAddress(body.tags, 'tags');
  noAddress(body.version_label, 'version label');
  const kindCode = body.kind ?? suggestKind({ link_type: link.detected.link_type, title: body.title, folderName });
  checkKindFields(kindCode, body.details, { effective_on: body.effective_on, expires_on: body.expires_on });
  return {
    ...body,
    tags: cleanTags(body.tags),
    kind: kindCode,
  };
}

/**
 * POST /items: one document with its first version. 409 ALREADY_HERE when
 * the same file is already in a place the caller can see (never a copy they
 * cannot see, never a withdrawn version), unless confirm_duplicate.
 */
router.post('/items', asyncHandler(async (req, res) => {
  const body = newItem.parse(req.body || {});
  const scope = await scopeFor(req);
  const { space, folder } = await visiblePlace(scope, body.space_id, body.folder_id ?? null);
  mustAdd(scope, space, folder);
  const link = linkFacts(body.url);
  const fields = newFields(body, { link, folderName: folder?.name });
  const owner = fields.owner_user_id ?? req.currentUser.id;
  if (owner !== req.currentUser.id && !(await canSeeAsOwner(null, owner, space.id, folder?.id ?? null))) {
    throw badRequest('Choose an owner who can see this place');
  }
  const itemId = await withTransaction(async (c) => {
    if (body.confirm_duplicate !== true) {
      const matches = await sameFileMatches(scope, link.detected.match_key, { client: c });
      if (matches.length) throw conflict(alreadyHereWords(matches), { code: 'ALREADY_HERE', matches });
    }
    return insertItem(c, {
      user: req.currentUser, space, folder, fields: { ...fields, owner_user_id: owner }, link,
      versionLabel: body.version_label ?? null, versionNote: body.version_note ?? null, duplicate: body.confirm_duplicate === true,
    });
  });
  await replanDocs([itemId]);
  res.status(201).json({ item: (await answer(req, itemId)).item });
}));

/**
 * POST /items/bulk: up to 100 rows, each checked as POST /items is. Refused
 * rows come back with their reason (and, for "already here", the matches the
 * caller can see); the rest are saved, each with its own history entry and a
 * shared batch number. `row` is the row's place in the request, from 0.
 */
router.post('/items/bulk', asyncHandler(async (req, res) => {
  const body = z.object({
    space_id: anId,
    folder_id: anId.nullable().optional(),
    source_sharing: sharing.optional(),
    rows: z.array(z.unknown()).min(1, 'Add at least one link').max(100, 'Save up to 100 at a time'),
  }).parse(req.body || {});
  const scope = await scopeFor(req);
  const { space, folder } = await visiblePlace(scope, body.space_id, body.folder_id ?? null);
  const refused = [];
  const ready = [];
  const folders = new Map();
  for (const [index, raw] of body.rows.entries()) {
    try {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('Each row needs a title and a link');
      const parsed = bulkRow.safeParse(raw);
      if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message || 'Check this row');
      const row = parsed.data;
      let rowFolder = folder;
      if (row.folder_id !== undefined) {
        if (row.folder_id === null) rowFolder = null;
        else {
          if (!folders.has(row.folder_id)) folders.set(row.folder_id, await visibleFolder(scope, row.folder_id).catch((err) => err));
          rowFolder = folders.get(row.folder_id);
          if (rowFolder instanceof Error) throw rowFolder;
          if (rowFolder.space_id !== space.id) throw badRequest('That folder is in another space');
        }
      }
      mustAdd(scope, space, rowFolder);
      const link = linkFacts(row.url);
      const { title: rowTitle, url: _url, folder_id: _folder, confirm_duplicate: _dup, ...rest } = row;
      const fields = newFields({ ...rest, title: rowTitle, source_sharing: body.source_sharing }, { link, folderName: rowFolder?.name });
      ready.push({ index, row, folder: rowFolder, link, fields });
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      refused.push({ row: index, error: err.message });
    }
  }
  const batch = randomInt(100000000, 999999999999);
  const savedIds = await withTransaction(async (c) => {
    const out = [];
    for (const r of ready) {
      if (r.row.confirm_duplicate !== true) {
        // earlier rows of this batch count too: they are in this transaction
        const matches = await sameFileMatches(scope, r.link.detected.match_key, { client: c });
        if (matches.length) {
          refused.push({ row: r.index, error: alreadyHereWords(matches), code: 'ALREADY_HERE', matches });
          continue;
        }
      }
      const id = await insertItem(c, {
        user: req.currentUser, space, folder: r.folder, fields: r.fields, link: r.link, batch, duplicate: r.row.confirm_duplicate === true,
      });
      out.push({ row: r.index, id });
    }
    return out;
  });
  await replanDocs(savedIds.map((s) => s.id));
  const rows = await itemRows(req.currentUser, scope, savedIds.map((s) => s.id));
  const byId = new Map(rows.map((r) => [r.id, r]));
  res.json({
    batch: savedIds.length ? batch : null,
    saved: savedIds.map((s) => ({ row: s.row, item: byId.get(s.id) })),
    refused: refused.sort((a, b) => a.row - b.row),
  });
}));

// ---------------------------------------------------------------- moving (before /items/:id)

/**
 * Works out a move: the destination and every document must be visible
 * (404 otherwise); the caller needs add rights where they go and edit
 * rights where each one is (403). Who gains and loses sight is counted per
 * person, once, however many of the documents they gain. A document whose
 * move lets more people see it needs Manages on the space it leaves (or a
 * super admin).
 */
async function planMove(c, scope, user, body, { lock = false } = {}) {
  const { space, folder } = await visiblePlace(scope, body.space_id, body.folder_id ?? null, c);
  // the space they go to, shared, before the documents: a change to its people or to a
  // folder's list (which takes it FOR UPDATE) waits, so both count the same people
  if (lock) await c.query('SELECT id FROM library_spaces WHERE id = $1 FOR SHARE', [space.id]);
  const ids = [...new Set(body.item_ids)];
  const params = [ids];
  const visible = itemVisibleSql(scope, params);
  const { rows: items } = await c.query(
    `SELECT i.* FROM library_items i WHERE i.id = ANY($1::int[]) AND ${visible} ORDER BY i.id ${lock ? 'FOR UPDATE' : ''}`,
    params,
  );
  if (items.length !== ids.length) throw notFound(NOT_FOUND);
  mustAdd(scope, space, folder);
  for (const item of items) {
    if (!canEditItem(scope, user, item)) throw forbidden(`You can't move ${item.title}. ${EDIT_WORDS}.`);
  }
  const people = await loadPeople(c);
  const toFolder = folder?.id ?? null;
  const after = audienceOf(people.eligible, await placeState(c, space.id, toFolder));
  const sources = new Map();
  const gained = new Set();
  const lost = new Set();
  const moving = [];
  for (const item of items) {
    if (item.space_id === space.id && (item.folder_id ?? null) === toFolder) continue;
    const key = `${item.space_id}:${item.folder_id ?? ''}`;
    if (!sources.has(key)) sources.set(key, audienceOf(people.eligible, await placeState(c, item.space_id, item.folder_id)));
    const before = sources.get(key);
    const g = [...after.keys()].filter((id) => !before.has(id));
    const l = [...before.keys()].filter((id) => !after.has(id));
    g.forEach((id) => gained.add(id));
    l.forEach((id) => lost.add(id));
    moving.push({ item, gained: g.length, lost: l.length });
  }
  const widening = moving.filter((m) => m.gained > 0);
  const needSpaces = [...new Set(widening.filter((m) => !canManageSpace(scope, m.item.space_id)).map((m) => m.item.space_id))];
  let managers = [];
  if (needSpaces.length) {
    const { rows } = await c.query(
      `SELECT DISTINCT u.full_name FROM library_space_access a JOIN users u ON u.id = a.user_id
        WHERE a.space_id = ANY($1::int[]) AND a.role = 'MANAGE' AND a.ended_at IS NULL AND u.is_active
        ORDER BY u.full_name`,
      [needSpaces],
    );
    managers = rows.map((r) => r.full_name);
    if (!managers.length) managers = people.superAdmins.map((u) => u.full_name);
  }
  const name = (id) => people.byId.get(id)?.full_name;
  const fromSpaces = new Map();
  for (const m of moving) fromSpaces.set(m.item.space_id, (fromSpaces.get(m.item.space_id) || 0) + 1);
  return {
    space, folder, moving, widening, needSpaces, managers,
    change: {
      adds: gained.size,
      removes: lost.size,
      sample_adds: [...gained].slice(0, 5).map(name),
      sample_removes: [...lost].slice(0, 5).map(name),
      documents: widening.length,
    },
    from: [...fromSpaces].map(([id, n]) => ({ space: placeOf(scope, id).space, documents: n })),
    to: placeOf(scope, space.id, toFolder),
  };
}

const moveBody = z.object({
  item_ids: idList('move'),
  space_id: anId,
  folder_id: anId.nullable().optional(),
  confirm_widen: z.boolean().optional(),
});

function needsManagerError(plan) {
  const spaces = plan.needSpaces.map((id) => plan.from.find((f) => f.space.id === id)?.space.name).filter(Boolean);
  const people = plan.change.adds === 1 ? '1 more person' : `${plan.change.adds} more people`;
  const it = plan.moving.length === 1 ? 'it' : 'them';
  return new HttpError(
    403,
    `Moving to ${plan.to.place} would let ${people} see ${plan.moving.length === 1 ? 'it' : 'these documents'}. Ask a manager of ${spaces.join(' and ')} to move ${it}${plan.managers.length ? ` (${plan.managers.join(', ')})` : ''}.`,
    { code: 'NEEDS_MANAGER', managers: plan.managers },
  );
}

/** What a move would change, without changing anything: the same numbers the move itself works out. */
router.post('/items/move/preview', asyncHandler(async (req, res) => {
  const body = moveBody.parse(req.body || {});
  const scope = await scopeFor(req);
  const plan = await planMove({ query }, scope, req.currentUser, body);
  res.json({
    documents: plan.moving.length,
    adds: plan.change.adds,
    removes: plan.change.removes,
    sample_adds: plan.change.sample_adds,
    sample_removes: plan.change.sample_removes,
    widening: plan.widening.length,
    narrowing: plan.moving.filter((m) => m.lost > 0).length,
    needs_manager: plan.needSpaces.length > 0,
    // the spaces whose managers must make this move (spaces the caller sees)
    needs_manager_spaces: plan.needSpaces.map((id) => plan.from.find((f) => f.space.id === id)?.space).filter(Boolean),
    managers: plan.managers,
    from: plan.from,
    to: plan.to,
  });
}));

/**
 * POST /items/move: a move that lets more people see a document needs
 * Manages on the space it leaves (403 NEEDS_MANAGER otherwise, whatever
 * confirm_widen says), then the confirmation (409 WIDENS_ACCESS).
 */
router.post('/items/move', asyncHandler(async (req, res) => {
  const body = moveBody.parse(req.body || {});
  const scope = await scopeFor(req);
  const result = await withTransaction(async (c) => {
    const plan = await planMove(c, scope, req.currentUser, body, { lock: true });
    if (plan.needSpaces.length) throw needsManagerError(plan);
    if (plan.change.adds > 0 && body.confirm_widen !== true) {
      throw conflict(widensMessage(plan.change, plan.moving.length === 1 ? 'it' : 'these documents'), widensBody(plan.change));
    }
    const toFolder = plan.folder?.id ?? null;
    for (const m of plan.moving) {
      await c.query('UPDATE library_items SET space_id = $2, folder_id = $3, updated_at = now() WHERE id = $1', [m.item.id, plan.space.id, toFolder]);
      await logActivity(c, {
        space_id: plan.space.id, folder_id: toFolder, item_id: m.item.id, actor_id: req.currentUser.id, action: 'ITEM_MOVED',
        detail: {
          from_space_id: m.item.space_id, from_folder_id: m.item.folder_id, to_space_id: plan.space.id, to_folder_id: toFolder,
          gained: m.gained, lost: m.lost, widened: m.gained > 0,
        },
      });
      // open reports go with the document to its new space's managers
      if (m.item.space_id !== plan.space.id) {
        await c.query(`UPDATE library_flags SET space_id = $2 WHERE kind = 'REPORTED' AND item_id = $1 AND resolved_at IS NULL`, [m.item.id, plan.space.id]);
      }
      const { rows: keys } = await c.query('SELECT DISTINCT match_key FROM library_versions WHERE item_id = $1 AND withdrawn_at IS NULL AND match_key IS NOT NULL', [m.item.id]);
      await flagSameFileWider(c, { itemId: m.item.id, matchKeys: keys.map((k) => k.match_key), actorId: req.currentUser.id });
    }
    return { ids: body.item_ids, change: plan.change, moved: plan.moving.length };
  });
  await replanDocs(result.ids);
  res.json({
    moved: result.moved,
    items: await itemRows(req.currentUser, scope, [...new Set(result.ids)]),
    change: { adds: result.change.adds, removes: result.change.removes, sample_removes: result.change.sample_removes },
  });
}));

// ---------------------------------------------------------------- archive

/** Archiving keeps documents out of lists; it does not change who can see them. */
router.post('/items/archive', asyncHandler(async (req, res) => {
  const body = z.object({ item_ids: idList('archive') }).parse(req.body || {});
  const scope = await scopeFor(req);
  const ids = [...new Set(body.item_ids)];
  const params = [ids];
  const visible = itemVisibleSql(scope, params);
  const { rows: items } = await query(`SELECT i.* FROM library_items i WHERE i.id = ANY($1::int[]) AND ${visible}`, params);
  if (items.length !== ids.length) throw notFound(NOT_FOUND);
  for (const item of items) mustEdit(scope, req.currentUser, item);
  const archived = await withTransaction(async (c) => {
    const { rows } = await c.query(
      `UPDATE library_items SET archived_at = now(), archived_by = $2, updated_at = now()
        WHERE id = ANY($1::int[]) AND archived_at IS NULL RETURNING id, space_id, folder_id`,
      [ids, req.currentUser.id],
    );
    for (const r of rows) {
      await logActivity(c, { space_id: r.space_id, folder_id: r.folder_id, item_id: r.id, actor_id: req.currentUser.id, action: 'ITEM_ARCHIVED' });
    }
    return rows.length;
  });
  await replanDocs(ids);
  res.json({ archived, items: await itemRows(req.currentUser, scope, ids) });
}));

// ---------------------------------------------------------------- one document

router.get('/items/:id', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  res.json(await itemDetail(req.currentUser, scope, item.id));
}));

/** PATCH /items/:id: any field except the place and the version (the document's editors). */
router.patch('/items/:id', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  mustEdit(scope, req.currentUser, item);
  const body = itemChanges.parse(req.body || {});
  if (body.title !== undefined) noAddress(body.title, 'title');
  if (body.tags !== undefined) noAddress(body.tags, 'tags');
  // the kind it will have: its details and dates are checked against that kind
  const pick = (key) => (body[key] !== undefined ? body[key] : item[key]);
  checkKindFields(pick('kind'), body.details, { effective_on: pick('effective_on'), expires_on: pick('expires_on') });
  if (body.owner_user_id !== undefined && body.owner_user_id !== null && body.owner_user_id !== item.owner_user_id
      && !(await canSeeAsOwner(null, body.owner_user_id, item.space_id, item.folder_id))) {
    throw badRequest('Choose an owner who can see this place');
  }
  await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_items WHERE id = $1 FOR UPDATE', [item.id]);
    const next = { ...body };
    if (next.tags !== undefined) next.tags = cleanTags(next.tags);
    if (next.details !== undefined) next.details = cleanDetails(next.details);
    const fields = [];
    const params = [];
    const changes = {};
    const set = (column, value) => { params.push(value); fields.push(`${column} = $${params.length}`); };
    const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    for (const column of ['title', 'description', 'kind', 'tags', 'status', 'owner_user_id', 'counterparty', 'reference_no', 'jurisdiction',
      'signed_on', 'filed_on', 'effective_on', 'granted_on', 'expires_on', 'review_on', 'notice_days', 'details']) {
      if (next[column] === undefined || same(next[column], row[column])) continue;
      set(column, column === 'details' ? JSON.stringify(next[column]) : next[column]);
      if (TRACKED_COLUMNS.includes(column)) changes[column] = { from: row[column] ?? null, to: next[column] ?? null };
      // Next fee due is a date like the others: its before and after are kept, never Class (free text)
      if (column === 'details' && (row.details?.next_fee_due ?? null) !== (next.details?.next_fee_due ?? null)) {
        changes['details.next_fee_due'] = { from: row.details?.next_fee_due ?? null, to: next.details?.next_fee_due ?? null };
      }
    }
    if (next.source_sharing !== undefined) {
      const shared = sharingFor({ given: next.source_sharing, published: false, by: req.currentUser.id });
      if (!same(shared.source_sharing, row.source_sharing) || shared.source_sharing_how !== row.source_sharing_how || shared.stamp) {
        set('source_sharing', shared.source_sharing);
        set('source_sharing_how', shared.source_sharing_how);
        set('source_sharing_by', shared.source_sharing_by);
        fields.push(shared.stamp ? 'source_sharing_at = now()' : 'source_sharing_at = NULL');
        if (shared.source_sharing !== row.source_sharing) changes.source_sharing = { from: row.source_sharing, to: shared.source_sharing };
      }
    }
    if (!fields.length) return;
    params.push(row.id);
    await c.query(`UPDATE library_items SET ${fields.join(', ')}, updated_at = now() WHERE id = $${params.length}`, params);
    await logActivity(c, {
      space_id: row.space_id, folder_id: row.folder_id, item_id: row.id, actor_id: req.currentUser.id, action: 'ITEM_EDITED',
      detail: { fields: [...new Set(fields.map((f) => f.split(' = ')[0]))], changes },
    });
  });
  await replanDocs([item.id]);
  res.json(await answer(req, item.id));
}));

/** PUT /items/:id/sharing: how it is shared at Google or Canva, as the caller says, recorded with who and when. */
router.put('/items/:id/sharing', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  mustEdit(scope, req.currentUser, item);
  const body = z.object({ source_sharing: sharing }).parse(req.body || {});
  await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_items WHERE id = $1 FOR UPDATE', [item.id]);
    const shared = sharingFor({ given: body.source_sharing, published: false, by: req.currentUser.id });
    await applySharing(c, row.id, shared);
    await c.query('UPDATE library_items SET updated_at = now() WHERE id = $1', [row.id]);
    await logActivity(c, {
      space_id: row.space_id, folder_id: row.folder_id, item_id: row.id, actor_id: req.currentUser.id, action: 'SHARING_RECORDED',
      detail: { from: row.source_sharing, to: shared.source_sharing },
    });
  });
  res.json(await answer(req, item.id));
}));

// ---------------------------------------------------------------- versions

/**
 * New version…: one transaction; the current version is superseded and the
 * new one, numbered after the highest, becomes current. Stars, the place and
 * the TaskFlow link stay with the document. The recorded sharing was about
 * the old file, so it reads "Not checked" again when the new link is another
 * file (unless the request says how it is shared).
 */
router.post('/items/:id/versions', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  mustEdit(scope, req.currentUser, item);
  const body = z.object({
    url,
    label: optText(80, 'the version label'),
    note: optText(500, 'the version note'),
    expires_on: optDay,
    source_sharing: sharing.optional(),
  }).parse(req.body || {});
  noAddress(body.label, 'version label');
  if (body.expires_on) checkKindFields(item.kind, null, { effective_on: item.effective_on, expires_on: body.expires_on });
  const link = linkFacts(body.url);
  const d = link.detected;
  await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_items WHERE id = $1 FOR UPDATE', [item.id]);
    const { rows: [current] } = await c.query('SELECT * FROM library_versions WHERE item_id = $1 AND superseded_at IS NULL', [row.id]);
    const { rows: [{ n }] } = await c.query('SELECT COALESCE(max(version_no), 0) + 1 AS n FROM library_versions WHERE item_id = $1', [row.id]);
    if (current) await c.query('UPDATE library_versions SET superseded_at = now(), superseded_by = $2 WHERE id = $1', [current.id, req.currentUser.id]);
    const { rows: [version] } = await c.query(
      `INSERT INTO library_versions (item_id, version_no, label, note, url, link_type, match_key, added_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [row.id, n, body.label ?? null, body.note ?? null, link.url, d.link_type, d.match_key, req.currentUser.id],
    );
    await applySharing(c, row.id, sharingFor({
      given: body.source_sharing, published: d.published, by: req.currentUser.id, current: row, keyChanged: current?.match_key !== d.match_key,
    }));
    const detail = { version_no: n, link_type: d.link_type, host: d.host, ...(current ? { previous_version_no: current.version_no } : {}) };
    if (body.expires_on !== undefined && (body.expires_on ?? null) !== (row.expires_on ?? null)) {
      await c.query('UPDATE library_items SET expires_on = $2 WHERE id = $1', [row.id, body.expires_on]);
      detail.expires_on = { from: row.expires_on ?? null, to: body.expires_on ?? null };
    }
    await c.query('UPDATE library_items SET updated_at = now() WHERE id = $1', [row.id]);
    await logActivity(c, {
      space_id: row.space_id, folder_id: row.folder_id, item_id: row.id, version_id: version.id, actor_id: req.currentUser.id,
      action: 'VERSION_ADDED', detail,
    });
    await flagSameFileWider(c, { itemId: row.id, matchKeys: [d.match_key], actorId: req.currentUser.id });
    // a new version answers the open reports ("Doesn't open", "Out of date"…)
    await clearReports(c, { itemId: row.id, how: 'NEW_VERSION', actorId: req.currentUser.id });
  });
  await replanDocs([item.id]);
  res.status(201).json(await answer(req, item.id));
}));

/**
 * Fix this link (the document's editors): corrects a version's address,
 * label or note without a false "v2". The address is checked, detected and
 * compared again (409 ALREADY_HERE for the same file elsewhere the caller can
 * see, unless confirm_duplicate). The history keeps the old and new type and
 * host, never the address, so a wrong paste is not kept.
 */
router.patch('/items/:id/versions/:versionId', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const version = await visibleVersion(scope, item, req.params.versionId);
  mustEdit(scope, req.currentUser, item);
  if (version.withdrawn_at) throw badRequest('Restore this version before fixing its link');
  const body = z.object({
    url: url.optional(),
    label: optText(80, 'the version label'),
    note: optText(500, 'the version note'),
    confirm_duplicate: z.boolean().optional(),
  }).parse(req.body || {});
  if (body.url === undefined && body.label === undefined && body.note === undefined) throw badRequest('Nothing to change');
  noAddress(body.label, 'version label');
  const link = body.url !== undefined ? linkFacts(body.url) : null;
  const d = link?.detected;
  const keyChanged = Boolean(d) && d.match_key !== version.match_key;
  if (keyChanged && body.confirm_duplicate !== true) {
    const matches = await sameFileMatches(scope, d.match_key, { excludeItemId: item.id });
    if (matches.length) throw conflict(alreadyHereWords(matches), { code: 'ALREADY_HERE', matches });
  }
  await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_items WHERE id = $1 FOR UPDATE', [item.id]);
    const { rows: [v] } = await c.query('SELECT * FROM library_versions WHERE id = $1 FOR UPDATE', [version.id]);
    if (v.withdrawn_at) throw badRequest('Restore this version before fixing its link');
    const urlChanged = Boolean(link) && link.url !== v.url;
    const labelChanged = body.label !== undefined && (body.label ?? null) !== (v.label ?? null);
    const noteChanged = body.note !== undefined && (body.note ?? null) !== (v.note ?? null);
    if (!urlChanged && !labelChanged && !noteChanged) return;
    await c.query(
      `UPDATE library_versions SET url = $2, link_type = $3, match_key = $4, label = $5, note = $6 WHERE id = $1`,
      [v.id, urlChanged ? link.url : v.url, urlChanged ? d.link_type : v.link_type, urlChanged ? d.match_key : v.match_key,
        labelChanged ? body.label ?? null : v.label, noteChanged ? body.note ?? null : v.note],
    );
    if (urlChanged && v.superseded_at === null) {
      await applySharing(c, row.id, sharingFor({ published: d.published, by: req.currentUser.id, current: row, keyChanged: d.match_key !== v.match_key }));
    }
    await c.query('UPDATE library_items SET updated_at = now() WHERE id = $1', [row.id]);
    if (urlChanged) {
      await logActivity(c, {
        space_id: row.space_id, folder_id: row.folder_id, item_id: row.id, version_id: v.id, actor_id: req.currentUser.id, action: 'LINK_FIXED',
        detail: { version_no: v.version_no, from_link_type: v.link_type, from_host: hostOf(v.url), to_link_type: d.link_type, to_host: d.host },
      });
      await flagSameFileWider(c, { itemId: row.id, matchKeys: [d.match_key], actorId: req.currentUser.id });
      // a fixed link of the version people open answers the open reports
      if (v.superseded_at === null) await clearReports(c, { itemId: row.id, how: 'LINK_FIXED', actorId: req.currentUser.id });
    }
    if (labelChanged || noteChanged) {
      await logActivity(c, {
        space_id: row.space_id, folder_id: row.folder_id, item_id: row.id, version_id: v.id, actor_id: req.currentUser.id, action: 'VERSION_EDITED',
        detail: { version_no: v.version_no, fields: [...(labelChanged ? ['label'] : []), ...(noteChanged ? ['note'] : [])] },
      });
    }
  });
  res.json(await answer(req, item.id));
}));

/**
 * Withdraw this version (the space's managers, super admins): it and its
 * address are hidden from everyone else. Withdrawing the current one makes
 * the latest version that is not withdrawn current again; with none left the
 * document shows "No link" until one is added.
 */
router.post('/items/:id/versions/:versionId/withdraw', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const version = await visibleVersion(scope, item, req.params.versionId);
  mustManage(scope, item, 'withdraw a version');
  const body = z.object({
    reason: z.string({ required_error: 'Say why it is withdrawn' }).trim().min(1, 'Say why it is withdrawn').max(300, 'Keep the reason to 300 characters'),
  }).parse(req.body || {});
  noAddress(body.reason, 'reason');
  await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_items WHERE id = $1 FOR UPDATE', [item.id]);
    const { rows: [v] } = await c.query('SELECT * FROM library_versions WHERE id = $1 FOR UPDATE', [version.id]);
    if (v.withdrawn_at) return;
    const wasCurrent = v.superseded_at === null;
    await c.query(
      `UPDATE library_versions SET superseded_at = COALESCE(superseded_at, now()), superseded_by = COALESCE(superseded_by, $2),
              withdrawn_at = now(), withdrawn_by = $2, withdrawn_reason = $3
        WHERE id = $1`,
      [v.id, req.currentUser.id, body.reason],
    );
    let back = null;
    if (wasCurrent) {
      const { rows: [prev] } = await c.query(
        `SELECT * FROM library_versions WHERE item_id = $1 AND withdrawn_at IS NULL AND id <> $2 ORDER BY version_no DESC LIMIT 1`,
        [row.id, v.id],
      );
      if (prev) {
        await c.query('UPDATE library_versions SET superseded_at = NULL, superseded_by = NULL WHERE id = $1', [prev.id]);
        back = prev;
      }
      const published = back ? Boolean(back.url && linkFactsQuiet(back.url)?.published) : false;
      await applySharing(c, row.id, sharingFor({ published, by: req.currentUser.id, current: row, keyChanged: !back || back.match_key !== v.match_key }));
    }
    await c.query('UPDATE library_items SET updated_at = now() WHERE id = $1', [row.id]);
    await logActivity(c, {
      space_id: row.space_id, folder_id: row.folder_id, item_id: row.id, version_id: v.id, actor_id: req.currentUser.id, action: 'VERSION_WITHDRAWN',
      detail: { version_no: v.version_no, was_current: wasCurrent, ...(wasCurrent ? { now_current_no: back?.version_no ?? null } : {}) },
    });
  });
  res.json(await answer(req, item.id));
}));

/** The detector without throwing (for a version already saved). */
function linkFactsQuiet(address) {
  try { return linkFacts(address).detected; } catch { return null; }
}

/**
 * Restore a withdrawn version (the space's managers, super admins). It comes
 * back as an older version, so the current link does not change under
 * anyone; only when no version is current does it become the current one.
 */
router.post('/items/:id/versions/:versionId/restore', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const version = await visibleVersion(scope, item, req.params.versionId);
  mustManage(scope, item, 'restore a version');
  await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_items WHERE id = $1 FOR UPDATE', [item.id]);
    const { rows: [v] } = await c.query('SELECT * FROM library_versions WHERE id = $1 FOR UPDATE', [version.id]);
    if (!v.withdrawn_at) return;
    const { rows: [current] } = await c.query('SELECT id FROM library_versions WHERE item_id = $1 AND superseded_at IS NULL', [row.id]);
    const becomesCurrent = !current;
    await c.query(
      `UPDATE library_versions SET withdrawn_at = NULL, withdrawn_by = NULL, withdrawn_reason = NULL
              ${becomesCurrent ? ', superseded_at = NULL, superseded_by = NULL' : ''}
        WHERE id = $1`,
      [v.id],
    );
    if (becomesCurrent) {
      await applySharing(c, row.id, sharingFor({ published: Boolean(linkFactsQuiet(v.url)?.published), by: req.currentUser.id, current: row, keyChanged: true }));
    }
    await c.query('UPDATE library_items SET updated_at = now() WHERE id = $1', [row.id]);
    await logActivity(c, {
      space_id: row.space_id, folder_id: row.folder_id, item_id: row.id, version_id: v.id, actor_id: req.currentUser.id, action: 'VERSION_RESTORED',
      detail: { version_no: v.version_no, current: becomesCurrent },
    });
    await flagSameFileWider(c, { itemId: row.id, matchKeys: [v.match_key], actorId: req.currentUser.id });
  });
  res.json(await answer(req, item.id));
}));

// ---------------------------------------------------------------- restore, stars, used

router.post('/items/:id/restore', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  mustEdit(scope, req.currentUser, item);
  await withTransaction(async (c) => {
    const { rows } = await c.query(
      'UPDATE library_items SET archived_at = NULL, archived_by = NULL, updated_at = now() WHERE id = $1 AND archived_at IS NOT NULL RETURNING id, space_id, folder_id',
      [item.id],
    );
    if (rows[0]) await logActivity(c, { space_id: rows[0].space_id, folder_id: rows[0].folder_id, item_id: item.id, actor_id: req.currentUser.id, action: 'ITEM_RESTORED' });
  });
  await replanDocs([item.id]);
  res.json(await answer(req, item.id));
}));

/** Your own star: anyone who can see the document. */
router.put('/items/:id/star', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  await query('INSERT INTO library_stars (user_id, item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.currentUser.id, item.id]);
  res.json({ starred: true });
}));

router.delete('/items/:id/star', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  await query('DELETE FROM library_stars WHERE user_id = $1 AND item_id = $2', [req.currentUser.id, item.id]);
  res.json({ starred: false });
}));

/**
 * POST /items/:id/used { action }: an open or a copy, for the caller's own
 * Recent (one row per person, document and day; read by nobody else; gone
 * after 90 days). Anyone who can see the document. → 204.
 */
router.post('/items/:id/used', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const body = z.object({ action: z.enum(USED_ACTIONS) }).parse(req.body || {});
  const open = body.action === 'OPEN' ? 1 : 0;
  await query(
    `INSERT INTO library_opens (item_id, user_id, day, opens, copies) VALUES ($1, $2, CURRENT_DATE, $3, $4)
     ON CONFLICT (item_id, user_id, day) DO UPDATE
       SET opens = library_opens.opens + EXCLUDED.opens, copies = library_opens.copies + EXCLUDED.copies, last_at = now()`,
    [item.id, req.currentUser.id, open, 1 - open],
  );
  res.status(204).end();
}));

// ---------------------------------------------------------------- Feature (1b, the space's managers)

/**
 * PUT /items/:id/feature { featured, position? }: the space's managers and
 * super admins. A new Featured document goes after the space's others unless
 * a position is given. An archived document must be restored first (400).
 * Recorded in the history. → the answer of GET /items/:id.
 */
router.put('/items/:id/feature', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  mustManage(scope, item, 'feature a document');
  const body = z.object({
    featured: z.boolean({ required_error: 'Say whether it is featured', invalid_type_error: 'Say whether it is featured' }),
    position: z.number().int().min(0, 'A position is 0 to 10000').max(10000, 'A position is 0 to 10000').nullable().optional(),
  }).parse(req.body || {});
  await withTransaction(async (c) => {
    const { rows: [row] } = await c.query('SELECT * FROM library_items WHERE id = $1 FOR UPDATE', [item.id]);
    if (body.featured && row.archived_at) throw badRequest('Restore this document before featuring it');
    let position = null;
    if (body.featured) {
      position = body.position ?? row.featured_position;
      if (position === null || position === undefined) {
        const { rows: [{ n }] } = await c.query(
          'SELECT COALESCE(max(featured_position), -1) + 1 AS n FROM library_items WHERE space_id = $1 AND is_featured AND id <> $2',
          [row.space_id, row.id],
        );
        position = Math.min(Number(n), 10000);
      }
    }
    if (row.is_featured === body.featured && (row.featured_position ?? null) === position) return;
    await c.query('UPDATE library_items SET is_featured = $2, featured_position = $3 WHERE id = $1', [row.id, body.featured, position]);
    await logActivity(c, {
      space_id: row.space_id, folder_id: row.folder_id, item_id: row.id, actor_id: req.currentUser.id,
      action: body.featured ? 'ITEM_FEATURED' : 'ITEM_UNFEATURED',
      detail: body.featured ? { position, ...(row.is_featured ? { from_position: row.featured_position } : {}) } : {},
    });
  });
  res.json(await answer(req, item.id));
}));

// ---------------------------------------------------------------- Report a problem (1b, anyone who can see it)

/**
 * POST /items/:id/report { reason, note? } → 204: "Doesn't open", "Asks for
 * access", "Out of date", "Wrong place". Shown under the space's Needs a
 * look with who reported it and the note. One open report per person and
 * document: a repeat updates it. The note may not hold a web address (400),
 * and the history records the choice, never the note.
 */
router.post('/items/:id/report', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const body = z.object({
    reason: z.enum(REPORT_REASONS, { errorMap: () => ({ message: "Choose what is wrong: Doesn't open, Asks for access, Out of date or Wrong place" }) }),
    note: optText(500, 'the note'),
  }).parse(req.body || {});
  noAddress(body.note, 'note');
  await withTransaction(async (c) => {
    const done = await reportProblem(c, { item, userId: req.currentUser.id, reason: body.reason, note: body.note ?? null });
    await logActivity(c, {
      space_id: done.item.space_id, folder_id: done.item.folder_id, item_id: done.item.id, actor_id: req.currentUser.id, action: 'PROBLEM_REPORTED',
      detail: { flag_id: done.id, kind: 'REPORTED', reason: body.reason, ...(done.updated ? { again: true } : {}) },
    });
  });
  res.status(204).end();
}));

// ---------------------------------------------------------------- Sent (recorded) (1b, anyone who can see it)

/**
 * GET /items/:id/claims?cursor=&limit=: the "I sent it" records, newest
 * first. The channel, who and when for anyone who can see the document; the
 * recipient and the note only for the person who recorded it, the document's
 * owner and the space's managers.
 */
router.get('/items/:id/claims', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const cursorParam = oneValue(req.query.cursor);
  const cursor = cursorParam === undefined ? null : idOf(String(cursorParam));
  if (cursorParam !== undefined && !cursor) throw badRequest('That page marker is not one TaskFlow gave');
  res.json(await itemClaims(scope, req.currentUser, item, { cursor, limit: readLimit(req.query.limit, { fallback: 50, max: 100 }) }));
}));

/**
 * POST /items/:id/claims { channel, recipient?, note?, version_id? } → 201
 * { claim, message }: "Recorded as sent by you. TaskFlow did not send
 * anything." TaskFlow sends nothing. version_id defaults to the current
 * version; another document's version, or a withdrawn one for anyone but the
 * managers, answers 404. The history keeps the channel only.
 */
router.post('/items/:id/claims', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const body = z.object({
    channel: z.enum(CLAIM_CHANNELS, { errorMap: () => ({ message: 'Choose how you sent it: email, WhatsApp, LinkedIn, in person, a call or another way' }) }),
    recipient: optText(200, 'the recipient'),
    note: optText(500, 'the note'),
    version_id: anId.nullable().optional(),
  }).parse(req.body || {});
  noAddress(body.recipient, 'recipient');
  noAddress(body.note, 'note');
  const version = body.version_id ? await visibleVersion(scope, item, body.version_id) : null;
  const claimId = await withTransaction(async (c) => {
    const { rows: [current] } = version
      ? { rows: [version] }
      : await c.query('SELECT id FROM library_versions WHERE item_id = $1 AND superseded_at IS NULL AND withdrawn_at IS NULL', [item.id]);
    const { rows: [claim] } = await c.query(
      `INSERT INTO library_share_claims (item_id, version_id, channel, recipient, note, shared_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [item.id, current?.id ?? null, body.channel, body.recipient ?? null, body.note ?? null, req.currentUser.id],
    );
    // the channel only: never the recipient or the note
    await logActivity(c, {
      space_id: item.space_id, folder_id: item.folder_id, item_id: item.id, version_id: current?.id ?? null, actor_id: req.currentUser.id,
      action: 'CLAIM_RECORDED', detail: { claim_id: claim.id, channel: body.channel },
    });
    return claim.id;
  });
  res.status(201).json({ claim: await oneClaim(scope, req.currentUser, item, claimId), message: CLAIM_WORDS });
}));

/**
 * GET /items/:id/activity: the document's history, for the space's managers,
 * super admins and the document's owner (while they can see it). Names are
 * looked up now, through the reader's own scope; each entry carries `text`,
 * its plain words.
 */
router.get('/items/:id/activity', asyncHandler(async (req, res) => {
  const scope = await scopeFor(req);
  const item = await visibleItem(scope, req.params.id);
  const manages = canManageSpace(scope, item.space_id) || isSuperAdmin(req.currentUser);
  if (!manages && item.owner_user_id !== req.currentUser.id) {
    throw forbidden('The history of a document is for its owner and the space\'s managers');
  }
  const cursorParam = oneValue(req.query.cursor);
  const cursor = cursorParam === undefined ? null : idOf(String(cursorParam));
  if (cursorParam !== undefined && !cursor) throw badRequest('That page marker is not one TaskFlow gave');
  // Needs a look items and their resolutions are for the managers and the super admins, not the owner
  const read = await readActivity(req.currentUser, {
    item_id: item.id, cursor, limit: readLimit(req.query.limit, { fallback: 50, max: 100 }), withFlags: manages,
  }, { scope });
  res.json({ entries: read.entries.map((e) => ({ ...e, text: entryText(e) })), next_cursor: read.next_cursor });
}));

export default router;
