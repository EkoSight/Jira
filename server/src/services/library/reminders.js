/**
 * Reminders for a library document's dates (docs/LIBRARY.md, "Reminders for
 * dates"), as one planner for the reminder engine in
 * services/workspace/reminders.js, built like the application deadlines:
 *
 *   LIBRARY_ENDS_30 / LIBRARY_ENDS_7  Ends on / Valid until, 30 and 7 days before
 *                                     (the 30-day one is left out once fewer than 7 days remain)
 *   LIBRARY_NOTICE                    "Renew or give notice by", 14 days before
 *   LIBRARY_REVIEW                    Review by, 7 days before
 *   LIBRARY_KEY_DATE                  each key date of a patent or trademark, as many days before as
 *                                     chosen for it; a patent's Next fee due 30 days before
 *
 * A date counts only where the kind's form shows it (shared/libraryKinds.js,
 * datesAhead). Draft and Current documents both count; archived documents,
 * and documents in an archived space or folder, do not.
 *
 * Who hears: the document's owner and the people who follow its dates, each
 * only while they can see the document (canSeeRecord 'LIBRARY_ITEM', the
 * Library's one rule). The engine asks again just before it sends, so a
 * person who lost access gets nothing, and a reminder never names a document
 * to someone who cannot open it. While the owner is away, a manager of the
 * space covers (when they can see it).
 *
 * The bell shows the title. Chat and email do not, for a document in a
 * limited place: "A document you look after in Sample Agreements ends in 30
 * days" (`outside` words; shared/libraryWork.js).
 *
 * The rules start in TEST with nobody to receive them (workspace
 * libraryReminderMode): nothing is sent until an administrator switches them on.
 */
import { fieldLabel, datesAhead } from '../../../../shared/libraryKinds.js';
import {
  FEE_DUE_BEFORE, KEY_DATE_LABELS, LIBRARY_RULES, OUTSIDE_HINT, addDaysTo, datePhrase, dayWords, daysUntil, outsideWords,
} from '../../../../shared/libraryWork.js';
import { zonedInstant } from '../sales/core.js';
import { getSettings } from '../settings.js';
import { dateIn } from '../availability.js';
import { canSeeRecord } from '../workspace/access.js';
import { registerPlanner } from '../workspace/reminders.js';
import { documentOutside } from './outside.js';

export const LIBRARY_RULE_KEYS = Object.freeze(Object.keys(LIBRARY_RULES));

const companyTz = (s) => s.organisation?.timezone || 'Asia/Kolkata';
const endOfDay = (date, tz) => zonedInstant(addDaysTo(date, 1), '00:00', tz);

/** The document as the planner needs it, with whether its place is archived. */
async function documentFor(runner, id) {
  const { rows: [item] } = await runner.query(
    `SELECT i.*, s.archived_at AS space_archived_at,
            EXISTS (
              WITH RECURSIVE up AS (
                SELECT f.id, f.parent_id, f.archived_at, 0 AS n FROM library_folders f WHERE f.id = i.folder_id
                UNION ALL
                SELECT f.id, f.parent_id, f.archived_at, up.n + 1 FROM library_folders f JOIN up ON f.id = up.parent_id WHERE up.n < 10
              ) SELECT 1 FROM up WHERE up.archived_at IS NOT NULL
            ) AS folder_archived
       FROM library_items i JOIN library_spaces s ON s.id = i.space_id WHERE i.id = $1`,
    [id],
  );
  return item || null;
}

/** The people who follow a document's dates (active, not ended). */
async function watchersOf(runner, id) {
  const { rows } = await runner.query(
    `SELECT w.user_id FROM library_item_watchers w JOIN users u ON u.id = w.user_id
      WHERE w.item_id = $1 AND w.ended_at IS NULL AND u.is_active ORDER BY w.user_id`,
    [id],
  );
  return rows.map((r) => r.user_id);
}

async function userRow(runner, id) {
  const { rows: [u] } = await runner.query(
    'SELECT id, full_name, role, department_id, is_active, extra_permissions, revoked_permissions FROM users WHERE id = $1', [id],
  );
  return u || null;
}

/**
 * The dates of a document worth a reminder, from `today` on:
 * [{ source, date, label, key_kind?, key_date_id?, note?, before }].
 */
export async function remindableDates(runner, item, today) {
  const out = [];
  for (const d of datesAhead(item, today)) {
    if (d.key === 'next_fee_due') out.push({ source: 'next_fee_due', date: d.date, label: d.label, before: FEE_DUE_BEFORE });
    else out.push({ source: d.key, date: d.date, label: d.label });
  }
  const { rows: keys } = await runner.query(
    `SELECT id, kind, due_on, remind_days, note FROM library_item_dates
      WHERE item_id = $1 AND ended_at IS NULL AND done_at IS NULL AND due_on >= $2::date ORDER BY due_on, id`,
    [item.id, today],
  );
  for (const k of keys) {
    out.push({ source: 'key', date: k.due_on, label: KEY_DATE_LABELS[k.kind] || KEY_DATE_LABELS.OTHER, key_kind: k.kind, key_date_id: k.id, before: k.remind_days });
  }
  return out;
}

/** The wanted reminders for one date: [{ ruleKey, occurrenceKey, date (the day it is sent), until, facts }]. */
export function wantedFor(d, today, tz) {
  const until = endOfDay(d.date, tz);
  const facts = { source: d.source, date: d.date, label: d.label, ...(d.key_kind ? { key_kind: d.key_kind, key_date_id: d.key_date_id } : {}) };
  const left = daysUntil(today, d.date);
  const one = (ruleKey, before, key) => ({ ruleKey, occurrenceKey: key, date: addDaysTo(d.date, -before), until, facts: { ...facts, before } });
  switch (d.source) {
    case 'expires_on': {
      const out = [];
      if (left > LIBRARY_RULES.LIBRARY_ENDS_7.before) out.push(one('LIBRARY_ENDS_30', LIBRARY_RULES.LIBRARY_ENDS_30.before, `ends:${d.date}`));
      out.push(one('LIBRARY_ENDS_7', LIBRARY_RULES.LIBRARY_ENDS_7.before, `ends:${d.date}`));
      return out;
    }
    case 'notice_on': return [one('LIBRARY_NOTICE', LIBRARY_RULES.LIBRARY_NOTICE.before, `notice:${d.date}`)];
    case 'review_on': return [one('LIBRARY_REVIEW', LIBRARY_RULES.LIBRARY_REVIEW.before, `review:${d.date}`)];
    case 'next_fee_due': return [one('LIBRARY_KEY_DATE', d.before, `fee:${d.date}`)];
    case 'key': return [one('LIBRARY_KEY_DATE', d.before, `key${d.key_date_id}:${d.date}:${d.before}`)];
    default: return [];
  }
}

registerPlanner({
  name: 'library',
  entityType: 'LIBRARY_ITEM',
  rules: [...LIBRARY_RULE_KEYS],
  async plan(runner, id, { now = new Date() } = {}) {
    const settings = await getSettings();
    if (settings.library?.enabled === false) return { desired: [], why: 'The Library is switched off' };
    const item = await documentFor(runner, id);
    if (!item) return { desired: [], why: 'The document no longer exists' };
    if (item.archived_at) return { desired: [], why: 'The document was archived' };
    if (item.space_archived_at || item.folder_archived) return { desired: [], why: 'Its place was archived' };
    const tz = companyTz(settings);
    const today = dateIn(tz, now);
    const people = [...new Set([item.owner_user_id, ...(await watchersOf(runner, id))].filter(Boolean))];
    // only people who can see the document now are planned for (asked again before sending)
    const recipients = [];
    for (const pid of people) {
      const u = await userRow(runner, pid);
      if (u && u.is_active && await canSeeRecord(u, 'LIBRARY_ITEM', id, settings)) recipients.push(pid);
    }
    const desired = [];
    for (const d of await remindableDates(runner, item, today)) {
      for (const w of wantedFor(d, today, tz)) {
        for (const recipientId of recipients) {
          desired.push({ ...w, recipientId, facts: { ...w.facts, relation: recipientId === item.owner_user_id ? 'owner' : 'watcher' } });
        }
      }
    }
    return { desired, why: people.length ? 'The date changed or was removed, or it can no longer be seen' : 'Nobody looks after this document' };
  },
  async sweep(runner, { forUser = null } = {}) {
    const settings = await getSettings();
    if (settings.library?.enabled === false) return [];
    const { rows } = await runner.query(
      `SELECT i.id FROM library_items i JOIN library_spaces s ON s.id = i.space_id
        WHERE i.archived_at IS NULL AND s.archived_at IS NULL
          AND (i.expires_on >= CURRENT_DATE - 1 OR i.review_on >= CURRENT_DATE - 1 OR i.details ? 'next_fee_due'
               OR EXISTS (SELECT 1 FROM library_item_dates d WHERE d.item_id = i.id AND d.ended_at IS NULL AND d.done_at IS NULL AND d.due_on >= CURRENT_DATE - 1))
          AND ($1::int IS NULL OR i.owner_user_id = $1
               OR EXISTS (SELECT 1 FROM library_item_watchers w WHERE w.item_id = i.id AND w.user_id = $1 AND w.ended_at IS NULL))`,
      [forUser],
    );
    return rows.map((r) => r.id);
  },
  async words(runner, o, { now, recipient }) {
    const settings = await getSettings();
    const doc = await documentOutside(runner, o.entity_id);
    const f = o.facts || {};
    const today = dateIn(companyTz(settings), now);
    const left = daysUntil(today, f.date);
    const phrase = datePhrase({ source: f.source, key_kind: f.key_kind }, left);
    const label = f.source === 'expires_on' && doc ? fieldLabel(doc.kind, 'expires_on') : f.label;
    let note = null;
    if (f.key_date_id) {
      const { rows: [k] } = await runner.query('SELECT note FROM library_item_dates WHERE id = $1', [f.key_date_id]);
      note = k?.note || null;
    }
    const relation = recipient?.id === o.recipient_id ? f.relation : 'cover';
    const outside = outsideWords({ limited: !doc || doc.limited, title: doc?.title, spaceName: doc?.space_name, relation, phrase });
    const line = `${label}: ${dayWords(f.date)}`;
    return {
      title: `${doc?.title || 'A document'} ${phrase}`,
      body: [line, note].filter(Boolean).join('\n'),
      why: f.relation === 'owner' ? 'You look after this document' : 'You follow this document\'s dates',
      // Chat and email: never the title (nor a key date's note) for a limited place
      outside: outside.keepsTitle ? null : { title: outside.title, body: [line, OUTSIDE_HINT].join('\n') },
    };
  },
});
