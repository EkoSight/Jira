import test from 'node:test';
import assert from 'node:assert/strict';
import { agoWords, detailsToShow, firstCallNote, lastChangedBy, leadDetails } from '../src/lib/leadDetails.js';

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

test('a lead with only a name and a phone number shows every detail, blank, in the form’s order', () => {
  const { main, rest } = detailsToShow(leadDetails({ contact_name: 'Rohit', phone: '9876543210', country: 'India' }, { fields }));
  assert.deepEqual(keys(main), ['phone', 'lead_date', 'first_call', 'agri_role', 'service_needed', 'state', 'organization', 'shop_duration']);
  assert.deepEqual(keys(rest), ['event_name', 'district', 'designation', 'email', 'campaign', 'source', 'crop', 'created', 'changed'], 'TaskFlow’s own extras and TeleCRM’s references are not shown blank');
});

test('the blanks can be hidden, and the rest folded away', () => {
  const all = leadDetails({ contact_name: 'Rohit', phone: '9876543210', state: 'Madhya Pradesh', district: 'Sewal' }, { fields });
  const hidden = detailsToShow(all, { hideEmpty: true });
  assert.deepEqual(keys(hidden.main), ['phone', 'state']);
  assert.deepEqual(keys(hidden.rest), ['district']);
  assert.deepEqual(detailsToShow(all, { folded: true }).rest, []);
  assert.equal(detailsToShow(all, { folded: true }).main.length, 8);
});

test('answers read in words, a choice no longer offered included; extras appear once filled in', () => {
  const all = leadDetails({
    phone: '9876543210', organization_name: 'Krishna Agro', website: 'krishna.example', budget_amount: 50000, currency: 'INR', address_line1: '4 Mandi Road', address_line2: 'Sewal',
    source_name: 'Instagram', custom_fields: { agri_role: 'fpo', service_needed: ['clinic', 'kit'], lead_date: '2026-12-20T15:05', old_question: 'yes', telecrm_link: 'https://t.example' },
  }, { fields });
  const { main, rest } = detailsToShow(all);
  assert.deepEqual(find(main, 'agri_role').tags, ['एफपीओ / एफपीसी FPO / FPC']);
  assert.deepEqual(find(main, 'service_needed').tags, ['Soil Doctor Clinic Setup', 'Kit']);
  assert.match(find(main, 'lead_date').text, /^20 Dec 2026, 3:05\s?pm$/i);
  assert.deepEqual(find(rest, 'source').tags, ['Instagram']);
  assert.equal(find(rest, 'address').text, '4 Mandi Road, Sewal');
  assert.equal(find(rest, 'old_question').text, 'yes', 'a question switched off since still shows its answer');
  assert.ok(find(rest, 'website') && find(rest, 'budget'));
  assert.equal(find(rest, 'telecrm_link'), undefined, 'kept under Source & owners');
  assert.equal(rest[0].key, 'contact', 'headed by the shop: the missing name is shown as a gap');
});

test('the first call description is the form’s note, or the notes the lead came in with', () => {
  const imported = { type: 'IMPORT_NOTE', subject: 'Notes from TeleCRM', body: 'fpo\ndetails sent' };
  const leftover = { type: 'IMPORT_NOTE', subject: 'Notes from TeleCRM', body: 'Event: Kisan Mela' };
  const later = { type: 'IMPORT_NOTE', subject: 'Notes from TeleCRM', body: 'a later import' };
  // the timeline is newest first
  assert.equal(firstCallNote([later, leftover, imported], fields), 'fpo\ndetails sent');
  assert.equal(firstCallNote([leftover, { ...leftover, body: 'Lost reason: price' }, { type: 'IMPORT_NOTE', subject: 'Imported from TeleCRM' }], fields), '');
  assert.equal(firstCallNote([{ type: 'NOTE', subject: 'Met them', body: 'Met them' }, { type: 'NOTE', subject: 'First call', body: 'Wants a price' }, imported], fields), 'Wants a price');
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
