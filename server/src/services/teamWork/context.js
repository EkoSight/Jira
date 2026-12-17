/**
 * What one viewer may see in Team work, worked out once per request: the
 * module switches, the permission gates, and their own people (scopes.js).
 * Every endpoint starts here, so a rule can never differ between screens.
 * No new permission: each gate is an existing key (docs/TEAM_WORK_PLAN.md,
 * "Who may see what").
 */
import { hasPermission } from '../../lib/permissions.js';
import { HttpError, badRequest } from '../../lib/errors.js';
import { getSettings } from '../settings.js';
import { SCOPES, SCOPE_LABEL } from '../../../../shared/teamWork.js';
import { scopeDetails } from './scopes.js';

/** The permissions that may read everyone's reporting lines today (GET /attendance/profiles). */
export const REPORTING_LINE_KEYS = ['attendance.policy', 'attendance.all', 'payroll.view'];

export async function teamContext(viewer) {
  const settings = await getSettings();
  const modules = {
    projects: settings.projects?.enabled !== false,
    okr: settings.okr?.enabled !== false && hasPermission(viewer, 'okr.view'),
  };
  const everyone = hasPermission(viewer, 'task.view.all');
  const details = await scopeDetails(viewer, { modules, everyone });
  const userView = hasPermission(viewer, 'user.view');
  const offered = SCOPES.filter((k) => details.scopes.get(k).size > 0);
  const canUse = userView && offered.length > 0;
  let defaultScope = null;
  if (offered.includes('everyone')) defaultScope = 'everyone';
  else if (offered.includes('mine')) defaultScope = 'mine';
  return {
    viewer,
    settings,
    modules,
    everyone,
    // reporting lines: everyone's for the HR keys; otherwise only the viewer's own
    hr: REPORTING_LINE_KEYS.some((p) => hasPermission(viewer, p)),
    // other people's "Who sees whom" grants
    grants: hasPermission(viewer, 'attendance.policy'),
    // done and on-time figures (and the review) for people other than yourself
    figures: hasPermission(viewer, 'report.view'),
    managers: userView && hasPermission(viewer, 'report.view'),
    partial: !everyone,
    canUse,
    offered,
    defaultScope,
    ...details,
  };
}

/**
 * The /access answer. `peopleIds` is openablePeopleIds() (person.js): whose
 * page the viewer may open, sent only without Everyone (null with it). Left
 * out, it is an empty list, so links elsewhere keep going to the Board.
 */
export function accessFor(ctx, peopleIds = []) {
  const { viewer } = ctx;
  const count = (k) => ctx.scopes.get(k).size;
  return {
    can_use: ctx.canUse,
    everyone: ctx.everyone,
    figures: ctx.figures,
    managers: ctx.managers,
    hr: ctx.hr,
    partial: ctx.partial,
    can_create: hasPermission(viewer, 'task.create'),
    can_assign: hasPermission(viewer, 'task.assign'),
    can_set_manager: hasPermission(viewer, 'attendance.policy'),
    modules: { ...ctx.modules },
    manages: {
      reports: count('reports'),
      projects: ctx.projectIds.length,
      goals: ctx.objectiveIds.length,
      departments: ctx.departmentIds.length,
    },
    scopes: ctx.canUse ? ctx.offered : [],
    // how many people each option holds (only the options in `scopes`)
    scope_counts: Object.fromEntries((ctx.canUse ? ctx.offered : []).map((k) => [k, count(k)])),
    default_scope: ctx.canUse ? ctx.defaultScope : null,
    // with Everyone every active person's page opens, so no list is sent
    people_ids: ctx.everyone ? null : [...(peopleIds || [])],
  };
}

/** Refuses a viewer who cannot use Team tasks (403, with the options they have: none). */
export function assertCanUse(ctx) {
  if (!ctx.canUse) throw new HttpError(403, 'Team tasks show the people you manage. You have nobody here yet.', { scopes: [] });
}

/** The scope asked for, or the viewer's default. Unknown: 400. Not theirs: 403 with their scopes. */
export function pickScope(ctx, requested) {
  const key = requested ? String(requested) : ctx.defaultScope;
  if (!SCOPES.includes(key)) throw badRequest(`There is no "${key}" option`);
  if (!ctx.offered.includes(key)) {
    throw new HttpError(403, `"${SCOPE_LABEL[key]}" is not one of your options`, { scopes: ctx.offered });
  }
  return key;
}
