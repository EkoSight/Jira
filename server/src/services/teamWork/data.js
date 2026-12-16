/**
 * The set-based reads behind Team work. Each takes a list of people and runs
 * one query (or a fixed few) for all of them, never one per person
 * (docs/TEAM_WORK_PLAN.md, "Query shape"). Everything drawn from cards goes
 * through taskVisibilitySql(viewer); everything drawn from projects through
 * projectVisibilitySql(viewer).
 */
import { query } from '../../db/pool.js';
import { badRequest } from '../../lib/errors.js';
import { canEditTask, taskVisibilitySql } from '../taskAccess.js';
import { maskProjects, projectVisibilitySql } from '../projects/index.js';
import { workload } from '../metrics.js';
import { fullRows } from '../taskRows.js';
import { MY_GROUPS, groupOf } from '../../../../shared/deadlineHealth.js';
import { OPEN_OBJECTIVE_STATUSES, OPEN_PROJECT_STATUSES } from './scopes.js';

const DAY_MS = 86_400_000;
export const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : null);
export const byName = (a, b) => String(a.full_name || '').localeCompare(String(b.full_name || '')) || a.id - b.id;

/** Positive whole number from a query value, or null; 400 for anything else. */
export function idParam(value, what = 'id') {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw badRequest(`That ${what} is not valid`);
  return n;
}

/** The people themselves: who they are, their department and their reporting line. Active only. */
export async function loadPeople(ids) {
  if (!ids.length) return new Map();
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.job_title, u.avatar_color, u.role, u.department_id,
            d.name AS department_name, d.color AS department_color,
            wp.reporting_manager_id,
            m.full_name AS manager_name, m.avatar_color AS manager_color, m.is_active AS manager_active,
            (SELECT COUNT(*)::int FROM employee_work_profiles r JOIN users ru ON ru.id = r.user_id AND ru.is_active
              WHERE r.reporting_manager_id = u.id AND r.user_id <> u.id) AS report_count
       FROM users u
       LEFT JOIN departments d ON d.id = u.department_id
       LEFT JOIN employee_work_profiles wp ON wp.user_id = u.id
       LEFT JOIN users m ON m.id = wp.reporting_manager_id
      WHERE u.id = ANY($1::int[]) AND u.is_active = TRUE`,
    [ids],
  );
  return new Map(rows.map((r) => [r.id, r]));
}

export const identity = (p) => ({
  id: p.id,
  full_name: p.full_name,
  job_title: p.job_title,
  avatar_color: p.avatar_color,
  role: p.role,
  department_id: p.department_id,
  department_name: p.department_name,
  department_color: p.department_color,
});

/**
 * Whether the viewer may see this person's reporting line: everyone's with
 * the HR keys; otherwise only their own (who they report to, and the people
 * who report to them).
 */
export const lineVisible = (ctx, p) => ctx.hr || p.id === ctx.viewer.id || p.reporting_manager_id === ctx.viewer.id;

/** Who this person reports to, or null (no manager, or not the viewer's to see). */
export function reportsTo(ctx, p) {
  if (!lineVisible(ctx, p) || !p.reporting_manager_id) return null;
  return { id: p.reporting_manager_id, full_name: p.manager_name, avatar_color: p.manager_color, is_active: p.manager_active };
}

/**
 * Light rows of the open cards these people own or support that the viewer
 * can open (not archived), with the tagged people. Optionally one project only.
 */
export async function lightTasks(viewer, ids, { projectId = null } = {}) {
  if (!ids.length) return [];
  const params = [ids];
  const visible = taskVisibilitySql(viewer, params, 't');
  let project = '';
  if (projectId) {
    params.push(projectId);
    project = `AND t.project_id = $${params.length}`;
  }
  const { rows } = await query(
    `SELECT t.id, t.assignee_id, t.follower_id, t.department_id, t.project_id, t.status_id, s.stage,
            t.due_date, t.review_date, t.deferral_id,
            COALESCE((SELECT array_agg(tc.user_id) FROM task_collaborators tc WHERE tc.task_id = t.id), '{}') AS collaborator_ids
       FROM tasks t JOIN workflow_statuses s ON s.id = t.status_id
      WHERE t.is_archived = FALSE AND s.stage NOT IN ('done', 'cancelled') AND ${visible}
        AND (t.assignee_id = ANY($1::int[]) OR t.follower_id = ANY($1::int[])
             OR EXISTS (SELECT 1 FROM task_collaborators tcx WHERE tcx.task_id = t.id AND tcx.user_id = ANY($1::int[])))
        ${project}`,
    params,
  );
  return rows;
}

const emptyGroups = () => Object.fromEntries(MY_GROUPS.map((g) => [g.key, 0]));

/**
 * The counts on a person's card, exactly as My tasks counts its groups:
 * open = owned and open; groups = owned open cards by MY_GROUPS key (a blocked
 * card is Blocked, never Overdue); supporting = following or tagged, not the
 * owner. Each equals GET /tasks with countQuery() for the same viewer.
 */
export function countsFor(rows, ids, c) {
  const counts = new Map(ids.map((id) => [id, { open: 0, supporting: 0, groups: emptyGroups() }]));
  for (const t of rows) {
    const owner = counts.get(t.assignee_id);
    if (owner) {
      owner.open += 1;
      const g = groupOf(t, c);
      if (g) owner.groups[g] = (owner.groups[g] || 0) + 1;
    }
    const supporters = new Set([t.follower_id, ...(t.collaborator_ids || [])].filter((x) => x && x !== t.assignee_id));
    for (const s of supporters) {
      const e = counts.get(s);
      if (e) e.supporting += 1;
    }
  }
  return counts;
}

/**
 * Done and on time over the last 30 days and the 30 before, with Performance's
 * predicates (services/performance.js gather): every card the person owns,
 * archived included; on time = completed_at <= due_date, late = after it.
 * One grouped query for everyone.
 */
export async function loadFigures(ids, now = new Date()) {
  const out = new Map();
  if (!ids.length) return out;
  const { rows } = await query(
    `SELECT t.assignee_id AS id,
            COUNT(*) FILTER (WHERE t.completed_at >= $2::timestamptz - interval '30 days')::int AS done_30d,
            COUNT(*) FILTER (WHERE t.completed_at >= $2::timestamptz - interval '30 days'
                               AND t.due_date IS NOT NULL AND t.completed_at <= t.due_date)::int AS on_time_30d,
            COUNT(*) FILTER (WHERE t.completed_at >= $2::timestamptz - interval '30 days'
                               AND t.due_date IS NOT NULL AND t.completed_at > t.due_date)::int AS late_30d,
            COUNT(*) FILTER (WHERE t.completed_at < $2::timestamptz - interval '30 days')::int AS prev_done_30d,
            COUNT(*) FILTER (WHERE t.completed_at < $2::timestamptz - interval '30 days'
                               AND t.due_date IS NOT NULL AND t.completed_at <= t.due_date)::int AS prev_on_time_30d,
            COUNT(*) FILTER (WHERE t.completed_at < $2::timestamptz - interval '30 days'
                               AND t.due_date IS NOT NULL AND t.completed_at > t.due_date)::int AS prev_late_30d
       FROM tasks t JOIN workflow_statuses s ON s.id = t.status_id
      WHERE t.assignee_id = ANY($1::int[]) AND s.stage = 'done'
        AND t.completed_at >= $2::timestamptz - interval '60 days' AND t.completed_at <= $2::timestamptz
      GROUP BY t.assignee_id`,
    [ids, now],
  );
  for (const r of rows) out.set(r.id, r);
  return out;
}

export function figuresOf(raw) {
  const r = raw || {};
  const n = (k) => r[k] || 0;
  return {
    done_30d: n('done_30d'),
    on_time_30d: n('on_time_30d'),
    late_30d: n('late_30d'),
    on_time_rate: pct(n('on_time_30d'), n('on_time_30d') + n('late_30d')),
    prev_done_30d: n('prev_done_30d'),
    prev_on_time_rate: pct(n('prev_on_time_30d'), n('prev_on_time_30d') + n('prev_late_30d')),
  };
}

/** Each person's workload() row (already open to everyone at /reports/workload), by id. */
export async function loadWorkload(ids) {
  if (!ids.length) return new Map();
  return new Map((await workload({ userIds: ids })).map((r) => [r.id, r]));
}

/** The part of a workload row Team work shows: the meter, its status and its caption. */
export function loadOf(w) {
  if (!w) return null;
  return {
    status: w.status,
    load_percent: w.load_percent,
    load_basis: w.load_basis,
    capacity_hours: w.capacity_hours,
    committed_hours: w.committed_hours,
    unestimated_tasks: w.unestimated_tasks,
    max_concurrent_tasks: w.max_concurrent_tasks,
    away_today: w.away_today,
    // all their open cards (the M in "N of M open cards are ones you can open")
    open_tasks: w.open_tasks,
  };
}

/**
 * The open projects these people lead or are members of, among the projects
 * the viewer can see. Rows carry the project and `user_id`, `is_lead`.
 */
export async function projectTies(viewer, ids, modules) {
  if (!modules.projects || !ids.length) return [];
  const params = [ids, OPEN_PROJECT_STATUSES];
  const visible = projectVisibilitySql(viewer, params, 'p');
  const { rows } = await query(
    `SELECT ties.user_id, ties.is_lead, p.*
       FROM (SELECT p1.id AS project_id, p1.lead_user_id AS user_id, TRUE AS is_lead
               FROM projects p1 WHERE p1.lead_user_id = ANY($1::int[])
             UNION
             SELECT pm.project_id, pm.user_id, FALSE
               FROM project_members pm JOIN projects p2 ON p2.id = pm.project_id
              WHERE pm.user_id = ANY($1::int[]) AND pm.user_id <> p2.lead_user_id) ties
       JOIN projects p ON p.id = ties.project_id
      WHERE p.archived_at IS NULL AND p.status = ANY($2::text[]) AND ${visible}
      ORDER BY ties.is_lead DESC, p.name, p.id`,
    params,
  );
  return rows;
}

/** The open objectives and key results these people own (Goals on only). */
export async function goalTies(ids, modules) {
  if (!modules.okr || !ids.length) return [];
  const { rows } = await query(
    `SELECT o.owner_user_id AS user_id, 'objective' AS kind, o.id, o.title, o.id AS objective_id
       FROM objectives o
      WHERE o.owner_user_id = ANY($1::int[]) AND o.is_archived = FALSE AND o.status = ANY($2::text[])
     UNION ALL
     SELECT kr.owner_user_id, 'key_result', kr.id, kr.title, o.id
       FROM key_results kr JOIN objectives o ON o.id = kr.objective_id
      WHERE kr.owner_user_id = ANY($1::int[]) AND kr.is_archived = FALSE
        AND o.is_archived = FALSE AND o.status = ANY($2::text[])`,
    [ids, OPEN_OBJECTIVE_STATUSES],
  );
  return rows.sort((a, b) => (a.kind === b.kind ? String(a.title).localeCompare(String(b.title)) : a.kind === 'objective' ? -1 : 1));
}

/**
 * Who each person shares cards with: people on the same card (owner,
 * follower, tagged) over cards the viewer can open that are open or were done
 * in the last 90 days. Active people only; the top `limit` per person.
 * Returns a Map of person id → [{ id, full_name, avatar_color, shared }].
 */
export async function worksWith(viewer, ids, { limit = 3, now = new Date() } = {}) {
  const out = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const params = [ids, limit, now];
  const visible = taskVisibilitySql(viewer, params, 't');
  const { rows } = await query(
    `WITH vis AS (
       SELECT t.id, t.assignee_id, t.follower_id
         FROM tasks t JOIN workflow_statuses s ON s.id = t.status_id
        WHERE t.is_archived = FALSE
          AND (s.stage NOT IN ('done', 'cancelled')
               OR (s.stage = 'done' AND t.completed_at >= $3::timestamptz - interval '90 days'))
          AND ${visible}
          AND (t.assignee_id = ANY($1::int[]) OR t.follower_id = ANY($1::int[])
               OR EXISTS (SELECT 1 FROM task_collaborators tcx WHERE tcx.task_id = t.id AND tcx.user_id = ANY($1::int[])))
     ), part AS (
       SELECT id AS task_id, assignee_id AS user_id FROM vis WHERE assignee_id IS NOT NULL
       UNION SELECT id, follower_id FROM vis WHERE follower_id IS NOT NULL
       UNION SELECT tc.task_id, tc.user_id FROM task_collaborators tc JOIN vis ON vis.id = tc.task_id
     ), pairs AS (
       SELECT a.user_id AS person_id, b.user_id AS other_id, COUNT(*)::int AS shared
         FROM part a JOIN part b ON b.task_id = a.task_id AND b.user_id <> a.user_id
         JOIN users u ON u.id = b.user_id AND u.is_active
        WHERE a.user_id = ANY($1::int[])
        GROUP BY a.user_id, b.user_id
     ), ranked AS (
       SELECT pairs.*, ROW_NUMBER() OVER (PARTITION BY person_id ORDER BY shared DESC, other_id) AS rn FROM pairs
     )
     SELECT r.person_id, r.other_id AS id, u.full_name, u.avatar_color, r.shared
       FROM ranked r JOIN users u ON u.id = r.other_id
      WHERE r.rn <= $2
      ORDER BY r.person_id, r.rn`,
    params,
  );
  for (const r of rows) out.get(r.person_id)?.push({ id: r.id, full_name: r.full_name, avatar_color: r.avatar_color, shared: r.shared });
  return out;
}

/**
 * Card rows as the Board sends them: fullRows (TASK_SELECT plus health), then
 * maskProjects for this viewer, then whether they may edit (move) each one.
 */
export async function taskRowsFor(viewer, ids, c) {
  const rows = await maskProjects(viewer, await fullRows(ids, c));
  return rows.map((t) => ({ ...t, can_edit: canEditTask(viewer, t) }));
}

/** Whole days since an instant. */
export const daysSince = (at, now = Date.now()) => (at ? Math.max(0, Math.floor((now - new Date(at).getTime()) / DAY_MS)) : null);
