/**
 * Company library, phase 3 ("the library where the work is"): the words and
 * lists the server and the screens share for key dates, the Dates view,
 * reminders, tasks and to-dos made from a date, and links to records.
 *
 * Titles and the limited-place test: a document is in a limited place when
 * not everyone who uses the Library can see it (docs/LIBRARY_PLAN.md,
 * "Limited places"). There, anything that leaves the Library for other eyes
 * (a task everyone on it can read, a Chat message, an email) carries a
 * general title instead of the document's: "Renewal due: see Library".
 */
import { dateFormat } from './dateFormat.js';

/** The kinds of key date a patent or trademark can carry, each with its own reminder. */
export const KEY_DATE_KINDS = Object.freeze(['FILING', 'EXAMINATION', 'REPLY_DUE', 'HEARING', 'RENEWAL', 'FEE_DUE', 'OTHER']);
export const KEY_DATE_LABELS = Object.freeze({
  FILING: 'Filing',
  EXAMINATION: 'Examination',
  REPLY_DUE: 'Reply due',
  HEARING: 'Hearing',
  RENEWAL: 'Renewal',
  FEE_DUE: 'Fee due',
  OTHER: 'Other key date',
});
/** The document kinds that keep key dates. */
export const KEY_DATE_DOCUMENT_KINDS = Object.freeze(['PATENT', 'TRADEMARK']);
export const hasKeyDates = (kind) => KEY_DATE_DOCUMENT_KINDS.includes(kind);
/** How many days before a key date its reminder comes: 0 (on the day) to 365, 14 unless chosen. */
export const DEFAULT_REMIND_DAYS = 14;
export const REMIND_DAYS_MAX = 365;
export const KEY_NOTE_MAX = 300;

/**
 * The reminders for a document's dates, and how many days before each date
 * they come. The 30-day reminder for an end date is left out once fewer than
 * 7 days remain: the 7-day one says it then.
 */
export const LIBRARY_RULES = Object.freeze({
  LIBRARY_ENDS_30: { source: 'expires_on', before: 30 },
  LIBRARY_ENDS_7: { source: 'expires_on', before: 7 },
  LIBRARY_NOTICE: { source: 'notice_on', before: 14 },
  LIBRARY_REVIEW: { source: 'review_on', before: 7 },
  LIBRARY_KEY_DATE: { source: 'key', before: null },
});
/** "Next fee due" on a patent is reminded with the key dates, this many days before. */
export const FEE_DUE_BEFORE = 30;

/** The records a document can be linked to ("Where it's used"), and their names. */
export const LINK_RECORD_TYPES = Object.freeze(['ACCOUNT', 'LEAD', 'DEAL', 'APPLICATION', 'PROJECT', 'OBJECTIVE', 'KEY_RESULT', 'TASK', 'MEETING']);
export const RECORD_WORDS = Object.freeze({
  ACCOUNT: 'Organization',
  LEAD: 'Lead',
  DEAL: 'Deal',
  APPLICATION: 'Application',
  PROJECT: 'Project',
  OBJECTIVE: 'Objective',
  KEY_RESULT: 'Key result',
  TASK: 'Task',
  MEETING: 'Meeting',
});
export const isLinkRecordType = (type) => LINK_RECORD_TYPES.includes(type);

const DAY_MS = 86400000;
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A YYYY-MM-DD date, or null. */
export function isoDay(value) {
  const m = ISO.exec(String(value ?? '').slice(0, 10));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === m[0] ? m[0] : null;
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). daysUntil('2027-03-01', '2027-03-31') → 30 */
export function daysUntil(from, to) {
  const a = isoDay(from);
  const b = isoDay(to);
  if (!a || !b) return null;
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** A date moved by whole days. addDaysTo('2027-03-31', -30) → '2027-03-01' */
export function addDaysTo(date, days) {
  const d = isoDay(date);
  if (!d) return null;
  return new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** "today", "tomorrow", "in 30 days", "yesterday", "3 days ago". */
export function whenWords(inDays) {
  const n = Number(inDays);
  if (!Number.isInteger(n)) return '';
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  return n > 1 ? `in ${n} days` : `${-n} days ago`;
}

/** A date in plain words: '2027-03-31' → '31 Mar 2027'. */
export function dayWords(date) {
  const d = isoDay(date);
  if (!d) return '';
  return dateFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${d}T00:00:00Z`));
}

const KEY_PHRASES = {
  FILING: 'has a filing date',
  EXAMINATION: 'has an examination date',
  REPLY_DUE: 'has a reply due',
  HEARING: 'has a hearing',
  RENEWAL: 'is up for renewal',
  FEE_DUE: 'has a fee due',
  OTHER: 'has a key date',
};

/**
 * What happens on a date, as the end of a sentence about the document:
 * datePhrase({ source: 'expires_on' }, 30) → 'ends in 30 days'
 * datePhrase({ source: 'key', key_kind: 'REPLY_DUE' }, 0) → 'has a reply due today'
 */
export function datePhrase({ source, key_kind: keyKind = null } = {}, inDays) {
  const when = whenWords(inDays);
  const what = {
    expires_on: 'ends',
    notice_on: 'must be renewed or given notice',
    review_on: 'is due for review',
    next_fee_due: 'has a fee due',
    key: KEY_PHRASES[keyKind] || KEY_PHRASES.OTHER,
  }[source] || 'has a date';
  return when ? `${what} ${when}` : what;
}

const DUE_WORDS = {
  expires_on: 'Renewal due',
  notice_on: 'Notice due',
  review_on: 'Review due',
  next_fee_due: 'Fee due',
};
const KEY_DUE_WORDS = {
  FILING: 'Filing due',
  EXAMINATION: 'Examination',
  REPLY_DUE: 'Reply due',
  HEARING: 'Hearing',
  RENEWAL: 'Renewal due',
  FEE_DUE: 'Fee due',
  OTHER: 'Key date',
};

/** The short name of what is due: 'Renewal due', 'Reply due'… */
export const dueWords = ({ source, key_kind: keyKind = null } = {}) => (source === 'key' ? KEY_DUE_WORDS[keyKind] || KEY_DUE_WORDS.OTHER : DUE_WORDS[source] || 'Date due');

/**
 * The title of a task or to-do made from a date. Everyone who can see a task
 * reads its title, so in a limited place it is general and names no document:
 * workTitle({ source: 'expires_on', title: 'Sample MOU', limited: true }) → 'Renewal due: see Library'
 * workTitle({ source: 'expires_on', title: 'Sample brand deck', limited: false }) → 'Renewal due: Sample brand deck'
 */
export function workTitle({ source, key_kind: keyKind = null, title = '', limited = true } = {}) {
  const due = dueWords({ source, key_kind: keyKind });
  const name = String(title || '').replace(/\s+/g, ' ').trim();
  if (limited || !name) return `${due}: see Library`;
  const full = `${due}: ${name}`;
  return full.length > 200 ? `${full.slice(0, 199)}…` : full;
}

/**
 * What Chat and email say about a document's date. In a limited place the
 * title stays out: "A document you look after in Sample Agreements ends in 30
 * days". `relation` is 'owner' (look after), 'watcher' (follow) or anything
 * else (a document).
 */
export function outsideWords({ limited, title, spaceName, relation = 'owner', phrase }) {
  if (!limited) return { title: `${title} ${phrase}`, keepsTitle: true };
  const who = relation === 'owner' ? 'A document you look after' : relation === 'watcher' ? 'A document you follow' : 'A document';
  return { title: `${who}${spaceName ? ` in ${spaceName}` : ''} ${phrase}`, keepsTitle: false };
}

/** The line Chat and email add in a limited place, instead of anything about the document. */
export const OUTSIDE_HINT = 'Open it in TaskFlow to see which document.';
