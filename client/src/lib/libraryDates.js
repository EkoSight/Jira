/**
 * Company library, phase 1b (client side, Client B): per-kind fields and
 * dates, the date badge, the home lists' words, the Copy link ▾ variants, the
 * place suggestion and the Also in Drive address. Pure functions only (no
 * server calls), so node --test can check them.
 *
 * The rules come from the shared modules the server also reads
 * (shared/libraryKinds.js, shared/libraryLinks.js, shared/libraryStarter.js),
 * so a form never offers a field the server would refuse.
 */
import {
  DATE_SOURCE_KINDS, FIELD_LABELS, NOTICE_DAYS_MAX, NOTICE_LABEL, detailKeys, fieldLabel, isKind, kindDateProblem, kindFields, noticeDate,
} from '../../../shared/libraryKinds.js';
import { addressProblem, detectLink, linkVariants } from '../../../shared/libraryLinks.js';
import { suggestPlace } from '../../../shared/libraryStarter.js';

const text = (v) => (typeof v === 'string' ? v.trim() : v === null || v === undefined ? '' : String(v).trim());
const isoDay = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '');
const DAY_MS = 86_400_000;

// ---------------------------------------------------------------- days

/** Today on this device, as YYYY-MM-DD (the server uses the company's day; they differ only around midnight). */
export function todayOn(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Whole days from `from` to `to` (both YYYY-MM-DD): daysBetween('2026-12-18', '2026-12-28') → 10 */
export function daysBetween(from, to) {
  const a = Date.parse(`${isoDay(from)}T00:00:00Z`);
  const b = Date.parse(`${isoDay(to)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / DAY_MS);
}

// ---------------------------------------------------------------- the date badge

/** A row shows a date badge when its next date is this many days away or fewer. */
export const DATE_BADGE_DAYS = 30;

/** The choices of the "Has a date in the next…" filter on a space or folder. */
export const DATE_WITHIN_CHOICES = Object.freeze([30, 60, 90]);
/** The home search's own chip (plan: "Has a date in the next 60 days"). */
export const HOME_DATE_WITHIN = 60;
export const dateWithinLabel = (days) => `Has a date in the next ${days} days`;

// the words for a date that has gone by, from the date's label for the kind
const PAST_WORDS = {
  'Ends on': 'Ended on',
  'Valid until': 'Expired on',
  'Review by': 'Review was due on',
  'Next fee due': 'Fee was due on',
};
const pastWords = (label) => PAST_WORDS[label] || `${label} (passed)`;

/**
 * The badge a document row shows for its dates, or null. Tones are the
 * existing badge tones (both themes):
 *   - critical: a date that matters for its kind has gone by (Ended on,
 *     Expired on, Review was due on, Fee was due on; the latest one), or the
 *     "Renew or give notice by" date has gone by while it has not ended yet;
 *   - warning: its next date is within DATE_BADGE_DAYS (30) days;
 *   - neutral: with `always` (Coming up), a next date further away.
 * Archived documents and drafts get none (they are not in use).
 * `formatDay` turns YYYY-MM-DD into the words shown ("28 Dec").
 * dateBadge({ kind: 'MOU', status: 'CURRENT', next_date: '2026-12-28', next_date_label: 'Renew or give notice by' }, { today: '2026-12-18' })
 *   → { tone: 'warning', text: 'Renew or give notice by 2026-12-28', title: 'Renew or give notice by 2026-12-28 · in 10 days', days: 10 }
 */
export function dateBadge(row, { today = todayOn(), formatDay = (d) => d, always = false } = {}) {
  if (!row || row.archived || row.status === 'DRAFT') return null;
  const code = isKind(row.kind) ? row.kind : 'OTHER';
  const counts = (source) => DATE_SOURCE_KINDS[source]?.includes(code);
  const on = isoDay(today);

  // a date that has gone by: the latest one
  const passed = [
    counts('expires_on') && { label: fieldLabel(code, 'expires_on'), date: isoDay(row.expires_on) },
    counts('review_on') && { label: fieldLabel(code, 'review_on'), date: isoDay(row.review_on) },
    counts('next_fee_due') && { label: fieldLabel(code, 'details.next_fee_due'), date: isoDay(row.details?.next_fee_due) },
  ].filter((p) => p && p.date && p.date < on).sort((a, b) => (a.date < b.date ? 1 : -1));
  // a fee that is due again later is not an ended document: only an end date gone by outranks a later date
  const ended = passed.find((p) => p.label === fieldLabel(code, 'expires_on'));
  const next = isoDay(row.coming?.date || row.next_date);
  const nextLabel = row.coming?.label || row.next_date_label || '';
  if (ended || (passed.length && !next)) {
    const p = ended || passed[0];
    const words = `${pastWords(p.label)} ${formatDay(p.date)}`;
    return { tone: 'critical', text: words, title: words, days: daysBetween(on, p.date) };
  }
  // the notice date has gone by, the end date has not
  const notice = isoDay(row.notice_on) || (counts('notice_on') ? noticeDate(row) : null);
  if (notice && notice < on && counts('notice_on') && isoDay(row.expires_on) >= on) {
    return {
      tone: 'critical',
      text: 'Notice date passed',
      title: `${NOTICE_LABEL} ${formatDay(notice)} has passed · ${fieldLabel(code, 'expires_on')} ${formatDay(isoDay(row.expires_on))}`,
      days: daysBetween(on, notice),
    };
  }
  if (!next) return null;
  const days = Number.isInteger(row.coming?.in_days) ? row.coming.in_days : daysBetween(on, next);
  if (days === null || days < 0) return null;
  if (days > DATE_BADGE_DAYS && !always) return null;
  const when = days === 0 ? 'today' : formatDay(next);
  const away = days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
  return {
    tone: days <= DATE_BADGE_DAYS ? 'warning' : 'neutral',
    text: `${nextLabel} ${when}`.trim(),
    title: `${nextLabel} ${formatDay(next)} · ${away}`.trim(),
    days,
  };
}

// ---------------------------------------------------------------- the form's fields

/**
 * A kind's extra fields, split as the Add form shows them (plan, "Add"):
 * the dates the kind needs (and the notice period) up front, the short texts
 * (other party, reference no., office, class) under More details.
 * kindFieldParts('PITCH_DECK') → { dates: [], texts: [] }
 */
export function kindFieldParts(kind) {
  const fields = kindFields(kind);
  return {
    dates: fields.filter((f) => f.type === 'date' || f.type === 'number'),
    texts: fields.filter((f) => f.type === 'text'),
  };
}

/** The value a field holds on a saved document, as the form's text. */
const savedValue = (item, field) => {
  const raw = field.in === 'details' ? item?.details?.[field.key] : item?.[field.key];
  if (raw === null || raw === undefined) return '';
  return field.type === 'date' ? isoDay(String(raw)) : String(raw);
};

/**
 * The form's starting values for every field a kind can have (all kinds'
 * fields, so changing the kind in the form never loses what was typed).
 * kindValuesFrom({ expires_on: '2027-01-27', notice_days: 30, details: { class: '9' } })
 *   → { counterparty: '', …, expires_on: '2027-01-27', notice_days: '30', class: '9', next_fee_due: '' }
 */
export function kindValuesFrom(item = null) {
  const out = {};
  for (const field of allFields()) out[field.key] = item ? savedValue(item, field) : '';
  return out;
}

let every = null;
function allFields() {
  if (every) return every;
  const seen = new Map();
  for (const k of ['OTHER', 'TRADEMARK', 'PATENT']) for (const f of kindFields(k)) if (!seen.has(f.key)) seen.set(f.key, { ...f, label: FIELD_LABELS[f.in === 'details' ? `details.${f.key}` : f.key] });
  every = [...seen.values()];
  return every;
}

const numberOf = (v) => {
  const t = text(v);
  return t === '' ? null : Number(t);
};

/**
 * What stops a kind's fields from saving, in plain words, or null:
 * { field, text }. The same rules as the server (a notice period of 0 to
 * 3650 whole days; texts no longer than their limit; it cannot end before
 * it starts, in the kind's own words).
 * kindFieldsProblem('MOU', { effective_on: '2027-04-01', expires_on: '2027-03-31' })
 *   → { field: 'expires_on', text: "Ends on can't be before Starts on" }
 */
export function kindFieldsProblem(kind, values = {}) {
  for (const field of kindFields(kind)) {
    const v = text(values[field.key]);
    if (!v) continue;
    if (field.type === 'number') {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > NOTICE_DAYS_MAX) return { field: field.key, text: `A notice period is 0 to ${NOTICE_DAYS_MAX} days` };
    } else if (field.type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) {
        return { field: field.key, text: `${field.label}: that date does not exist` };
      }
    } else if (field.max && v.length > field.max) {
      return { field: field.key, text: `Keep ${field.label.toLowerCase()} to ${field.max} characters` };
    }
  }
  // only the dates this kind's form shows (a Starts on typed under another kind is not sent, so not checked)
  const shows = (key) => kindFields(kind).some((f) => f.key === key);
  const problem = kindDateProblem({
    kind,
    effective_on: shows('effective_on') ? text(values.effective_on) || null : null,
    expires_on: shows('expires_on') ? text(values.expires_on) || null : null,
  });
  return problem ? { field: 'expires_on', text: problem } : null;
}

/**
 * The worked-out "Renew or give notice by" date for the form, read-only, or
 * null (only kinds with a notice period, once Ends on and the period are in).
 * noticeShown('MOU', { expires_on: '2027-03-31', notice_days: '30' }) → '2027-03-01'
 */
export function noticeShown(kind, values = {}) {
  if (!kindFields(kind).some((f) => f.key === 'notice_days')) return null;
  const days = numberOf(values.notice_days);
  if (days === null || !Number.isInteger(days)) return null;
  return noticeDate({ expires_on: text(values.expires_on) || null, notice_days: days });
}

/**
 * The kind's fields for POST /items (item null: only what was filled in) or
 * PATCH /items/:id (only what changed; an emptied box sends null, which
 * clears it). Only the kind's own fields are sent, so a value typed under
 * another kind is never saved by mistake. Details (Class, Next fee due) go
 * as one object of the kind's own keys, sent only when one of them changed.
 * kindFieldsBody('MOU', { counterparty: 'Sample Agro', expires_on: '2027-01-27', notice_days: '30' })
 *   → { counterparty: 'Sample Agro', expires_on: '2027-01-27', notice_days: 30 }
 */
export function kindFieldsBody(kind, values = {}, item = null) {
  const body = {};
  const details = {};
  let detailsChanged = false;
  for (const field of kindFields(kind)) {
    const typed = text(values[field.key]);
    const value = typed === '' ? null : field.type === 'number' ? Number(typed) : typed;
    if (field.in === 'details') {
      if (value !== null) details[field.key] = value;
      if (item ? typed !== savedValue(item, field) : value !== null) detailsChanged = true;
      continue;
    }
    if (item) {
      if (typed !== savedValue(item, field)) body[field.key] = value;
    } else if (value !== null) {
      body[field.key] = value;
    }
  }
  if (detailsChanged) body.details = details;
  return body;
}

/**
 * The saved details a PATCH would take away: when the details are sent for a
 * new kind, keys only the old kind kept (a trademark's Class on what is now a
 * patent) are not kept. Their labels, so the form can say so before saving.
 * droppedDetails({ details: { class: '9' } }, 'PATENT', { details: { next_fee_due: '2027-01-12' } }) → ['Class']
 */
export function droppedDetails(item, kind, body) {
  if (!body?.details) return [];
  const keep = detailKeys(kind);
  return Object.entries(item?.details || {})
    .filter(([k, v]) => !keep.includes(k) && v !== null && v !== undefined && v !== '')
    .map(([k]) => FIELD_LABELS[`details.${k}`] || k);
}

/**
 * A refusal in plain words: the field messages of a "Validation failed"
 * answer (a date that does not exist, a notice period out of range), else
 * the server's own sentence ("Ends on can't be before Starts on").
 */
export function refusalText(err) {
  const list = Array.isArray(err?.details) ? err.details.map((d) => text(d?.message)).filter(Boolean) : [];
  if (list.length) return [...new Set(list)].join('. ');
  return err?.message || 'Could not save just now';
}

/**
 * The document panel's Details rows for the kind's fields, in the form's
 * order, with the worked-out "Renew or give notice by" after the notice
 * period: [{ key, label, value, type: 'date'|'text'|'days' }]. Empty fields
 * and fields the kind does not show are left out (they stay saved).
 */
export function detailRows(item) {
  if (!item) return [];
  const out = [];
  for (const field of kindFields(item.kind)) {
    const value = savedValue(item, field);
    if (!value) continue;
    out.push({ key: field.key, label: field.label, value, type: field.type === 'number' ? 'days' : field.type });
  }
  const hasNotice = kindFields(item.kind).some((f) => f.key === 'notice_days');
  const notice = hasNotice ? (isoDay(item.notice_on || '') || noticeDate(item)) : null;
  if (notice) {
    const at = out.findIndex((r) => r.key === 'notice_days');
    out.splice(at >= 0 ? at + 1 : out.length, 0, { key: 'notice_on', label: NOTICE_LABEL, value: notice, type: 'date' });
  }
  return out;
}

/** "30 days", "1 day". */
export const daysWords = (n) => (Number(n) === 1 ? '1 day' : `${Number(n)} days`);

// ---------------------------------------------------------------- the home lists

/**
 * Where each 1b home list sits in the phone's Starred · Recent · Spaces
 * switch: Featured with Starred (picked out), New in your spaces with Recent
 * (what changed lately). Coming up is not in the switch: when there is
 * something, it shows above it on every tab.
 */
export const PHONE_TAB_OF = Object.freeze({ featured: 'starred', new_in_spaces: 'recent' });

/**
 * The line under a New in your spaces row: "New version (v2) · Priya Sample · 18 Dec".
 */
export function newsLine(row, { formatDate = (d) => String(d) } = {}) {
  const news = row?.news;
  if (!news) return '';
  return [news.label, news.by?.full_name, news.at ? formatDate(news.at) : null].filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------- Copy link ▾

/** Said beside the variants (plan, "A document"). */
export const VARIANT_NOTE = 'Opens only for people Google already lets open the file';

/**
 * The Copy link ▾ menu's Google variants for a document's current version:
 * [{ key, label, url }], from the saved address alone (nothing is fetched).
 * Nothing for a document with no link, a published page, a folder, Canva or
 * any other site.
 */
export function variantChoices(version) {
  if (!version || version.withdrawn_at) return [];
  const url = version.clean_url || version.url;
  return url ? linkVariants({ url }) : [];
}

/** The message after a variant is copied. */
export const variantCopied = (variant) => `${variant.label} copied · ${VARIANT_NOTE}`;

// ---------------------------------------------------------------- the place suggestion

/**
 * The place to offer first in Add from the home page, from the title's
 * words, among the Where picker's own choices (only places the person may
 * add to), or null. `spaces` are usePlaces' spaces (for a starter mark when
 * the server shows one).
 * suggestedChoice('Sample Agro MOU', choices, spaces) → the "Agreements and MOUs › MOUs" choice
 */
export function suggestedChoice(title, choices, spaces = []) {
  if (!text(title) || !Array.isArray(choices) || !choices.length) return null;
  const starter = new Map((spaces || []).map((s) => [Number(s.id), s.starter_key || null]));
  const places = choices.map((c) => ({
    space_id: c.space_id,
    folder_id: c.folder_id ?? null,
    space_name: c.space_name,
    folder_name: c.folder_id ? String(c.short || '').split(' › ').pop() : null,
    starter_key: starter.get(Number(c.space_id)) || null,
    choice: c,
  }));
  return suggestPlace(title, places)?.choice || null;
}

// ---------------------------------------------------------------- Also in Drive

/**
 * Why a typed Drive folder address cannot be saved, or null. Empty is fine
 * (it clears the link). Only a Google Drive folder's address is taken, in
 * the server's own words.
 * driveFolderProblem('https://docs.google.com/document/d/1SampleAbCdEf/edit')
 *   → 'Also in Drive takes the link of a Google Drive folder, and this is a Google Doc. Open the folder in Drive and copy its address.'
 */
export function driveFolderProblem(value) {
  const v = text(value);
  if (!v) return null;
  const problem = addressProblem(v);
  if (problem) return problem;
  const d = detectLink(v);
  if (!d || d.link_type !== 'DRIVE_FOLDER') {
    const label = d?.label || 'web link';
    return `Also in Drive takes the link of a Google Drive folder, and this is ${/^[AEIOU]/i.test(label) ? 'an' : 'a'} ${label}. Open the folder in Drive and copy its address.`;
  }
  return null;
}

/**
 * The source_url to send, or undefined when it did not change: the typed
 * address, or null to clear it.
 * driveFolderChange('https://drive.google.com/drive/folders/1SampleAb', '') → null
 */
export function driveFolderChange(saved, typed) {
  const now = text(typed);
  const was = text(saved);
  if (now === was) return undefined;
  if (!now) return null;
  const d = detectLink(now);
  if (d && was && d.clean_url === was) return undefined;
  return now;
}

/** The words of the link on a space or folder page. */
export const ALSO_IN_DRIVE = 'Also in Drive';
export const DRIVE_FOLDER_HINT = "The space's own folder in Google Drive, for files kept there. People still need Google's permission to open it.";
