/**
 * What the lead page shows at a glance: every detail in the order of the New
 * lead form, blank ones included, so nothing has to be looked for. Pure, so it
 * is tested without a browser.
 */
import { PRIORITY, fieldValueLabel, money } from './sales.js';

/** The lead's own questions with a set place, in TeleCRM's order; any other follows them. */
export const PLACED_FIELDS = ['lead_date', 'agri_role', 'service_needed', 'shop_duration', 'event_name'];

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
 * What was said on the first call: the note from the New lead form, or the
 * notes the lead came in with. An import also keeps answers it could not place
 * as notes ("Event: Kisan Mela"); those are not a description of a call.
 */
export function firstCallNote(timeline = [], fields = []) {
  const oldestFirst = [...timeline].reverse();
  const typed = oldestFirst.find((a) => a.type === 'NOTE' && a.subject === 'First call' && a.body);
  if (typed) return typed.body;
  const leftover = ['Lost reason', ...fields.map((f) => f.label)].map((label) => `${label}: `);
  return oldestFirst.find((a) => a.type === 'IMPORT_NOTE' && a.body && !leftover.some((start) => a.body.startsWith(start)))?.body || '';
}

/**
 * Who made the lead's last change: whoever the timeline names at that same
 * moment. Changes nobody made by hand (an import, a dialled call) name nobody.
 */
export function lastChangedBy(lead, timeline = []) {
  const at = new Date(lead.updated_at).getTime();
  return timeline.find((a) => a.actor_name && Math.abs(new Date(a.occurred_at).getTime() - at) < 1000)?.actor_name || null;
}

/**
 * The details, in order. `main` ones stay when the rest is folded away;
 * `extra` ones are TaskFlow's own and appear only when filled in. `tags` holds
 * chosen answers, `text` anything written; neither means the detail is empty.
 */
export function leadDetails(lead, { fields = [], timeline = [] } = {}) {
  const row = (key, label, value, more = {}) => ({ key, label, text: value === null || value === undefined ? '' : String(value).trim(), ...more });
  const chosen = (key, label, value, more = {}) => ({ key, label, tags: value ? [value] : [], ...more });
  const answer = (f, more = {}) => {
    const value = lead.custom_fields?.[f.key];
    if (f.type !== 'SELECT' && f.type !== 'MULTI_SELECT') return row(f.key, f.label, fieldValueLabel(f, value), { link: f.type === 'URL', ...more });
    return { key: f.key, label: f.label, tags: [].concat(value ?? []).filter((v) => v !== '').map((v) => fieldValueLabel(f, v)), ...more };
  };
  // a question that was switched off is shown only where it was answered
  const ask = (key, more) => {
    const f = fields.find((x) => x.key === key);
    return f && [answer(f, { ...more, extra: !f.is_active })];
  };
  const main = { main: true };
  const extra = { extra: true };
  return [
    row('phone', 'Mobile number', lead.phone, main),
    ask('lead_date', main),
    row('first_call', 'First call description', firstCallNote(timeline, fields), main),
    ask('agri_role', main),
    ask('service_needed', main),
    chosen('state', 'State', lead.state, main),
    row('organization', 'Company or shop name', lead.organization_name || lead.account_name, main),
    ask('shop_duration', main),
    // the page is headed by the person's name; without one, the gap is shown here
    !lead.contact_name && row('contact', 'Full name', ''),
    ask('event_name'),
    row('district', 'District', lead.district),
    row('designation', 'Designation', lead.designation),
    row('email', 'Email', lead.email),
    chosen('campaign', 'Campaign', lead.campaign_name || lead.original_campaign_name),
    chosen('source', 'How did they hear about us', lead.source_name || lead.original_source_name),
    ...fields.filter((f) => !PLACED_FIELDS.includes(f.key) && !f.key.startsWith('telecrm_')).map((f) => answer(f, { extra: !f.is_active })),
    row('created', 'Created', agoWords(lead.captured_at), { at: lead.captured_at }),
    row('changed', 'Last changed', agoWords(lead.updated_at), { at: lead.updated_at, by: lastChangedBy(lead, timeline) }),
    row('whatsapp_phone', 'WhatsApp number', lead.whatsapp_phone, extra),
    row('requirement', 'What they need', lead.requirement, extra),
    row('enquiry', 'Their enquiry', lead.enquiry, extra),
    row('city', 'City, town or village', lead.city, extra),
    row('block', 'Block or tehsil', lead.block, extra),
    row('address', 'Address', [lead.address_line1, lead.address_line2].filter(Boolean).join(', '), extra),
    row('pincode', 'PIN code', lead.pincode, extra),
    row('country', 'Country', lead.country === 'India' ? '' : lead.country, extra),
    row('website', 'Website', lead.website, extra),
    row('budget', 'Budget', lead.budget_amount ? money(lead.budget_amount, lead.currency) : '', extra),
    row('lost', 'Lost because', lead.status === 'DISQUALIFIED' ? lead.disqualify_reason : '', extra),
    row('tags', 'Labels', (lead.tags || []).join(', '), extra),
    row('priority', 'Priority', PRIORITY[lead.priority], extra),
  ].flat().filter(Boolean);
}

export const isEmpty = (d) => !d.text && !d.tags?.length;

/** The details to draw: the first ones, then the rest unless folded; blanks left out if asked. */
export function detailsToShow(details, { folded = false, hideEmpty = false } = {}) {
  const kept = details.filter((d) => !isEmpty(d) || (!d.extra && !hideEmpty));
  return { main: kept.filter((d) => d.main), rest: folded ? [] : kept.filter((d) => !d.main) };
}
