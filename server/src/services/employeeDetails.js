/**
 * Employee details (docs/EMPLOYEE_DETAILS.md): the company's employee id,
 * the joining date (kept where attendance, leave and payroll already read it,
 * employee_work_profiles) and the birthday.
 *
 * Who sees what:
 *   - the employee id: everyone who can see the team;
 *   - the birthday's day and month: colleagues, only when the person lets
 *     everyone celebrate it (see services/celebrations.js);
 *   - the birth year: the person, and those who may edit their record;
 *   - the joining date: those who may see work profiles (attendance policy,
 *     everyone's attendance, or payroll), as before.
 */
import { query, withTransaction } from '../db/pool.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { canManageAccount, hasAnyPermission, hasPermission } from '../lib/permissions.js';
import { audit } from './attendance.js';

export const VISIBILITY = ['EVERYONE', 'ME_ONLY', 'NONE'];
export const VISIBILITY_WORDS = {
  EVERYONE: 'Greet me, and let colleagues celebrate it',
  ME_ONLY: 'Greet me privately; don\'t show it to colleagues',
  NONE: 'No birthday greetings',
};
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/;
export const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** An employee id as stored: trimmed, single spaces; empty means none. Throws on a bad one. */
export function cleanEmployeeCode(value) {
  if (value === null || value === undefined) return null;
  const v = String(value).replace(/\s+/g, ' ').trim();
  if (!v) return null;
  if (v.length > 40) throw badRequest('An employee ID is at most 40 characters');
  if (!CODE_RE.test(v)) throw badRequest('An employee ID uses letters, digits, spaces and . _ / - (starting with a letter or digit)');
  return v;
}

/** A birthday as stored, or all nulls. Throws with words for a date that does not exist. */
export function cleanBirthday({ month, day, year } = {}, { thisYear = new Date().getFullYear() } = {}) {
  const none = month === null || month === undefined || month === '';
  if (none) {
    if (day || year) throw badRequest('Choose the month as well as the day');
    return { birth_month: null, birth_day: null, birth_year: null };
  }
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(m) || m < 1 || m > 12) throw badRequest('Choose a month');
  if (!Number.isInteger(d) || d < 1 || d > MONTH_DAYS[m - 1]) throw badRequest('That day does not exist in that month');
  let y = year === null || year === undefined || year === '' ? null : Number(year);
  if (y !== null) {
    if (!Number.isInteger(y) || y < 1900 || y > thisYear) throw badRequest(`The year of birth must be between 1900 and ${thisYear}`);
    if (m === 2 && d === 29 && !isLeap(y)) throw badRequest(`29 February did not happen in ${y}`);
  } else y = null;
  return { birth_month: m, birth_day: d, birth_year: y };
}

const canSeeJoining = (actor) => hasAnyPermission(actor, ['attendance.policy', 'attendance.all', 'payroll.view']);
const mayEdit = (actor, target) => hasPermission(actor, 'user.edit') && target.id !== actor.id && canManageAccount(actor, target);

/** Everyone's details, for Team → Employee details. */
export async function employeeDetailsList(actor, { includeInactive = false } = {}) {
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.email, u.role, u.is_active, u.department_id, d.name AS department_name, u.job_title,
            u.employee_code, u.birth_month, u.birth_day, u.birth_year, u.birthday_visibility,
            p.joining_date, p.exit_date
       FROM users u LEFT JOIN departments d ON d.id = u.department_id
       LEFT JOIN employee_work_profiles p ON p.user_id = u.id
      WHERE ($1 OR u.is_active)
      ORDER BY u.is_active DESC, u.full_name`,
    [includeInactive],
  );
  const joining = canSeeJoining(actor);
  return rows.map((r) => {
    const editable = mayEdit(actor, r);
    return {
      id: r.id, full_name: r.full_name, email: r.email, role: r.role, is_active: r.is_active,
      department_id: r.department_id, department_name: r.department_name, job_title: r.job_title,
      employee_code: r.employee_code,
      birth_month: r.birth_month, birth_day: r.birth_day,
      // the year only to the person and to those who may edit their record
      birth_year: editable || r.id === actor.id ? r.birth_year : null,
      birthday_visibility: r.birthday_visibility,
      joining_date: joining ? r.joining_date : null,
      exit_date: joining ? r.exit_date : null,
      can_edit: editable,
    };
  });
}

/** Whose code is this, if anyone's (case does not matter). */
async function codeHolder(runner, code, exceptId) {
  const { rows } = await runner.query('SELECT id, full_name FROM users WHERE lower(employee_code) = lower($1) AND id <> $2', [code, exceptId]);
  return rows[0] || null;
}

/** Saves one person's employee id and birthday. The joining date has its own route (attendance profiles). */
export async function saveEmployeeDetails(actor, targetId, body) {
  const { rows: [target] } = await query(
    'SELECT id, full_name, role, employee_code, birth_month, birth_day, birth_year FROM users WHERE id = $1',
    [targetId],
  );
  if (!target) throw notFound('Team member not found');
  if (!mayEdit(actor, target)) {
    throw forbidden(target.id === actor.id
      ? 'Your employee ID is set by an administrator; you can change your birthday in My account'
      : 'You can only change the details of people below your own role');
  }
  const next = {};
  if (body.employee_code !== undefined) next.employee_code = cleanEmployeeCode(body.employee_code);
  if (body.birthday !== undefined) Object.assign(next, cleanBirthday(body.birthday || {}));
  if (!Object.keys(next).length) throw badRequest('Nothing to change');
  const before = { employee_code: target.employee_code, birth_month: target.birth_month, birth_day: target.birth_day, birth_year: target.birth_year };
  const changed = Object.entries(next).filter(([k, v]) => (before[k] ?? null) !== (v ?? null));
  if (!changed.length) return { changed: false };
  return withTransaction(async (client) => {
    if (next.employee_code) {
      const holder = await codeHolder(client, next.employee_code, target.id);
      if (holder) throw conflict(`${next.employee_code} is already ${holder.full_name}'s employee ID`);
    }
    const sets = changed.map(([k], i) => `${k} = $${i + 2}`);
    await client.query(`UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, [target.id, ...changed.map(([, v]) => v)]);
    // the birth year is not copied into the audit trail
    const redact = (o) => ({ ...o, birth_year: o.birth_year ? '(set)' : null });
    await audit(client, {
      entityType: 'EMPLOYEE_DETAILS', entityId: target.id, subjectUserId: target.id, actorId: actor.id, action: 'UPDATED',
      before: redact(before), after: redact({ ...before, ...next }), source: 'team_page',
    });
    return { changed: true };
  });
}

/** The person's own birthday and how it is celebrated (My account). */
export async function saveMyBirthday(user, { birthday, visibility }) {
  const next = {};
  if (birthday !== undefined) Object.assign(next, cleanBirthday(birthday || {}));
  if (visibility !== undefined) {
    if (!VISIBILITY.includes(visibility)) throw badRequest('Choose how your birthday is celebrated');
    next.birthday_visibility = visibility;
  }
  if (!Object.keys(next).length) throw badRequest('Nothing to change');
  const keys = Object.keys(next);
  await withTransaction(async (client) => {
    await client.query(`UPDATE users SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [user.id, ...keys.map((k) => next[k])]);
    await audit(client, {
      entityType: 'EMPLOYEE_DETAILS', entityId: user.id, subjectUserId: user.id, actorId: user.id, action: 'BIRTHDAY_SET_BY_SELF',
      after: { birthday_set: birthday === undefined ? undefined : Boolean(next.birth_month), visibility: next.birthday_visibility }, source: 'my_account',
    });
  });
  return myBirthday(user.id);
}

export async function myBirthday(userId) {
  const { rows: [r] } = await query('SELECT birth_month, birth_day, birth_year, birthday_visibility FROM users WHERE id = $1', [userId]);
  return {
    birthday: r?.birth_month ? { month: r.birth_month, day: r.birth_day, year: r.birth_year } : null,
    visibility: r?.birthday_visibility || 'EVERYONE',
    choices: VISIBILITY.map((v) => ({ value: v, label: VISIBILITY_WORDS[v] })),
  };
}

/**
 * Employee ids for everyone who has none: PREFIX + a number padded to
 * `digits`, counting up from `start`, in joining-date order (then name), never
 * reusing an id anyone has. Previewed first; applied only when asked.
 */
export async function fillEmployeeCodes(actor, { prefix = 'EMP-', digits = 3, start = 1, order = 'JOINING', apply = false } = {}) {
  const p = String(prefix ?? '').replace(/\s+/g, ' ').trim();
  if (p && !CODE_RE.test(`${p}1`)) throw badRequest('The prefix uses letters, digits, spaces and . _ / -');
  const width = Math.min(8, Math.max(1, Number(digits) || 3));
  let n = Math.max(0, Math.floor(Number(start) || 1));
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.role, p.joining_date FROM users u LEFT JOIN employee_work_profiles p ON p.user_id = u.id
      WHERE u.is_active AND (u.employee_code IS NULL OR u.employee_code = '')
      ORDER BY ${order === 'NAME' ? 'u.full_name' : 'p.joining_date NULLS LAST, u.full_name'}`,
  );
  const { rows: taken } = await query('SELECT lower(employee_code) AS c FROM users WHERE employee_code IS NOT NULL');
  const used = new Set(taken.map((r) => r.c));
  const plan = [];
  for (const r of rows) {
    if (!mayEdit(actor, r)) { plan.push({ id: r.id, full_name: r.full_name, code: null, reason: 'Above your role: an administrator above them can set it' }); continue; }
    let code;
    do { code = `${p}${String(n).padStart(width, '0')}`; n += 1; } while (used.has(code.toLowerCase()));
    used.add(code.toLowerCase());
    plan.push({ id: r.id, full_name: r.full_name, joining_date: r.joining_date, code });
  }
  if (!apply) return { preview: plan, applied: 0 };
  let applied = 0;
  await withTransaction(async (client) => {
    for (const item of plan) {
      if (!item.code) continue;
      // only if still empty, and still free
      const { rowCount } = await client.query(
        `UPDATE users SET employee_code = $2, updated_at = now() WHERE id = $1 AND (employee_code IS NULL OR employee_code = '')
           AND NOT EXISTS (SELECT 1 FROM users o WHERE lower(o.employee_code) = lower($2))`,
        [item.id, item.code],
      );
      if (rowCount) {
        applied += 1;
        await audit(client, {
          entityType: 'EMPLOYEE_DETAILS', entityId: item.id, subjectUserId: item.id, actorId: actor.id, action: 'EMPLOYEE_ID_FILLED',
          after: { employee_code: item.code }, source: 'team_page',
        });
      }
    }
  });
  return { preview: plan, applied };
}
