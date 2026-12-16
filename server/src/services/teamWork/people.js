/**
 * Team tasks: the People grid (GET /team-work/people) and the Board with a
 * column per person (GET /team-work/board). The people are always the
 * viewer's own (scopes.js); the filters narrow them (docs/TEAM_WORK_PLAN.md,
 * "What the filters narrow").
 */
import { query } from '../../db/pool.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { taskVisibilitySql } from '../taskAccess.js';
import { visibleProject } from '../projects/index.js';
import { clientCalendar, deadlineClock } from '../deadlines.js';
import { sortRows } from '../taskRows.js';
import { assertCanUse, pickScope } from './context.js';
import {
  byName, countsFor, figuresOf, goalTies, identity, idParam, lightTasks, lineVisible, loadFigures, loadOf,
  loadPeople, loadWorkload, projectTies, reportsTo, taskRowsFor, worksWith,
} from './data.js';

const SORTS = ['overdue', 'load', 'name'];

/** The filters, checked: a project the viewer cannot see (or Projects off) and a goal while Goals is off answer 404. */
export async function resolveFilters(viewer, ctx, q) {
  const f = {
    departmentId: idParam(q.department_id, 'department'),
    projectId: idParam(q.project_id, 'project'),
    objectiveId: idParam(q.objective_id, 'goal'),
    search: q.search ? String(q.search).trim().slice(0, 100) : '',
    project: null,
    objective: null,
  };
  if (f.projectId) {
    if (!ctx.modules.projects) throw notFound('Project not found');
    const p = await visibleProject(viewer, f.projectId);
    f.project = { id: p.id, name: p.name, color: p.color };
  }
  if (f.objectiveId) {
    if (!ctx.modules.okr) throw notFound('Goal not found');
    const { rows } = await query('SELECT id, title FROM objectives WHERE id = $1 AND is_archived = FALSE', [f.objectiveId]);
    if (!rows[0]) throw notFound('Goal not found');
    f.objective = rows[0];
  }
  return f;
}

/**
 * The scope's people narrowed by the filters. Project: its lead, its members
 * and owners of cards in it the viewer can open. Goal: owners of its key
 * results and owners of linked cards the viewer can open. Department: their
 * own department. Search: their name.
 */
export async function narrowPeople(viewer, ids, f) {
  if (!ids.length) return [];
  if (!f.departmentId && !f.projectId && !f.objectiveId && !f.search) return ids;
  const params = [ids];
  const where = ['u.id = ANY($1::int[])', 'u.is_active = TRUE'];
  const push = (v) => { params.push(v); return `$${params.length}`; };
  if (f.departmentId) where.push(`u.department_id = ${push(f.departmentId)}`);
  if (f.search) where.push(`u.full_name ILIKE ${push(`%${f.search}%`)}`);
  if (f.projectId) {
    const p = push(f.projectId);
    const visible = taskVisibilitySql(viewer, params, 't');
    where.push(`(u.id = (SELECT lead_user_id FROM projects WHERE id = ${p})
      OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = ${p} AND pm.user_id = u.id)
      OR EXISTS (SELECT 1 FROM tasks t WHERE t.project_id = ${p} AND t.is_archived = FALSE AND t.assignee_id = u.id AND ${visible}))`);
  }
  if (f.objectiveId) {
    const o = push(f.objectiveId);
    const visible = taskVisibilitySql(viewer, params, 't');
    where.push(`(EXISTS (SELECT 1 FROM key_results kr WHERE kr.objective_id = ${o} AND kr.is_archived = FALSE AND kr.owner_user_id = u.id)
      OR EXISTS (SELECT 1 FROM tasks t
                   JOIN task_key_result_links l ON l.task_id = t.id
                   JOIN key_results kr ON kr.id = l.key_result_id AND kr.is_archived = FALSE
                  WHERE kr.objective_id = ${o} AND t.is_archived = FALSE AND t.assignee_id = u.id AND ${visible}))`);
  }
  const { rows } = await query(`SELECT u.id FROM users u WHERE ${where.join(' AND ')}`, params);
  const keep = new Set(rows.map((r) => r.id));
  return ids.filter((id) => keep.has(id));
}

const sorters = {
  overdue: (a, b) => (b.counts.groups.overdue - a.counts.groups.overdue) || (b.counts.open - a.counts.open) || byName(a, b),
  load: (a, b) => ((b.load?.load_percent ?? -1) - (a.load?.load_percent ?? -1)) || byName(a, b),
  name: byName,
};

/** Everything both views need about the scope's people: who, counts, load, in the People sort. */
async function gatherPeople(viewer, ctx, q) {
  assertCanUse(ctx);
  const scope = pickScope(ctx, q.scope);
  const f = await resolveFilters(viewer, ctx, q);
  const sort = SORTS.includes(q.sort) ? q.sort : 'overdue';
  const c = await deadlineClock();
  const ids = await narrowPeople(viewer, [...ctx.scopes.get(scope)], f);
  const people = await loadPeople(ids);
  const present = ids.filter((id) => people.has(id));
  const light = await lightTasks(viewer, present, { projectId: f.projectId });
  const counts = countsFor(light, present, c);
  const work = await loadWorkload(present);
  const list = present.map((id) => ({ ...people.get(id), counts: counts.get(id), load: loadOf(work.get(id)) })).sort(sorters[sort]);
  return { scope, f, sort, c, list, light };
}

/** Open cards the viewer can open whose owner is switched off (shown with Everyone). */
async function inactiveOpen(viewer, f) {
  const params = [];
  const visible = taskVisibilitySql(viewer, params, 't');
  let project = '';
  if (f.projectId) { params.push(f.projectId); project = `AND t.project_id = $${params.length}`; }
  const { rows } = await query(
    `SELECT COUNT(*)::int AS n FROM tasks t JOIN workflow_statuses s ON s.id = t.status_id JOIN users a ON a.id = t.assignee_id
      WHERE t.is_archived = FALSE AND s.stage NOT IN ('done', 'cancelled') AND a.is_active = FALSE AND ${visible} ${project}`,
    params,
  );
  return rows[0].n;
}

/** GET /team-work/people */
export async function peoplePage(viewer, ctx, q) {
  const { scope, f, sort, c, list } = await gatherPeople(viewer, ctx, q);
  const ids = list.map((p) => p.id);
  const figuresFor = ctx.figures ? ids : ids.filter((id) => id === viewer.id);
  const figures = await loadFigures(figuresFor, c.now);
  const projects = await projectTies(viewer, ids, ctx.modules);
  const goals = await goalTies(ids, ctx.modules);
  const together = await worksWith(viewer, ids, { limit: 3, now: c.now });
  const people = list.map((p) => {
    const mine = projects.filter((x) => x.user_id === p.id);
    const owned = goals.filter((x) => x.user_id === p.id);
    return {
      ...identity(p),
      via: ctx.via.get(p.id) || [],
      reports_to: reportsTo(ctx, p),
      reports_to_visible: lineVisible(ctx, p),
      manages: {
        reports: ctx.hr || p.id === viewer.id ? p.report_count : null,
        projects: mine.filter((x) => x.is_lead).length,
        goals: owned.filter((x) => x.kind === 'objective').length,
      },
      counts: p.counts,
      figures: figuresFor.includes(p.id) ? figuresOf(figures.get(p.id)) : null,
      load: p.load,
      projects: mine.slice(0, 3).map((x) => ({ id: x.id, name: x.name, color: x.color, is_lead: x.is_lead })),
      projects_total: mine.length,
      goals: owned.slice(0, 3).map((x) => ({ id: x.id, title: x.title, kind: x.kind, objective_id: x.objective_id })),
      goals_total: owned.length,
      works_with: together.get(p.id) || [],
    };
  });
  return {
    people,
    scope,
    sort,
    partial: ctx.partial,
    figures: ctx.figures,
    total: people.length,
    inactive_open: scope === 'everyone' ? await inactiveOpen(viewer, f) : null,
    filter: { project: f.project, objective: f.objective, department_id: f.departmentId, search: f.search || null },
    calendar: clientCalendar(c),
  };
}

const clamp = (v, def, min, max) => {
  const n = Number(v);
  if (v === undefined || v === '' || !Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, Math.floor(n)));
};

/** The most people `exclude_ids` may leave out in one request. */
const MAX_EXCLUDE_IDS = 600;

/** A comma-separated list of person ids, each checked like any id (400), without repeats. */
function idList(value) {
  return [...new Set(String(value).split(',').map((x) => idParam(x.trim(), 'person')).filter(Boolean))];
}

/** The ids every one of the lists allows (null for "no limit"). */
const within = (lists) => lists.reduce((acc, ids) => (acc === null ? [...new Set(ids)] : acc.filter((id) => ids.includes(id))), null);

/**
 * The "No owner" column: open cards the viewer can open with no owner or a
 * switched-off owner. It shows with Everyone, In my departments, In my
 * projects, or a department or project filter, narrowed the same way; null
 * otherwise. Besides the rows it says how the column is narrowed, so an
 * overflow link to the Board can say what it really opens: the one
 * department and the one project it is narrowed to (or null), and `narrowed`
 * when it is held to several departments or projects, which the Board's
 * filters cannot repeat.
 */
async function unownedRows(viewer, ctx, scope, f) {
  const narrow = [];
  const params = [];
  const visible = taskVisibilitySql(viewer, params, 't');
  const push = (v) => { params.push(v); return `$${params.length}`; };
  const departments = [];
  const projects = [];
  let applies = false;
  if (scope === 'everyone') applies = true;
  if (scope === 'departments') { applies = true; departments.push(ctx.departmentIds); narrow.push(`t.department_id = ANY(${push(ctx.departmentIds)}::int[])`); }
  if (scope === 'projects') { applies = true; projects.push(ctx.projectIds); narrow.push(`t.project_id = ANY(${push(ctx.projectIds)}::int[])`); }
  if (f.departmentId) { applies = true; departments.push([f.departmentId]); narrow.push(`t.department_id = ${push(f.departmentId)}`); }
  if (f.projectId) { applies = true; projects.push([f.projectId]); narrow.push(`t.project_id = ${push(f.projectId)}`); }
  if (!applies) return null;
  const { rows } = await query(
    `SELECT t.id, t.assignee_id, s.stage, t.due_date, t.review_date, t.deferral_id
       FROM tasks t JOIN workflow_statuses s ON s.id = t.status_id LEFT JOIN users a ON a.id = t.assignee_id
      WHERE t.is_archived = FALSE AND s.stage NOT IN ('done', 'cancelled')
        AND (t.assignee_id IS NULL OR a.is_active = FALSE) AND ${visible}
        ${narrow.map((n) => `AND ${n}`).join(' ')}`,
    params,
  );
  const dept = within(departments);
  const proj = within(projects);
  return {
    rows,
    department_id: dept?.length === 1 ? dept[0] : null,
    project_id: proj?.length === 1 ? proj[0] : null,
    narrowed: Boolean((dept && dept.length !== 1) || (proj && proj.length !== 1)),
  };
}

/**
 * GET /team-work/board. Three ways to pick the columns:
 *   user_ids     refresh those columns. An id no longer in the list (outside
 *                the scope, switched off, or kept out by the filters after a
 *                hand-over) comes back in `gone`, so the rest still refresh.
 *   exclude_ids  "Show more people": the next `limit` people of the list who
 *                are not on screen yet. A hand-over reorders the list between
 *                pages, so paging by offset could skip or repeat people.
 *   offset       the plain page, as before.
 * `remaining` (and `has_more`) count the people of the list after this page.
 */
export async function boardPage(viewer, ctx, q) {
  const { scope, f, c, list, light } = await gatherPeople(viewer, ctx, q);
  const perPerson = clamp(q.per_person, 25, 1, 50);
  let page;
  let offset = 0;
  let limit;
  let remaining = null;
  let gone = null;
  if (q.user_ids) {
    // Every asked-for id that is not in the list now comes back in `gone`:
    // outside the scope (a goal-linked card handed over takes its old owner
    // out of the scope itself; someone switched off) or kept out by a filter.
    // The answer is the same for a missing, hidden or unknown id, so it says
    // nothing about people the viewer cannot see.
    const wanted = idList(q.user_ids);
    const listed = new Set(list.map((p) => p.id));
    gone = wanted.filter((id) => !listed.has(id));
    page = list.filter((p) => wanted.includes(p.id));
    limit = page.length;
  } else if (q.exclude_ids) {
    const shown = idList(q.exclude_ids);
    if (shown.length > MAX_EXCLUDE_IDS) throw badRequest(`Leave out at most ${MAX_EXCLUDE_IDS} people at a time`);
    const skip = new Set(shown);
    const rest = list.filter((p) => !skip.has(p.id));
    offset = null;
    limit = clamp(q.limit, 12, 1, 30);
    page = rest.slice(0, limit);
    remaining = rest.length - page.length;
  } else {
    offset = clamp(q.offset, 0, 0, 100000);
    limit = clamp(q.limit, 12, 1, 30);
    page = list.slice(offset, offset + limit);
    remaining = Math.max(0, list.length - offset - page.length);
  }

  // each column: the person's owned open cards, most urgent first
  const columns = page.map((p) => {
    const owned = sortRows(light.filter((t) => t.assignee_id === p.id), 'overdue_age', c);
    return { p, owned, shown: owned.slice(0, perPerson) };
  });
  const unowned = await unownedRows(viewer, ctx, scope, f);
  const unownedSorted = unowned ? sortRows(unowned.rows, 'overdue_age', c) : null;
  const unownedShown = unownedSorted ? unownedSorted.slice(0, perPerson) : [];

  const rows = await taskRowsFor(viewer, [...columns.flatMap((col) => col.shown.map((t) => t.id)), ...unownedShown.map((t) => t.id)], c);
  const byId = new Map(rows.map((t) => [t.id, t]));
  const pick = (shown) => shown.map((t) => byId.get(t.id)).filter(Boolean);

  return {
    people: columns.map(({ p, owned, shown }) => ({
      id: p.id,
      full_name: p.full_name,
      avatar_color: p.avatar_color,
      job_title: p.job_title,
      department_id: p.department_id,
      department_name: p.department_name,
      counts: { open: p.counts.open, overdue: p.counts.groups.overdue },
      tasks: pick(shown),
      more: owned.length - shown.length,
    })),
    unowned: unownedSorted ? {
      tasks: pick(unownedShown),
      more: unownedSorted.length - unownedShown.length,
      total: unownedSorted.length,
      department_id: unowned.department_id,
      project_id: unowned.project_id,
      narrowed: unowned.narrowed,
    } : null,
    scope,
    total: list.length,
    offset,
    limit,
    remaining,
    has_more: remaining === null ? null : remaining > 0,
    gone,
    per_person: perPerson,
    partial: ctx.partial,
    filter: { project: f.project, objective: f.objective, department_id: f.departmentId, search: f.search || null },
    calendar: clientCalendar(c),
  };
}
