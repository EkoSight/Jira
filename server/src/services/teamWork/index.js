/**
 * Team work (My tasks → Team tasks and Managers). See docs/TEAM_WORK_PLAN.md.
 * Read-only: every change goes through the existing task endpoints.
 */
export { teamContext, accessFor, REPORTING_LINE_KEYS } from './context.js';
export { scopeDetails, viewerScopes } from './scopes.js';
export { peoplePage, boardPage } from './people.js';
export { personPage, openRule, openablePeopleIds } from './person.js';
export { managersPage, managersListed, managerKinds } from './managers.js';
