import test from 'node:test';
import assert from 'node:assert/strict';
import { monthWords, patternWords, usesJoining } from '../src/lib/employeeIds.js';

test('an employee ID pattern in words', () => {
  assert.equal(patternWords('EKO{YY}{MM}{NNN}'), 'EKO, the year (21) and month (04) of joining, then a 3-digit number counting up within that month');
  assert.equal(patternWords('EKO{YYYY}{MM}{NNN}'), 'EKO, the year (2021) and month (04) of joining, then a 3-digit number counting up within that month');
  assert.equal(patternWords('EKO-{NNN}'), 'EKO, then a 3-digit running number');
  assert.equal(monthWords('2021-04-15'), 'April 2021');
  assert.equal(monthWords(''), '');
  assert.equal(usesJoining('EKO{YY}{MM}{NNN}'), true);
  assert.equal(usesJoining('EKO-{NNN}'), false);
});
