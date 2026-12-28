/**
 * "Needs a look": what a space's managers (and super admins) should look at.
 * Raised by TaskFlow itself: access that changed from outside the Library
 * (department moves, switch-offs, password and email resets) and the same
 * file saved in a wider place; and (1b) people's reports ("Doesn't open",
 * "Asks for access", "Out of date", "Wrong place"), one open report per
 * person and document, cleared when an editor fixes the link or adds a
 * version, or when a manager presses Resolved.
 *
 * For flags TaskFlow raises, `note` holds a small JSON of ids and department
 * names (never a place's name and never an address); the words are made when
 * the flag is read. An item that names another document shows only to readers
 * who can see that document now, and always to super admins.
 */
import { pool } from '../../db/pool.js';
import { orgCalendar } from '../availability.js';
import { canManageSpace, canSeePlace, folderChain, HIDDEN_PLACE } from './access.js';
import { assertNoAddress, logActivity } from './activity.js';
import { dateFormat } from '../../../../shared/dateFormat.js';

const runner = (c) => c || pool;

export const FLAG_KINDS = Object.freeze([
  'ACCESS_GAINED_BY_DEPARTMENT', 'ACCESS_LOST_BY_DEPARTMENT', 'MEMBER_SWITCHED_OFF', 'MEMBER_ACCOUNT_RESET', 'SAME_FILE_WIDER', 'REPORTED',
]);

/**
 * Raise one flag, in the caller's transaction.
 * raiseFlag(c, { space_id, kind: 'MEMBER_SWITCHED_OFF', subject_user_id, raised_by, facts: { role: 'VIEW' } })
 */
export async function raiseFlag(c, {
  space_id: spaceId, folder_id: folderId = null, item_id: itemId = null, other_item_id: otherItemId = null,
  kind, subject_user_id: subjectUserId = null, raised_by: raisedBy = null, reason = null, facts = null, note = null,
}) {
  if (!FLAG_KINDS.includes(kind)) throw new Error(`unknown library flag kind ${kind}`);
  const stored = facts ? JSON.stringify(facts) : note;
  assertNoAddress(stored, 'flag');
  const { rows } = await runner(c).query(
    `INSERT INTO library_flags (space_id, folder_id, item_id, other_item_id, kind, subject_user_id, reason, note, raised_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [spaceId, folderId, itemId, otherItemId, kind, subjectUserId, reason, stored, raisedBy],
  );
  return rows[0].id;
}

/** A report's choices, as Report a problem offers them. */
export const REPORT_REASONS = Object.freeze(['DOESNT_OPEN', 'ASKS_FOR_ACCESS', 'OUT_OF_DATE', 'WRONG_PLACE']);
export const REPORT_WORDS = Object.freeze({
  DOESNT_OPEN: "Doesn't open",
  ASKS_FOR_ACCESS: 'Asks for access',
  OUT_OF_DATE: 'Out of date',
  WRONG_PLACE: 'Wrong place',
});
/** How a flag was cleared: Resolved by a manager, or (reports) by fixing the link or adding a version. */
export const CLEARED_BY = Object.freeze(['RESOLVED', 'LINK_FIXED', 'NEW_VERSION']);

/**
 * A report from someone who can see the document (the route checks that),
 * in the caller's transaction. One open report per person and document: a
 * repeat updates its choice, note and date. The note is kept in the flag
 * only, never in the history. → { id, updated, item: { id, space_id, folder_id } }
 */
export async function reportProblem(c, { item, userId, reason, note = null }) {
  if (!REPORT_REASONS.includes(reason)) throw new Error(`unknown library report reason ${reason}`);
  // one at a time per document, so two quick reports from one person stay one;
  // the row read here is where the document sits now
  const { rows: [row] } = await c.query('SELECT id, space_id, folder_id FROM library_items WHERE id = $1 FOR UPDATE', [item.id]);
  const facts = JSON.stringify(note ? { note } : {});
  assertNoAddress(facts, 'report');
  const { rows: [open] } = await c.query(
    `SELECT id FROM library_flags WHERE kind = 'REPORTED' AND item_id = $1 AND raised_by = $2 AND resolved_at IS NULL
      ORDER BY id DESC LIMIT 1 FOR UPDATE`,
    [row.id, userId],
  );
  if (open) {
    await c.query('UPDATE library_flags SET reason = $2, note = $3, raised_at = now(), space_id = $4 WHERE id = $1', [open.id, reason, facts, row.space_id]);
    return { id: open.id, updated: true, item: row };
  }
  const id = await raiseFlag(c, { space_id: row.space_id, item_id: row.id, kind: 'REPORTED', raised_by: userId, reason, facts: note ? { note } : {} });
  return { id, updated: false, item: row };
}

/**
 * Clears every open report on a document, in the caller's transaction, when
 * an editor fixes its link (LINK_FIXED) or adds a version (NEW_VERSION).
 * Recorded on the flag (resolved_at, resolved_by, how) and in the history
 * (FLAG_CLEARED, ids only). → the flags cleared [{ id, space_id }]
 */
export async function clearReports(c, { itemId, how, actorId }) {
  if (!['LINK_FIXED', 'NEW_VERSION'].includes(how)) throw new Error(`unknown way to clear a report ${how}`);
  const { rows } = await c.query(
    `UPDATE library_flags SET resolved_at = now(), resolved_by = $2, resolution = $3
      WHERE kind = 'REPORTED' AND item_id = $1 AND resolved_at IS NULL
      RETURNING id, space_id, folder_id, item_id, reason`,
    [itemId, actorId ?? null, JSON.stringify({ cleared: how })],
  );
  for (const f of rows) {
    await logActivity(c, {
      space_id: f.space_id, item_id: f.item_id, actor_id: actorId ?? null, action: 'FLAG_CLEARED',
      detail: { flag_id: f.id, kind: 'REPORTED', reason: f.reason, how },
    });
  }
  return rows;
}

/** How a resolved flag was cleared, and the manager's note: { cleared, note }. */
function resolutionOf(r) {
  if (!r.resolved_at) return { cleared: null, note: null };
  const text = r.resolution;
  if (typeof text === 'string' && text.startsWith('{"cleared":')) {
    try {
      const parsed = JSON.parse(text);
      if (CLEARED_BY.includes(parsed?.cleared) && parsed.cleared !== 'RESOLVED') return { cleared: parsed.cleared, note: null };
    } catch { /* a manager's own note that happens to look like this */ }
  }
  return { cleared: 'RESOLVED', note: text ?? null };
}

const factsOf = (note) => {
  if (!note || note[0] !== '{') return {};
  try { return JSON.parse(note); } catch { return {}; }
};

const dayWords = (value, timeZone) => dateFormat('en-GB', { timeZone, day: 'numeric', month: 'short' }).format(new Date(value));

function placeWords(scope, item) {
  if (!item) return HIDDEN_PLACE;
  const space = scope.spaceRows.get(item.space_id)?.name;
  const path = folderChain(scope, item.folder_id).map((f) => f.name);
  return [space, ...path].filter(Boolean).join(' › ');
}

/** The plain words for one flag, as Needs a look shows it. */
export function flagWords(flag, { scope, timeZone, otherItem } = {}) {
  const who = flag.subject_name || 'Someone';
  const by = flag.raised_by_name;
  const on = dayWords(flag.raised_at, timeZone);
  const f = factsOf(flag.note);
  const to = f.to_department?.name;
  const from = f.from_department?.name;
  switch (flag.kind) {
    case 'ACCESS_GAINED_BY_DEPARTMENT': {
      // gained while library.view was taken away: it shows once that is given back
      const sees = f.uses_library === false ? 'will see this space once they can use the Library again' : null;
      const through = f.via === 'NAMED' ? '' : ` through ${to || 'their department'}`;
      if (f.cause === 'PERMISSIONS') return `${who} can use the Library again from ${on}${by ? ` (changed by ${by})` : ''} and can see this space${through}`;
      if (f.cause === 'SWITCHED_ON') return `${who} was switched on again on ${on}${by ? ` (by ${by})` : ''} and ${sees || `can see this space${through}`}`;
      if (f.cause === 'NEW_PERSON') return `${who} was added to the team in ${to || 'a department'} on ${on}${by ? ` (by ${by})` : ''} and ${sees || 'can see this space'}`;
      return `${who} moved to ${to || 'another department'} on ${on}${by ? ` (moved by ${by})` : ''} and ${sees || 'can now see this space'}`;
    }
    case 'ACCESS_LOST_BY_DEPARTMENT':
      return `${who} moved out of ${from || 'their department'} on ${on}${by ? ` (moved by ${by})` : ''} and can no longer see this space`;
    case 'MEMBER_SWITCHED_OFF':
      return `${who} was switched off on ${on}${by ? ` (by ${by})` : ''}; their access here was ended`;
    case 'MEMBER_ACCOUNT_RESET': {
      // reset while library.view was taken away: they see this space again once it is given back
      const sees = f.uses_library === false ? `${who} will see this space once they can use the Library again` : `${who} can see this space`;
      return f.what === 'EMAIL'
        ? `${who}'s sign-in email was changed by ${by || 'someone'} on ${on}. ${sees}`
        : `${who}'s password was reset by ${by || 'someone'} on ${on}. ${sees}`;
    }
    case 'SAME_FILE_WIDER':
      return `This file is also saved in ${placeWords(scope, otherItem)}, where more people can see it`;
    case 'REPORTED':
      return `${by || 'Someone'} reported "${REPORT_WORDS[flag.reason] || 'A problem'}" on ${on}`;
    default:
      return 'Someone reported a problem';
  }
}

/** What each flag offers: the buttons the screen shows, beside Resolved. */
const ACTIONS = {
  ACCESS_GAINED_BY_DEPARTMENT: ['REMOVE_FROM_SPACE', 'KEEP'],
  ACCESS_LOST_BY_DEPARTMENT: ['ADD_BACK'],
  MEMBER_SWITCHED_OFF: ['ADD_BACK'],
  MEMBER_ACCOUNT_RESET: [],
  SAME_FILE_WIDER: [],
  // a report clears itself when the link is fixed or a version added; Resolved clears it too
  REPORTED: ['FIX_LINK', 'NEW_VERSION'],
};
const TONES = { ACCESS_GAINED_BY_DEPARTMENT: 'amber', MEMBER_ACCOUNT_RESET: 'amber', SAME_FILE_WIDER: 'amber', REPORTED: 'amber' };

/**
 * The flags in one space that `scope`'s person may see (they must manage the
 * space): open ones unless `resolved` is asked for. An item naming a document
 * the reader cannot see now is left out.
 */
export async function listFlags(scope, spaceId, { resolved = false, flagId = null, client } = {}) {
  if (!canManageSpace(scope, spaceId)) return [];
  const db = runner(client);
  const which = flagId ? 'fl.id = $2' : resolved ? 'fl.resolved_at IS NOT NULL' : 'fl.resolved_at IS NULL';
  const { rows } = await db.query(
    `SELECT fl.*, su.full_name AS subject_name, su.avatar_color AS subject_color, su.is_active AS subject_active,
            rb.full_name AS raised_by_name, rv.full_name AS resolved_by_name
       FROM library_flags fl
       LEFT JOIN users su ON su.id = fl.subject_user_id
       LEFT JOIN users rb ON rb.id = fl.raised_by
       LEFT JOIN users rv ON rv.id = fl.resolved_by
      WHERE fl.space_id = $1 AND ${which}
      ORDER BY fl.raised_at DESC, fl.id DESC LIMIT 200`,
    flagId ? [spaceId, flagId] : [spaceId],
  );
  const itemIds = [...new Set(rows.flatMap((r) => [r.item_id, r.other_item_id]).filter(Boolean))];
  const items = new Map();
  if (itemIds.length) {
    const { rows: found } = await db.query('SELECT id, title, space_id, folder_id FROM library_items WHERE id = ANY($1::int[])', [itemIds]);
    for (const i of found) items.set(i.id, i);
  }
  const visible = (id) => {
    const i = items.get(id);
    return Boolean(i) && canSeePlace(scope, i.space_id, i.folder_id);
  };
  const { timezone } = await orgCalendar();
  const out = [];
  for (const r of rows) {
    if (r.item_id && !visible(r.item_id)) continue;
    if (r.other_item_id && !visible(r.other_item_id)) continue;
    if (r.folder_id && !canSeePlace(scope, r.space_id, r.folder_id)) continue;
    out.push(flagRow(r, { scope, timeZone: timezone, items }));
  }
  return out;
}

export function flagRow(r, { scope, timeZone, items = new Map() }) {
  const f = factsOf(r.note);
  const other = r.other_item_id ? items.get(r.other_item_id) : null;
  const done = resolutionOf(r);
  return {
    id: r.id,
    kind: r.kind,
    text: flagWords(r, { scope, timeZone, otherItem: other }),
    tone: TONES[r.kind] || 'grey',
    actions: ACTIONS[r.kind] || [],
    raised_at: r.raised_at,
    raised_by: r.raised_by ? { id: r.raised_by, full_name: r.raised_by_name } : null,
    subject: r.subject_user_id ? { id: r.subject_user_id, full_name: r.subject_name, avatar_color: r.subject_color, active: r.subject_active } : null,
    folder: r.folder_id ? { id: r.folder_id, name: scope.folders.get(r.folder_id)?.name ?? HIDDEN_PLACE } : null,
    item: r.item_id && items.get(r.item_id) ? { id: r.item_id, title: items.get(r.item_id).title } : null,
    other_item: other ? { id: other.id, title: other.title, space_id: other.space_id, folder_id: other.folder_id } : null,
    facts: {
      role: f.role ?? null,
      what: f.what ?? null,
      cause: f.cause ?? null,
      from_department: f.from_department ?? null,
      to_department: f.to_department ?? null,
      via: f.via ?? null,
      uses_library: f.uses_library ?? null,
    },
    // a report from someone who can see the document: their choice and their note
    report: r.kind === 'REPORTED' ? { reason: r.reason, label: REPORT_WORDS[r.reason] || null, note: typeof f.note === 'string' ? f.note : null } : null,
    resolved_at: r.resolved_at,
    resolved_by: r.resolved_by ? { id: r.resolved_by, full_name: r.resolved_by_name } : null,
    // the manager's note when Resolved; null when a report cleared itself
    resolution: done.note,
    cleared: done.cleared,
  };
}

/**
 * One flag as `scope`'s person may see it, or null: they must manage its
 * space, and what it names must be visible to them now.
 */
export async function visibleFlag(scope, flagId, client) {
  const { rows: [flag] } = await runner(client).query('SELECT id, space_id FROM library_flags WHERE id = $1', [flagId]);
  if (!flag) return null;
  const [row] = await listFlags(scope, flag.space_id, { flagId: flag.id, client });
  return row || null;
}

/** How many open flags the person would see in a space (null when they do not manage it). */
export async function openFlagCount(scope, spaceId, client) {
  if (!canManageSpace(scope, spaceId)) return null;
  return (await listFlags(scope, spaceId, { client })).length;
}
