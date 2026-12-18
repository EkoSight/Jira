/**
 * Whether a person can see one record now, with each module's own rule. Used
 * before a reminder is sent, when a notification or deep link is opened, and
 * when a "remind me" is set. A record the person cannot see is "not
 * available", with no title or contact shown.
 */
import { query } from '../../db/pool.js';
import { hasPermission } from '../../lib/permissions.js';
import { getSettings } from '../settings.js';
import { canSee, crmScope } from '../sales/core.js';
import { canSeeTask } from '../taskAccess.js';
import { canSeeProject } from '../projects/index.js';
import { canSeePlace, libraryScope } from '../library/access.js';

export const ENTITY_TYPES = ['TASK', 'LEAD', 'DEAL', 'APPLICATION', 'MEETING', 'ACCOUNT', 'KEY_RESULT', 'OBJECTIVE', 'PROJECT', 'TODO', 'LIBRARY_ITEM'];

/**
 * A library document: the Library's one rule (services/library/access.js),
 * asked of where the document sits now. Being its owner, a watcher or the
 * person who set a reminder never counts on its own.
 */
async function libraryItemVisible(user, id) {
  const scope = await libraryScope(user);
  if (!scope.canUse || !scope.spaceIds.length) return false;
  const { rows } = await query('SELECT space_id, folder_id FROM library_items WHERE id = $1', [id]);
  return Boolean(rows[0]) && canSeePlace(scope, rows[0].space_id, rows[0].folder_id);
}

/** A task: the one rule (services/taskAccess.js), and it must exist. */
const taskVisible = (user, id) => canSeeTask(user, id);

/** A meeting: with an organisation, as the organisation is seen; without one, its owner, organiser and people. */
async function meetingVisible(user, id, scope, crmOn) {
  const { rows } = await query('SELECT account_id, opportunity_id, lead_id, owner_user_id, created_by, scheduling_owner_id FROM crm_meetings WHERE id = $1', [id]);
  const m = rows[0];
  if (!m) return false;
  const mine = [m.owner_user_id, m.created_by, m.scheduling_owner_id].includes(user.id);
  if (mine) return true;
  const { rows: p } = await query('SELECT 1 FROM crm_meeting_participants WHERE meeting_id = $1 AND user_id = $2', [id, user.id]);
  if (p.length) return true;
  if (!crmOn) return false;
  if (m.account_id) return canSee(scope, 'account', m.account_id);
  if (m.opportunity_id) return canSee(scope, 'opportunity', m.opportunity_id);
  if (m.lead_id) return canSee(scope, 'lead', m.lead_id);
  return false;
}

export async function canSeeRecord(user, type, id, settings = null) {
  if (!user?.is_active && user?.is_active !== undefined) return false;
  const s = settings || await getSettings();
  const crmOn = s.crm?.enabled !== false && hasPermission(user, 'crm.view');
  const okrOn = s.okr?.enabled !== false && hasPermission(user, 'okr.view');
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return false;
  switch (type) {
    case 'TASK': return taskVisible(user, n);
    case 'LEAD': return crmOn && canSee(await crmScope(user), 'lead', n);
    case 'ACCOUNT': return crmOn && canSee(await crmScope(user), 'account', n);
    case 'DEAL':
    case 'APPLICATION': {
      if (!crmOn) return false;
      const { rows } = await query('SELECT 1 FROM opportunities WHERE id = $1 AND is_archived = FALSE', [n]);
      return rows.length > 0 && canSee(await crmScope(user), 'opportunity', n);
    }
    case 'MEETING': {
      // internal meetings (no organisation) are open to the people in them, CRM or not
      return meetingVisible(user, n, crmOn ? await crmScope(user) : null, crmOn);
    }
    case 'KEY_RESULT': {
      if (!okrOn) return false;
      const { rows } = await query('SELECT 1 FROM key_results WHERE id = $1', [n]);
      return rows.length > 0;
    }
    case 'OBJECTIVE': {
      if (!okrOn) return false;
      const { rows } = await query('SELECT 1 FROM objectives WHERE id = $1', [n]);
      return rows.length > 0;
    }
    case 'PROJECT': return s.projects?.enabled !== false && canSeeProject(user, n);
    case 'TODO': {
      // a to-do is its owner's alone, whoever else asks
      if (s.todos?.enabled === false) return false;
      const { rows } = await query('SELECT 1 FROM todos WHERE id = $1 AND owner_user_id = $2 AND archived_at IS NULL', [n, user.id]);
      return rows.length > 0;
    }
    // the Library answers "not found" while it is off
    case 'LIBRARY_ITEM': return s.library?.enabled !== false && libraryItemVisible(user, n);
    default: return false;
  }
}

/** The label and address of a record, read only after canSeeRecord said yes. */
export async function recordLabel(type, id) {
  const one = async (sql) => (await query(sql, [id])).rows[0] || null;
  switch (type) {
    case 'TASK': { const r = await one('SELECT ref, title FROM tasks WHERE id = $1'); return r && { label: `${r.ref} ${r.title}`, url: `/?task=${id}` }; }
    case 'LEAD': { const r = await one('SELECT ref, organization_name, contact_name FROM crm_leads WHERE id = $1'); return r && { label: r.organization_name || r.contact_name || r.ref, url: `/sales/leads/${id}` }; }
    case 'ACCOUNT': { const r = await one('SELECT name FROM accounts WHERE id = $1'); return r && { label: r.name, url: `/accounts/${id}` }; }
    case 'DEAL': { const r = await one('SELECT o.name, o.account_id, a.name AS account FROM opportunities o JOIN accounts a ON a.id = o.account_id WHERE o.id = $1'); return r && { label: `${r.name} · ${r.account}`, url: `/accounts/${r.account_id}?deal=${id}` }; }
    case 'APPLICATION': { const r = await one('SELECT o.name, a.name AS account FROM opportunities o JOIN accounts a ON a.id = o.account_id WHERE o.id = $1'); return r && { label: `${r.name} · ${r.account}`, url: `/applications/${id}` }; }
    case 'MEETING': { const r = await one('SELECT title FROM crm_meetings WHERE id = $1'); return r && { label: r.title, url: `/meetings?meeting=${id}` }; }
    case 'KEY_RESULT': { const r = await one('SELECT title, objective_id FROM key_results WHERE id = $1'); return r && { label: r.title, url: `/goals/${r.objective_id}` }; }
    case 'OBJECTIVE': { const r = await one('SELECT title FROM objectives WHERE id = $1'); return r && { label: r.title, url: `/goals/${id}` }; }
    case 'PROJECT': { const r = await one('SELECT name FROM projects WHERE id = $1'); return r && { label: r.name, url: `/projects/${id}` }; }
    case 'TODO': { const r = await one('SELECT title FROM todos WHERE id = $1'); return r && { label: r.title, url: '/todos' }; }
    case 'LIBRARY_ITEM': { const r = await one('SELECT title FROM library_items WHERE id = $1'); return r && { label: r.title, url: `/library/d/${id}` }; }
    default: return null;
  }
}

/** Whether a timezone name is one the platform knows (aliases such as Asia/Kolkata included). */
export function validTimeZone(tz) {
  if (!tz || typeof tz !== 'string' || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}

/** The list offered to people: the platform's names, with the company's own spelling included. */
export function timeZoneList(extra = []) {
  return [...new Set([...Intl.supportedValuesOf('timeZone'), 'Asia/Kolkata', ...extra.filter(Boolean)])].sort();
}
