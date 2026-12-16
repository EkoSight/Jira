/**
 * Team work (My tasks → Team tasks and Managers): the words and the count
 * definitions shared by the server and the browser, so a count on a person's
 * card and the Board link under it can never disagree.
 *
 * Counts follow My tasks' groups (MY_GROUPS): a blocked card counts as
 * Blocked, never as Overdue, whatever its deadline.
 */
import { MY_GROUPS } from './deadlineHealth.js';

/** The stages of an open card, in the Board's order. */
export const OPEN_STAGES = ['backlog', 'todo', 'in_progress', 'blocked', 'review'];

/** "Whose work": the options, in the order they are offered. */
export const SCOPES = ['everyone', 'mine', 'reports', 'projects', 'goals', 'departments'];

export const SCOPE_LABEL = {
  everyone: 'Everyone',
  mine: 'All my people',
  reports: 'Report to me',
  projects: 'In my projects',
  goals: 'On my goals',
  departments: 'In my departments',
};

/** Why someone is among the viewer's people (one entry of a person's `via`). */
export const VIA_LABEL = {
  reports: 'Reports to you',
  projects: 'In your project',
  goals: 'On your goal',
  departments: 'In your department',
};

/** The four counts on a person's card: their key and the My tasks groups each adds up. */
export const CARD_COUNTS = [
  { key: 'open', label: 'Open' },
  { key: 'overdue', label: 'Overdue', groups: ['overdue'] },
  { key: 'next7', label: 'Next 7 days', groups: ['today', 'upcoming'] },
  { key: 'blocked', label: 'Blocked', groups: ['blocked'] },
];

/** A card count from a person's `counts` ({ open, supporting, groups }). */
export function countOf(counts, key) {
  if (!counts) return 0;
  if (key === 'open') return counts.open || 0;
  if (key === 'supporting') return counts.supporting || 0;
  const def = CARD_COUNTS.find((c) => c.key === key);
  const groups = def?.groups || (MY_GROUPS.some((g) => g.key === key) ? [key] : []);
  return groups.reduce((n, g) => n + (counts.groups?.[g] || 0), 0);
}

/**
 * The Board query (a plain object of URL parameters) whose total is exactly
 * the count `key` for this person: 'open', 'supporting', 'overdue', 'next7',
 * 'blocked', or any MY_GROUPS key. `projectId` narrows both sides to a project.
 */
export function countQuery(key, personId, { projectId } = {}) {
  const id = String(personId);
  let q;
  if (key === 'open') q = { assignee_id: id, stage: OPEN_STAGES.join(',') };
  else if (key === 'supporting') q = { supporter_id: id, stage: OPEN_STAGES.join(',') };
  else if (key === 'next7') q = { assignee_id: id, due: 'next7', exclude_stage: 'blocked' };
  else {
    const group = MY_GROUPS.find((g) => g.key === key);
    if (!group) throw new Error(`No team-work count called ${key}`);
    q = { ...group.filter, assignee_id: id };
  }
  if (projectId) q.project_id = String(projectId);
  return q;
}

/** The Board link for a count (see countQuery). */
export function countLink(key, personId, options) {
  return `/board?${new URLSearchParams(countQuery(key, personId, options)).toString()}`;
}

/** The workload statuses that mean a person needs a look. */
export const LOAD_ATTENTION = ['overloaded', 'stalled'];
