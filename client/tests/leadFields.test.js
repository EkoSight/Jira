import test from 'node:test';
import assert from 'node:assert/strict';
import { closesLead, fieldValueLabel, offeredChoices, stageGroups } from '../src/lib/sales.js';

const field = { type: 'SELECT', options: [{ value: 'a', label: 'Retailer' }, { value: 'b', label: 'Student', retired: true }] };

test('a retired choice is offered only where it is already the answer, and still reads in words', () => {
  assert.deepEqual(offeredChoices(field, null).map((o) => o.value), ['a']);
  assert.deepEqual(offeredChoices(field, 'b').map((o) => o.value), ['a', 'b']);
  assert.deepEqual(offeredChoices({ ...field, type: 'MULTI_SELECT' }, ['b']).map((o) => o.value), ['a', 'b']);
  assert.equal(fieldValueLabel(field, 'b'), 'Student');
});

test('a date and time shows the clock time that was typed, wherever it is read', () => {
  assert.match(fieldValueLabel({ type: 'DATETIME' }, '2026-12-20T15:05'), /^20 Dec 2026, 3:05\s?pm$/i);
  assert.equal(fieldValueLabel({ type: 'DATETIME' }, null), '');
});

test('a lead’s statuses are grouped as they are offered; a removed one only where it is the lead’s own', () => {
  const s = (id, label, lifecycle, outcome, is_active = true) => ({ id, label, lifecycle, outcome, is_active });
  const statuses = [s(1, 'Fresh', 'NEW', 'NONE'), s(2, 'Busy', 'CONTACTED', 'NOT_CONNECTED'), s(3, 'Hot', 'QUALIFIED', 'CONNECTED'),
    s(4, 'Wrong number', 'DISQUALIFIED', 'NOT_CONNECTED'), s(5, 'Won', 'WON', 'CONNECTED'), s(6, 'Old one', 'NURTURE', 'CONNECTED', false)];
  const shown = (id) => stageGroups(statuses, id).map(([key, , list]) => [key, list.map((x) => x.label)]);
  assert.deepEqual(shown(null), [['NONE', ['Fresh']], ['NOT_CONNECTED', ['Busy']], ['CONNECTED', ['Hot']], ['CLOSE', ['Wrong number', 'Won']]]);
  assert.deepEqual(shown(6)[2], ['CONNECTED', ['Hot', 'Old one']]);
  assert.deepEqual(stageGroups(undefined), []);
  assert.equal(closesLead(statuses[3]), true);
  assert.equal(closesLead(statuses[2]), false);
});
