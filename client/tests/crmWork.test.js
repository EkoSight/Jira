import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dueState, durationWords, exactTime, importedAttempts, pinProblem, reminderWords,
} from '../src/lib/crmWork.js';

test('a PIN code is checked for shape only', () => {
  assert.equal(pinProblem(''), null);
  assert.equal(pinProblem('452001'), null);
  assert.equal(pinProblem('452 001'), null);
  assert.match(pinProblem('045200'), /six digits/);
  assert.match(pinProblem('45200'), /six digits/);
  assert.match(pinProblem('45200A'), /six digits/);
});

test('a call time shows seconds and the time zone', () => {
  assert.match(exactTime('2026-11-13T11:45:42Z'), /13 Nov 2026, 5:15:42\s?pm IST/i);
  assert.equal(exactTime(null), '');
  assert.equal(durationWords(245), '4m 05s');
  assert.equal(durationWords(45), '45s');
  assert.equal(durationWords(null), '—');
});

test('reminder choices read as a sentence', () => {
  assert.equal(reminderWords([5, 30, 15], ['APP', 'CHAT']), '30, 15 and 5 minutes before, in TaskFlow and Google Chat');
  assert.equal(reminderWords([10], ['APP']), '10 minutes before, in TaskFlow');
  assert.equal(reminderWords([], ['APP']), 'No reminders');
});

test('due now and overdue', () => {
  const now = Date.parse('2026-11-13T10:00:00Z');
  assert.equal(dueState('2026-11-13T10:03:00Z', now), 'DUE_NOW');
  assert.equal(dueState('2026-11-13T09:57:00Z', now), 'DUE_NOW');
  assert.equal(dueState('2026-11-13T09:50:00Z', now), 'OVERDUE');
  assert.equal(dueState('2026-11-13T11:00:00Z', now), 'AHEAD');
  assert.equal(dueState(null, now), null);
});

test('imported attempts are those beyond the outbound calls on record', () => {
  const calls = [{ direction: 'OUTBOUND' }, { direction: 'OUTBOUND', voided_at: '2026-11-13' }, { direction: 'INBOUND' }];
  assert.equal(importedAttempts({ call_attempts: 3 }, calls), 2);
  assert.equal(importedAttempts({ call_attempts: 1 }, calls), 0);
  assert.equal(importedAttempts({ call_attempts: 0 }, []), 0);
});

test('short times in India time', async () => {
  const { indiaTime } = await import('../src/lib/crmWork.js');
  assert.match(indiaTime('2026-11-13T11:45:42Z'), /13 Nov,? 5:15\s?pm/i);
  assert.equal(indiaTime(null), '');
});

test('follow-up reminders by email read plainly', () => {
  assert.equal(reminderWords([15], ['APP', 'EMAIL']), '15 minutes before, in TaskFlow and by email');
  assert.equal(reminderWords([15], ['EMAIL']), '15 minutes before, by email');
  assert.equal(reminderWords([30, 5], ['APP', 'CHAT', 'EMAIL']), '30 and 5 minutes before, in TaskFlow and Google Chat and by email');
});
