/**
 * A person's page (GET /team-work/people/:id): who they are, their cards,
 * projects, goals, who they work with and what they manage. Opens only for
 * people in one of the viewer's options, the viewer themselves, and the people
 * on the viewer's Managers tab; still only cards the viewer can open.
 */
import { query } from '../../db/pool.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { hasPermission } from '../../lib/permissions.js';
import { taskVisibilitySql } from '../taskAccess.js';
import { projectNumbers } from '../projects/index.js';
import { KEY_RESULT_SELECT, OBJECTIVE_SELECT, decorateKeyResult, decorateObjective, healthThresholds } from '../okr.js';
import { performanceReview } from '../performance.js';
import { clientCalendar, deadlineClock } from '../deadlines.js';
import { sortRows } from '../taskRows.js';
import { groupOf } from '../../../../shared/deadlineHealth.js';
import { assertCanUse } from './context.js';
import { managersListed } from './managers.js';
import { OPEN_OBJECTIVE_STATUSES } from './scopes.js';
import {
  byName, countsFor, figuresOf, identity, idParam, lightTasks, loadFigures, loadOf, loadPeople, loadWorkload,
  projectTies, reportsTo, taskRowsFor, worksWith,
} from './data.js';

export const OUTSIDE_MESSAGE = "You can't open this person's page. See the cards you can open on the Board.";

/**
 * Whose page the viewer may open: a person in one of their options, the
 * viewer themselves (when they can use Team tasks), or a person on their
 * Managers tab. Every one of those lists holds active people only. The one
 * rule behind GET /people/:id, its `can_open` flags and /access `people_ids`.
 */
export async function openRule(viewer, ctx) {
  const listed = ctx.managers ? await managersListed(viewer, ctx) : new Map();
  const inScopes = (uid) => ctx.offered.some((k) => ctx.scopes.get(k).has(uid));
  const canOpen = (uid, active = true) => Boolean(active) && (inScopes(uid) || (uid === viewer.id && ctx.canUse) || listed.has(uid));
  return { listed, canOpen };
}

/**
 * /access `people_ids`: the ids of the people whose page the viewer may open
 * (the same rule as the page), so a link from another screen goes there only
 * when it opens. Null with the Everyone option, where every active person
 * opens: the list is never the whole company.
 */
export async function openablePeopleIds(viewer, ctx) {
  if (ctx.everyone) return null;
  const { listed, canOpen } = await openRule(viewer, ctx);
  const ids = new Set(listed.keys());
  for (const k of ctx.offered) for (const uid of ctx.scopes.get(k)) ids.add(uid);
  if (ctx.canUse) ids.add(viewer.id);
  return [...ids].filter((uid) => canOpen(uid)).sort((a, b) => a - b);
}

/** GET /team-work/people/:id */
export async function personPage(viewer, ctx, rawId) {
  const id = idParam(rawId, 'person');
  const self = id === viewer.id;
  const { listed, canOpen } = await openRule(viewer, ctx);

  if (!ctx.canUse && !listed.has(id)) assertCanUse(ctx);
  const people = await loadPeople([id]);
  const p = people.get(id);
  // switched off, missing, or outside the viewer's options: the same answer
  if (!p || !canOpen(id)) throw new HttpError(404, OUTSIDE_MESSAGE, { board: `/board?assignee_id=${id}` });

  const c = await deadlineClock();
  const seeReview = ctx.figures || self;

  // the counts, from the same light rows as the People card
  const light = await lightTasks(viewer, [id]);
  const counts = countsFor(light, [id], c).get(id);

  // their cards: open, and done in the last 14 days; owned or supported; ones the viewer can open
  const tparams = [id, c.now];
  const visible = taskVisibilitySql(viewer, tparams, 't');
  const { rows: taskIds } = await query(
    `SELECT t.id, (t.assignee_id = $1) AS owns
       FROM tasks t JOIN workflow_statuses s ON s.id = t.status_id
      WHERE t.is_archived = FALSE AND ${visible}
        AND (t.assignee_id = $1 OR t.follower_id = $1
             OR EXISTS (SELECT 1 FROM task_collaborators tc WHERE tc.task_id = t.id AND tc.user_id = $1))
        AND (s.stage NOT IN ('done', 'cancelled')
             OR (s.stage = 'done' AND t.completed_at >= $2::timestamptz - interval '14 days'))`,
    tparams,
  );
  const owns = new Map(taskIds.map((r) => [r.id, r.owns]));
  const tasks = sortRows(await taskRowsFor(viewer, taskIds.map((r) => r.id), c), 'due_date', c)
    .map((t) => ({ ...t, relation: owns.get(t.id) ? 'OWNER' : 'SUPPORTING' }));

  // projects they lead or are in, among the ones the viewer can see
  const ties = await projectTies(viewer, [id], ctx.modules);
  const numbers = await projectNumbers(viewer, ties, { c });
  const projects = ties.map((pr) => {
    const n = numbers.get(pr.id);
    const theirs = light.filter((t) => t.assignee_id === id && t.project_id === pr.id);
    return {
      id: pr.id,
      name: pr.name,
      color: pr.color,
      status: pr.status,
      is_lead: pr.is_lead,
      health: n.health_from_tasks,
      lead_update: n.lead_update ? { health: n.lead_update.health, at: n.lead_update.at } : null,
      update_age_days: n.update_age_days,
      progress: n.progress,
      open: n.open,
      overdue: n.overdue,
      person_open: theirs.length,
      person_overdue: theirs.filter((t) => groupOf(t, c) === 'overdue').length,
    };
  });

  // goals: objectives they own; key results they own or that their cards (ones the viewer can open) count towards
  let goals = { objectives: [], key_results: [] };
  let goalPeople = [];
  if (ctx.modules.okr) {
    const thresholds = await healthThresholds();
    const objectives = (await query(
      `${OBJECTIVE_SELECT} WHERE o.owner_user_id = $1 AND o.is_archived = FALSE AND o.status = ANY($2::text[])
        ORDER BY o.end_date NULLS LAST, o.title`,
      [id, OPEN_OBJECTIVE_STATUSES],
    )).rows.map((o) => decorateObjective(o, thresholds));
    const kparams = [id, OPEN_OBJECTIVE_STATUSES];
    const kvisible = taskVisibilitySql(viewer, kparams, 't');
    const linked = `(SELECT COUNT(*)::int FROM task_key_result_links l JOIN tasks t ON t.id = l.task_id
                      WHERE l.key_result_id = k.id AND t.is_archived = FALSE AND t.assignee_id = $1 AND ${kvisible})`;
    const { rows: krIds } = await query(
      `SELECT k.id, (k.owner_user_id = $1) AS owns, ${linked} AS cards
         FROM key_results k JOIN objectives o ON o.id = k.objective_id
        WHERE k.is_archived = FALSE AND o.is_archived = FALSE AND o.status = ANY($2::text[])
          AND (k.owner_user_id = $1 OR ${linked} > 0)`,
      kparams,
    );
    const about = new Map(krIds.map((r) => [r.id, r]));
    const krRows = krIds.length
      ? (await query(`${KEY_RESULT_SELECT} WHERE kr.id = ANY($1::int[]) ORDER BY o.title, kr.title`, [krIds.map((r) => r.id)])).rows
      : [];
    goals = {
      objectives: objectives.map((o) => ({
        id: o.id, title: o.title, status: o.status, scope_type: o.scope_type, department_name: o.department_name,
        end_date: o.end_date, health: o.health, progress_percent: o.progress_percent, key_result_count: o.key_result_count,
      })),
      key_results: krRows.map((row) => decorateKeyResult(row, null, thresholds)).map((kr) => ({
        id: kr.id, title: kr.title, objective_id: kr.objective_id, objective_title: kr.objective_title,
        owner_user_id: kr.owner_user_id, owner_name: kr.owner_name, status: kr.status,
        health: kr.health, progress_percent: kr.progress_percent,
        owns: about.get(kr.id).owns, cards: about.get(kr.id).cards,
      })),
    };
    // people sharing an open objective with them (owning it or one of its key results)
    goalPeople = (await query(
      `WITH theirs AS (
         SELECT o.id FROM objectives o
          WHERE o.is_archived = FALSE AND o.status = ANY($2::text[])
            AND (o.owner_user_id = $1 OR EXISTS (SELECT 1 FROM key_results k WHERE k.objective_id = o.id AND k.is_archived = FALSE AND k.owner_user_id = $1))
       )
       SELECT x.user_id AS id, u.full_name, u.avatar_color, COUNT(DISTINCT x.objective_id)::int AS n
         FROM (SELECT o.id AS objective_id, o.owner_user_id AS user_id FROM objectives o WHERE o.id IN (SELECT id FROM theirs)
               UNION SELECT k.objective_id, k.owner_user_id FROM key_results k
                      WHERE k.objective_id IN (SELECT id FROM theirs) AND k.is_archived = FALSE) x
         JOIN users u ON u.id = x.user_id AND u.is_active
        WHERE x.user_id <> $1
        GROUP BY x.user_id, u.full_name, u.avatar_color`,
      [id, OPEN_OBJECTIVE_STATUSES],
    )).rows;
  }

  // works with: shared cards (ones the viewer can open), projects (ones the viewer can see) and goals
  const cardPeople = (await worksWith(viewer, [id], { limit: 50, now: c.now })).get(id) || [];
  const projectIds = ties.map((t) => t.id);
  const projectPeople = projectIds.length ? (await query(
    `SELECT x.user_id AS id, u.full_name, u.avatar_color, COUNT(DISTINCT x.project_id)::int AS n
       FROM (SELECT p.id AS project_id, p.lead_user_id AS user_id FROM projects p WHERE p.id = ANY($1::int[])
             UNION SELECT pm.project_id, pm.user_id FROM project_members pm WHERE pm.project_id = ANY($1::int[])) x
       JOIN users u ON u.id = x.user_id AND u.is_active
      WHERE x.user_id <> $2
      GROUP BY x.user_id, u.full_name, u.avatar_color`,
    [projectIds, id],
  )).rows : [];
  const together = new Map();
  const add = (row, kind, n) => {
    if (!together.has(row.id)) together.set(row.id, { id: row.id, full_name: row.full_name, avatar_color: row.avatar_color, shared: 0, via: { cards: 0, projects: 0, goals: 0 } });
    const e = together.get(row.id);
    e.via[kind] += n;
    e.shared += n;
  };
  for (const r of cardPeople) add(r, 'cards', r.shared);
  for (const r of projectPeople) add(r, 'projects', r.n);
  for (const r of goalPeople) add(r, 'goals', r.n);
  const worksWithList = [...together.values()].sort((a, b) => b.shared - a.shared || byName(a, b)).slice(0, 10)
    .map((w) => ({ ...w, can_open: canOpen(w.id) }));

  const figuresRaw = self || ctx.figures ? await loadFigures([id], c.now) : null;
  const load = loadOf((await loadWorkload([id])).get(id));
  let review = null;
  if (seeReview) {
    const r = await performanceReview({ userId: id });
    if (r) review = { month: r.month, standing: r.standing, top_concern: r.concerns[0]?.title ?? null };
  }

  // reporting lines: behind their gate (everyone's for the HR keys; otherwise only the viewer's own)
  const boss = reportsTo(ctx, p);
  const linesOpen = ctx.hr || self;
  let directReports = null;
  if (linesOpen) {
    directReports = (await query(
      `SELECT u.id, u.full_name, u.avatar_color, u.job_title
         FROM employee_work_profiles wp JOIN users u ON u.id = wp.user_id AND u.is_active
        WHERE wp.reporting_manager_id = $1 AND wp.user_id <> $1
        ORDER BY u.full_name, u.id`,
      [id],
    )).rows.map((r) => ({ ...r, can_open: canOpen(r.id) }));
  }
  // departments they manage: the manager role in their own (public); grants for attendance.policy, or your own
  const { rows: managedDepartments } = await query(
    `SELECT d.id, d.name, d.color, x.how FROM (
       SELECT u.department_id AS id, 'role' AS how FROM users u WHERE u.id = $1 AND u.role = 'manager' AND u.department_id IS NOT NULL
       UNION
       SELECT g.department_id, 'grant' FROM attendance_team_access g WHERE g.manager_id = $1 AND $2::boolean
     ) x JOIN departments d ON d.id = x.id ORDER BY d.position, d.name`,
    [id, ctx.grants || self],
  );

  return {
    person: { ...identity(p), is_self: self, via: ctx.via.get(id) || [], counts },
    reports_to: boss ? { ...boss, can_open: canOpen(boss.id, boss.is_active) } : null,
    reports_to_visible: ctx.hr || self || p.reporting_manager_id === viewer.id,
    direct_reports: directReports,
    tasks,
    projects,
    goals,
    works_with: worksWithList,
    figures: figuresRaw ? figuresOf(figuresRaw.get(id)) : null,
    load,
    review,
    managing: {
      reports: linesOpen ? p.report_count : null,
      projects: projects.filter((x) => x.is_lead).map((x) => ({ id: x.id, name: x.name, color: x.color })),
      goals: goals.objectives.map((o) => ({ id: o.id, title: o.title })),
      departments: [...new Map(managedDepartments.map((d) => [d.id, { id: d.id, name: d.name, color: d.color }])).values()],
    },
    can: {
      create: hasPermission(viewer, 'task.create') && (self || hasPermission(viewer, 'task.assign')),
      assign: hasPermission(viewer, 'task.assign'),
      set_manager: hasPermission(viewer, 'attendance.policy') && !self,
      see_review: seeReview,
    },
    partial: ctx.partial,
    calendar: clientCalendar(c),
  };
}
