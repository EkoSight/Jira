/**
 * Company library, phase 3 (client side): the library where the work is.
 * Pure functions only (no server calls), so node --test can check them:
 * grouping the Dates view, what Make a task, Add to my to-dos and Remind me
 * start with, the key date form's checks, the Send to a colleague picker,
 * the Check-ups words, and what drag to move carries.
 *
 * The words for a date and the general task title come from
 * shared/libraryWork.js, which the server's reminders also read, so the
 * Dates view, the bell and Chat say the same thing.
 */
import {
  DEFAULT_REMIND_DAYS, KEY_DATE_KINDS, KEY_DATE_LABELS, KEY_NOTE_MAX, LINK_RECORD_TYPES, RECORD_WORDS, REMIND_DAYS_MAX,
  addDaysTo, datePhrase, dayWords, daysUntil, dueWords, hasKeyDates, isoDay, whenWords, workTitle,
} from '../../../shared/libraryWork.js';

export {
  DEFAULT_REMIND_DAYS, KEY_DATE_KINDS, KEY_DATE_LABELS, KEY_NOTE_MAX, LINK_RECORD_TYPES, RECORD_WORDS, REMIND_DAYS_MAX,
  addDaysTo, datePhrase, dayWords, daysUntil, dueWords, hasKeyDates, isoDay, whenWords, workTitle,
};

// ---------------------------------------------------------------- the Dates view

/** The Dates view's ranges, in days ahead. */
export const DATES_WITHIN_CHOICES = Object.freeze([30, 90, 180, 365]);

const GROUPS = [
  { key: 'overdue', label: 'Passed, not marked done', test: (n) => n < 0 },
  { key: 'week', label: 'This week', test: (n) => n >= 0 && n <= 7 },
  { key: 'month', label: 'In the next 30 days', test: (n) => n > 7 && n <= 30 },
  { key: 'later', label: 'Later', test: (n) => n > 30 },
];

/**
 * The Dates view's rows in groups, nearest first; empty groups left out.
 * groupDates([{ in_days: -2 }, { in_days: 3 }, { in_days: 45 }])
 *   → [{ key: 'overdue', label: 'Passed, not marked done', rows: [1] }, { key: 'week', … }, { key: 'later', … }]
 */
export function groupDates(rows = []) {
  const out = GROUPS.map((g) => ({ key: g.key, label: g.label, rows: [] }));
  for (const r of rows) {
    const n = Number(r?.in_days);
    if (!Number.isFinite(n)) continue;
    const at = GROUPS.findIndex((g) => g.test(n));
    if (at >= 0) out[at].rows.push(r);
  }
  return out.filter((g) => g.rows.length);
}

/**
 * The line a Dates row shows under the document: "Ends on 31 Mar 2027 · in 30 days",
 * "Reply due 2 Jan 2027 · 3 days ago".
 */
export function dateLine(row) {
  if (!row) return '';
  const when = whenWords(row.in_days);
  return `${row.label} ${dayWords(row.date)}${when ? ` · ${when}` : ''}`;
}

/** The badge tone for a date: passed critical, within 7 days warning, else neutral. */
export const dateTone = (inDays) => (inDays < 0 ? 'critical' : inDays <= 7 ? 'warning' : 'neutral');

/** The documents' own address in TaskFlow (never the Google or Canva link). */
export const documentPath = (itemId) => `/library/d/${itemId}`;

/**
 * What Make a task starts with: the general title in a limited place (the
 * server's work_title), the date as the due date at 18:00 (never in the past),
 * and a description that points to the document in TaskFlow without naming it.
 * taskDefaults({ work_title: 'Renewal due: see Library', date: '2027-03-31', item: { id: 12 } }, '2027-03-01')
 *   → { title: 'Renewal due: see Library', due_date: '2027-03-31T18:00', description: 'From the Library: /library/d/12 …' }
 */
export function taskDefaults(row, today) {
  const date = isoDay(row?.date);
  const day = date && today && date < today ? today : date;
  return {
    title: row?.work_title || 'Date due: see Library',
    ...(day ? { due_date: `${day}T18:00` } : {}),
    description: `From the Library: ${documentPath(row?.item?.id)} (it opens only for people who can see the document).`,
  };
}

/**
 * The day a to-do or a reminder is for: the reminder's own day before the
 * date (a key date's chosen days, else 7), never before today.
 * workDay({ date: '2027-03-31', key_date: { remind_days: 14 } }, '2027-03-01') → '2027-03-17'
 */
export function workDay(row, today) {
  const date = isoDay(row?.date);
  if (!date) return today || null;
  const before = Number.isInteger(row?.key_date?.remind_days) ? row.key_date.remind_days : 7;
  const day = addDaysTo(date, -before);
  return today && day < today ? today : day;
}

/**
 * What Add to my to-dos sends (POST /todos): the general title, planned on
 * the work day, with the document's TaskFlow address in the note. It is not
 * read for references.
 */
export function todoInput(row, today) {
  return {
    title: row?.work_title || 'Date due: see Library',
    planned_on: workDay(row, today),
    note: `From the Library: ${documentPath(row?.item?.id)}`,
    read_ref: false,
  };
}

/** Remind me's first time: 09:00 on the work day, as a datetime-local value. */
export const remindStart = (row, today) => `${workDay(row, today)}T09:00`;

// ---------------------------------------------------------------- key dates

/** The key date form, blank. */
export const blankKeyDate = () => ({ kind: 'REPLY_DUE', due_on: '', remind_days: String(DEFAULT_REMIND_DAYS), note: '' });

/** A key date back into the form. */
export const keyDateForm = (k) => ({ kind: k.kind, due_on: isoDay(k.due_on) || '', remind_days: String(k.remind_days ?? DEFAULT_REMIND_DAYS), note: k.note || '' });

/**
 * The first problem with a key date form, in the server's words, or null.
 * keyDateProblem({ kind: 'REPLY_DUE', due_on: '', remind_days: '14' }) → 'Choose the date'
 */
export function keyDateProblem(form = {}) {
  if (!KEY_DATE_KINDS.includes(form.kind)) return 'Choose what the date is';
  if (!form.due_on) return 'Choose the date';
  if (!isoDay(form.due_on)) return 'That date does not exist';
  const days = String(form.remind_days ?? '').trim();
  if (!/^\d+$/.test(days) || Number(days) > REMIND_DAYS_MAX) return `Remind 0 to ${REMIND_DAYS_MAX} days before`;
  const note = String(form.note || '').trim();
  if (note.length > KEY_NOTE_MAX) return `Keep the note to ${KEY_NOTE_MAX} characters`;
  if (note.includes('://')) return 'Leave web addresses out of the note';
  return null;
}

/** The form as the server takes it. */
export const keyDateBody = (form) => ({
  kind: form.kind, due_on: form.due_on, remind_days: Number(form.remind_days), note: String(form.note || '').trim() || null,
});

/** "Reminder 14 days before" / "Reminder on the day". */
export const remindWords = (days) => (Number(days) === 0 ? 'Reminder on the day' : `Reminder ${days} ${Number(days) === 1 ? 'day' : 'days'} before`);

// ---------------------------------------------------------------- Where it's used

/** "Task", "Organization"… for a record type. */
export const recordWord = (type) => RECORD_WORDS[type] || 'Record';

/**
 * The picker's results grouped by kind, in the order of LINK_RECORD_TYPES,
 * leaving out what is already linked.
 */
export function groupRecords(results = [], linked = []) {
  const taken = new Set(linked.map((l) => `${l.entity_type}:${l.entity_id}`));
  const groups = new Map();
  for (const r of results) {
    if (!LINK_RECORD_TYPES.includes(r.type) || taken.has(`${r.type}:${r.id}`)) continue;
    if (!groups.has(r.type)) groups.set(r.type, []);
    if (!groups.get(r.type).some((x) => x.id === r.id)) groups.get(r.type).push(r);
  }
  return LINK_RECORD_TYPES.filter((t) => groups.has(t)).map((t) => ({ type: t, label: recordWord(t), rows: groups.get(t) }));
}

// ---------------------------------------------------------------- Send to a colleague

export const SEND_MAX = 20;
export const SEND_NOTE_MAX = 300;

/** Toggles a person in the chosen list (never past SEND_MAX). */
export function togglePick(chosen = [], id) {
  if (chosen.includes(id)) return chosen.filter((x) => x !== id);
  return chosen.length >= SEND_MAX ? chosen : [...chosen, id];
}

/** The first problem with a send, or null. */
export function sendProblem(chosen = [], note = '') {
  if (!chosen.length) return 'Choose at least one colleague';
  if (chosen.length > SEND_MAX) return `Send to up to ${SEND_MAX} people at a time`;
  const n = String(note || '').trim();
  if (n.length > SEND_NOTE_MAX) return `Keep the note to ${SEND_NOTE_MAX} characters`;
  if (n.includes('://')) return 'Leave web addresses out of the note';
  return null;
}

/** The send button's words: "Send", "Send to 3 people". */
export const sendLabel = (n) => (n > 1 ? `Send to ${n} people` : 'Send');

// ---------------------------------------------------------------- Check-ups

const CODE_WORDS = {
  WIDER_AT_GOOGLE: ['shared more widely at Google than expected', 'shared more widely at Google than expected'],
  PAST_END_DATE: ['past its end date', 'past their end date'],
  OWNER_SWITCHED_OFF: ['with a switched-off owner', 'with switched-off owners'],
  OWNER_CANNOT_SEE: ['whose owner cannot see it', 'whose owners cannot see them'],
  DEPARTMENT_SWITCHED_OFF: ['in a switched-off department\'s place', 'in switched-off departments\' places'],
  OLD_DRAFT: ['left as a draft for a long time', 'left as drafts for a long time'],
};

/**
 * One space's check-up as short phrases, the most pressing first:
 * checkupLines({ flags: 2, by_code: { PAST_END_DATE: 1 }, dates_soon: 3, no_link: 0 })
 *   → ['2 reports or alerts to look at', '1 document past its end date', '3 dates in the next 30 days']
 */
export function checkupLines(s = {}) {
  const out = [];
  const n = (x) => Number(x) || 0;
  if (n(s.flags)) out.push(`${n(s.flags)} ${n(s.flags) === 1 ? 'report or alert' : 'reports or alerts'} to look at`);
  for (const code of Object.keys(CODE_WORDS)) {
    const c = n(s.by_code?.[code]);
    if (c) out.push(`${c} ${c === 1 ? 'document' : 'documents'} ${CODE_WORDS[code][c === 1 ? 0 : 1]}`);
  }
  if (n(s.no_link)) out.push(`${n(s.no_link)} ${n(s.no_link) === 1 ? 'document' : 'documents'} with no link left`);
  if (n(s.dates_soon)) out.push(`${n(s.dates_soon)} ${n(s.dates_soon) === 1 ? 'date' : 'dates'} in the next 30 days`);
  return out;
}

/** "All clear" when nothing needs a look in any managed space. */
export const allClear = (totals = {}) => !Number(totals.needs_look) && !Number(totals.dates_soon) && !Number(totals.no_link);

// ---------------------------------------------------------------- drag to move

export const DRAG_TYPE = 'application/x-taskflow-library-items';

/**
 * What a drag carries: the ids of the documents that can move — the dragged
 * one, and with it the others selected, when it is selected.
 * dragIds({ id: 3, can: { move: true } }, [{ id: 3, can: { move: true } }, { id: 4, can: { move: true } }], new Set([3, 4])) → [3, 4]
 */
export function dragIds(item, items = [], selected = new Set()) {
  if (!item?.can?.move) return [];
  if (!selected.has(item.id)) return [item.id];
  return items.filter((i) => selected.has(i.id) && i.can?.move).map((i) => i.id);
}

/** The drag's data, as text. */
export const dragData = (ids) => JSON.stringify({ items: ids });

/** The ids back from a drop, or [] for anything else dropped. */
export function readDrag(text) {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v?.items) ? v.items.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  } catch {
    return [];
  }
}

/**
 * Whether dropping onto a place moves anything: a place other than where
 * every dragged document already sits.
 */
export function dropMoves(items = [], place = {}) {
  const at = (i) => `${i.space?.id ?? i.space_id}:${i.folder?.id ?? i.folder_id ?? ''}`;
  const to = `${place.space_id}:${place.folder_id ?? ''}`;
  return items.length > 0 && items.some((i) => at(i) !== to);
}
