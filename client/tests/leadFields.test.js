import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldValueLabel, offeredChoices } from '../src/lib/sales.js';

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
