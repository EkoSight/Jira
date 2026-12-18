/**
 * Company library, adding and managing: the pure parts behind Add, Add
 * several, Move, Space settings, Needs a look and the set-up
 * (docs/LIBRARY_PLAN.md, "Add", "Add several", "Move", "Space settings",
 * "Set up the library", "Needs a look").
 *
 * Nothing here talks to the server. The screens build their requests and
 * their words here, so the words are tested once and read the same
 * everywhere. Names in these sentences are people's names only, from the
 * server's own previews; a place's name is only ever one the reader can see.
 */

import { addressProblem, detectLink } from '../../../shared/libraryLinks.js';
import { suggestKind } from '../../../shared/libraryKinds.js';
import { STARTER_SPACES } from '../../../shared/libraryStarter.js';
import { parsePastedLinks, rowIsLimited } from './library.js';

// ---------------------------------------------------------------- people in words

/** Ana Example → Ana */
export const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';

/** "1 person" / "4 people" */
export const peopleCount = (n) => (Number(n) === 1 ? '1 person' : `${Number(n) || 0} people`);

/** "1 more person" / "41 more people" */
export const morePeople = (n) => (Number(n) === 1 ? '1 more person' : `${Number(n) || 0} more people`);

const andJoin = (list) => (list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

/**
 * Some of the people a change reaches, by name, the way the plan writes it:
 * all of them when there are three or fewer, else two names and how many
 * others. `names` is the server's sample (up to five), `total` how many in all.
 * nameList(['Ravi', 'Meera', 'Ana'], 41) → 'Ravi, Meera and 39 others'
 * nameList(['Ana', 'Sam'], 2) → 'Ana and Sam'
 */
export function nameList(names, total, { show = 2 } = {}) {
  const list = (names || []).filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim());
  const n = Number.isInteger(total) ? total : list.length;
  if (!list.length) return '';
  if (n <= 3 && list.length >= n) return andJoin(list.slice(0, n));
  const shown = list.slice(0, Math.min(show, n));
  const others = n - shown.length;
  if (others <= 0) return andJoin(shown);
  return `${shown.join(', ')} and ${others} ${others === 1 ? 'other' : 'others'}`;
}

/** The roles a grant can have, in words. */
export const ROLE_WORDS = Object.freeze({ VIEW: 'Can view', ADD: 'Can add', MANAGE: 'Manages' });

/**
 * The parts a person or a department can have in a space. A department is
 * never Manages. In a space open to everyone, everyone can already view; a
 * name there is for adding or managing (Can view stays for grants kept from
 * when it was limited).
 * roleChoices({ kind: 'department' }) → ['VIEW', 'ADD']
 */
export function roleChoices({ kind = 'person' } = {}) {
  return kind === 'department' ? ['VIEW', 'ADD'] : ['VIEW', 'ADD', 'MANAGE'];
}

// ---------------------------------------------------------------- places you may add to

/** Whether the person may add at the top of a space (its card from GET /home or GET /spaces/:id). */
export function canAddToSpace(space) {
  if (!space || space.archived) return false;
  if (space.my_role === 'ADD' || space.my_role === 'MANAGE') return true;
  return space.audience === 'EVERYONE' && space.everyone_can_add === true;
}

/**
 * Each folder's line from the top of its space: names, depth, and whether it
 * or a folder above it is more private or archived.
 * folderPaths([{ id: 1, name: 'Pitch decks' }, { id: 2, parent_id: 1, name: '2026' }]).get(2).names → ['Pitch decks', '2026']
 */
export function folderPaths(folders) {
  const byId = new Map((folders || []).map((f) => [Number(f.id), f]));
  const out = new Map();
  const walk = (folder, seen = new Set()) => {
    const id = Number(folder.id);
    if (out.has(id)) return out.get(id);
    if (seen.has(id)) return { names: [folder.name], private: Boolean(folder.is_private), archived: Boolean(folder.archived), depth: 1 };
    seen.add(id);
    const parent = folder.parent_id ? byId.get(Number(folder.parent_id)) : null;
    const above = parent ? walk(parent, seen) : { names: [], private: false, archived: false, depth: 0 };
    const line = {
      id,
      names: [...above.names, folder.name],
      private: above.private || Boolean(folder.is_private),
      archived: above.archived || Boolean(folder.archived),
      depth: above.depth + 1,
    };
    out.set(id, line);
    return line;
  };
  for (const f of folders || []) walk(f);
  return out;
}

/**
 * What archiving a folder does (not a document's words: an archived folder,
 * and everything inside it, is hidden from all but the space's managers).
 */
export const FOLDER_ARCHIVE_WORDS = 'Archiving hides this folder, and everything inside it, from everyone except the space’s managers and the super admins. Nothing is deleted, and Restore brings it back.';

/** Folders go this many levels deep at most (the server refuses deeper ones). */
export const MAX_FOLDER_DEPTH = 3;

/**
 * Folders as a tree reads, top down: each folder followed by its own
 * folders, keeping the given (server) order among those with the same parent.
 * A folder whose parent is not in the list starts a tree of its own, so
 * every folder is listed once.
 * folderTreeOrder([{ id: 1 }, { id: 2 }, { id: 3, parent_id: 1 }]) → ids 1, 3, 2
 */
export function folderTreeOrder(folders) {
  const list = folders || [];
  const ids = new Set(list.map((f) => Number(f.id)));
  const kids = new Map();
  for (const f of list) {
    const parent = f.parent_id && ids.has(Number(f.parent_id)) ? Number(f.parent_id) : null;
    if (!kids.has(parent)) kids.set(parent, []);
    kids.get(parent).push(f);
  }
  const out = [];
  const seen = new Set();
  const visit = (parent) => {
    for (const f of kids.get(parent) || []) {
      const id = Number(f.id);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(f);
      visit(id);
    }
  };
  visit(null);
  // a loop in the parents (never from the server) still lists each folder once
  for (const f of list) if (!seen.has(Number(f.id))) { seen.add(Number(f.id)); out.push(f); }
  return out;
}

/**
 * How many documents each folder holds with the folders inside it, from a
 * space's folders (each with its own item_count). Archived folders inside
 * count only when `archived` is asked for, as the page lists them.
 * → Map(folderId → number)
 */
export function folderTotals(folders, { archived = false } = {}) {
  const list = folders || [];
  const kids = new Map();
  for (const f of list) {
    const parent = f.parent_id ? Number(f.parent_id) : null;
    if (!kids.has(parent)) kids.set(parent, []);
    kids.get(parent).push(f);
  }
  const out = new Map();
  const total = (f, seen) => {
    const id = Number(f.id);
    if (out.has(id)) return out.get(id);
    if (seen.has(id)) return 0;
    seen.add(id);
    const own = Number(f.item_count) || 0;
    const below = (kids.get(id) || []).filter((c) => archived || !c.archived).reduce((n, c) => n + total(c, seen), 0);
    out.set(id, own + below);
    return own + below;
  };
  for (const f of list) total(f, new Set());
  return out;
}

/**
 * What an empty list of documents says on a space or folder page: why it is
 * empty, so folders that hold documents never read as "nothing here".
 * { filtered, folder (in a folder, not at the top), folders (shown above),
 *   archivedHidden, canAdd }
 */
export function emptyListWords({ filtered = false, folder = false, folders = 0, archivedHidden = 0, canAdd = false } = {}) {
  if (filtered) return 'Nothing matches these filters.';
  const add = canAdd ? ' Paste a link anywhere on this page, or press Add.' : '';
  if (folders > 0) return `No documents ${folder ? 'in this folder itself' : 'at the top of this space'}. They are in the folders above.${add}`;
  if (archivedHidden > 0) return `Nothing current ${folder ? 'in this folder' : 'in this space'}.${add}`;
  return `${folder ? 'Nothing in this folder yet.' : 'Nothing in this space yet.'}${add}`;
}

/**
 * When a Needs a look item was raised, in the same style as its sentence
 * ("18 Dec, 09:54"), in `timeZone` (the organisation's, as the sentence is).
 */
export function flagWhen(value, { timeZone } = {}) {
  const at = value ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, ...(timeZone ? { timeZone } : {}) }).format(at);
}

/** A place as a select's value: 's:4' for the top of space 4, 'f:4:12' for its folder 12. */
export const placeKey = (place) => {
  if (!place?.space_id) return '';
  return place.folder_id ? `f:${place.space_id}:${place.folder_id}` : `s:${place.space_id}`;
};

/** The place back from a select's value. parsePlaceKey('f:4:12') → { space_id: 4, folder_id: 12 } */
export function parsePlaceKey(key) {
  const m = /^(?:s:(\d+)|f:(\d+):(\d+))$/.exec(String(key || ''));
  if (!m) return null;
  return m[1] ? { space_id: Number(m[1]), folder_id: null } : { space_id: Number(m[2]), folder_id: Number(m[3]) };
}

/**
 * The places the person may add to, for the Where picker: the top of each
 * space they may add to, then its folders they may add to (not archived), in
 * order. A space whose folders are not loaded yet offers its top only.
 * spaces: [{ id, name, audience, my_role, everyone_can_add?, archived, people_count, folders?: [...] }]
 * → [{ key, space_id, folder_id, space_name, label, short, depth, limited, private, people_count }]
 */
export function placeChoices(spaces) {
  const out = [];
  for (const space of spaces || []) {
    const folders = Array.isArray(space.folders) ? space.folders : [];
    const top = canAddToSpace(space);
    const paths = folderPaths(folders);
    const limitedSpace = space.audience !== 'EVERYONE';
    const count = Number.isInteger(space.people_count) ? space.people_count : null;
    if (top) {
      out.push({
        key: placeKey({ space_id: space.id }), space_id: Number(space.id), folder_id: null, space_name: space.name,
        label: space.name, short: space.name, depth: 0, limited: limitedSpace, private: false, people_count: limitedSpace ? count : null,
      });
    }
    // depth first, keeping the server's order among brothers and sisters
    const children = new Map();
    for (const f of folders) {
      const parent = f.parent_id ? Number(f.parent_id) : null;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(f);
    }
    const visit = (parent) => {
      for (const f of children.get(parent) || []) {
        const line = paths.get(Number(f.id));
        // the folder's own answer (a more private folder can differ from its space)
        const addable = !line.archived && (f.can ? Boolean(f.can.add) : top);
        if (addable) {
          out.push({
            key: placeKey({ space_id: space.id, folder_id: f.id }), space_id: Number(space.id), folder_id: Number(f.id), space_name: space.name,
            label: [space.name, ...line.names].join(' › '), short: line.names.join(' › '), depth: line.depth,
            limited: limitedSpace || line.private, private: line.private,
            people_count: line.private ? null : limitedSpace ? count : null,
          });
        }
        visit(Number(f.id));
      }
    };
    visit(null);
  }
  return out;
}

/** The choice for a place, or null when the person may not add there. */
export function findChoice(choices, place) {
  const key = placeKey(place);
  return key ? (choices || []).find((c) => c.key === key) || null : null;
}

// ---------------------------------------------------------------- Add

/**
 * The link and its title from what was pasted into the address box: the text
 * of a rich link (copied from a Doc, Sheet or email) or a plain
 * "Title - link". Null when the paste holds no link, or several.
 * fromClipboard('<a href="https://example.com/d">Investor deck</a>', 'https://example.com/d')
 * → { url: 'https://example.com/d', title: 'Investor deck', several: false }
 */
export function fromClipboard(html, text) {
  const rows = parsePastedLinks(html, text);
  if (!rows.length) return null;
  if (rows.length > 1) return { several: true, rows };
  return { url: rows[0].url, title: rows[0].title || '', several: false };
}

/**
 * What the clipboard holds, for the Paste button: { html, text }, or null
 * where reading it is refused or missing (as in the company's Android app),
 * so the screen can focus the box and say "Long-press and Paste".
 */
export async function readClipboard(env = globalThis) {
  const clip = env?.navigator?.clipboard;
  if (clip?.read) {
    try {
      const items = await clip.read();
      let html = '';
      let text = '';
      for (const item of items || []) {
        const types = item.types || [];
        if (!html && types.includes('text/html')) html = await (await item.getType('text/html')).text();
        if (!text && types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
      }
      if (html || text) return { html, text };
    } catch { /* refused: try plain text */ }
  }
  if (clip?.readText) {
    try {
      const text = await clip.readText();
      if (text) return { html: '', text };
    } catch { /* refused */ }
  }
  return null;
}

/** Tags as typed, split on commas, without repeats (case does not matter), at most 20 of 40 characters. */
export function splitTags(text) {
  const out = [];
  for (const raw of String(text || '').split(',')) {
    const tag = raw.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (tag && !out.some((t) => t.toLowerCase() === tag.toLowerCase())) out.push(tag);
    if (out.length >= 20) break;
  }
  return out;
}

/** "v7", "Signed copy", or '' (a first version without a label says nothing). */
export function versionText(version) {
  if (!version) return '';
  const label = typeof version.label === 'string' ? version.label.trim() : '';
  if (label) return label;
  const no = Number(version.no ?? version.version_no);
  return no > 1 ? `v${no}` : '';
}

/** "Investor deck (v7)" */
export function titleWithVersion(title, version) {
  const v = versionText(version);
  return v ? `${title} (${v})` : String(title || '');
}

/**
 * The question asked first, when a Current document of the same kind in the
 * same folder starts with the same words.
 * newVersionQuestion({ title: 'Investor deck', version: { no: 7 } }) → 'Add as a new version of Investor deck (v7)?'
 */
export const newVersionQuestion = (doc) => `Add as a new version of ${titleWithVersion(doc.title, doc.version)}?`;

/** The plan's note beside that question. */
export const EDITED_IN_PLACE = 'A Google file edited in place keeps its link and needs no new version.';

/**
 * The same file already in a place the person can see (from check-url's
 * `matches`, or a 409 ALREADY_HERE).
 * alreadyHereText({ title: 'Investor deck', version_no: 7, place: 'Investors › Pitch decks' })
 * → 'Already here: Investor deck (v7) in Investors › Pitch decks'
 */
export function alreadyHereText(match) {
  if (!match) return '';
  const where = match.place || [match.space?.name, ...(match.path || []).map((p) => p.name)].filter(Boolean).join(' › ');
  const v = Number(match.version_no) > 1 ? ` (v${Number(match.version_no)})` : '';
  return `Already here: ${match.title}${v}${where ? ` in ${where}` : ''}${match.archived ? ' (archived)' : ''}`;
}

/** The Canva edit-link note (plan, "Add" step 8). */
export const CANVA_EDIT_NOTE = 'This is an edit link. Anyone it reaches can change the design if Canva lets them. For a view-only link, open Share in Canva and copy the view link.';

/** The Drive folder note in a limited place. */
export const DRIVE_FOLDER_NOTE = 'Anything put in this Drive folder later is shared the same way.';

/** The hint in an empty title box. */
export const TITLE_HINT = 'What would a colleague search for?';

/** Said where the browser cannot read the clipboard (the company's Android app). */
export const LONG_PRESS_HINT = 'Long-press and Paste';

/**
 * The body for POST /items, from the Add form. Empty optional fields are left
 * out; the owner only when someone other than the person adding was chosen;
 * the sharing answer only when one was given.
 */
export function addPayload(form, { me = null } = {}) {
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  const body = {
    space_id: Number(form.space_id),
    title: text(form.title),
    kind: form.kind || 'OTHER',
    url: text(form.url),
    status: form.status === 'DRAFT' ? 'DRAFT' : 'CURRENT',
  };
  if (form.folder_id) body.folder_id = Number(form.folder_id);
  if (text(form.version_label)) body.version_label = text(form.version_label);
  if (form.source_sharing && form.source_sharing !== 'UNKNOWN') body.source_sharing = form.source_sharing;
  if (text(form.description)) body.description = text(form.description);
  if (text(form.counterparty)) body.counterparty = text(form.counterparty);
  const tags = splitTags(form.tags);
  if (tags.length) body.tags = tags;
  if (form.owner_user_id && String(form.owner_user_id) !== String(me ?? '')) body.owner_user_id = Number(form.owner_user_id);
  if (form.confirm_duplicate) body.confirm_duplicate = true;
  return body;
}

/**
 * The body for PATCH /items/:id: only what the Edit form changed. A box
 * emptied clears its field (the server reads '' as none).
 * editPayload({ title: 'Deck', tags: ['a'] }, { title: 'Investor deck', tags: 'a' }) → { title: 'Investor deck' }
 */
export function editPayload(item, form) {
  const body = {};
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  for (const key of ['title', 'description', 'counterparty']) {
    if (form[key] === undefined) continue;
    if (text(form[key]) !== text(item?.[key] ?? '')) body[key] = text(form[key]);
  }
  if (form.kind && form.kind !== item?.kind) body.kind = form.kind;
  if (form.status && form.status !== item?.status) body.status = form.status;
  if (form.owner_user_id !== undefined) {
    const now = item?.owner?.id ?? item?.owner_user_id ?? null;
    const next = form.owner_user_id ? Number(form.owner_user_id) : null;
    if (next !== (now === null ? null : Number(now))) body.owner_user_id = next;
  }
  if (form.tags !== undefined) {
    const tags = splitTags(form.tags);
    const was = Array.isArray(item?.tags) ? item.tags : [];
    if (tags.join('\u0000') !== was.join('\u0000')) body.tags = tags;
  }
  return body;
}

/** What stops the Add form from saving, in the order the person would fix it, or null. */
export function addProblem(form) {
  const url = String(form?.url || '').trim();
  if (!url) return { field: 'url', text: 'Paste the link to the document' };
  const problem = addressProblem(url);
  if (problem) return { field: 'url', text: problem };
  if (!String(form.title || '').trim()) return { field: 'title', text: 'Give it a title a colleague would search for' };
  if (!form.space_id) return { field: 'place', text: 'Choose where it goes' };
  return null;
}

// ---------------------------------------------------------------- Add several

const MAX_BULK = 100;

/** The review table's first rows, from parsePastedLinks: each with its type and a suggested kind. */
export function bulkRows(pasted, { folderName = '' } = {}) {
  return (pasted || []).map((row, i) => {
    const detected = detectLink(row.url);
    return {
      key: `r${i}`,
      url: String(row.url || '').trim(),
      title: String(row.title || '').trim(),
      link_type: detected?.link_type || null,
      kind: suggestKind({ link_type: detected?.link_type, title: row.title || '', folderName }),
      kindTouched: false,
      place: null, // null: the one place for all
      check: { status: 'idle', matches: [] },
      choice: null, // null | 'skip' | 'version' | 'anyway'
      versionOf: null,
      refused: null,
    };
  });
}

/** Why a row cannot be saved, or null. Rows with no title are marked and cannot be saved until named. */
export function rowProblem(row) {
  const problem = addressProblem(row?.url);
  if (problem) return problem;
  if (!String(row?.title || '').trim()) return 'Give it a title';
  return null;
}

/**
 * What a row's "Already here" offers: Skip, Add as a new version (only on a
 * document that is not archived and that they may change; the server says
 * can_add_version) and Save anyway.
 * rowChoices({ archived: false, can_add_version: false }) → [['skip', 'Skip'], ['anyway', 'Save anyway']]
 */
export function rowChoices(match) {
  const version = match && !match.archived && match.can_add_version !== false;
  return [['skip', 'Skip'], ...(version ? [['version', 'Add as a new version']] : []), ['anyway', 'Save anyway']];
}

/** Whether "Already here" still waits for an answer on a row. */
export const rowWaits = (row) => (row?.check?.matches?.length || 0) > 0 && !row.choice;

/**
 * What each row will do on Save: 'save', 'version' (add as a new version of
 * the match), 'skip', or 'blocked' (no title, a bad address, no place, or an
 * "Already here" not answered yet).
 */
export function rowAction(row, defaultPlace) {
  if (row?.choice === 'skip') return 'skip';
  if (rowProblem(row)) return 'blocked';
  if (row.choice === 'version' && row.versionOf) return 'version';
  if (rowWaits(row)) return 'blocked';
  if (!(row.place || defaultPlace)?.space_id) return 'blocked';
  return 'save';
}

/**
 * Where a document sits, as the Owner list needs it (usePlacePeople's
 * `limited` and `private`): the document page's own answers
 * (people_summary.limited and .private) when there, else the row's
 * `limited`, else what is known of its space. In a more private or archived
 * place only the space's managers are offered (the server checks again).
 * ownerPlace({ people_summary: { limited: true, private: true } }) → { limited: true, private: true }
 */
export function ownerPlace(item, { spaceLimited = true } = {}) {
  const summary = item?.people_summary;
  const isPrivate = summary?.private === true;
  const limited = typeof summary?.limited === 'boolean' ? summary.limited : rowIsLimited(item, spaceLimited);
  return { limited: limited || isPrivate, private: isPrivate };
}

/** How many rows Save will save (new documents and new versions). */
export const saveCount = (rows, defaultPlace) => (rows || []).filter((r) => ['save', 'version'].includes(rowAction(r, defaultPlace))).length;

/**
 * The requests for Save: one POST /items/bulk per space, at most 100 rows
 * each (a row's folder must be in the request's space), and one POST
 * /items/:id/versions per row added as a new version.
 * → { bulk: [{ body, keys[] }], versions: [{ key, item_id, body }] }
 * `keys[i]` is the review row behind `body.rows[i]`, to put refusals back on it.
 */
export function bulkRequests(rows, { defaultPlace, sharing = 'UNKNOWN' } = {}) {
  const bySpace = new Map();
  const versions = [];
  for (const row of rows || []) {
    const action = rowAction(row, defaultPlace);
    if (action === 'version') {
      versions.push({ key: row.key, item_id: Number(row.versionOf), body: { url: row.url.trim(), ...(sharing && sharing !== 'UNKNOWN' ? { source_sharing: sharing } : {}) } });
      continue;
    }
    if (action !== 'save') continue;
    const place = row.place || defaultPlace;
    const spaceId = Number(place.space_id);
    if (!bySpace.has(spaceId)) bySpace.set(spaceId, []);
    bySpace.get(spaceId).push({
      key: row.key,
      row: {
        title: row.title.trim(),
        url: row.url.trim(),
        ...(row.kind ? { kind: row.kind } : {}),
        folder_id: place.folder_id ? Number(place.folder_id) : null,
        ...(row.choice === 'anyway' ? { confirm_duplicate: true } : {}),
      },
    });
  }
  const bulk = [];
  for (const [spaceId, list] of bySpace) {
    for (let i = 0; i < list.length; i += MAX_BULK) {
      const part = list.slice(i, i + MAX_BULK);
      bulk.push({
        body: { space_id: spaceId, ...(sharing && sharing !== 'UNKNOWN' ? { source_sharing: sharing } : {}), rows: part.map((p) => p.row) },
        keys: part.map((p) => p.key),
      });
    }
  }
  return { bulk, versions };
}

/**
 * Runs `jobs` (functions returning promises) with at most `limit` at a time,
 * in order. Resolves to their outcomes ({ value } or { error }), in order.
 */
export async function runLimited(jobs, limit = 4) {
  const out = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next;
      next += 1;
      try {
        out[i] = { value: await jobs[i]() };
      } catch (error) {
        out[i] = { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  return out;
}

// ---------------------------------------------------------------- Move

/**
 * The words of a move preview (POST /items/move/preview), exactly as the plan
 * writes them. The spaces to ask about are the preview's
 * needs_manager_spaces (those whose move widens and that the person does not
 * manage); `needManager`, names worked out on the screen, is the fallback. A move that lets more people see a
 * document needs a manager of the space it leaves: `blocked` is true then.
 *
 * moveWords({ documents: 1, adds: 41, sample_adds: ['Ravi', 'Meera'], managers: ['Ana', 'Sam'], needs_manager: true,
 *   to: { place: 'Marketing' } }, { needManager: ['Investors'] })
 * → { text: 'Moving to Marketing would let 41 more people see it. Ask a manager of Investors to move it (Ana, Sam).', tone: 'warning', blocked: true, widens: true }
 */
export function moveWords(preview, { needManager = [] } = {}) {
  if (!preview) return null;
  const n = Number(preview.documents) || 0;
  const where = preview.to?.place || preview.to?.space?.name || 'there';
  if (!n) return { text: `Already in ${where}. Choose another place.`, tone: 'neutral', blocked: true, widens: false };
  const it = n === 1 ? 'it' : 'them';
  const adds = Number(preview.adds) || 0;
  const removes = Number(preview.removes) || 0;
  if (adds > 0 && preview.needs_manager) {
    // the server names the spaces whose move widens and that the person does not manage
    const named = (preview.needs_manager_spaces || []).map((x) => x?.name).filter(Boolean);
    const spaces = andJoin(named.length ? named : needManager.length ? needManager : (preview.from || []).map((f) => f.space?.name).filter(Boolean));
    const managers = (preview.managers || []).filter(Boolean);
    return {
      text: `Moving to ${where} would let ${morePeople(adds)} see ${it}. Ask a manager of ${spaces || 'the space it is in'} to move ${it}${managers.length ? ` (${managers.join(', ')})` : ''}.`,
      tone: 'warning', blocked: true, widens: true,
    };
  }
  const parts = [];
  if (adds > 0) {
    const names = nameList(preview.sample_adds, adds);
    parts.push(`${morePeople(adds)} will be able to see ${it}${names ? ` (${names})` : ''}`);
  }
  if (removes > 0) {
    const names = nameList(preview.sample_removes, removes);
    parts.push(`${peopleCount(removes)} will no longer see ${it}${names ? ` (${names})` : ''}`);
  }
  if (!parts.length) return { text: `Moving to ${where}: the same people will see ${it}.`, tone: 'neutral', blocked: false, widens: false };
  return { text: `Moving to ${where}: ${parts.join('; ')}.`, tone: adds > 0 ? 'warning' : 'neutral', blocked: false, widens: adds > 0 };
}

/**
 * Whether a move preview's answer is for `place` (a parsePlaceKey() place):
 * its `to` names the same space and the same folder (the last of its path),
 * or the top of the space. A preview for another place must not be shown or
 * confirmed.
 * previewIsFor({ to: { space: { id: 3 }, path: [] } }, { space_id: 3, folder_id: null }) → true
 */
export function previewIsFor(preview, place) {
  if (!preview || !place?.space_id) return false;
  const path = Array.isArray(preview.to?.path) ? preview.to.path : [];
  const folder = path.length ? Number(path[path.length - 1]?.id) : null;
  const wanted = place.folder_id === null || place.folder_id === undefined || place.folder_id === '' ? null : Number(place.folder_id);
  return Number(preview.to?.space?.id) === Number(place.space_id) && folder === wanted;
}

// ---------------------------------------------------------------- a space's people

/** The grants as the settings screen edits them, from GET /spaces/:id/people. */
export function grantsFrom(data) {
  return {
    people: (data?.people || []).map((p) => ({
      user_id: Number(p.id ?? p.user_id), role: p.role || 'VIEW', full_name: p.full_name || '', uses_library: p.uses_library !== false,
    })),
    departments: (data?.departments || []).map((d) => ({
      department_id: Number(d.id ?? d.department_id), role: d.role === 'ADD' ? 'ADD' : 'VIEW', name: d.name || '',
      switched_off: Boolean(d.switched_off), people: (d.people || []).map((p) => ({ id: Number(p.id), full_name: p.full_name, uses_library: p.uses_library !== false })),
    })),
  };
}

/** The body for POST /spaces/:id/people/preview and PUT /spaces/:id/people. */
export function grantsBody(grants) {
  return {
    people: (grants?.people || []).map((p) => ({ user_id: Number(p.user_id), role: p.role })),
    departments: (grants?.departments || []).map((d) => ({ department_id: Number(d.department_id), role: d.role === 'ADD' ? 'ADD' : 'VIEW' })),
  };
}

const grantKey = (g) => JSON.stringify(grantsBody(g).people.sort((a, b) => a.user_id - b.user_id))
  + JSON.stringify(grantsBody(g).departments.sort((a, b) => a.department_id - b.department_id));

/** Whether two grant lists give the same people the same parts. */
export const sameGrants = (a, b) => grantKey(a) === grantKey(b);

/**
 * Saving a wider audience (plan, "Space settings").
 * widenSpaceWords({ adds: 6, sample: ['Ravi', 'Meera', 'Ana'] }, 'Investors')
 * → '6 more people will be able to see everything in Investors: Ravi, Meera and 4 others. Save?'
 */
export function widenSpaceWords(change, spaceName, { verb = 'Save' } = {}) {
  const adds = Number(change?.adds) || 0;
  const names = nameList(change?.sample ?? change?.sample_adds, adds);
  return `${morePeople(adds)} will be able to see everything in ${spaceName}${names ? `: ${names}` : ''}. ${verb}?`;
}

/**
 * A narrower one says who loses access.
 * narrowSpaceWords({ removes: 2, sample_removes: ['Ana', 'Sam'] }, 'Investors')
 * → '2 people will no longer be able to see Investors: Ana and Sam. Save?'
 */
export function narrowSpaceWords(change, spaceName, { verb = 'Save' } = {}) {
  const removes = Number(change?.removes) || 0;
  const names = nameList(change?.sample_removes, removes);
  return `${peopleCount(removes)} will no longer be able to see ${spaceName}${names ? `: ${names}` : ''}. ${verb}?`;
}

/**
 * Restoring an archived space or folder shows how many people will see it again.
 * restoreWords({ adds: 6, sample: ['Ravi', 'Meera'] }, 'Investors')
 * → 'Restoring Investors lets 6 people see it again: Ravi, Meera and 4 others. Restore?'
 */
export function restoreWords(change, name) {
  const adds = Number(change?.adds) || 0;
  const names = nameList(change?.sample ?? change?.sample_adds, adds);
  return `Restoring ${name} lets ${peopleCount(adds)} see it again${names ? `: ${names}` : ''}. Restore?`;
}

/**
 * Which folders a newly added person will see, by name.
 * foldersForWords({ full_name: 'Ana Example', folders: [{ name: 'Pitch decks' }, { name: 'Data room' }] }, 'Investors')
 * → 'Ana will see Pitch decks and Data room.'
 */
export function foldersForWords(entry, spaceName = 'this space') {
  const who = firstName(entry?.full_name) || 'They';
  const names = (entry?.folders || []).map((f) => f.name).filter(Boolean);
  if (!names.length) return `${who} will see what is at the top of ${spaceName}; it has no folders they can see.`;
  return `${who} will see ${andJoin(names)}.`;
}

/**
 * Adding a manager, member or viewer to a limited space (plan, "Space settings").
 * resetNote(['Ana Example']) → "People above Ana's role who can edit the team (admins, and managers for members and viewers) can reset their password, and so could sign in as them. A reset is recorded and shown here."
 */
export function resetNote(names) {
  const firsts = (names || []).map(firstName).filter(Boolean);
  if (!firsts.length) return '';
  const whose = firsts.length === 1
    ? `${firsts[0]}'s role`
    : `the roles of ${nameList(firsts, firsts.length, { show: 2 })}`;
  const theirs = firsts.length === 1 ? 'their password' : 'their passwords';
  return `People above ${whose} who can edit the team (admins, and managers for members and viewers) can reset ${theirs}, and so could sign in as them. A reset is recorded and shown here.`;
}

/**
 * Adding a department where departments are allowed.
 * departmentNote({ movers: 9, departments: ['Sales'] })
 * → 'Anyone who can edit team members (9 people: managers and admins) can move people into Sales, and so give them access. Every such move is recorded and shown under Needs a look.'
 */
export function departmentNote({ movers, departments }) {
  const names = andJoin((departments || []).filter(Boolean));
  const count = Number.isInteger(movers) && movers > 0 ? ` (${peopleCount(movers)}: managers and admins)` : ' (managers and admins)';
  return `Anyone who can edit team members${count} can move people into ${names || 'a department'}, and so give them access. Every such move is recorded and shown under Needs a look.`;
}

/** A space that expects Restricted takes named people only. */
export const NAMED_ONLY_WORDS = 'A space that expects Restricted takes named people only.';

/**
 * The offer on 409 NAMED_PEOPLE_ONLY (its `departments[{ name, people }]`).
 * convertOffer([{ name: 'Sales', people: 12 }]) → 'Add the 12 people in Sales by name instead'
 */
export function convertOffer(departments) {
  const list = departments || [];
  const n = list.reduce((sum, d) => sum + (Number(d.people) || 0), 0);
  return `Add the ${peopleCount(n)} in ${andJoin(list.map((d) => d.name).filter(Boolean)) || 'those departments'} by name instead`;
}

const RANK = { VIEW: 1, ADD: 2, MANAGE: 3 };

/**
 * "Remove from this space" for someone who sees it through a department
 * (Needs a look): their own named grant ends, and each department grant that
 * reaches them is replaced by its other people, named with the department's
 * part, so nobody else loses access. Goes through the people preview and its
 * confirmation like any other change.
 * → { grants, converted: [department names], kept: n (people named instead) }
 */
export function removePersonPlan(grants, userId) {
  const id = Number(userId);
  const people = (grants?.people || []).filter((p) => Number(p.user_id) !== id).map((p) => ({ ...p }));
  const departments = [];
  const converted = [];
  let kept = 0;
  for (const d of grants?.departments || []) {
    const members = (d.people || []).map((p) => Number(p.id));
    if (!members.includes(id)) { departments.push({ ...d }); continue; }
    converted.push(d.name);
    for (const p of d.people || []) {
      const pid = Number(p.id);
      // someone switched off sees nothing now and is not named (switching back on restores nothing)
      if (pid === id || p.uses_library === false) continue;
      const named = people.find((x) => Number(x.user_id) === pid);
      if (named) {
        if (RANK[named.role] < RANK[d.role]) named.role = d.role;
      } else {
        people.push({ user_id: pid, role: d.role, full_name: p.full_name || '', uses_library: true });
        kept += 1;
      }
    }
  }
  return { grants: { people, departments }, converted, kept };
}

/**
 * "Add back": the person named again, with the part they had (Can view when
 * it is not known), or their higher part when they are still named.
 */
export function addBackPlan(grants, { userId, fullName = '', role = 'VIEW' }) {
  const id = Number(userId);
  const part = RANK[role] ? role : 'VIEW';
  const people = (grants?.people || []).map((p) => ({ ...p }));
  const named = people.find((p) => Number(p.user_id) === id);
  if (named) {
    if (RANK[named.role] < RANK[part]) named.role = part;
  } else {
    people.push({ user_id: id, role: part, full_name: fullName, uses_library: true });
  }
  return { people, departments: (grants?.departments || []).map((d) => ({ ...d })) };
}

// ---------------------------------------------------------------- Needs a look

/** The words on each Needs a look button. */
export const FLAG_ACTION_WORDS = Object.freeze({ REMOVE_FROM_SPACE: 'Remove from this space', KEEP: 'Keep', ADD_BACK: 'Add back' });

/**
 * The buttons a flag offers beside Resolved. Add back needs the person to be
 * switched on, and to have lost a space grant (a folder's list comes with 1b).
 * flagButtons({ actions: ['ADD_BACK'], subject: { id: 7, active: false } }) → []
 */
export function flagButtons(flag) {
  return (flag?.actions || []).filter((a) => {
    if (!FLAG_ACTION_WORDS[a]) return false;
    // someone switched off is switched on from the Team page first; a folder's own list comes with 1b
    if (a === 'ADD_BACK') return Boolean(flag.subject?.id) && flag.subject.active !== false && flag.facts?.role !== 'FOLDER';
    if (a === 'REMOVE_FROM_SPACE') return Boolean(flag.subject?.id);
    return true;
  });
}

// ---------------------------------------------------------------- the set-up

/**
 * The set-up checklist: the starters not made yet, every one ticked, under
 * its own name. `left` is GET /access's starters_left ([{ key, name }]); with
 * none given, all 13.
 */
export function starterChecklist(left) {
  const keys = Array.isArray(left) ? new Set(left.map((s) => s.key)) : null;
  return STARTER_SPACES.filter((s) => !keys || keys.has(s.key)).map((s) => ({ key: s.key, name: s.name, ticked: true, starter: s }));
}

/**
 * The body for POST /spaces/starter: the ticked ones, with a name only where
 * it was changed.
 * starterPayload([{ key: 'marketing', name: 'Marketing', ticked: true }, { key: 'brand_kit', name: 'Brand', ticked: true }])
 * → { spaces: [{ key: 'marketing' }, { key: 'brand_kit', name: 'Brand' }] }
 */
export function starterPayload(list) {
  const spaces = [];
  for (const row of list || []) {
    if (!row.ticked) continue;
    const name = String(row.name || '').replace(/\s+/g, ' ').trim();
    const original = row.starter?.name ?? STARTER_SPACES.find((s) => s.key === row.key)?.name;
    spaces.push(name && name !== original ? { key: row.key, name: name.slice(0, 80) } : { key: row.key });
  }
  return { spaces };
}

/** The set-up screen's own words (plan, "Set up the library" and "Kept out on purpose"). */
/**
 * What "Create these spaces" made, from its answer, which lists only the
 * spaces made now (a starter made already, by another super admin say, is
 * skipped without a word).
 * starterMadeWords({ spaces: [] }) → 'These spaces were already made'
 */
export function starterMadeWords(result) {
  const n = Array.isArray(result?.spaces) ? result.spaces.length : 0;
  if (!n) return 'These spaces were already made';
  return n === 1 ? 'Made 1 space' : `Made ${n} spaces`;
}

export const SETUP_PEOPLE_NOTE = "Limited spaces start with only you and the other super admins. Add people from each space's Manage.";
export const SETUP_KEPT_OUT = 'Personnel files (identity papers, offer and salary letters) and payroll are kept out on purpose. They hold personal data and already have their own permissions; a library space would be a second way in.';

// ---------------------------------------------------------------- a space's history

const FIELD_WORDS = {
  name: 'the name', description: 'the description', icon: 'the icon', color: 'the colour', position: 'the order',
  source_url: 'the Drive folder', audience: 'who can see it', everyone_can_add: 'Everyone can add', expected_sharing: 'the expected sharing',
};
const AUDIENCE_WORDS = { EVERYONE: 'Everyone', LIMITED: 'Limited' };
const EXPECTED_WORDS = { RESTRICTED: 'Restricted', DOMAIN: 'Within the company', ANYONE_WITH_LINK: 'Anyone with the link' };

const gainedLost = (d) => {
  const parts = [];
  if (Number(d?.gained) > 0) parts.push(`${morePeople(d.gained)} can see it`);
  if (Number(d?.lost) > 0) parts.push(`${peopleCount(d.lost)} can no longer see it`);
  return parts.length ? ` (${parts.join('; ')})` : '';
};

/**
 * One line of a space's history (GET /spaces/:id/activity), in words. Places
 * come named by the server only when the reader can see them ("a place you
 * can't see" otherwise); people are looked up with `nameOf(userId)`.
 */
export function spaceEntryWords(entry, { nameOf = () => null } = {}) {
  if (!entry) return '';
  if (typeof entry.text === 'string' && entry.text) return entry.text;
  const d = entry.detail || {};
  // the server names the people an entry is about (switched-off people too); the team list is the fallback
  const person = (id) => entry.people?.[id] || nameOf(id) || 'Someone';
  const roleOf = (r) => (ROLE_WORDS[r] || '').toLowerCase();
  const folder = entry.folder?.name || 'a folder';
  const item = entry.item?.title || 'a document';
  switch (entry.action) {
    case 'SPACE_CREATED':
      return `Made this space${d.from_starter ? ' from the starter list' : ''}${Number(d.folders) > 0 ? ` with ${d.folders} ${Number(d.folders) === 1 ? 'folder' : 'folders'}` : ''}`;
    case 'SPACE_CHANGED': {
      const fields = (d.fields || []).map((f) => FIELD_WORDS[f] || f.replace(/_/g, ' '));
      const changes = [];
      if (d.audience) changes.push(`who can see it from ${AUDIENCE_WORDS[d.audience.from] || d.audience.from} to ${AUDIENCE_WORDS[d.audience.to] || d.audience.to}`);
      if (d.expected_sharing) changes.push(`the expected sharing from ${EXPECTED_WORDS[d.expected_sharing.from] || d.expected_sharing.from} to ${EXPECTED_WORDS[d.expected_sharing.to] || d.expected_sharing.to}`);
      if (d.everyone_can_add) changes.push(`Everyone can add ${d.everyone_can_add.to ? 'on' : 'off'}`);
      const rest = fields.filter((f) => !['who can see it', 'the expected sharing', 'Everyone can add'].includes(f));
      const all = [...changes, ...(rest.length ? [andJoin(rest)] : [])];
      return `Changed ${all.length ? all.join('; ') : 'the space'}${gainedLost(d)}`;
    }
    case 'PEOPLE_CHANGED': {
      const parts = [];
      if (d.added?.length) parts.push(`added ${andJoin(d.added.map((g) => `${person(g.user_id)} (${roleOf(g.role)})`))}`);
      if (d.changed?.length) parts.push(`changed ${andJoin(d.changed.map((g) => `${person(g.user_id)} to ${roleOf(g.to)}`))}`);
      if (d.removed?.length) parts.push(`removed ${andJoin(d.removed.map((g) => person(g.user_id)))}`);
      if (d.departments_added?.length) parts.push(`added ${andJoin(d.departments_added.map((g) => `the ${g.department_name || 'a'} department (${roleOf(g.role)})`))}`);
      if (d.departments_changed?.length) parts.push(`changed ${andJoin(d.departments_changed.map((g) => `the ${g.department_name || 'a'} department to ${roleOf(g.to)}`))}`);
      if (d.departments_removed?.length) parts.push(`removed ${andJoin(d.departments_removed.map((g) => `the ${g.department_name || 'a'} department`))}`);
      const text = parts.length ? parts.join('; ') : 'changed who can see it';
      return `${text.charAt(0).toUpperCase()}${text.slice(1)}${gainedLost(d)}`;
    }
    case 'DEPARTMENTS_CONVERTED':
      return `Named the people in ${andJoin((d.departments || []).map((x) => x.department_name).filter(Boolean)) || 'its departments'} instead of the department`;
    case 'SPACE_ARCHIVED': return 'Archived the space';
    case 'SPACE_RESTORED': return `Restored the space${gainedLost(d)}`;
    case 'FOLDER_CREATED': return `Made the folder ${folder}`;
    case 'FOLDER_CHANGED': return `Renamed or described the folder ${folder}`;
    case 'FOLDER_MOVED': return `Moved the folder ${folder} to ${d.to_parent?.name || 'the top of the space'}${gainedLost(d)}`;
    case 'FOLDER_ARCHIVED': return `Archived the folder ${folder}${Number(d.documents_inside) > 0 ? ` with ${d.documents_inside} ${Number(d.documents_inside) === 1 ? 'document' : 'documents'} inside` : ''}`;
    case 'FOLDER_RESTORED': return `Restored the folder ${folder}${gainedLost(d)}`;
    case 'FLAG_RESOLVED': return `Marked a Needs a look item as resolved${d.note ? `: ${d.note}` : ''}`;
    case 'ACCESS_GAINED_BY_DEPARTMENT': return d.uses_library === false
      ? `${person(d.subject_user_id)} will see this space through ${d.to_department?.name || 'their department'} once they can use the Library again`
      : `${person(d.subject_user_id)} can now see this space through ${d.to_department?.name || 'their department'}`;
    case 'ACCESS_LOST_BY_DEPARTMENT': return `${person(d.subject_user_id)} can no longer see this space after leaving ${d.from_department?.name || 'their department'}`;
    case 'ACCESS_GAINED_FROM_TEAM_PAGE': return `${person(d.subject_user_id)} can now see this space after a change on the Team page`;
    case 'ACCESS_LOST_FROM_TEAM_PAGE': return `${person(d.subject_user_id)} can no longer see this space after a change on the Team page`;
    case 'GRANT_ENDED': return d.end_reason === 'SWITCHED_OFF'
      ? `${person(d.subject_user_id)} was switched off; their access was ended`
      : `${person(d.subject_user_id)}'s access was ended`;
    case 'MEMBER_ACCOUNT_RESET': return d.what === 'EMAIL'
      ? `${person(d.subject_user_id)}'s sign-in email was changed`
      : `${person(d.subject_user_id)}'s password was reset`;
    case 'ITEM_ADDED': return `Added ${item}`;
    case 'ITEM_EDITED': return `Edited ${item}`;
    case 'ITEM_MOVED': return `Moved ${item}${d.widened ? ', which let more people see it' : ''}`;
    case 'ITEM_ARCHIVED': return `Archived ${item}`;
    case 'ITEM_RESTORED': return `Restored ${item}`;
    case 'VERSION_ADDED': return `Added a new version of ${item}`;
    case 'LINK_FIXED': return `Fixed the link of ${item}`;
    case 'VERSION_EDITED': return `Changed a version's label or note on ${item}`;
    case 'VERSION_WITHDRAWN': return `Withdrew a version of ${item}`;
    case 'VERSION_RESTORED': return `Restored a version of ${item}`;
    case 'SHARING_RECORDED': return `Recorded how ${item} is shared at Google or Canva`;
    default: {
      const a = String(entry.action || 'Changed').toLowerCase().replace(/_/g, ' ');
      return a.charAt(0).toUpperCase() + a.slice(1);
    }
  }
}

/** The rows of any history answer: { entries } (the server's), or the older shapes. */
export function historyRows(data) {
  if (Array.isArray(data)) return data;
  return data?.entries || data?.activity || data?.events || data?.items || [];
}
