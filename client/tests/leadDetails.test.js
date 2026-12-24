import test from 'node:test';
import assert from 'node:assert/strict';
import { agoWords, changedWords, detailChange, detailsToShow, draftOf, firstCallNote, lastChangedBy, leadDetails, nameDetail, qualificationDetails } from '../src/lib/leadDetails.js';

const select = (key, label, options, more = {}) => ({ key, label, type: 'SELECT', is_active: true, options, ...more });
const fields = [
  { key: 'lead_date', label: 'Date', type: 'DATETIME', is_active: true },
  select('agri_role', 'Associated with agriculture as', [{ value: 'fpo', label: 'एफपीओ / एफपीसी FPO / FPC', retired: true }]),
  { key: 'service_needed', label: 'Service needed', type: 'MULTI_SELECT', is_active: true, options: [{ value: 'clinic', label: 'Soil Doctor Clinic Setup' }, { value: 'kit', label: 'Kit' }] },
  { key: 'shop_duration', label: 'Shop running for', type: 'TEXT', is_active: true },
  select('event_name', 'Event', [{ value: 'Krishi Expo', label: 'Krishi Expo' }]),
  { key: 'crop', label: 'Main crop', type: 'TEXT', is_active: true },
  { key: 'old_question', label: 'Old question', type: 'TEXT', is_active: false },
  { key: 'telecrm_link', label: 'TeleCRM link', type: 'URL', is_active: true },
];
const keys = (rows) => rows.map((d) => d.key);
const find = (rows, key) => rows.find((d) => d.key === key);

test('a lead with only a name and a phone number: the rest is under Empty fields, in the form’s order', () => {
  const { main, rest, empty } = detailsToShow(leadDetails({ contact_name: 'Rohit', phone: '9876543210', country: 'India', priority: 'MEDIUM', captured_at: '2026-12-20T10:00:00Z' }, { fields }));
  assert.deepEqual(keys(main), ['phone']);
  assert.deepEqual(keys(rest), ['created', 'priority']);
  assert.deepEqual(keys(empty), ['lead_date', 'first_call', 'agri_role', 'service_needed', 'state', 'organization', 'shop_duration', 'event_name', 'district', 'designation',
    'email', 'campaign', 'source', 'crop', 'whatsapp_phone', 'requirement', 'city', 'block', 'address', 'pincode', 'website', 'budget'],
  'not what nobody fills in here: labels, their enquiry, a question switched off, TeleCRM’s references');
  assert.ok(empty.every((d) => d.edit), 'each can be filled in where it stands');
});

test('a detail filled in moves from Empty fields to its place', () => {
  const { main, rest, empty } = detailsToShow(leadDetails({ contact_name: 'Rohit', phone: '9876543210', state: 'Madhya Pradesh', district: 'Sewal' }, { fields }));
  assert.deepEqual(keys(main), ['phone', 'state']);
  assert.deepEqual(keys(rest), ['district']);
  assert.ok(!keys(empty).includes('state') && !keys(empty).includes('district'));
});

test('answers read in words, a choice no longer offered included; extras appear once filled in', () => {
  const all = leadDetails({
    phone: '9876543210', organization_name: 'Krishna Agro', website: 'krishna.example', budget_amount: 50000, currency: 'INR', address_line1: '4 Mandi Road', address_line2: 'Sewal',
    source_name: 'Instagram', custom_fields: { agri_role: 'fpo', service_needed: ['clinic', 'kit'], lead_date: '2026-12-20T15:05', old_question: 'yes', telecrm_link: 'https://t.example' },
  }, { fields });
  const { main, rest, empty } = detailsToShow(all);
  assert.deepEqual(find(main, 'agri_role').tags, ['एफपीओ / एफपीसी FPO / FPC']);
  assert.deepEqual(find(main, 'service_needed').tags, ['Soil Doctor Clinic Setup', 'Kit']);
  assert.match(find(main, 'lead_date').text, /^20 Dec 2026, 3:05\s?pm$/i);
  assert.deepEqual(find(rest, 'source').tags, ['Instagram']);
  assert.equal(find(rest, 'address').text, '4 Mandi Road, Sewal');
  assert.equal(find(rest, 'old_question').text, 'yes', 'a question switched off since still shows its answer');
  assert.ok(find(rest, 'website') && find(rest, 'budget'));
  assert.equal(find(rest, 'telecrm_link'), undefined, 'kept under Source & owners');
  assert.equal(find(rest, 'old_question').edit, undefined, 'but is not asked again');
  assert.ok(find(empty, 'contact'), 'headed by the shop: the missing name is shown as a gap');
});

test('the first call description is the form’s note, or the notes the lead came in with', () => {
  const imported = { type: 'IMPORT_NOTE', subject: 'Notes from TeleCRM', body: 'fpo\ndetails sent' };
  const leftover = { type: 'IMPORT_NOTE', subject: 'Notes from TeleCRM', body: 'Event: Kisan Mela' };
  const later = { type: 'IMPORT_NOTE', subject: 'Notes from TeleCRM', body: 'a later import' };
  // the timeline is newest first
  assert.equal(firstCallNote([later, leftover, imported], fields), 'fpo\ndetails sent');
  assert.equal(firstCallNote([leftover, { ...leftover, body: 'Lost reason: price' }, { type: 'IMPORT_NOTE', subject: 'Imported from TeleCRM' }], fields), '');
  assert.equal(firstCallNote([{ type: 'NOTE', subject: 'Met them', body: 'Met them' }, { type: 'NOTE', subject: 'First call', body: 'Wants a price' }, imported], fields), 'Wants a price');
  assert.equal(firstCallNote([{ type: 'NOTE', subject: 'First call', body: 'Wants two' }, { type: 'NOTE', subject: 'First call', body: 'Wants a price' }]), 'Wants two', 'the newest, once changed on the page');
  assert.equal(firstCallNote(), '');
});

test('the last change names whoever made it, and nobody when no person did', () => {
  const lead = { updated_at: '2026-12-22T08:00:00.120Z' };
  const edit = { actor_name: 'Isha', occurred_at: '2026-12-22T08:00:00.120Z' };
  assert.equal(lastChangedBy(lead, [{ actor_name: null, occurred_at: lead.updated_at }, edit]), 'Isha');
  assert.equal(lastChangedBy(lead, [{ ...edit, occurred_at: '2026-12-20T08:00:00Z' }]), null);
});

test('how long ago, in words', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const ago = (ms) => agoWords(new Date(now - ms), now);
  const hour = 3600_000;
  assert.deepEqual([ago(5000), ago(60_000), ago(3 * hour), ago(24 * hour), ago(19 * 24 * hour), ago(120 * 24 * hour), ago(3 * 365.25 * 24 * hour)],
    ['just now', '1 minute ago', '3 hours ago', '1 day ago', '19 days ago', '4 months ago', '3 years ago']);
  assert.equal(agoWords(null), '');
});

test('changing a detail sends that detail alone', () => {
  const lead = {
    contact_name: 'Rohit', phone: '9876543210', state: 'Old State', district: 'Sewal', address_line1: '4 Mandi Road', budget_amount: '50000.00', source_id: 3, campaign_id: 9, priority: 'MEDIUM',
    custom_fields: { service_needed: ['kit'], shop_duration: '4 years', agri_role: 'fpo' },
  };
  const sources = [{ id: 3, name: 'Hidden one', is_active: false }, { id: 4, name: 'Instagram', is_active: true }, { id: 5, name: 'Gone', is_active: false }];
  const campaigns = [{ id: 9, name: 'Mela', status: 'ACTIVE' }, { id: 10, name: 'Last year', status: 'ENDED' }];
  const all = [...leadDetails(lead, { fields, sources, campaigns }), nameDetail(lead), ...qualificationDetails(lead)];
  const change = (key, draft) => detailChange(find(all, key), draft, lead);
  const body = (key, draft) => change(key, draft)?.body;

  assert.deepEqual(body('district', ' Bhopal '), { district: 'Bhopal' });
  assert.deepEqual(body('district', ''), { district: null });
  assert.deepEqual(body('source', '4'), { source_id: 4 });
  assert.deepEqual(body('campaign', ''), { campaign_id: null });
  assert.deepEqual(body('budget', '₹1,20,000'), { budget_amount: 120000 });
  assert.deepEqual(body('priority', 'HIGH'), { priority: 'HIGH' });
  assert.deepEqual(body('address', { address_line1: '4 Mandi Road', address_line2: 'Sewal' }), { address_line2: 'Sewal' });
  assert.deepEqual(body('service_needed', ['kit', 'clinic']), { custom_fields: { service_needed: ['kit', 'clinic'] } });
  assert.deepEqual(body('service_needed', []), { custom_fields: { service_needed: null } });
  assert.deepEqual(body('shop_duration', '  '), { custom_fields: { shop_duration: null } });
  assert.deepEqual(body('budget_confirmed', 'false'), { budget_confirmed: false });
  assert.deepEqual(body('budget_confirmed', ''), undefined, 'not known, as it was');
  assert.deepEqual(body('fit', 'STRONG'), { fit: 'STRONG' });
  assert.deepEqual(change('first_call', 'Wants a price'), { note: 'Wants a price' });

  for (const d of all.filter((x) => x.edit)) assert.equal(detailChange(d, draftOf(d, lead), lead), null, `${d.key}: opened and saved unchanged, nothing is sent`);

  assert.match(change('phone', ' ').error, /cannot be left blank/);
  assert.match(change('contact', '').error, /cannot be left blank/);
  assert.match(change('pincode', '012345').error, /six digits/);
  assert.match(change('budget', 'a lot').error, /numbers/);

  assert.deepEqual(find(all, 'source').edit.options.map(([, l]) => l), ['Hidden one', 'Instagram'], 'a hidden source only where it is the answer');
  assert.deepEqual(find(all, 'campaign').edit.options.map(([, l]) => l), ['Mela']);
  assert.equal(find(all, 'state').edit.options[0][0], 'Old State', 'a state from before the list stays until changed');
});

test('the timeline says which details changed', () => {
  assert.equal(changedWords(['state', 'address_line1', 'address_line2', 'custom_fields.crop', 'custom_fields.gone'], fields), 'State, Address, Main crop, gone');
  assert.equal(changedWords(), '');
});
