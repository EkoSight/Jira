/**
 * Managers (GET /team-work/managers, report.view): one card per person who
 * manages anyone, and how it is going. A person is listed only through ties
 * the viewer may see:
 *
 *   people       direct reports, only behind the reporting-lines gate (the
 *                HR keys); the viewer's own reports always
 *   departments  the manager role in their own department (public, as GET
 *                /users shows); "Who sees whom" grants only for
 *                attendance.policy, and the viewer's own
 *   projects     leads of open projects the viewer can see (Projects on)
 *   goals        owners of open objectives (Goals on, with okr.view)
 *
 * Every card figure is drawn from cards the viewer can open, except load and
 * the done/on-time figures, which are already readable elsewhere (workload is
 * open to everyone; figures need report.view, which this page needs).
 */
import { query } from '../../db/pool.js';
import { HttpError, badRequest, forbidden } from '../../lib/errors.js';
import { taskVisibilitySql } from '../taskAccess.js';
import { pendingDecisionsByApprover } from '../taskPeople.js';
import { PROJECT_SELECT, projectNumbers, projectVisibilitySql } from '../projects/index.js';
import { projectUpdateDue } from '../projects/workspace.js';
import { OBJECTIVE_SELECT, decorateObjective, healthThresholds } from '../okr.js';
import { deadlineClock } from '../deadlines.js';
import { groupOf } from '../../../../shared/deadlineHealth.js';
import { OPEN_OBJECTIVE_STATUSES, OPEN_PROJECT_STATUSES } from './scopes.js';
import { byName, figuresOf, loadFigures, loadPeople, loadWorkload, pct } from './data.js';

export const MANAGER_KINDS = ['people', 'departments', 'projects', 'goals'];

/** The kinds this viewer may pick on "Managing:". */
export function managerKinds(ctx) {
  return MANAGER_KINDS.filter((k) => (k === 'people' ? ctx.hr : k === 'projects' ? ctx.modules.projects : k === 'goals' ? ctx.modules.okr : true));
}

/**
 * Who is listed on the viewer's Managers tab, through the ties the viewer may
 * see: a Map of user id → Set of kinds. Active people only. One query.
 */
export async function managersListed(viewer, ctx) {
  const params = [viewer.id, ctx.hr, ctx.grants, ctx.modules.projects, ctx.modules.okr, OPEN_PROJECT_STATUSES, OPEN_OBJECTIVE_STATUSES];
  const visible = projectVisibilitySql(viewer, params, 'p');
  const { rows } = await query(
    `SELECT 'people' AS kind, wp.reporting_manager_id AS id
       FROM employee_work_profiles wp
       JOIN users r ON r.id = wp.user_id AND r.is_active
      WHERE wp.reporting_manager_id IS NOT NULL AND wp.reporting_manager_id <> wp.user_id
        AND ($2::boolean OR wp.reporting_manager_id = $1)
     UNION
     SELECT 'departments', u.id FROM users u WHERE u.role = 'manager' AND u.department_id IS NOT NULL
     UNION
     SELECT 'departments', g.manager_id FROM attendance_team_access g WHERE $3::boolean OR g.manager_id = $1
     UNION
     SELECT 'projects', p.lead_user_id FROM projects p
      WHERE $4::boolean AND p.archived_at IS NULL AND p.status = ANY($6::text[]) AND ${visible}
     UNION
     SELECT 'goals', o.owner_user_id FROM objectives o
      WHERE $5::boolean AND o.is_archived = FALSE AND o.status = ANY($7::text[])`,
    params,
  );
  const ids = [...new Set(rows.map((r) => r.id))];
  const { rows: active } = ids.length
    ? await query('SELECT id FROM users WHERE id = ANY($1::int[]) AND is_active = TRUE', [ids])
    : { rows: [] };
  const on = new Set(active.map((r) => r.id));
  const out = new Map();
  for (const r of rows) {
    if (!on.has(r.id)) continue;
    if (!out.has(r.id)) out.set(r.id, new Set());
    out.get(r.id).add(r.kind);
  }
  return out;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const TONE_RANK = { critical: 0, warning: 1, neutral: 2 };

/** GET /team-work/managers */
export async function managersPage(viewer, ctx, q) {
  if (!ctx.managers) throw forbidden('The Managers tab needs the permission to view reports');
  const kinds = managerKinds(ctx);
  const kind = q.kind ? String(q.kind) : (ctx.hr ? 'people' : 'departments');
  if (!MANAGER_KINDS.includes(kind)) throw badRequest(`There is no "${kind}" choice`);
  if (!kinds.includes(kind)) throw new HttpError(403, "You can't list managers this way. Pick another option.", { kinds });
  // the Goals setting for stale key results, sent even when nobody is listed
  const staleDays = Number(ctx.settings.okr?.attention?.staleKeyResultDays) || 7;

  const c = await deadlineClock();
  const listed = await managersListed(viewer, ctx);
  const ids = [...listed.entries()].filter(([, k]) => k.has(kind)).map(([id]) => id);
  const people = await loadPeople(ids);
  const managerIds = ids.filter((id) => people.has(id));
  if (!managerIds.length) return { managers: [], kind, kinds, hr: ctx.hr, stale_days: staleDays };

  // their people: direct reports, behind the reporting-lines gate (the viewer's own always)
  const linesFor = ctx.hr ? managerIds : managerIds.filter((id) => id === viewer.id);
  const { rows: reportRows } = linesFor.length
    ? await query(
      `SELECT wp.reporting_manager_id AS manager_id, wp.user_id
         FROM employee_work_profiles wp JOIN users u ON u.id = wp.user_id AND u.is_active
        WHERE wp.reporting_manager_id = ANY($1::int[]) AND wp.user_id <> wp.reporting_manager_id`,
      [linesFor],
    )
    : { rows: [] };
  const reportIds = [...new Set(reportRows.map((r) => r.user_id))];

  // their departments: the manager role in their own; grants for attendance.policy (and the viewer's own)
  const { rows: deptRows } = await query(
    `SELECT x.manager_id, d.id, d.name, d.color,
            (SELECT COUNT(*)::int FROM users m WHERE m.department_id = d.id AND m.is_active) AS people
       FROM (SELECT u.id AS manager_id, u.department_id FROM users u
              WHERE u.id = ANY($1::int[]) AND u.role = 'manager' AND u.department_id IS NOT NULL
             UNION
             SELECT g.manager_id, g.department_id FROM attendance_team_access g
              WHERE g.manager_id = ANY($1::int[]) AND ($2::boolean OR g.manager_id = $3)) x
       JOIN departments d ON d.id = x.department_id
      ORDER BY d.position, d.name`,
    [managerIds, ctx.grants, viewer.id],
  );
  const deptIds = [...new Set(deptRows.map((r) => r.id))];

  // the cards behind every count: open, not archived, ones the viewer can open
  const owners = [...new Set([...managerIds, ...reportIds])];
  const tparams = [owners, deptIds];
  const visible = taskVisibilitySql(viewer, tparams, 't');
  const { rows: light } = await query(
    `SELECT t.id, t.assignee_id, t.department_id, s.stage, t.due_date, t.review_date, t.deferral_id,
            (t.assignee_id IS NULL OR a.is_active = FALSE) AS unowned
       FROM tasks t JOIN workflow_statuses s ON s.id = t.status_id LEFT JOIN users a ON a.id = t.assignee_id
      WHERE t.is_archived = FALSE AND s.stage NOT IN ('done', 'cancelled') AND ${visible}
        AND (t.assignee_id = ANY($1::int[]) OR t.department_id = ANY($2::int[]))`,
    tparams,
  );
  const ownCount = (userIds) => {
    const set = new Set(userIds);
    let open = 0;
    let overdue = 0;
    for (const t of light) {
      if (!set.has(t.assignee_id)) continue;
      open += 1;
      if (groupOf(t, c) === 'overdue') overdue += 1;
    }
    return { open, overdue };
  };

  const work = await loadWorkload(reportIds);
  const figures = await loadFigures(reportIds, c.now);
  const decisions = await pendingDecisionsByApprover(viewer, {
    approverIds: managerIds,
    includeReportingManager: ctx.hr ? true : [viewer.id],
    includeGrants: ctx.grants ? true : [viewer.id],
  });

  // their projects: open ones they lead that the viewer can see, with the projects' own numbers
  let projects = [];
  let numbers = new Map();
  if (ctx.modules.projects) {
    const pparams = [managerIds, OPEN_PROJECT_STATUSES];
    const pvisible = projectVisibilitySql(viewer, pparams, 'p');
    projects = (await query(
      `${PROJECT_SELECT} WHERE p.lead_user_id = ANY($1::int[]) AND p.archived_at IS NULL AND p.status = ANY($2::text[]) AND ${pvisible}
        ORDER BY p.name, p.id`,
      pparams,
    )).rows;
    numbers = await projectNumbers(viewer, projects, { c });
  }

  // their goals: open objectives they own, with health, progress and stale key results (as Goals counts them)
  let objectives = [];
  const stale = new Map();
  if (ctx.modules.okr) {
    const thresholds = await healthThresholds();
    objectives = (await query(
      `${OBJECTIVE_SELECT} WHERE o.owner_user_id = ANY($1::int[]) AND o.is_archived = FALSE AND o.status = ANY($2::text[])
        ORDER BY o.end_date NULLS LAST, o.title`,
      [managerIds, OPEN_OBJECTIVE_STATUSES],
    )).rows.map((o) => decorateObjective(o, thresholds));
    if (objectives.length) {
      const { rows } = await query(
        `SELECT kr.objective_id, COUNT(*)::int AS n
           FROM key_results kr JOIN objectives o ON o.id = kr.objective_id
          WHERE kr.objective_id = ANY($1::int[]) AND kr.is_archived = FALSE AND o.is_archived = FALSE
            AND o.status = 'ACTIVE' AND kr.status NOT IN ('COMPLETED', 'CANCELLED')
            AND COALESCE(kr.last_check_in_at, kr.created_at) <= now() - ($2::int * interval '1 day')
          GROUP BY kr.objective_id`,
        [objectives.map((o) => o.id), staleDays],
      );
      for (const r of rows) stale.set(r.objective_id, r.n);
    }
  }

  const managers = managerIds.map((id) => {
    const m = people.get(id);
    const attention = [];
    const say = (tone, text, weight = 0) => attention.push({ tone, text, weight });

    // their people
    let peopleBlock = null;
    const mine = reportRows.filter((r) => r.manager_id === id).map((r) => r.user_id);
    if (linesFor.includes(id) && mine.length) {
      const { open, overdue } = ownCount(mine);
      const statuses = mine.map((r) => work.get(r)?.status);
      const tally = (s) => statuses.filter((x) => x === s).length;
      const sum = (k) => mine.reduce((n, r) => n + (figures.get(r)?.[k] || 0), 0);
      peopleBlock = {
        count: mine.length,
        open,
        overdue,
        done_30d: sum('done_30d'),
        on_time_rate: pct(sum('on_time_30d'), sum('on_time_30d') + sum('late_30d')),
        overloaded: tally('overloaded'),
        stalled: tally('stalled'),
        idle: tally('idle'),
      };
      if (peopleBlock.overloaded) {
        say('critical', `${peopleBlock.overloaded} of their ${plural(mine.length, 'person', 'people')} ${peopleBlock.overloaded === 1 ? 'is' : 'are'} overloaded`, peopleBlock.overloaded);
      }
      if (peopleBlock.stalled) {
        say('warning', `${peopleBlock.stalled} of their ${plural(mine.length, 'person', 'people')} ${peopleBlock.stalled === 1 ? 'has' : 'have'} stalled`, peopleBlock.stalled);
      }
      if (peopleBlock.overdue) say('warning', `Their people have ${plural(peopleBlock.overdue, 'overdue card')}`, peopleBlock.overdue);
    }

    // their departments
    const departments = deptRows.filter((d) => d.manager_id === id).map((d) => {
      let open = 0;
      let overdue = 0;
      let unowned = 0;
      for (const t of light) {
        if (t.department_id !== d.id) continue;
        open += 1;
        if (groupOf(t, c) === 'overdue') overdue += 1;
        if (t.unowned) unowned += 1;
      }
      if (unowned) say('warning', `${plural(unowned, 'card')} with no owner in ${d.name}`, unowned);
      return { id: d.id, name: d.name, color: d.color, people: d.people, open, overdue, unowned };
    });

    // waiting for their answer
    const waiting = decisions.get(id) || { changes: 0, blocks: 0, oldest_days: null };
    const asked = waiting.changes + waiting.blocks;
    if (asked) {
      say(waiting.oldest_days >= 7 ? 'critical' : 'warning',
        `${plural(asked, 'request')} waiting for their answer, oldest ${plural(waiting.oldest_days || 0, 'day')}`, asked);
    }

    // their projects
    const led = projects.filter((p) => p.lead_user_id === id).map((p) => {
      const n = numbers.get(p.id);
      const update = projectUpdateDue(p, n, c);
      const health = n.health_from_tasks?.code || null;
      if (health === 'OFF_TRACK') say('critical', `${p.name} is off track`, 1);
      else if (health === 'AT_RISK') say('warning', `${p.name} is at risk`, 1);
      if (update.due) say('warning', `No update from the lead on ${p.name} for ${plural(update.days, 'day')}`, update.days);
      if (n.unassigned) say('neutral', `${plural(n.unassigned, 'card')} with no owner in ${p.name}`, n.unassigned);
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        status: p.status,
        health: n.health_from_tasks,
        lead_health: n.lead_update?.health || null,
        open: n.open,
        overdue: n.overdue,
        unassigned: n.unassigned,
        progress: n.progress,
        update_days: update.days,
        update_due: update.due,
        update_posted: update.posted,
      };
    });
    const projectsSummary = led.length ? {
      count: led.length,
      overdue: led.reduce((s, p) => s + p.overdue, 0),
      unassigned: led.reduce((s, p) => s + p.unassigned, 0),
      updates_due: led.filter((p) => p.update_due).length,
      off_track: led.filter((p) => p.health?.code === 'OFF_TRACK').length,
      at_risk: led.filter((p) => p.health?.code === 'AT_RISK').length,
    } : null;

    // their goals
    const owned = objectives.filter((o) => o.owner_user_id === id).map((o) => {
      const krStale = stale.get(o.id) || 0;
      if (o.health === 'OFF_TRACK') say('critical', `${o.title} is off track`, 1);
      else if (o.health === 'AT_RISK') say('warning', `${o.title} is at risk`, 1);
      if (krStale) say('warning', `${plural(krStale, 'key result')} on ${o.title} not checked in for ${plural(staleDays, 'day')} or more`, krStale);
      return { id: o.id, title: o.title, status: o.status, health: o.health, progress_percent: o.progress_percent, end_date: o.end_date, stale_key_results: krStale };
    });
    const goalsSummary = owned.length ? {
      count: owned.length,
      off_track: owned.filter((o) => o.health === 'OFF_TRACK').length,
      at_risk: owned.filter((o) => o.health === 'AT_RISK').length,
      stale_key_results: owned.reduce((s, o) => s + o.stale_key_results, 0),
      stale_days: staleDays,
    } : null;

    // their own cards
    const own = ownCount([id]);
    if (own.overdue) say('warning', `${own.overdue} of their own cards ${own.overdue === 1 ? 'is' : 'are'} overdue`, own.overdue);

    attention.sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone] || b.weight - a.weight);
    return {
      id,
      full_name: m.full_name,
      avatar_color: m.avatar_color,
      job_title: m.job_title,
      department_name: m.department_name,
      kinds: MANAGER_KINDS.filter((k) => listed.get(id).has(k)),
      people: peopleBlock,
      departments,
      decisions: waiting,
      projects: led,
      projects_summary: projectsSummary,
      goals: owned,
      goals_summary: goalsSummary,
      own,
      attention: attention.map(({ tone, text }) => ({ tone, text })),
      is_self: id === viewer.id,
    };
  });

  const worst = (m) => [m.attention.filter((a) => a.tone === 'critical').length, m.attention.filter((a) => a.tone === 'warning').length];
  managers.sort((a, b) => {
    const [ac, aw] = worst(a);
    const [bc, bw] = worst(b);
    return bc - ac || bw - aw || byName(a, b);
  });
  return { managers, kind, kinds, hr: ctx.hr, stale_days: staleDays };
}
