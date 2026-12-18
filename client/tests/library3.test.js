import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DRAG_TYPE, SEND_MAX, allClear, blankKeyDate, checkupLines, dateLine, dateTone, datePhrase, dragData, dragIds, dropMoves, groupDates,
  groupRecords, keyDateBody, keyDateForm, keyDateProblem, readDrag, recordWord, remindStart, remindWords, sendLabel, sendProblem,
  taskDefaults, todoInput, togglePick, workDay, workTitle,
} from '../src/lib/libraryWork.js';

// Made-up documents and people only (Sample Example supply contract, Ana Example, Priya Sample).

const row = (over = {}) => ({
  key: 'expires_on:12', source: 'expires_on', label: 'Ends on', date: '2027-03-31', in_days: 30, overdue: false, key_date: null,
  item: { id: 12, title: 'Sample Example supply contract', limited: true }, work_title: 'Renewal due: see Library', ...over,
});

// ---------------------------------------------------------------- the Dates view

test('dates: grouped nearest first, passed key dates first, empty groups left out', () => {
  const groups = groupDates([row({ in_days: -2 }), row({ in_days: 3 }), row({ in_days: 7 }), row({ in_days: 45 }), row({ in_days: 'x' })]);
  assert.deepEqual(groups.map((g) => [g.key, g.rows.length]), [['overdue', 1], ['week', 2], ['later', 1]]);
  assert.equal(groups[0].label, 'Passed, not marked done');
  assert.deepEqual(groupDates([]), []);
});

test('dates: the line under a row and its tone', () => {
  assert.equal(dateLine(row()), 'Ends on 31 Mar 2027 · in 30 days');
  assert.equal(dateLine(row({ label: 'Reply due', date: '2027-01-02', in_days: -3 })), 'Reply due 2 Jan 2027 · 3 days ago');
  assert.equal(dateLine(row({ in_days: 0 })), 'Ends on 31 Mar 2027 · today');
  assert.equal(dateTone(-1), 'critical');
  assert.equal(dateTone(7), 'warning');
  assert.equal(dateTone(8), 'neutral');
  assert.equal(datePhrase({ source: 'key', key_kind: 'HEARING' }, 1), 'has a hearing tomorrow');
});

test('make a task: the general title in a limited place, the date as the deadline, never in the past, no title in the description', () => {
  const d = taskDefaults(row(), '2027-03-01');
  assert.deepEqual(d, {
    title: 'Renewal due: see Library',
    due_date: '2027-03-31T18:00',
    description: 'From the Library: /library/d/12 (it opens only for people who can see the document).',
  });
  assert.ok(!d.description.includes('supply contract'));
  assert.equal(taskDefaults(row({ date: '2027-02-01' }), '2027-03-01').due_date, '2027-03-01T18:00', 'a passed date: today');
  assert.equal(workTitle({ source: 'expires_on', title: 'Sample brand deck', limited: false }), 'Renewal due: Sample brand deck');
  assert.equal(workTitle({ source: 'key', key_kind: 'REPLY_DUE', title: 'Sample patent', limited: true }), 'Reply due: see Library');
});

test('to-dos and Remind me: on the reminder\'s own day before the date, never before today', () => {
  assert.equal(workDay(row(), '2027-03-01'), '2027-03-24', '7 days before');
  assert.equal(workDay(row({ key_date: { remind_days: 14 } }), '2027-03-01'), '2027-03-17');
  assert.equal(workDay(row({ key_date: { remind_days: 0 } }), '2027-03-01'), '2027-03-31');
  assert.equal(workDay(row(), '2027-03-28'), '2027-03-28');
  assert.deepEqual(todoInput(row(), '2027-03-01'), {
    title: 'Renewal due: see Library', planned_on: '2027-03-24', note: 'From the Library: /library/d/12', read_ref: false,
  });
  assert.equal(remindStart(row(), '2027-03-01'), '2027-03-24T09:00');
});

// ---------------------------------------------------------------- key dates

test('key dates: the form checks what the server checks', () => {
  const blank = blankKeyDate();
  assert.equal(keyDateProblem(blank), 'Choose the date');
  assert.equal(keyDateProblem({ ...blank, kind: 'LUNCH', due_on: '2027-03-31' }), 'Choose what the date is');
  assert.equal(keyDateProblem({ ...blank, due_on: '2027-02-30' }), 'That date does not exist');
  assert.equal(keyDateProblem({ ...blank, due_on: '2027-03-31', remind_days: '400' }), 'Remind 0 to 365 days before');
  assert.equal(keyDateProblem({ ...blank, due_on: '2027-03-31', remind_days: '-1' }), 'Remind 0 to 365 days before');
  assert.equal(keyDateProblem({ ...blank, due_on: '2027-03-31', note: 'see https://example.com' }), 'Leave web addresses out of the note');
  assert.equal(keyDateProblem({ ...blank, due_on: '2027-03-31', note: 'x'.repeat(301) }), 'Keep the note to 300 characters');
  assert.equal(keyDateProblem({ ...blank, due_on: '2027-03-31' }), null);
  assert.deepEqual(keyDateBody({ kind: 'HEARING', due_on: '2027-03-31', remind_days: '7', note: '  ' }), { kind: 'HEARING', due_on: '2027-03-31', remind_days: 7, note: null });
  assert.deepEqual(keyDateForm({ kind: 'RENEWAL', due_on: '2027-03-31', remind_days: 30, note: null }), { kind: 'RENEWAL', due_on: '2027-03-31', remind_days: '30', note: '' });
  assert.equal(remindWords(14), 'Reminder 14 days before');
  assert.equal(remindWords(1), 'Reminder 1 day before');
  assert.equal(remindWords(0), 'Reminder on the day');
});

// ---------------------------------------------------------------- Where it's used

test('links: the picker groups records by kind and leaves out what is linked already', () => {
  const groups = groupRecords([
    { type: 'TASK', id: 1, label: 'LB-1 Sample filing follow-up' },
    { type: 'ACCOUNT', id: 5, label: 'Sample Example Foundation' },
    { type: 'TASK', id: 2, label: 'LB-2 Sample sales pack' },
    { type: 'TASK', id: 2, label: 'LB-2 Sample sales pack' },
    { type: 'TODO', id: 9, label: 'Not a kind that links' },
  ], [{ entity_type: 'TASK', entity_id: 1 }]);
  assert.deepEqual(groups.map((g) => [g.type, g.label, g.rows.map((r) => r.id)]), [['ACCOUNT', 'Organization', [5]], ['TASK', 'Task', [2]]]);
  assert.equal(recordWord('KEY_RESULT'), 'Key result');
  assert.equal(recordWord('NOPE'), 'Record');
});

// ---------------------------------------------------------------- Send to a colleague

test('send: pick and unpick, at most 20; the note never holds an address', () => {
  assert.deepEqual(togglePick([1, 2], 3), [1, 2, 3]);
  assert.deepEqual(togglePick([1, 2], 2), [1]);
  const full = Array.from({ length: SEND_MAX }, (_, i) => i + 1);
  assert.equal(togglePick(full, 99).length, SEND_MAX);
  assert.equal(sendProblem([]), 'Choose at least one colleague');
  assert.equal(sendProblem([1], 'see https://example.com'), 'Leave web addresses out of the note');
  assert.equal(sendProblem([1], 'x'.repeat(301)), 'Keep the note to 300 characters');
  assert.equal(sendProblem([1], 'For the reply next month'), null);
  assert.equal(sendLabel(1), 'Send');
  assert.equal(sendLabel(3), 'Send to 3 people');
});

// ---------------------------------------------------------------- Check-ups

test('check-ups: one space in short phrases, the most pressing first', () => {
  assert.deepEqual(checkupLines({ flags: 2, by_code: { PAST_END_DATE: 1, OLD_DRAFT: 3 }, dates_soon: 3, no_link: 1 }), [
    '2 reports or alerts to look at', '1 document past its end date', '3 documents left as drafts for a long time',
    '1 document with no link left', '3 dates in the next 30 days',
  ]);
  assert.deepEqual(checkupLines({ flags: 1, by_code: { WIDER_AT_GOOGLE: 2 }, dates_soon: 1 }), [
    '1 report or alert to look at', '2 documents shared more widely at Google than expected', '1 date in the next 30 days',
  ]);
  assert.deepEqual(checkupLines({}), []);
  assert.equal(allClear({ needs_look: 0, dates_soon: 0, no_link: 0 }), true);
  assert.equal(allClear({ needs_look: 1 }), false);
});

// ---------------------------------------------------------------- drag to move

test('drag to move: only documents that can move; a selected one brings the others selected', () => {
  const a = { id: 3, can: { move: true }, space: { id: 1 }, folder: null };
  const b = { id: 4, can: { move: true }, space: { id: 1 }, folder: { id: 7 } };
  const c = { id: 5, can: { move: false }, space: { id: 1 }, folder: null };
  assert.deepEqual(dragIds(a, [a, b, c], new Set()), [3]);
  assert.deepEqual(dragIds(a, [a, b, c], new Set([3, 4, 5])), [3, 4]);
  assert.deepEqual(dragIds(c, [a, b, c], new Set([5])), []);
  assert.deepEqual(readDrag(dragData([3, 4])), [3, 4]);
  assert.deepEqual(readDrag('https://docs.google.com/x'), []);
  assert.deepEqual(readDrag(JSON.stringify({ items: ['2', -1, 'x'] })), [2]);
  assert.equal(DRAG_TYPE, 'application/x-taskflow-library-items');
  assert.equal(dropMoves([a], { space_id: 1, folder_id: null }), false, 'already there');
  assert.equal(dropMoves([a, b], { space_id: 1, folder_id: 7 }), true);
  assert.equal(dropMoves([], { space_id: 1 }), false);
});
