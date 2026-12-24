/**
 * What the lead page shows at a glance: every detail in the order of the New
 * lead form, with the blank ones together at the end, and how each is changed
 * where it stands. Pure, so it is tested without a browser.
 */
import { INDIAN_STATES, pinProblem } from './crmWork.js';
import { PRIORITY, fieldValueLabel, money } from './sales.js';

/** The lead's own questions with a set place, in TeleCRM's order; any other follows them. */
export const PLACED_FIELDS = ['lead_date', 'agri_role', 'service_needed', 'shop_duration', 'event_name'];

/** What each of the lead's own columns is called on its page. */
const COLUMN = {
  contact_name: 'Full name', phone: 'Mobile number', whatsapp_phone: 'WhatsApp number', organization_name: 'Company or shop name',
  designation: 'Designation', email: 'Email', website: 'Website', state: 'State', district: 'District', city: 'City, town or village',
  block: 'Block or tehsil', address_line1: 'Address', address_line2: 'Address', pincode: 'PIN code', country: 'Country',
  campaign_id: 'Campaign', source_id: 'How did they hear about us', requirement: 'What they need', enquiry: 'Their enquiry',
  budget_amount: 'Budget', priority: 'Priority', tags: 'Labels', rating: 'Rating', score_override: 'Score',
  fit: 'Fit', need_clarity: 'How clear is the need?', timeline: 'Timeline', budget_confirmed: 'Budget confirmed?',
  decision_maker_engaged: 'Decision maker engaged?', custom_fields: 'Their answers',
};

/** "State, District": what a "Details updated" line of the timeline changed. */
export function changedWords(keys = [], fields = []) {
  const name = (key) => {
    const answer = key.startsWith('custom_fields.') && key.slice('custom_fields.'.length);
    return answer ? fields.find((f) => f.key === answer)?.label || answer : COLUMN[key] || key.replace(/_/g, ' ');
  };
  return [...new Set((keys || []).map(name))].join(', ');
}

/** "just now", "3 hours ago", "19 days ago", "4 months ago". */
export function agoWords(value, now = Date.now()) {
  if (!value) return '';
  const minutes = Math.round((now - new Date(value).getTime()) / 60_000);
  const say = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (minutes < 1) return 'just now';
  if (minutes < 60) return say(minutes, 'minute');
  if (minutes < 60 * 24) return say(Math.round(minutes / 60), 'hour');
  const days = Math.round(minutes / (60 * 24));
  if (days <= 60) return say(days, 'day');
  const months = Math.round(days / 30.44);
  return months < 24 ? say(months, 'month') : say(Math.round(days / 365.25), 'year');
}

/**
 * What was said on the first call: the newest "First call" note (the New lead
 * form writes the first one, this page the later ones), or the notes the lead
 * came in with. An import also keeps answers it could not place
 * as notes ("Event: Kisan Mela"); those are not a description of a call.
 */
export function firstCallNote(timeline = [], fields = []) {
  const typed = timeline.find((a) => a.type === 'NOTE' && a.subject === 'First call' && a.body);
  if (typed) return typed.body;
  const leftover = ['Lost reason', ...fields.map((f) => f.label)].map((label) => `${label}: `);
  return [...timeline].reverse().find((a) => a.type === 'IMPORT_NOTE' && a.body && !leftover.some((start) => a.body.startsWith(start)))?.body || '';
}

/**
 * Who made the lead's last change: whoever the timeline names at that same
 * moment. Changes nobody made by hand (an import, a dialled call) name nobody.
 */
export function lastChangedBy(lead, timeline = []) {
  const at = new Date(lead.updated_at).getTime();
  return timeline.find((a) => a.actor_name && Math.abs(new Date(a.occurred_at).getTime() - at) < 1000)?.actor_name || null;
}

// ---------------------------------------------------------------- how a detail is changed

const typed = (column, input = 'text', more = {}) => ({ column, input, ...more });
const choose = (column, options, more = {}) => ({ column, input: 'choice', blank: 'Not known', options, ...more });
const FIT = [['STRONG', 'Strong'], ['PARTIAL', 'Partial'], ['WEAK', 'Weak']];
const CLARITY = [['CLEAR', 'Clear'], ['PARTIAL', 'Partly clear'], ['VAGUE', 'Vague']];
const TIMELINE = [['IMMEDIATE', 'Now'], ['QUARTER', 'This quarter'], ['HALF_YEAR', 'Within six months'], ['YEAR', 'Within a year'], ['UNKNOWN', 'They do not know']];
const YES_NO = [['true', 'Yes'], ['false', 'No']];

/** What the input starts with. */
export function draftOf(d, lead) {
  const { edit } = d;
  if (edit.field) return lead.custom_fields?.[edit.field.key] ?? null;
  if (edit.input === 'address') return { address_line1: lead.address_line1 || '', address_line2: lead.address_line2 || '' };
  if (edit.input === 'note') return d.text;
  const value = lead[edit.column] ?? '';
  return edit.input === 'money' && value !== '' ? String(Number(value)) : String(value);
}

/**
 * What to save for a changed detail: `{ body }` for the lead, `{ note }` for
 * the timeline, `{ error }` when it cannot be saved as it is, or null when
 * nothing changed. Only this detail is in it, so whoever changes another one
 * at the same time loses nothing.
 */
export function detailChange(d, draft, lead) {
  const { edit } = d;
  const before = draftOf(d, lead);
  if (edit.field) {
    const blank = draft === null || draft === undefined || (Array.isArray(draft) ? !draft.length : !String(draft).trim());
    const next = blank ? null : draft;
    const had = Array.isArray(before) && !before.length ? null : before === '' ? null : before;
    return JSON.stringify(next) === JSON.stringify(had) ? null : { body: { custom_fields: { [edit.field.key]: next } } };
  }
  if (edit.input === 'address') {
    const changed = Object.keys(before).filter((k) => String(draft[k]).trim() !== before[k]);
    return changed.length ? { body: Object.fromEntries(changed.map((k) => [k, draft[k].trim() || null])) } : null;
  }
  const value = String(draft ?? '').trim();
  if (value === before.trim()) return null;
  if (edit.input === 'note') return value ? { note: value } : { error: 'Write what was said. The earlier note stays in the timeline.' };
  if (!value && edit.required) return { error: `${d.label} cannot be left blank` };
  if (edit.column === 'pincode' && pinProblem(value)) return { error: pinProblem(value) };
  if (!value) return { body: { [edit.column]: null } };
  if (edit.input === 'money') {
    const amount = value.replace(/[₹,\s]/g, '');
    if (!/^\d+(\.\d+)?$/.test(amount)) return { error: 'Give the amount in numbers, like 50000' };
    return amount === before ? null : { body: { [edit.column]: Number(amount) } };
  }
  if (edit.as === 'id') return { body: { [edit.column]: Number(value) } };
  if (edit.as === 'yesno') return { body: { [edit.column]: value === 'true' } };
  return { body: { [edit.column]: value } };
}

/** The person's name, changed at the head of the page. */
export const nameDetail = (lead) => ({ key: 'contact', label: COLUMN.contact_name, text: lead.contact_name || '', edit: typed('contact_name', 'text', { required: Boolean(lead.contact_name) }) });

/** What the score is worked out from, changed beside it. */
export function qualificationDetails(lead) {
  const row = (column, options, more) => {
    const label = options.find(([v]) => v === String(lead[column] ?? ''))?.[1];
    return { key: column, label: COLUMN[column], tags: label ? [label] : [], edit: choose(column, options, more) };
  };
  return [row('fit', FIT), row('need_clarity', CLARITY), row('timeline', TIMELINE), row('budget_confirmed', YES_NO, { as: 'yesno' }), row('decision_maker_engaged', YES_NO, { as: 'yesno' })];
}

// ---------------------------------------------------------------- what is shown

/**
 * The details, in order. `main` ones stay when the rest is folded away;
 * `extra` ones only say something when filled in, and nobody fills them in
 * here. `tags` holds chosen answers, `text` anything written; neither means
 * the detail is empty. `edit` says how it is changed; without it, it is not.
 */
export function leadDetails(lead, { fields = [], timeline = [], sources = [], campaigns = [] } = {}) {
  const row = (key, label, value, more = {}) => ({ key, label, text: value === null || value === undefined ? '' : String(value).trim(), ...more });
  const chosen = (key, label, value, more = {}) => ({ key, label, tags: value ? [value] : [], ...more });
  // one of the lead's own columns, changed as `edit` says
  const own = (key, column, edit = typed(column), more = {}) => row(key, COLUMN[column], lead[column], { edit, ...more });
  const answer = (f, more = {}) => {
    const value = lead.custom_fields?.[f.key];
    const edit = f.is_active ? { field: f } : undefined;
    if (f.type !== 'SELECT' && f.type !== 'MULTI_SELECT') return row(f.key, f.label, fieldValueLabel(f, value), { link: f.type === 'URL', edit, ...more });
    return { key: f.key, label: f.label, tags: [].concat(value ?? []).filter((v) => v !== '').map((v) => fieldValueLabel(f, v)), edit, ...more };
  };
  // a question that was switched off is shown only where it was answered
  const ask = (key, more) => {
    const f = fields.find((x) => x.key === key);
    return f && [answer(f, { ...more, extra: !f.is_active })];
  };
  const main = { main: true };
  const extra = { extra: true };
  // a state from before the list, a hidden source or an ended campaign is offered only where it is already the answer
  const states = [...(lead.state && !INDIAN_STATES.includes(lead.state) ? [[lead.state, `${lead.state} (as recorded, not on the list)`]] : []), ...INDIAN_STATES.map((s) => [s, s])];
  const sourceChoices = sources.filter((x) => x.is_active || x.id === lead.source_id).map((x) => [String(x.id), x.name]);
  const campaignChoices = campaigns.filter((x) => x.status !== 'ENDED' || x.id === lead.campaign_id).map((x) => [String(x.id), x.name]);
  return [
    own('phone', 'phone', typed('phone', 'tel', { required: Boolean(lead.phone) }), main),
    ask('lead_date', main),
    row('first_call', 'First call description', firstCallNote(timeline, fields), { ...main, edit: { input: 'note' } }),
    ask('agri_role', main),
    ask('service_needed', main),
    chosen('state', COLUMN.state, lead.state, { ...main, edit: choose('state', states) }),
    row('organization', COLUMN.organization_name, lead.organization_name || lead.account_name, { ...main, edit: typed('organization_name') }),
    ask('shop_duration', main),
    // the page is headed by the person's name; without one, the gap is shown here
    !lead.contact_name && nameDetail(lead),
    ask('event_name'),
    own('district', 'district', typed('district', 'district')),
    own('designation', 'designation'),
    own('email', 'email', typed('email', 'email')),
    chosen('campaign', COLUMN.campaign_id, lead.campaign_name, { edit: choose('campaign_id', campaignChoices, { as: 'id', blank: 'None' }) }),
    chosen('source', COLUMN.source_id, lead.source_name, { edit: choose('source_id', sourceChoices, { as: 'id' }) }),
    ...fields.filter((f) => !PLACED_FIELDS.includes(f.key) && !f.key.startsWith('telecrm_')).map((f) => answer(f, { extra: !f.is_active })),
    row('created', 'Created', agoWords(lead.captured_at), { at: lead.captured_at, ...extra }),
    row('changed', 'Last changed', agoWords(lead.updated_at), { at: lead.updated_at, by: lastChangedBy(lead, timeline), ...extra }),
    own('whatsapp_phone', 'whatsapp_phone', typed('whatsapp_phone', 'tel')),
    own('requirement', 'requirement', typed('requirement', 'long')),
    row('enquiry', COLUMN.enquiry, lead.enquiry, extra),
    own('city', 'city'),
    own('block', 'block'),
    row('address', COLUMN.address_line1, [lead.address_line1, lead.address_line2].filter(Boolean).join(', '), { edit: { input: 'address' } }),
    own('pincode', 'pincode', typed('pincode', 'pin')),
    row('country', COLUMN.country, lead.country === 'India' ? '' : lead.country, extra),
    own('website', 'website', typed('website', 'url')),
    row('budget', COLUMN.budget_amount, lead.budget_amount ? money(lead.budget_amount, lead.currency) : '', { edit: typed('budget_amount', 'money') }),
    row('lost', 'Lost because', lead.status === 'DISQUALIFIED' ? lead.disqualify_reason : '', extra),
    row('tags', COLUMN.tags, (lead.tags || []).join(', '), extra),
    row('priority', COLUMN.priority, PRIORITY[lead.priority], { edit: choose('priority', Object.entries(PRIORITY), { blank: null }) }),
  ].flat().filter(Boolean);
}

export const isEmpty = (d) => !d.text && !d.tags?.length;

/** The details to draw: the first ones, then the rest, then the blank ones. */
export function detailsToShow(details) {
  const filled = details.filter((d) => !isEmpty(d));
  return { main: filled.filter((d) => d.main), rest: filled.filter((d) => !d.main), empty: details.filter((d) => isEmpty(d) && !d.extra) };
}
