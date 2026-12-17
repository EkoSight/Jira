import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendPage, applyRefresh, createCountdown, createWriteLog, firstBoard, isOverdue, moreCount, refreshPlan, shownIds,
  unownedLinks, withCard, withoutCard,
} from '../src/components/teamwork/boardState.js';
import { peopleMatch } from '../src/lib/teamWork.js';

// Made-up people only. The shapes follow real GET /team-work/board answers
// (captured from a seeded run): people with counts { open, overdue }, tasks
// and more; unowned with tasks, more, total, department_id, project_id and
// narrowed; and, by mode, gone (user_ids) or remaining with offset null (exclude_ids).

const card = (id, extra = {}) => ({ id, ref: `TW-${id}`, title: `Sample card ${id}`, stage: 'todo', due_date: null, ...extra });
const late = (id) => card(id, { group: 'overdue', health: { code: 'OVERDUE', overdue_ms: 86_400_000 }, due_date: '2026-12-10T10:00:00.000Z' });
const person = (id, name, tasks, extra = {}) => ({
  id,
  full_name: name,
  avatar_color: '#2a78d6',
  job_title: null,
  department_id: 1,
  department_name: 'Sample Operations',
  counts: { open: tasks.length, overdue: tasks.filter(isOverdue).length },
  tasks,
  more: 0,
  ...extra,
});

const ANA = person(4, 'Sample Ana', [late(14), card(15)]);
const BEN = person(3, 'Sample Ben', [card(1)]);
const CAL = person(6, 'Sample Cal', [late(24)]);
const DEE = person(2, 'Sample Dee', [card(19)]);
const EVE = person(5, 'Sample Eve', [card(21)]);

const firstPage = {
  people: [ANA, BEN, CAL],
  unowned: { tasks: [card(26), card(27)], more: 0, total: 2, department_id: null, project_id: null, narrowed: false },
  scope: 'everyone',
  total: 8,
  offset: 0,
  limit: 3,
  remaining: 5,
  has_more: true,
  gone: null,
  per_person: 25,
  partial: false,
};

const params = (href) => Object.fromEntries(new URL(href, 'http://x').searchParams);

// ---------------------------------------------------------------- the first page

test('firstBoard keeps the people, the No owner column and the total, and never pages by offset', () => {
  const board = firstBoard(firstPage);
  assert.deepEqual(shownIds(board), [4, 3, 6]);
  assert.equal(board.total, 8);
  assert.equal(board.unowned.total, 2);
  assert.equal(board.partial, false);
  assert.equal('next' in board, false, 'no offset cursor is kept');
  assert.equal(moreCount(board), 5);
});

test('firstBoard copes with an empty answer', () => {
  const board = firstBoard({});
  assert.deepEqual(board.people, []);
  assert.equal(board.unowned, null);
  assert.equal(board.total, 0);
  assert.equal(moreCount(board), 0);
});

// ---------------------------------------------------------------- Show more people (exclude_ids)

test('appendPage adds the next people after the ones on screen, never twice, and the button agrees with remaining', () => {
  const board = firstBoard(firstPage);
  // the answer to exclude_ids=4,3,6 after a hand-over moved Ben up: the server never repeats them, but even if it did…
  const answer = { people: [DEE, BEN, EVE, EVE], total: 8, offset: null, limit: 3, remaining: 2, has_more: true, gone: null };
  const { board: next, added } = appendPage(board, answer);
  assert.deepEqual(shownIds(next), [4, 3, 6, 2, 5]);
  assert.deepEqual(added.map((p) => p.id), [2, 5]);
  assert.equal(next.total, 7, 'what is on screen plus what remains');
  assert.equal(moreCount(next), 2);
  assert.equal(next.unowned, board.unowned, 'the No owner column is left as it is');
});

test('appendPage falls back to the total when the answer has no remaining', () => {
  const board = firstBoard(firstPage);
  const { board: next } = appendPage(board, { people: [DEE], total: 9 });
  assert.equal(next.total, 9);
  assert.equal(moreCount(next), 5);
});

test('the first person appendPage adds is the first new column, where Show more people puts the focus', () => {
  const board = firstBoard(firstPage);
  // the server repeats Ben (already on screen) before the new people: the focus still goes to Dee, never back to Ben
  const { added } = appendPage(board, { people: [BEN, DEE, EVE], remaining: 0 });
  assert.equal(added[0].id, 2);
  // nobody new: no column to focus, so the page falls back to the board itself
  assert.equal(appendPage(board, { people: [BEN], remaining: 0 }).added[0], undefined);
});

test('appendPage with remaining 0 hides the button even when the old total was larger', () => {
  const board = { ...firstBoard(firstPage), total: 12 };
  const { board: next } = appendPage(board, { people: [DEE], total: 12, remaining: 0 });
  assert.equal(moreCount(next), 0);
});

// ---------------------------------------------------------------- the column refresh (user_ids, gone)

test('refreshPlan asks only for person columns on screen, and for No owner when it is on screen', () => {
  const board = firstBoard(firstPage);
  assert.deepEqual(refreshPlan(board, ['none', 4, '4', 99, null]), { userIds: ['4'], unowned: true });
  assert.deepEqual(refreshPlan(board, [3, 6]), { userIds: ['3', '6'], unowned: false });
  assert.deepEqual(refreshPlan({ ...board, unowned: null }, ['none']), { userIds: [], unowned: false });
  assert.deepEqual(refreshPlan(null, [4]), { userIds: [], unowned: false });
});

test('applyRefresh puts fresh columns back in place and drops the ones the server lists as gone', () => {
  // the real case: a project-filtered board, Ana was in only through her card in the project, and handed it to Eve
  const board = { people: [CAL, BEN, ANA, EVE], unowned: firstPage.unowned, total: 4, partial: false };
  const evesNow = person(5, 'Sample Eve', [card(21), card(14)]);
  const answer = { people: [evesNow], gone: [4], total: 3, unowned: { tasks: [card(28)], more: 0, total: 1, department_id: null, project_id: 1, narrowed: false } };
  const next = applyRefresh(board, answer, { unowned: true });
  assert.deepEqual(shownIds(next), [6, 3, 5], 'Ana is gone, everyone else keeps their place');
  assert.equal(next.people[2], evesNow);
  assert.equal(next.people[0], CAL, 'columns not asked for stay as they are');
  assert.equal(next.total, 3);
  assert.deepEqual(next.unowned.tasks.map((t) => t.id), [28]);
});

test('applyRefresh leaves No owner alone unless it was asked for, and copes with an older answer without gone', () => {
  const board = firstBoard(firstPage);
  const answer = { people: [person(4, 'Sample Ana', [card(15)])], total: 8, unowned: { tasks: [], more: 0, total: 0 } };
  const next = applyRefresh(board, answer);
  assert.equal(next.unowned, board.unowned);
  assert.equal(next.people[0].tasks.length, 1);
  assert.deepEqual(shownIds(next), [4, 3, 6]);
});

test('applyRefresh does not paint an older answer over a newer change, column by column', () => {
  const log = createWriteLog();
  const board = firstBoard(firstPage);
  // hand-over 1 (Ana → Ben) asks for both columns
  log.stamp([4, 3]);
  const asked = log.now();
  // before it answers, hand-over 2 (Ben → Cal) changes Ben again
  log.stamp([3, 6]);
  const answer = { people: [person(4, 'Sample Ana', [card(15)]), person(3, 'Sample Ben', [card(1), late(14)])], gone: [3], total: 7 };
  const next = applyRefresh(board, answer, { isFresh: (id) => log.fresh(asked, id), quiet: log.quiet(asked) });
  assert.equal(next.people[0].tasks.length, 1, 'Ana is fresh: refreshed');
  assert.equal(next.people[1], BEN, 'Ben changed again since: kept, and not dropped as gone');
  assert.equal(next.total, 8, 'something changed since: the old total is kept');
});

test('applyRefresh keeps the board when there is nothing to fold in', () => {
  const board = firstBoard(firstPage);
  assert.equal(applyRefresh(board, null), board);
  assert.equal(applyRefresh(null, { people: [] }), null);
});

// ---------------------------------------------------------------- the hand-over picker after a drop

test('the person a card was dropped on is found past the picker limit, and only while they match the search', () => {
  // 60 made-up people; the one dropped on sorts last, past the first 50
  const users = Array.from({ length: 59 }, (_, i) => ({ id: 100 + i, full_name: `Sample Bulk ${String(i).padStart(2, '0')}`, department_name: 'Sample Operations' }));
  const dropped = { id: 7, full_name: 'Sample Zed', department_name: 'Sample Field' };
  const all = [...users, dropped];
  const listed = peopleMatch(all, '', { excludeIds: [4] });
  assert.equal(listed.length, 50);
  assert.equal(listed.some((u) => u.id === 7), false, 'the limit alone would leave them out');
  // what the dialog adds back
  assert.deepEqual(peopleMatch([dropped], '', { excludeIds: [4] }), [dropped]);
  assert.deepEqual(peopleMatch([dropped], 'zed', { excludeIds: [4] }), [dropped]);
  assert.deepEqual(peopleMatch([dropped], 'bulk', { excludeIds: [4] }), [], 'a search for someone else leaves them out');
  assert.deepEqual(peopleMatch([dropped], '', { excludeIds: [7] }), [], 'never the card’s own owner');
  assert.deepEqual(peopleMatch([{ ...dropped, is_active: false }], '', {}), [], 'never someone switched off');
});

// ---------------------------------------------------------------- the write log

test('createWriteLog: an answer is fresh for a column until a later change to it; "*" makes every column older', () => {
  const log = createWriteLog();
  assert.equal(log.now(), 0);
  const a = log.stamp([4, 'none']);
  assert.equal(log.fresh(a, 4), true);
  assert.equal(log.fresh(a, 'none'), true);
  assert.equal(log.fresh(0, 4), false);
  assert.equal(log.fresh(0, 3), true, 'a column nobody changed');
  assert.equal(log.quiet(a), true);
  log.stamp([3]);
  assert.equal(log.quiet(a), false);
  assert.equal(log.fresh(a, 4), true);
  assert.equal(log.fresh(a, 3), false);
  const b = log.now();
  log.stamp('*');
  assert.equal(log.fresh(b, 4), false);
  assert.equal(log.fresh(b, 99), false);
  assert.equal(log.fresh(log.now(), 99), true);
});

// ---------------------------------------------------------------- moving cards

test('withoutCard and withCard move a card between columns and keep open and overdue counts right', () => {
  const board = firstBoard(firstPage);
  const moved = withCard(withoutCard(board, 4, 14), 3, late(14));
  assert.deepEqual(moved.people[0].tasks.map((t) => t.id), [15]);
  assert.deepEqual(moved.people[0].counts, { open: 1, overdue: 0 });
  assert.deepEqual(moved.people[1].tasks.map((t) => t.id), [14, 1], 'the overdue card goes first');
  assert.deepEqual(moved.people[1].counts, { open: 2, overdue: 1 });
  assert.equal(withoutCard(board, 4, 999).people[0], board.people[0], 'a card not there changes nothing');
});

test('withCard and withoutCard on No owner, never twice', () => {
  const board = firstBoard(firstPage);
  const back = withCard(board, 'none', card(26));
  assert.deepEqual(back.unowned.tasks.map((t) => t.id).sort(), [26, 27]);
  assert.deepEqual(withoutCard(board, 'none', 26).unowned.tasks.map((t) => t.id), [27]);
  const none = { ...board, unowned: null };
  assert.equal(withCard(none, 'none', card(1)), none);
});

// ---------------------------------------------------------------- Undo's countdown

test('createCountdown pauses and resumes with the time that was left', () => {
  let t = 1000;
  const clock = createCountdown(10_000, () => t);
  assert.equal(clock.start(), 10_000);
  t += 4000;
  assert.equal(clock.left(), 6000);
  assert.equal(clock.pause(), 6000);
  t += 60_000; // paused while the pointer is over it, or it has the focus
  assert.equal(clock.left(), 6000);
  assert.equal(clock.start(), 6000);
  t += 7000;
  assert.equal(clock.pause(), 0, 'never below zero');
  assert.equal(clock.pause(), 0, 'pausing twice changes nothing');
});

// ---------------------------------------------------------------- No owner's links to the Board

test('unownedLinks carry the department and project the column is narrowed to', () => {
  // the In my departments option, held to one department
  const dept = unownedLinks({ tasks: [], more: 30, department_id: 1, project_id: null, narrowed: false }, { scope: 'departments' });
  assert.equal(dept.narrowed, false);
  assert.equal(dept.note, null);
  assert.deepEqual(params(dept.links[0].href), { assignee_id: 'none', stage: params(dept.links[0].href).stage, department_id: '1' });
  assert.equal(params(dept.links[1].href).assignee_id, 'inactive');
  assert.equal(params(dept.links[1].href).department_id, '1');
  assert.equal(dept.links[0].label, 'Cards with no owner on the Board');
  assert.ok(dept.links[0].href.startsWith('/board?'));

  // a project filter
  const proj = unownedLinks({ tasks: [], more: 30, department_id: null, project_id: 1, narrowed: false }, { project_id: '1' });
  assert.equal(params(proj.links[0].href).project_id, '1');
  assert.equal(params(proj.links[0].href).department_id, undefined);
});

test('unownedLinks say so when one Board filter cannot repeat the narrowing', () => {
  const wide = unownedLinks({ tasks: [], more: 30, department_id: null, project_id: null, narrowed: true }, { scope: 'projects', department_id: '' });
  assert.equal(wide.narrowed, true);
  assert.equal(wide.links[0].label, 'Open all cards with no owner on the Board');
  assert.match(wide.links[1].label, /^Open all cards whose owner is switched off/);
  assert.equal(wide.note, 'The Board shows a wider list than this column.');
  assert.equal(params(wide.links[0].href).department_id, undefined);
  assert.equal(params(wide.links[0].href).project_id, undefined);
});

test('unownedLinks fall back to the filters on screen for an older answer', () => {
  const old = unownedLinks({ tasks: [], more: 30 }, { department_id: '2', project_id: '7' });
  assert.equal(old.narrowed, false);
  assert.equal(params(old.links[0].href).department_id, '2');
  assert.equal(params(old.links[0].href).project_id, '7');
  const none = unownedLinks(null, {});
  assert.equal(params(none.links[0].href).department_id, undefined);
});
