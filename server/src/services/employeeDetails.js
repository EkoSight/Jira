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
 *
 * Employee ids are given automatically (Settings: employeeIds.auto, on by
 * default): a new person gets the next one when they are added (or when
 * their joining date or department is saved), and anyone active without one
 * gets one on the next pass of the reminder worker or when the server starts,
 * in joining-date order. The pattern is the owner's, EKO + department + year
 * and month of joining in short + a number within that department and month
 * (EKOOPS2104001), unless an administrator chooses another. Existing ids change only through
 * "Renumber", previewed and confirmed. Ids are issued under a database lock,
 * so two at once never get the same one.
 */
import { query, withTransaction } from '../db/pool.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { canManageAccount, hasAnyPermission, hasPermission } from '../lib/permissions.js';
import { audit } from './attendance.js';
import { getSettings, updateSetting } from './settings.js';
import { dateFormat } from '../../../shared/dateFormat.js';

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

// ---------------------------------------------------------------- automatic employee ids

/**
 * The owner's format: EKO, the department's code, the year and month of
 * joining in short (21 and 04 for April 2021), and a number counting up within
 * that department and month: EKOOPS2104001, EKOOPS2104002, EKOSAL2104001.
 * A pattern can be chosen instead: {DEPT} for the department's code, {YYYY}
 * or {YY} for the year of joining, {MM} for the month, and {NNN} for the
 * number (as many N as digits).
 */
export const DEFAULT_TEMPLATE = 'EKO{DEPT}{YY}{MM}{NNN}';
export const TEMPLATE_CHOICES = [
  { template: 'EKO{DEPT}{YY}{MM}{NNN}', label: 'EKO, department, year and month of joining (short), number' },
  { template: 'EKO-{DEPT}-{YY}{MM}-{NNN}', label: 'The same with dashes' },
  { template: 'EKO{YY}{MM}{NNN}', label: 'EKO, year and month of joining (short), number: no department' },
  { template: 'EKO{DEPT}{YYYY}{MM}{NNN}', label: 'EKO, department, full year and month of joining, number' },
  { template: 'EKO-{NNN}', label: 'EKO and one running number' },
];
const TOKEN = /\{(DEPT|YYYY|YY|MM|N{1,8})\}/g;
const escapeRe = (v) => String(v).replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

/** A pattern as stored. Throws with words when it could not make valid ids. */
export function cleanTemplate(value) {
  const t = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!t) throw badRequest('Write the pattern, for example EKO{YY}{MM}{NNN}');
  if (t.length > 30) throw badRequest('The pattern is at most 30 characters');
  if ((t.match(/\{N{1,8}\}/g) || []).length !== 1) throw badRequest('The pattern needs exactly one number that counts up, such as {NNN} (one N for each digit)');
  if (/[{}]/.test(t.replace(TOKEN, ''))) throw badRequest('Only {DEPT}, {YYYY}, {YY}, {MM} and {NNN} can go in braces');
  if (!CODE_RE.test(t.replace(TOKEN, '0'))) throw badRequest('Apart from the parts in braces, use letters, digits, spaces and . _ / -, starting with a letter or digit');
  return t;
}

/** Whether ids in this pattern need the joining date, or the department. */
export const usesJoining = (template) => /\{(YYYY|YY|MM)\}/.test(template);
export const usesDept = (template) => /\{DEPT\}/.test(template);

/** A department's code as it goes in an id: its key, in capitals, letters and digits only. */
export const deptCode = (key) => String(key || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** What a person still needs before an id in this pattern can be given, or null. */
export function idNeeds(template, { joining_date: joining, dept_key: dept } = {}) {
  if (usesJoining(template) && !joining) return 'a joining date';
  if (usesDept(template) && !deptCode(dept)) return 'a department';
  return null;
}

/** The fixed text before and after the number, for someone joining on this date (YYYY-MM-DD) in this department. */
export function idParts(template, joining, dept = '') {
  const [y = '', m = ''] = String(joining || '').split('-');
  const d = deptCode(dept);
  const fill = (text) => text.replace(/\{DEPT\}/g, d).replace(/\{YYYY\}/g, y).replace(/\{YY\}/g, y.slice(2)).replace(/\{MM\}/g, m);
  const [, before, n, after] = template.match(/^(.*?)\{(N{1,8})\}(.*)$/);
  return { before: fill(before), digits: n.length, after: fill(after) };
}

/** The number after the highest id with this text before and after it (at least `start`). Case does not matter. */
export function nextNumber(codes = [], before = '', start = 1, after = '') {
  const re = new RegExp(`^${escapeRe(before)}(\\d{1,12})${escapeRe(after)}$`, 'i');
  let max = Math.max(0, Number(start) || 0) - 1;
  for (const code of codes) {
    const m = String(code || '').match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

/** One id from its parts and number: EKO2104 + 1 + 3 digits → EKO2104001. A wider number keeps all its digits. */
export const formatCode = ({ before, digits, after }, n) => `${before}${String(n).padStart(digits, '0')}${after}`;

/** Whether an id already has the shape the pattern gives for this joining date. */
const fits = (code, parts) => new RegExp(`^${escapeRe(parts.before)}\\d{${parts.digits},12}${escapeRe(parts.after)}$`, 'i').test(String(code || ''));

/** Hands out numbers per month (per before/after text), never one in use. */
function numberer(codes, start) {
  const used = new Set(codes.map((c) => c.toLowerCase()));
  const next = new Map();
  return (parts) => {
    const key = `${parts.before.toLowerCase()}|${parts.after.toLowerCase()}`;
    let n = next.get(key) ?? nextNumber([...used], parts.before, start, parts.after);
    let code;
    do { code = formatCode(parts, n); n += 1; } while (used.has(code.toLowerCase()));
    next.set(key, n);
    used.add(code.toLowerCase());
    return code;
  };
}

async function allCodes(runner) {
  const { rows } = await runner.query(`SELECT employee_code FROM users WHERE employee_code IS NOT NULL AND employee_code <> ''`);
  return rows.map((r) => r.employee_code);
}

const todayIst = () => dateFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

async function idSettings() {
  const s = (await getSettings()).employeeIds || {};
  return { auto: s.auto !== false, template: typeof s.template === 'string' && s.template ? s.template : DEFAULT_TEMPLATE, chosen: Boolean(s.template), start: Math.max(0, Math.floor(Number(s.start ?? 1))) };
}

/**
 * How ids are given and what comes next: { auto, template, choices, uses_joining,
 * uses_department, next (for someone joining on `joining`, or this month, in
 * `departmentId`, or the first department), next_for, next_department,
 * missing, waiting (without an id because a joining date or department is
 * missing), waiting_joining, waiting_department, not_in_pattern }.
 * `preview` shows a pattern not saved yet.
 */
export async function employeeIdFormat(runner = { query }, { preview = null, joining = null, departmentId = null } = {}) {
  const s = await idSettings();
  const template = preview ? cleanTemplate(preview) : s.template;
  const codes = await allCodes(runner);
  const on = /^\d{4}-\d{2}-\d{2}$/.test(String(joining || '')) ? joining : todayIst();
  const { rows: [dept] } = await runner.query(
    `SELECT id, key, name FROM departments WHERE ($1::int IS NULL OR id = $1) ORDER BY (id = $1) DESC NULLS LAST, position, id LIMIT 1`,
    [Number(departmentId) || null],
  );
  const { rows } = await runner.query(
    `SELECT u.employee_code, to_char(p.joining_date, 'YYYY-MM-DD') AS joining_date, d.key AS dept_key
       FROM users u LEFT JOIN employee_work_profiles p ON p.user_id = u.id LEFT JOIN departments d ON d.id = u.department_id
      WHERE u.is_active`,
  );
  const missing = rows.filter((r) => !r.employee_code);
  const needs = missing.map((r) => idNeeds(template, r)).filter(Boolean);
  const parts = idParts(template, on, dept?.key);
  return {
    auto: s.auto, template, chosen: s.chosen, choices: TEMPLATE_CHOICES,
    uses_joining: usesJoining(template), uses_department: usesDept(template),
    next: formatCode(parts, nextNumber(codes, parts.before, s.start, parts.after)),
    next_for: on, next_department: dept ? { id: dept.id, key: deptCode(dept.key), name: dept.name } : null,
    missing: missing.length,
    waiting: needs.length,
    waiting_joining: needs.filter((n) => n === 'a joining date').length,
    waiting_department: needs.filter((n) => n === 'a department').length,
    not_in_pattern: rows.filter((r) => r.employee_code && !idNeeds(template, r) && !fits(r.employee_code, idParts(template, r.joining_date, r.dept_key))).length,
  };
}

/**
 * Gives every active person without an employee id the next one, in
 * joining-date order (then when their account was made). With a pattern that
 * uses the joining date, someone without one waits until it is set. Only
 * while automatic ids are on. `onlyIds` limits it to some people (someone
 * just added). Each id is in the audit trail.
 */
export async function assignMissingEmployeeCodes({ actorId = null, source = 'automatic', onlyIds = null } = {}) {
  return withTransaction(async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('taskflow.employee_codes'))`);
    const s = await idSettings();
    if (!s.auto) return { assigned: [], waiting: [] };
    const { rows } = await client.query(
      `SELECT u.id, u.full_name, to_char(p.joining_date, 'YYYY-MM-DD') AS joining_date, d.key AS dept_key
         FROM users u LEFT JOIN employee_work_profiles p ON p.user_id = u.id LEFT JOIN departments d ON d.id = u.department_id
        WHERE u.is_active AND (u.employee_code IS NULL OR u.employee_code = '')
          AND ($1::int[] IS NULL OR u.id = ANY($1::int[]))
        ORDER BY p.joining_date NULLS LAST, u.created_at, u.id`,
      [onlyIds],
    );
    if (!rows.length) return { assigned: [], waiting: [] };
    const take = numberer(await allCodes(client), s.start);
    const assigned = [];
    const waiting = [];
    for (const person of rows) {
      const need = idNeeds(s.template, person);
      if (need) { waiting.push({ id: person.id, full_name: person.full_name, needs: need }); continue; }
      const code = take(idParts(s.template, person.joining_date, person.dept_key));
      if (code.length > 40) continue;
      await client.query('UPDATE users SET employee_code = $2, updated_at = now() WHERE id = $1', [person.id, code]);
      await audit(client, {
        entityType: 'EMPLOYEE_DETAILS', entityId: person.id, subjectUserId: person.id, actorId, action: 'EMPLOYEE_ID_ASSIGNED',
        after: { employee_code: code }, source,
      });
      assigned.push({ id: person.id, full_name: person.full_name, code });
    }
    return { assigned, waiting };
  });
}

/**
 * Brings existing ids into the pattern: everyone active whose id does not
 * have the pattern's shape for their department and joining month is a
 * candidate, in joining-date order. Ids that already fit are kept; people
 * missing a joining date or department (when the pattern needs them) and
 * people switched off keep theirs. `ids` limits the change to some of the
 * candidates (the others keep their ids, and the new numbers are worked out
 * around them). Previewed first; applied only when asked; each change audited
 * with the old id.
 */
export async function renumberEmployeeCodes(actor, { apply = false, ids = null } = {}) {
  return withTransaction(async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('taskflow.employee_codes'))`);
    const s = await idSettings();
    const { rows } = await client.query(
      `SELECT u.id, u.full_name, u.is_active, u.employee_code, to_char(p.joining_date, 'YYYY-MM-DD') AS joining_date,
              d.key AS dept_key, d.name AS department_name
         FROM users u LEFT JOIN employee_work_profiles p ON p.user_id = u.id LEFT JOIN departments d ON d.id = u.department_id
        ORDER BY p.joining_date NULLS LAST, u.created_at, u.id`,
    );
    const chosen = Array.isArray(ids) ? new Set(ids.map(Number)) : null;
    const candidates = [];
    const change = [];
    const keep = [];
    const waiting = [];
    for (const r of rows) {
      if (!r.is_active) { if (r.employee_code) keep.push(r.employee_code); continue; }
      const need = idNeeds(s.template, r);
      if (need) { waiting.push({ id: r.id, full_name: r.full_name, code: r.employee_code || null, needs: need }); if (r.employee_code) keep.push(r.employee_code); continue; }
      if (r.employee_code && fits(r.employee_code, idParts(s.template, r.joining_date, r.dept_key))) { keep.push(r.employee_code); continue; }
      candidates.push({ id: r.id, full_name: r.full_name, joining_date: r.joining_date, department: r.department_name || null, from: r.employee_code || null });
      if (chosen && !chosen.has(r.id)) { if (r.employee_code) keep.push(r.employee_code); continue; }
      change.push(r);
    }
    const take = numberer(keep, s.start);
    const plan = change.map((r) => ({ id: r.id, full_name: r.full_name, joining_date: r.joining_date, department: r.department_name || null, from: r.employee_code || null, to: take(idParts(s.template, r.joining_date, r.dept_key)) }));
    const unchanged = keep.length;
    if (!apply) return { candidates, changes: plan, unchanged, waiting, applied: 0 };
    if (plan.length) await client.query('UPDATE users SET employee_code = NULL WHERE id = ANY($1::int[])', [plan.map((p) => p.id)]);
    for (const item of plan) {
      await client.query('UPDATE users SET employee_code = $2, updated_at = now() WHERE id = $1', [item.id, item.to]);
      await audit(client, {
        entityType: 'EMPLOYEE_DETAILS', entityId: item.id, subjectUserId: item.id, actorId: actor.id, action: 'EMPLOYEE_ID_RENUMBERED',
        before: { employee_code: item.from }, after: { employee_code: item.to }, source: 'team_page', reason: `Brought into the pattern ${s.template}`,
      });
    }
    return { candidates, changes: plan, unchanged, waiting, applied: plan.length };
  });
}

/** Saves the pattern, and whether ids are given automatically. Switching on gives the missing ones now. */
export async function saveEmployeeIdFormat(actor, { auto, template }) {
  const before = (await getSettings()).employeeIds || {};
  const next = { ...before };
  if (auto !== undefined) next.auto = auto === true;
  if (template !== undefined) next.template = cleanTemplate(template);
  await updateSetting('employeeIds', next, actor.id);
  await audit(null, {
    entityType: 'EMPLOYEE_ID_FORMAT', entityId: 1, actorId: actor.id, action: 'SETTINGS_CHANGED', before, after: next, source: 'team_page',
    reason: next.auto !== (before.auto !== false) ? (next.auto ? 'Automatic employee IDs switched on' : 'Automatic employee IDs switched off') : null,
  });
  const { assigned } = next.auto ? await assignMissingEmployeeCodes({ actorId: actor.id, source: 'team_page' }) : { assigned: [] };
  return { format: await employeeIdFormat(), assigned };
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
  if (body.employee_code !== undefined) {
    next.employee_code = cleanEmployeeCode(body.employee_code);
    if (!next.employee_code && target.employee_code && (await getSettings()).employeeIds?.auto !== false) {
      throw badRequest('Everyone has an employee ID while IDs are given automatically. Type a different ID, or switch automatic IDs off first.');
    }
  }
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
export async function saveMyBirthday(user, { birthday, visibility, anniversary_visibility: anniversary }) {
  const next = {};
  if (birthday !== undefined) Object.assign(next, cleanBirthday(birthday || {}));
  if (visibility !== undefined) {
    if (!VISIBILITY.includes(visibility)) throw badRequest('Choose how your birthday is celebrated');
    next.birthday_visibility = visibility;
  }
  if (anniversary !== undefined) {
    if (!VISIBILITY.includes(anniversary)) throw badRequest('Choose how your work anniversary is celebrated');
    next.anniversary_visibility = anniversary;
  }
  if (!Object.keys(next).length) throw badRequest('Nothing to change');
  const keys = Object.keys(next);
  await withTransaction(async (client) => {
    await client.query(`UPDATE users SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [user.id, ...keys.map((k) => next[k])]);
    await audit(client, {
      entityType: 'EMPLOYEE_DETAILS', entityId: user.id, subjectUserId: user.id, actorId: user.id, action: 'BIRTHDAY_SET_BY_SELF',
      after: { birthday_set: birthday === undefined ? undefined : Boolean(next.birth_month), visibility: next.birthday_visibility, anniversary_visibility: next.anniversary_visibility }, source: 'my_account',
    });
  });
  return myBirthday(user.id);
}

/** My birthday, and my work anniversary from my joining date (which only HR changes); how each is celebrated. */
export async function myBirthday(userId) {
  const { rows: [r] } = await query(
    `SELECT u.birth_month, u.birth_day, u.birth_year, u.birthday_visibility, u.anniversary_visibility,
            to_char(p.joining_date, 'YYYY-MM-DD') AS joining_date
       FROM users u LEFT JOIN employee_work_profiles p ON p.user_id = u.id WHERE u.id = $1`,
    [userId],
  );
  const all = await getSettings();
  return {
    birthday: r?.birth_month ? { month: r.birth_month, day: r.birth_day, year: r.birth_year } : null,
    visibility: r?.birthday_visibility || 'EVERYONE',
    choices: VISIBILITY.map((v) => ({ value: v, label: VISIBILITY_WORDS[v] })),
    anniversary: {
      // the person's own joining date, shown to them only
      joining_date: r?.joining_date || null,
      visibility: r?.anniversary_visibility || 'EVERYONE',
      celebrated: all.celebrations?.anniversaries !== false,
    },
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
