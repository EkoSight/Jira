/**
 * "Whose work": the viewer's own people, worked out in one place so /access,
 * /people, /board, /people/:id and /managers can never disagree.
 *
 *   reports      their direct reports (employee_work_profiles.reporting_manager_id
 *                = the viewer). This is the viewer's own reporting line, which
 *                they may always see.
 *   projects     the lead and members of the open projects the viewer leads,
 *                only while Projects is on
 *   goals        owners of key results under the viewer's open objectives, and
 *                owners of cards the viewer can open that are linked to those
 *                key results, only while Goals is on and the viewer has okr.view
 *   departments  active people in the departments the viewer manages
 *                (managedDepartmentIds: the manager role in their own department,
 *                or their own "Who sees whom" grants)
 *   mine         all of the above together
 *   everyone     every active person, the viewer included; only with task.view.all
 *
 * Active people only, and the viewer is never among their own people (except
 * in Everyone).
 */
import { query } from '../../db/pool.js';
import { taskVisibilitySql } from '../taskAccess.js';
import { managedDepartmentIds } from '../taskPeople.js';

/** Objectives that count as "open" for team work. */
export const OPEN_OBJECTIVE_STATUSES = ['DRAFT', 'ACTIVE', 'ON_HOLD'];
/** Projects that count as "open" (as on the Projects page). */
export const OPEN_PROJECT_STATUSES = ['PLANNED', 'ACTIVE', 'ON_HOLD'];

/**
 * The scopes, why each person is in them, and what the viewer manages.
 * Returns { scopes: Map<scope, Set<userId>>, via: Map<userId, via[]>,
 * departmentIds, projectIds, objectiveIds }.
 */
export async function scopeDetails(viewer, { modules, everyone }) {
  const departmentIds = await managedDepartmentIds(viewer);
  const params = [viewer.id, modules.projects, modules.okr, OPEN_PROJECT_STATUSES, OPEN_OBJECTIVE_STATUSES, departmentIds];
  const visible = taskVisibilitySql(viewer, params, 't');
  const { rows } = await query(
    `SELECT 'reports' AS kind, wp.user_id, NULL::int AS ref_id, NULL::text AS ref_name
       FROM employee_work_profiles wp JOIN users u ON u.id = wp.user_id AND u.is_active
      WHERE wp.reporting_manager_id = $1 AND wp.user_id <> $1
     UNION ALL
     SELECT 'projects', x.user_id, p.id, p.name
       FROM projects p
       CROSS JOIN LATERAL (SELECT p.lead_user_id AS user_id
                           UNION SELECT pm.user_id FROM project_members pm WHERE pm.project_id = p.id) x
       JOIN users u ON u.id = x.user_id AND u.is_active
      WHERE $2::boolean AND p.lead_user_id = $1 AND p.archived_at IS NULL
        AND p.status = ANY($4::text[]) AND x.user_id <> $1
     UNION ALL
     SELECT 'goals', kr.owner_user_id, o.id, o.title
       FROM objectives o
       JOIN key_results kr ON kr.objective_id = o.id AND kr.is_archived = FALSE
       JOIN users u ON u.id = kr.owner_user_id AND u.is_active
      WHERE $3::boolean AND o.owner_user_id = $1 AND o.is_archived = FALSE
        AND o.status = ANY($5::text[]) AND kr.owner_user_id <> $1
     UNION ALL
     SELECT 'goals', t.assignee_id, o.id, o.title
       FROM objectives o
       JOIN key_results kr ON kr.objective_id = o.id AND kr.is_archived = FALSE
       JOIN task_key_result_links l ON l.key_result_id = kr.id
       JOIN tasks t ON t.id = l.task_id AND t.is_archived = FALSE
       JOIN users u ON u.id = t.assignee_id AND u.is_active
      WHERE $3::boolean AND o.owner_user_id = $1 AND o.is_archived = FALSE
        AND o.status = ANY($5::text[]) AND t.assignee_id <> $1 AND ${visible}
     UNION ALL
     SELECT 'departments', u.id, d.id, d.name
       FROM departments d JOIN users u ON u.department_id = d.id AND u.is_active
      WHERE d.id = ANY($6::int[]) AND u.id <> $1`,
    params,
  );
  const { rows: led } = await query(
    `SELECT 'project' AS kind, p.id FROM projects p
      WHERE $2::boolean AND p.lead_user_id = $1 AND p.archived_at IS NULL AND p.status = ANY($4::text[])
     UNION ALL
     SELECT 'objective', o.id FROM objectives o
      WHERE $3::boolean AND o.owner_user_id = $1 AND o.is_archived = FALSE AND o.status = ANY($5::text[])`,
    [viewer.id, modules.projects, modules.okr, OPEN_PROJECT_STATUSES, OPEN_OBJECTIVE_STATUSES],
  );

  const scopes = new Map(['everyone', 'mine', 'reports', 'projects', 'goals', 'departments'].map((k) => [k, new Set()]));
  const via = new Map();
  const seen = new Set();
  for (const r of rows) {
    scopes.get(r.kind).add(r.user_id);
    scopes.get('mine').add(r.user_id);
    const key = `${r.user_id}:${r.kind}:${r.ref_id ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!via.has(r.user_id)) via.set(r.user_id, []);
    via.get(r.user_id).push(r.ref_id == null ? { kind: r.kind } : { kind: r.kind, id: r.ref_id, name: r.ref_name });
  }
  if (everyone) {
    const { rows: all } = await query('SELECT id FROM users WHERE is_active = TRUE');
    for (const r of all) scopes.get('everyone').add(r.id);
  }
  return {
    scopes,
    via,
    departmentIds,
    projectIds: led.filter((r) => r.kind === 'project').map((r) => r.id),
    objectiveIds: led.filter((r) => r.kind === 'objective').map((r) => r.id),
  };
}

/** The viewer's scopes: a Map of scope key → Set of user ids. */
export async function viewerScopes(viewer, options) {
  return (await scopeDetails(viewer, options)).scopes;
}
