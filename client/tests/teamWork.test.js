import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CARD_COUNTS, OPEN_STAGES, countLink, countOf, countQuery,
} from '../../shared/teamWork.js';
import { MY_GROUPS, applyDueFilter, clock as deadlineClock } from '../../shared/deadlineHealth.js';
import {
  accessCacheKey, accessFailure, attentionList, boardLink, chooseScope, connectionWords, countLinks, countsFromTasks,
  decisionsText, figureLines, firstName, groupedForList, handOverPlan, handOverWords, isPersonId, managedItems, memberQuestion,
  followerNote, moveTargets, openCardsLink, opensPersonPage, partialNote, peopleMatch, peopleSummary, personLink, personName,
  possessive, refusedNote, relationCounts, relationWords, reviewLabel, scopeOptions, severityLabel, shouldCheckMembership,
  sortAttention, sortPeople, statusColumns, summaryText, trendOf, undoBody, updateWords, viaLines, viaText, waitingNote,
  wipNote, loadWords,
} from '../src/lib/teamWork.js';

// Made-up people only.
const ADMIN = { id: 1, full_name: 'Sample Admin' };
const ANA = { id: 11, full_name: 'Ana Example', department_name: 'Design', job_title: 'Designer' };
const SAM = { id: 12, full_name: 'Sam Sample', department_name: 'Sales', job_title: 'Account lead' };

const params = (href) => Object.fromEntries(new URL(href, 'http://x').searchParams);

// ---------------------------------------------------------------- shared counts

test('countOf reads open and supporting directly, and adds up the groups behind each count', () => {
  const counts = { open: 9, supporting: 4, groups: { overdue: 2, today: 1, upcoming: 3, blocked: 1, undated: 2 } };
  assert.equal(countOf(counts, 'open'), 9);
  assert.equal(countOf(counts, 'supporting'), 4);
  assert.equal(countOf(counts, 'overdue'), 2);
  assert.equal(countOf(counts, 'next7'), 4, 'next 7 days is today plus upcoming');
  assert.equal(countOf(counts, 'blocked'), 1);
  assert.equal(countOf(counts, 'undated'), 2, 'any My tasks group key works');
  assert.equal(countOf(counts, 'later'), 0);
  assert.equal(countOf(null, 'open'), 0);
  assert.equal(countOf({ open: 1 }, 'overdue'), 0, 'no groups is zero, not an error');
});

test('countQuery gives the Board filters for each count, narrowed to a project when asked', () => {
  assert.deepEqual(countQuery('open', 7), { assignee_id: '7', stage: OPEN_STAGES.join(',') });
  assert.deepEqual(countQuery('supporting', 7), { supporter_id: '7', stage: OPEN_STAGES.join(',') });
  assert.deepEqual(countQuery('next7', 7), { assignee_id: '7', due: 'next7', exclude_stage: 'blocked' });
  assert.deepEqual(countQuery('overdue', 7, { projectId: 3 }), { due: 'overdue', exclude_stage: 'blocked', assignee_id: '7', project_id: '3' });
  assert.deepEqual(countQuery('blocked', 7), { stage: 'blocked', assignee_id: '7' });
  assert.throws(() => countQuery('nonsense', 7));
});

test('countLink for a My tasks group is exactly the link My tasks already uses for that group', () => {
  for (const group of MY_GROUPS) {
    assert.equal(countLink(group.key, 42), boardLink(group, 'OWNER', 42), group.key);
  }
  assert.equal(countLink('open', 5, { projectId: 2 }), `/board?assignee_id=5&stage=${encodeURIComponent(OPEN_STAGES.join(','))}&project_id=2`);
});

test('countLinks gives the four card counts in order, each with its number and Board link', () => {
  const counts = { open: 5, groups: { overdue: 1, today: 1, upcoming: 1, blocked: 2 } };
  const links = countLinks(counts, 9);
  assert.deepEqual(links.map((l) => l.key), CARD_COUNTS.map((c) => c.key));
  assert.deepEqual(links.map((l) => l.value), [5, 1, 2, 2]);
  assert.deepEqual(links.map((l) => l.label), ['Open', 'Overdue', 'Next 7 days', 'Blocked']);
  assert.equal(links[1].href, countLink('overdue', 9));
});

// A Board stand-in: the owner, supporter and stage filters, then the shared deadline filter.
function boardRows(rows, query, c) {
  const stages = query.stage ? query.stage.split(',') : null;
  const narrowed = rows.filter((t) => (query.assignee_id == null || String(t.assignee_id) === query.assignee_id)
    && (query.supporter_id == null || (t.supporters || []).map(String).includes(query.supporter_id))
    && (!stages || stages.includes(t.stage)));
  return applyDueFilter(narrowed, query, c);
}

test('the counts worked out from a person\'s cards match what their Board links show', () => {
  const c = deadlineClock(new Date('2026-12-16T06:30:00Z'), { timezone: 'Asia/Kolkata' });
  const rows = [
    { id: 1, assignee_id: 11, stage: 'todo', due_date: '2026-12-15T10:00:00Z' }, // overdue
    { id: 2, assignee_id: 11, stage: 'in_progress', due_date: '2026-12-16T12:00:00Z' }, // today
    { id: 3, assignee_id: 11, stage: 'todo', due_date: '2026-12-19T10:00:00Z' }, // upcoming
    { id: 4, assignee_id: 11, stage: 'backlog', due_date: '2027-01-20T10:00:00Z' }, // later
    { id: 5, assignee_id: 11, stage: 'blocked', due_date: '2026-12-10T10:00:00Z' }, // blocked, not overdue
    { id: 6, assignee_id: 11, stage: 'todo', due_date: null }, // needs a date
    { id: 7, assignee_id: 11, stage: 'review', due_date: '2026-12-14T10:00:00Z' }, // overdue
    { id: 8, assignee_id: 11, stage: 'done', due_date: '2026-12-14T10:00:00Z' }, // finished: not counted
    { id: 9, assignee_id: 12, stage: 'todo', due_date: '2026-12-15T10:00:00Z', supporters: [11] }, // supporting
    { id: 10, assignee_id: 12, stage: 'cancelled', due_date: null, supporters: [11] }, // finished
  ];
  const mine = rows.map((t) => ({
    ...t,
    relation: t.assignee_id === 11 ? 'OWNER' : (t.supporters || []).includes(11) ? 'SUPPORTING' : null,
  })).filter((t) => t.relation);
  const counts = countsFromTasks(mine, c);
  assert.equal(counts.open, 7);
  assert.equal(counts.supporting, 1);
  assert.deepEqual(counts.groups, { overdue: 2, today: 1, upcoming: 1, later: 1, blocked: 1, undated: 1 });
  for (const key of ['open', 'supporting', 'overdue', 'next7', 'blocked', ...MY_GROUPS.map((g) => g.key)]) {
    assert.equal(boardRows(rows, countQuery(key, 11), c).length, countOf(counts, key), key);
  }
});

test('countsFromTasks uses the group the server sent when there is one', () => {
  const counts = countsFromTasks([
    { stage: 'todo', relation: 'OWNER', group: 'overdue' },
    { stage: 'todo', relation: 'OWNER', group: 'today' },
    { stage: 'todo', relation: 'SUPPORTING', group: 'overdue' },
    { stage: 'done', relation: 'OWNER', group: null },
  ]);
  assert.deepEqual(counts, { open: 2, supporting: 1, groups: { overdue: 1, today: 1 } });
});

test('openCardsLink lists a person\'s open cards, or the cards with no owner or a switched-off owner', () => {
  assert.deepEqual(params(openCardsLink('none')), { assignee_id: 'none', stage: OPEN_STAGES.join(',') });
  assert.deepEqual(params(openCardsLink('inactive', { projectId: 4 })), { assignee_id: 'inactive', stage: OPEN_STAGES.join(','), project_id: '4' });
});

// ---------------------------------------------------------------- whose work

test('scopeOptions offers only the viewer\'s options, in the shared order and words', () => {
  assert.deepEqual(scopeOptions({ scopes: ['projects', 'mine', 'everyone'] }), [
    { value: 'everyone', label: 'Everyone' },
    { value: 'mine', label: 'All my people' },
    { value: 'projects', label: 'In my projects' },
  ]);
  assert.deepEqual(scopeOptions(null), []);
});

test('chooseScope keeps an allowed option and falls back to the default with a note otherwise', () => {
  const access = { scopes: ['mine', 'reports'], default_scope: 'mine' };
  assert.deepEqual(chooseScope('reports', access), { scope: 'reports', refused: null });
  assert.deepEqual(chooseScope('everyone', access), { scope: 'mine', refused: 'everyone' });
  assert.deepEqual(chooseScope(null, access), { scope: 'mine', refused: null });
  assert.deepEqual(chooseScope('everyone', { scopes: [], default_scope: 'mine' }), { scope: null, refused: 'everyone' });
  assert.match(refusedNote('everyone', 'mine'), /You can't use “Everyone”, so this shows “All my people” instead/);
  assert.equal(refusedNote(null, 'mine'), null);
});

test('viaText names why someone is listed, two reasons at most, then "+N more"', () => {
  const via = [
    { kind: 'reports' },
    { kind: 'projects', id: 3, name: 'Website relaunch' },
    { kind: 'goals', id: 5, name: 'Grow sales' },
    { kind: 'projects', id: 3, name: 'Website relaunch' },
    { kind: 'unknown' },
  ];
  assert.deepEqual(viaLines(via), ['Reports to you', 'In your project Website relaunch', 'On your goal Grow sales']);
  assert.equal(viaText(via), 'Reports to you · In your project Website relaunch · +1 more');
  assert.equal(viaText([{ kind: 'departments', name: 'Design' }]), 'In your department Design');
  assert.equal(viaText([]), '');
});

test('sortPeople puts the most overdue first, then the most open, then by name', () => {
  const people = [
    { full_name: 'Sam Sample', counts: { open: 3, groups: { overdue: 1 } }, load: { load_percent: 40 } },
    { full_name: 'Ana Example', counts: { open: 5, groups: { overdue: 1 } }, load: { load_percent: 90 } },
    { full_name: 'Bea Example', counts: { open: 1, groups: {} }, load: null },
    { full_name: 'Cal Example', counts: { open: 2, groups: { overdue: 4 } }, load: { load_percent: 10 } },
  ];
  assert.deepEqual(sortPeople(people).map((p) => p.full_name), ['Cal Example', 'Ana Example', 'Sam Sample', 'Bea Example']);
  assert.deepEqual(sortPeople(people, 'load').map((p) => p.full_name), ['Ana Example', 'Sam Sample', 'Cal Example', 'Bea Example']);
  assert.deepEqual(sortPeople(people, 'name').map((p) => p.full_name), ['Ana Example', 'Bea Example', 'Cal Example', 'Sam Sample']);
  assert.equal(people[0].full_name, 'Sam Sample', 'the input is not reordered');
});

// ---------------------------------------------------------------- words

test('names: first name, possessive, and a switched-off person is still named', () => {
  assert.equal(firstName('Ana Example'), 'Ana');
  assert.equal(firstName(''), 'This person');
  assert.equal(possessive('Ana Example'), "Ana's");
  assert.equal(personName({ full_name: 'Sample Admin', is_active: false }), 'Sample Admin (switched off)');
  assert.equal(personName({ full_name: 'Sample Admin' }), 'Sample Admin');
  assert.equal(personName(null), '');
});

test('partialNote says how many of the person\'s open cards the viewer can open', () => {
  assert.equal(partialNote(3, 12), '3 of 12 open cards are ones you can open');
  assert.equal(partialNote(0, 1), '0 of 1 open card is one you can open');
  assert.equal(partialNote(3, null), 'Counts cover the cards you can open');
});

test('loadWords uses the hours only, never the load\'s own task figures', () => {
  assert.equal(loadWords({ load_basis: 'hours', committed_hours: 30, capacity_hours: 40, open_tasks: 9 }), '30h planned of 40h this week');
  assert.match(loadWords({ load_basis: 'hours_partial', committed_hours: 12, capacity_hours: 40 }), /^At least 12h of 40h/);
  assert.equal(loadWords({ load_basis: 'tasks', open_tasks: 9 }), '');
  assert.equal(loadWords(null), '');
});

test('figureLines shows done and on time for the last 30 days against the 30 days before', () => {
  assert.equal(trendOf(5, 3), 'up');
  assert.equal(trendOf(2, 3), 'down');
  assert.equal(trendOf(3, 3), 'same');
  assert.equal(trendOf(3, null), null);
  const [done, onTime] = figureLines({ done_30d: 12, prev_done_30d: 9, on_time_rate: 80, prev_on_time_rate: 90, on_time_30d: 8, late_30d: 2 });
  assert.equal(done.value, '12');
  assert.equal(done.trend, 'up');
  assert.equal(done.arrow, '↑');
  assert.equal(done.change, 'Up from 9 in the 30 days before');
  assert.equal(done.aria, 'Done, last 30 days: 12. Up from 9 in the 30 days before.');
  assert.equal(onTime.value, '80%');
  assert.equal(onTime.trend, 'down');
  assert.equal(onTime.change, 'Down from 90% in the 30 days before');
  assert.equal(onTime.detail, '8 on time, 2 late');
  const [, none] = figureLines({ done_30d: 0, on_time_rate: null });
  assert.equal(none.value, '—');
  assert.equal(none.change, 'No finished cards with a deadline yet');
  assert.deepEqual(figureLines(null), [], 'no figures when the viewer may not see them');
});

test('reviewLabel names the month\'s review', () => {
  assert.equal(reviewLabel('2026-12'), 'December review');
  assert.equal(reviewLabel('2026-01-01'), 'January review');
  assert.equal(reviewLabel(null), 'Open review');
});

test('connectionWords says how two people are connected', () => {
  assert.equal(connectionWords({ via: [{ kind: 'cards', count: 3 }, { kind: 'projects', count: 1 }] }), '3 shared cards · 1 shared project');
  assert.equal(connectionWords({ kinds: ['goals', 'goal', 'other'] }), 'Shared goals');
  assert.equal(connectionWords({}), '');
});

test('connectionWords reads the server\'s works_with shape: counts by kind, leaving out what is not shared', () => {
  // works_with as GET /team-work/people/:id sends it (captured from a seeded run)
  const worksWith = [
    { id: 6, full_name: 'Sample Field Lead', avatar_color: '#3b82f6', shared: 2, via: { cards: 0, projects: 1, goals: 1 }, can_open: true },
    { id: 5, full_name: 'Sample Member Lead', avatar_color: '#3b82f6', shared: 2, via: { cards: 1, projects: 1, goals: 0 }, can_open: true },
    { id: 2, full_name: 'Sample Manager', avatar_color: '#3b82f6', shared: 1, via: { cards: 0, projects: 0, goals: 1 }, can_open: true },
    { id: 4, full_name: 'Sample Report Two', avatar_color: '#3b82f6', shared: 1, via: { cards: 1, projects: 0, goals: 0 }, can_open: true },
  ];
  assert.deepEqual(worksWith.map(connectionWords), [
    '1 shared project · 1 shared goal',
    '1 shared card · 1 shared project',
    '1 shared goal',
    '1 shared card',
  ]);
  assert.equal(connectionWords({ via: { cards: 3, projects: 2, goals: 0 } }), '3 shared cards · 2 shared projects');
  assert.equal(connectionWords({ via: { cards: 0, projects: 0, goals: 0 } }), '', 'nothing shared says nothing');
  assert.equal(connectionWords({ via: null }), '');
});

test('personLink carries the section and the project or goal filter', () => {
  assert.equal(personLink(4), '/my-tasks/team/4');
  assert.equal(personLink(4, { projectId: 2, section: 'projects' }), '/my-tasks/team/4?section=projects&project_id=2');
  assert.equal(personLink(4, { objectiveId: 9 }), '/my-tasks/team/4?objective_id=9');
});

test('opensPersonPage: links elsewhere open a person page only when it opens for the viewer', () => {
  // with Everyone, every person (the server sends no list)
  const everyone = { can_use: true, everyone: true, people_ids: null };
  assert.equal(opensPersonPage(everyone, ANA.id), true);
  // without it, only the ids the server sent; the rest keep the Board link
  const partial = { can_use: true, everyone: false, people_ids: [ANA.id, 3] };
  assert.equal(opensPersonPage(partial, ANA.id), true);
  assert.equal(opensPersonPage(partial, String(ANA.id)), true, 'an id from the address bar is a string');
  assert.equal(opensPersonPage(partial, SAM.id), false);
  // no list (an older answer), no Team tasks, or no answer yet: never the person page
  assert.equal(opensPersonPage({ can_use: true, everyone: false }, ANA.id), false);
  assert.equal(opensPersonPage({ can_use: false, everyone: false, people_ids: [ANA.id] }, ANA.id), false);
  assert.equal(opensPersonPage(null, ANA.id), false);
  assert.equal(opensPersonPage(everyone, null), false);
});

test('isPersonId accepts a whole number above 0 only', () => {
  for (const ok of ['1', '42', 7]) assert.equal(isPersonId(ok), true, String(ok));
  for (const bad of ['abc', '0', '-1', '1.5', '', '01', ' 3', null, undefined]) assert.equal(isPersonId(bad), false, String(bad));
});

test('the Owns / Supports switch says how many are open and how many were done', () => {
  const tasks = [
    { id: 1, relation: 'OWNER', stage: 'todo' },
    { id: 2, relation: 'OWNER', stage: 'blocked' },
    { id: 3, relation: 'OWNER', stage: 'done' },
    { id: 4, relation: 'SUPPORTING', stage: 'in_progress' },
    { id: 5, stage: 'review' }, // no relation sent: their own
  ];
  const sides = relationCounts(tasks);
  assert.deepEqual(sides, { OWNER: { open: 3, done: 1 }, SUPPORTING: { open: 1, done: 0 } });
  assert.equal(relationWords(sides.OWNER), '3 open, 1 done');
  assert.equal(relationWords(sides.SUPPORTING), '1 open', 'no done cards: just the open ones');
  assert.equal(relationWords(relationCounts([]).OWNER), '0 open');
});

test('accessCacheKey changes with the person, their access and the Projects and Goals switches only', () => {
  const user = { id: 7, role: 'member', permissions: ['user.view', 'task.create'], department_id: 2, is_active: true, full_name: 'Sample Person' };
  const settings = { projects: { enabled: true }, okr: { enabled: true } };
  const key = accessCacheKey(user, settings);
  assert.equal(accessCacheKey(null, settings), null, 'signed out keeps nothing');
  assert.equal(accessCacheKey({ ...user, full_name: 'Sample Person Renamed' }, settings), key);
  assert.notEqual(accessCacheKey({ ...user, permissions: [...user.permissions, 'task.assign'] }, settings), key);
  assert.notEqual(accessCacheKey({ ...user, id: 8 }, settings), key);
  assert.notEqual(accessCacheKey(user, { ...settings, projects: { enabled: false } }), key);
  assert.notEqual(accessCacheKey(user, { ...settings, okr: { enabled: false } }), key);
});

// ---------------------------------------------------------------- handing over

test('handOverPlan sends exactly the new owner, and adds to the project only when asked and ticked', () => {
  const task = { id: 5, assignee_id: 11, follower_id: null, project_id: 3 };
  assert.deepEqual(handOverPlan({ task, toId: '12' }), { body: { assignee_id: 12 }, asksProject: false, followerStops: false });
  assert.deepEqual(handOverPlan({ task, toId: 12, memberAsk: { ask: true }, addToProject: false }).body, { assignee_id: 12 });
  assert.deepEqual(handOverPlan({ task, toId: 12, memberAsk: { ask: true }, addToProject: true }).body, { assignee_id: 12, add_assignee_to_project: true });
  assert.deepEqual(handOverPlan({ task, toId: 12, memberAsk: { ask: false }, addToProject: true }).body, { assignee_id: 12 }, 'no question, no membership');
  assert.deepEqual(handOverPlan({ task, toId: 12, memberAsk: { ask: true }, addToProject: 'yes' }).body, { assignee_id: 12 }, 'only a real tick counts');
  const followed = { ...task, follower_id: 12 };
  const plan = handOverPlan({ task: followed, toId: 12 });
  assert.deepEqual(plan.body, { assignee_id: 12, follower_id: null });
  assert.equal(plan.followerStops, true);
});

test('undoBody hands the card back, restores the follower, and never touches the project', () => {
  const task = { id: 5, assignee_id: 11, follower_id: 12 };
  assert.deepEqual(undoBody(task, handOverPlan({ task, toId: 13 })), { assignee_id: 11 });
  assert.deepEqual(undoBody(task, handOverPlan({ task, toId: 12 })), { assignee_id: 11, follower_id: 12 });
  assert.deepEqual(undoBody({ id: 6, assignee_id: null }, handOverPlan({ task: { id: 6 }, toId: 12, memberAsk: { ask: true }, addToProject: true })), { assignee_id: null });
});

test('the hand-over words say who gets told', () => {
  assert.deepEqual(handOverWords({ fromName: ANA.full_name, toName: SAM.full_name }), { route: 'From Ana to Sam', notice: 'Sam gets a notice; Ana is not told.' });
  assert.deepEqual(handOverWords({ fromName: null, toName: SAM.full_name }), { route: 'From no owner to Sam', notice: 'Sam gets a notice.' });
  assert.equal(memberQuestion(SAM.full_name, 'Website relaunch'), 'Also add Sam to Website relaunch? Members see every card in it.');
  assert.equal(followerNote(SAM.full_name), 'Sam stops following this card, because they will own it.');
});

test('shouldCheckMembership asks only for a project the viewer can see, with Projects on', () => {
  const on = { modules: { projects: true } };
  assert.equal(shouldCheckMembership({ project_id: 3 }, on), true);
  assert.equal(shouldCheckMembership({ project_id: 3, project_hidden: true }, on), false);
  assert.equal(shouldCheckMembership({ project_id: null }, on), false);
  assert.equal(shouldCheckMembership({ project_id: 3 }, { modules: { projects: false } }), false);
});

test('peopleMatch offers active people other than the owner, matched on name, department or job', () => {
  const users = [SAM, ANA, ADMIN, { id: 13, full_name: 'Off Example', is_active: false }];
  assert.deepEqual(peopleMatch(users, '', { excludeIds: [11] }).map((u) => u.id), [12, 1], 'by name: Sam Sample, then Sample Admin');
  assert.deepEqual(peopleMatch(users, 'design').map((u) => u.id), [11]);
  assert.deepEqual(peopleMatch(users, 'account').map((u) => u.id), [12]);
  assert.deepEqual(peopleMatch(users, 'off').map((u) => u.id), [], 'switched-off people are never offered');
  assert.equal(peopleMatch(users, '', { limit: 1 }).length, 1);
});

// ---------------------------------------------------------------- a person's cards

const STATUSES = [
  { id: 1, name: 'To do', stage: 'todo', position: 1 },
  { id: 2, name: 'Doing', stage: 'in_progress', position: 2, wip_limit: 5 },
  { id: 3, name: 'Done', stage: 'done', position: 4 },
  { id: 4, name: 'Dropped', stage: 'cancelled', position: 5 },
  { id: 5, name: 'Ideas', stage: 'backlog', position: 0 },
  { id: 6, name: 'Old review', stage: 'review', position: 3, is_active: false },
];

test('statusColumns follows the Board\'s stage order, collapses Done and hides empty cancelled or switched-off statuses', () => {
  const tasks = [
    { id: 10, status_id: 1, due_date: '2026-12-20T00:00:00Z' },
    { id: 11, status_id: 1, due_date: '2026-12-18T00:00:00Z' },
    { id: 12, status_id: 2, health: { code: 'OVERDUE', overdue_ms: 1000 } },
    { id: 13, status_id: 3 },
  ];
  const cols = statusColumns(STATUSES, tasks);
  assert.deepEqual(cols.map((c) => c.status.id), [5, 1, 2, 3]);
  assert.deepEqual(cols[1].tasks.map((t) => t.id), [11, 10], 'soonest deadline first');
  assert.equal(cols[2].wip, 'Limit 5 for everyone');
  assert.equal(cols[3].collapsed, true);
  assert.equal(cols[0].collapsed, false);
  const withDropped = statusColumns(STATUSES, [...tasks, { id: 14, status_id: 4 }, { id: 15, status_id: 6 }]);
  assert.deepEqual(withDropped.map((c) => c.status.id), [5, 1, 2, 6, 3, 4], 'a status with cards always shows');
  assert.equal(wipNote({}), null);
});

test('moveTargets offers the other active statuses', () => {
  assert.deepEqual(moveTargets(STATUSES, { status_id: 1 }).map((s) => s.id), [2, 3, 4, 5]);
});

test('groupedForList uses the same groups as Mine, then done in the last 14 days, collapsed', () => {
  const tasks = [
    { id: 1, stage: 'todo', group: 'upcoming', due_date: '2026-12-19T00:00:00Z' },
    { id: 2, stage: 'todo', group: 'overdue', health: { code: 'OVERDUE', overdue_ms: 10 } },
    { id: 3, stage: 'blocked', group: 'blocked' },
    { id: 4, stage: 'done' },
    { id: 5, stage: 'todo', group: 'later', due_date: '2027-02-01T00:00:00Z' },
  ];
  const groups = groupedForList(tasks);
  assert.deepEqual(groups.map((g) => g.key), ['overdue', 'upcoming', 'blocked', 'later', 'done']);
  assert.equal(groups.find((g) => g.key === 'later').collapsed, true);
  assert.equal(groups.find((g) => g.key === 'done').title, 'Done in the last 14 days');
  assert.equal(groups.find((g) => g.key === 'done').collapsed, true);
  assert.equal(groups.flatMap((g) => g.tasks).length, tasks.length, 'each card appears once');
});

// ---------------------------------------------------------------- managers

test('attention lines are worst first, keeping their order within a tone', () => {
  const items = [
    { tone: 'warning', text: 'b' }, { tone: 'critical', text: 'a' }, { tone: 'neutral', text: 'c' },
    { tone: 'critical', text: 'a2' }, { tone: 'serious', text: 's' },
  ];
  assert.deepEqual(sortAttention(items).map((i) => i.text), ['a', 'a2', 's', 'b', 'c']);
  const all = attentionList([
    { id: 1, full_name: 'Sample Admin', attention: [{ tone: 'warning', text: 'w' }] },
    { id: 2, full_name: 'Ana Example', attention: [{ tone: 'critical', text: 'c' }] },
  ]);
  assert.deepEqual(all.map((i) => [i.text, i.manager_name]), [['c', 'Ana Example'], ['w', 'Sample Admin']]);
});

test('decisionsText, updateWords and summaryText say it in plain words', () => {
  assert.equal(decisionsText({ changes: 2, blocks: 1, oldest_days: 6 }), '3 waiting for their answer: 2 deadline changes, 1 block · oldest 6 days');
  assert.equal(decisionsText({ changes: 1, blocks: 0, oldest_days: 1 }), '1 waiting for their answer: 1 deadline change · oldest 1 day');
  assert.equal(decisionsText(null), 'Nothing waiting for their answer');
  // a project row with only update_age_days (null when nothing was posted) still reads
  assert.deepEqual(updateWords({ update_age_days: 21 }), { text: 'Last update from the lead 21 days ago', due: true });
  assert.deepEqual(updateWords({ update_age_days: 0 }), { text: 'Last update from the lead today', due: false });
  assert.deepEqual(updateWords({}), { text: 'No update from the lead yet', due: false });
  assert.equal(summaryText({ total: 1, at_risk: 1, stale_key_results: 2 }, 'goals'), '1 goal · 1 at risk · 2 key results not checked in');
  assert.equal(summaryText('Two projects'), 'Two projects');
  assert.equal(summaryText(null), '');
});

// Projects and summaries as GET /team-work/managers?kind=projects sends them (captured from a seeded run)
const MANAGED_PROJECT_NO_UPDATE = {
  id: 1, name: 'Sample Website Relaunch', color: null, status: 'ACTIVE', health: { code: 'AT_RISK', why: '2 overdue tasks' },
  lead_health: null, open: 4, overdue: 2, unassigned: 1, progress: 0, update_days: 20, update_due: true, update_posted: false,
};
const MANAGED_PROJECT_UPDATED = {
  id: 2, name: 'Sample Private Field Plan', color: null, status: 'ACTIVE', health: { code: 'AT_RISK', why: '1 overdue task' },
  lead_health: 'ON_TRACK', open: 3, overdue: 1, unassigned: 0, progress: 0, update_days: 3, update_due: false, update_posted: true,
};

test('updateWords reads the Managers project: days since the last update, or since it was set up when none was posted', () => {
  assert.deepEqual(updateWords(MANAGED_PROJECT_UPDATED), { text: 'Last update from the lead 3 days ago', due: false });
  assert.deepEqual(updateWords(MANAGED_PROJECT_NO_UPDATE), { text: 'No update from the lead yet · 20 days since the project was set up', due: true });
  assert.deepEqual(updateWords({ ...MANAGED_PROJECT_UPDATED, update_days: 0 }), { text: 'Last update from the lead today', due: false });
  assert.deepEqual(updateWords({ ...MANAGED_PROJECT_UPDATED, update_days: 15, update_due: true }), { text: 'Last update from the lead 15 days ago', due: true });
  assert.deepEqual(updateWords({ ...MANAGED_PROJECT_NO_UPDATE, update_days: 1, update_due: false }), { text: 'No update from the lead yet · 1 day since the project was set up', due: false });
  assert.deepEqual(updateWords({ ...MANAGED_PROJECT_NO_UPDATE, update_days: 0, update_due: false }), { text: 'No update from the lead yet', due: false });
  assert.equal(updateWords({ update_posted: true, update_days: null }).text, 'The lead has posted an update', 'a posted update is never called missing');
});

test('summaryText reads the Managers summaries, including how many projects are due an update', () => {
  assert.equal(summaryText({ count: 1, overdue: 2, unassigned: 1, updates_due: 1, off_track: 0, at_risk: 1 }), '1 project · 1 at risk · 1 due an update');
  assert.equal(summaryText({ count: 1, overdue: 1, unassigned: 0, updates_due: 0, off_track: 0, at_risk: 1 }), '1 project · 1 at risk');
  assert.equal(summaryText({ count: 3, off_track: 1, update_due: 1 }), '3 projects · 1 off track · 1 due an update', 'the older name still reads');
  assert.equal(summaryText({ count: 1, off_track: 1, at_risk: 0, stale_key_results: 2, stale_days: 7 }, 'goals'), '1 goal · 1 off track · 2 key results not checked in');
});

test('severityLabel puts the dot\'s severity in words', () => {
  assert.equal(severityLabel('critical'), 'Critical:');
  assert.equal(severityLabel('serious'), 'Serious:');
  assert.equal(severityLabel('warning'), 'Warning:');
  assert.equal(severityLabel('neutral'), '');
  assert.equal(severityLabel(undefined), '');
});

test('waitingNote names the owner\'s manager only where reporting lines are open, or on the viewer\'s own card', () => {
  const full = waitingNote({ hr: true });
  assert.match(full, /the reporter, the owner’s manager or a manager of the card’s department/);
  assert.equal(waitingNote({ hr: false, isSelf: true }), full);
  const narrow = waitingNote({ hr: false });
  assert.match(narrow, /where they are the reporter or a manager of the card’s department, on cards you can open/);
  assert.match(narrow, /owner’s manager are not counted/);
  assert.doesNotMatch(narrow, /reporter, the owner’s manager/);
  assert.equal(waitingNote(), narrow, 'no word from the server is the narrow reading');
});

// ---------------------------------------------------------------- a person's page: what they manage

test('managedItems lists the departments, and takes health and progress from the page\'s own rows', () => {
  // the parts of GET /team-work/people/:id that matter here (captured from a seeded run)
  const lead = {
    managing: { reports: 0, projects: [{ id: 1, name: 'Sample Website Relaunch', color: null }], goals: [{ id: 2, title: 'Sample Member Goal' }], departments: [] },
    projects: [{ id: 1, name: 'Sample Website Relaunch', color: null, status: 'ACTIVE', is_lead: true, health: { code: 'AT_RISK', why: '2 overdue tasks' }, lead_update: null, update_age_days: null, progress: 0, open: 4, overdue: 2, person_open: 1, person_overdue: 0 }],
    goals: { objectives: [{ id: 2, title: 'Sample Member Goal', status: 'ACTIVE', end_date: '2027-03-06', health: 'AT_RISK', progress_percent: 0, key_result_count: 1 }], key_results: [] },
  };
  const got = managedItems(lead);
  assert.deepEqual(got.departments, []);
  assert.deepEqual(got.projects, [{ id: 1, name: 'Sample Website Relaunch', color: null, health: { code: 'AT_RISK', why: '2 overdue tasks' } }]);
  assert.deepEqual(got.goals, [{ id: 2, title: 'Sample Member Goal', health: 'AT_RISK', progress_percent: 0 }]);

  const manager = {
    managing: { reports: 2, projects: [], goals: [{ id: 1, title: 'Sample Faster Onboarding' }], departments: [{ id: 1, name: 'Sample Operations', color: '#0a7a55' }] },
    projects: [],
    goals: { objectives: [{ id: 1, title: 'Sample Faster Onboarding', status: 'ACTIVE', health: 'OFF_TRACK', progress_percent: 0 }], key_results: [] },
  };
  assert.deepEqual(managedItems(manager).departments, [{ id: 1, name: 'Sample Operations', color: '#0a7a55' }]);
  assert.equal(managedItems(manager).goals[0].health, 'OFF_TRACK');

  // nothing to look up: nothing is made up
  const bare = managedItems({ managing: { projects: [{ id: 9, name: 'Sample Other', color: null }], goals: [{ id: 8, title: 'Sample Goal' }] } });
  assert.equal(bare.projects[0].health, null);
  assert.equal(bare.goals[0].health, null);
  assert.equal(bare.goals[0].progress_percent, null);
  assert.deepEqual(managedItems(null), { departments: [], projects: [], goals: [] });
});

test('accessFailure: a refusal reads as not open, anything else as an error to try again', () => {
  assert.equal(accessFailure({ status: 403 }), 'denied');
  assert.equal(accessFailure({ status: 401 }), 'denied');
  assert.equal(accessFailure({ status: 0, message: 'Cannot reach the server — check your connection' }), 'error');
  assert.equal(accessFailure({ status: 500 }), 'error');
  assert.equal(accessFailure(new Error('Unexpected token')), 'error');
  assert.equal(accessFailure(null), 'error');
});

test('peopleSummary reads the manager\'s people figures, and nothing when the viewer may not see them', () => {
  assert.equal(peopleSummary(null), null);
  assert.deepEqual(peopleSummary({ count: 5, open: 20, overdue: 3, done_30d: 12, on_time_rate: 75, overloaded: 2 }), {
    count: 5, open: 20, overdue: 3, done30: 12, onTime: 75, overloaded: 2, stalled: 0, idle: 0,
  });
});
