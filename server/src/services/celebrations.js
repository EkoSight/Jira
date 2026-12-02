/**
 * Birthdays (docs/EMPLOYEE_DETAILS.md): a greeting to the person on the day
 * (the TaskFlow bell, email, Google Chat), colleagues celebrating it on their
 * home page with wishes, and, when the organisation turns it on, a post in the
 * person's team space in Chat.
 *
 *   - **Automatic.** On by default (the owner's choice): greetings go on the
 *     day without anyone doing anything. An administrator can switch them off
 *     (Settings → Celebrations). "Send a test to me" goes only to the
 *     administrator, labelled TEST.
 *   - **Each person's choice** (users.birthday_visibility): EVERYONE (greeted,
 *     and colleagues may celebrate), ME_ONLY (a private greeting only) or NONE
 *     (nothing at all). The year of birth is never shown or sent.
 *   - **Once.** One log row per person, year and channel (and team space), so a
 *     greeting never goes twice, and one skipped is recorded with the reason.
 *   - **Only their own login email**, and only their own Chat; nothing to a
 *     contact, lead or customer.
 *   - **29 February** birthdays are celebrated on 28 February in other years.
 *
 * Work anniversaries work the same way, from the joining date attendance,
 * leave and payroll already use (employee_work_profiles.joining_date), with
 * their own choice (users.anniversary_visibility). They are on by default as
 * well (celebrations.anniversaries); colleagues see the day and the years of
 * people who let everyone celebrate. Only people with one year or more, who
 * have not left.
 */
import crypto from 'node:crypto';
import { query, withTransaction } from '../db/pool.js';
import { config } from '../config.js';
import { getSettings } from './settings.js';
import { currentBranding } from './branding.js';
import { chatRoute, hhmm } from './taskReminders.js';
import { emailReadiness } from './accountEmail.js';
import { chatLink, chatText } from '../lib/googleChat.js';
import { localDate } from '../../../shared/deadlineHealth.js';
import { isLeap } from './employeeDetails.js';
import { badRequest, notFound } from '../lib/errors.js';

const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const app = (path = '/') => `${config.publicUrl}${path}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MY_BIRTHDAY_PATH = '/settings?tab=account#my-birthday';
export const MY_ANNIVERSARY_PATH = '/settings?tab=account#my-anniversary';
const KIND = { BIRTHDAY: 'birthday', ANNIVERSARY: 'anniversary' };
export const yearsWords = (n) => `${n} ${n === 1 ? 'year' : 'years'}`;

export function celebrationSettings(all) {
  const c = all?.celebrations || {};
  return {
    enabled: c.enabled !== false,
    time: TIME.test(String(c.time)) ? c.time : '09:45',
    // a greeting the server could not send in the morning still goes until then
    until: TIME.test(String(c.until)) ? c.until : '20:00',
    email: c.email !== false,
    chat: c.chat !== false,
    announce: c.announce === true,
    message: String(c.message || '').replace(/\s+/g, ' ').trim().slice(0, 300),
    anniversaries: c.anniversaries !== false,
    anniversaryMessage: String(c.anniversaryMessage || '').replace(/\s+/g, ' ').trim().slice(0, 300),
    testRecipientId: c.testRecipientId ?? null,
  };
}

/** The month/day pairs celebrated on a date: 29 February falls on 28 February in a common year. */
export function birthdayKeysFor(date) {
  const [y, m, d] = String(date).split('-').map(Number);
  const keys = [[m, d]];
  if (m === 2 && d === 28 && !isLeap(y)) keys.push([2, 29]);
  return keys;
}

/** Active people whose birthday is on this date, with the choices given. */
export async function birthdaysOn(date, visibility = ['EVERYONE', 'ME_ONLY']) {
  const keys = birthdayKeysFor(date);
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.email, u.department_id, u.birthday_visibility, u.email_undeliverable_at
       FROM users u
      WHERE u.is_active AND u.birthday_visibility = ANY($1::text[])
        AND (u.birth_month, u.birth_day) IN (SELECT * FROM unnest($2::smallint[], $3::smallint[]))
      ORDER BY u.full_name`,
    [visibility, keys.map((k) => k[0]), keys.map((k) => k[1])],
  );
  return rows;
}

/**
 * Active people whose work anniversary is on this date (one year or more, not
 * left), with the years they complete and the choices given.
 */
export async function anniversariesOn(date, visibility = ['EVERYONE', 'ME_ONLY']) {
  const keys = birthdayKeysFor(date);
  const year = Number(String(date).slice(0, 4));
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.email, u.department_id, u.anniversary_visibility, u.email_undeliverable_at,
            to_char(p.joining_date, 'YYYY-MM-DD') AS joining_date
       FROM users u JOIN employee_work_profiles p ON p.user_id = u.id
      WHERE u.is_active AND u.anniversary_visibility = ANY($1::text[]) AND p.joining_date IS NOT NULL
        AND (p.exit_date IS NULL OR p.exit_date > $4::date)
        AND EXTRACT(YEAR FROM p.joining_date) < $5
        AND (EXTRACT(MONTH FROM p.joining_date)::smallint, EXTRACT(DAY FROM p.joining_date)::smallint)
            IN (SELECT * FROM unnest($2::smallint[], $3::smallint[]))
      ORDER BY u.full_name`,
    [visibility, keys.map((k) => k[0]), keys.map((k) => k[1]), date, year],
  );
  return rows.map((r) => ({ ...r, years: year - Number(r.joining_date.slice(0, 4)) }));
}

const first = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';
const escapeHtml = (l) => l.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The words of a greeting, the same in the bell, the email and Chat. */
export function greetingWords({ name, org, appName, message = '', test = false }) {
  const who = first(name);
  const heading = `Happy birthday, ${who}!`;
  const lines = [
    `Everyone at ${org} wishes you a wonderful day and a great year ahead.`,
    ...(message ? [message] : []),
  ];
  return {
    title: `${test ? 'TEST · ' : ''}${heading} 🎂`,
    body: lines.join('\n'),
    chat: { text: [`${test ? '*TEST* · ' : ''}🎂 *${chatText(heading)}*`, ...lines.map(chatText), chatLink(app('/'), `Open ${appName}`)].join('\n') },
    email: {
      subject: `${test ? 'TEST · ' : ''}${heading} 🎂`,
      heading: `🎂 ${heading}`,
      intro: lines[0],
      text: lines.slice(1).join('\n'),
      html: lines.slice(1).map((l) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#1f2933">${escapeHtml(l)}</p>`).join(''),
      button: { label: `Open ${appName}`, url: app('/') },
      why: `You get this because your birthday is in ${appName}. You can change how it is celebrated, or switch greetings off, in My account.`,
      prefs: { label: 'Change your birthday settings', url: app(MY_BIRTHDAY_PATH) },
      test,
    },
  };
}

/** The words of a work anniversary greeting, the same in the bell, the email and Chat. */
export function anniversaryWords({ name, org, appName, years, message = '', test = false }) {
  const who = first(name);
  const heading = `Happy work anniversary, ${who}!`;
  const lines = [
    `${yearsWords(years)} at ${org} today. Thank you for everything you do.`,
    ...(message ? [message] : []),
  ];
  return {
    title: `${test ? 'TEST · ' : ''}${heading} 🎉`,
    body: lines.join('\n'),
    chat: { text: [`${test ? '*TEST* · ' : ''}🎉 *${chatText(heading)}*`, ...lines.map(chatText), chatLink(app('/'), `Open ${appName}`)].join('\n') },
    email: {
      subject: `${test ? 'TEST · ' : ''}${heading} 🎉`,
      heading: `🎉 ${heading}`,
      intro: lines[0],
      text: lines.slice(1).join('\n'),
      html: lines.slice(1).map((l) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#1f2933">${escapeHtml(l)}</p>`).join(''),
      button: { label: `Open ${appName}`, url: app('/') },
      why: `You get this because your joining date is in ${appName}. You can change how your work anniversary is celebrated, or switch these greetings off, in My account.`,
      prefs: { label: 'Change your work anniversary settings', url: app(MY_ANNIVERSARY_PATH) },
      test,
    },
  };
}

/** Records one greeting by its key; false when it was already recorded. */
async function logOnceAny(runner, row) {
  const { rows } = await runner.query(
    `INSERT INTO celebration_log (log_key, kind, user_id, year, channel, status, reason, outbox_key, test)
     VALUES ($1, $9, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (log_key) DO NOTHING RETURNING id`,
    [row.key, row.userId, row.year, row.channel, row.status, row.reason ?? null, row.outboxKey ?? null, Boolean(row.test), row.kind || 'BIRTHDAY'],
  );
  return rows.length > 0;
}

/**
 * Greets one person on every channel the organisation uses, once each. `test`
 * greets with fresh keys and a TEST label (for "Send a test to me").
 */
export async function greetPerson(p, { year, s, org, appName, test = false, kind = 'BIRTHDAY' }) {
  const out = { bell: false, email: false, chat: false, spaces: 0, skipped: [] };
  const anniversary = kind === 'ANNIVERSARY';
  const words = anniversary
    ? anniversaryWords({ name: p.full_name, org, appName, years: p.years, message: s.anniversaryMessage, test })
    : greetingWords({ name: p.full_name, org, appName, message: s.message, test });
  const base = test ? `${KIND[kind]}-test:${p.id}:${crypto.randomUUID()}` : `${KIND[kind]}:${p.id}:${year}`;
  const logOnce = (runner, row) => logOnceAny(runner, { ...row, kind });

  // the TaskFlow bell, always
  await withTransaction(async (client) => {
    if (await logOnce(client, { key: `${base}:bell`, userId: p.id, year, channel: 'BELL', status: 'SENT', test })) {
      await client.query(`INSERT INTO notifications (user_id, type, title, body) VALUES ($1, $2, $3, $4)`, [p.id, KIND[kind], words.title, words.body]);
      out.bell = true;
    }
  });

  // email, to their own login email
  if (s.email) {
    const ready = await emailReadiness();
    const skip = !ready.ready ? `Email is not set up (${ready.reason})` : p.email_undeliverable_at ? 'Their email address bounced' : null;
    if (skip) {
      if (await logOnce({ query }, { key: `${base}:email`, userId: p.id, year, channel: 'EMAIL', status: 'SKIPPED', reason: skip, test })) out.skipped.push(`email: ${skip}`);
    } else {
      const outboxKey = `email:greeting:${base}`;
      await withTransaction(async (client) => {
        if (await logOnce(client, { key: `${base}:email`, userId: p.id, year, channel: 'EMAIL', status: 'QUEUED', outboxKey, test })) {
          await client.query(
            `INSERT INTO email_outbox (dedupe_key, user_id, to_address, kind, payload) VALUES ($1, $2, $3, 'GREETING', $4)
             ON CONFLICT (dedupe_key) DO NOTHING`,
            [outboxKey, p.id, p.email, JSON.stringify(words.email)],
          );
          out.email = true;
        }
      });
    }
  }

  // a direct message in Google Chat
  if (s.chat) {
    const route = await chatRoute(p.id);
    if (!route.ok) {
      if (await logOnce({ query }, { key: `${base}:chat`, userId: p.id, year, channel: 'CHAT', status: 'SKIPPED', reason: route.why, test })) out.skipped.push(`chat: ${route.why}`);
    } else {
      const outboxKey = `greeting:${base}`;
      await withTransaction(async (client) => {
        if (await logOnce(client, { key: `${base}:chat`, userId: p.id, year, channel: 'CHAT', status: 'QUEUED', outboxKey, test })) {
          await client.query(
            `INSERT INTO chat_outbox (dedupe_key, space_name, user_id, kind, payload) VALUES ($1, $2, $3, 'GREETING', $4) ON CONFLICT (dedupe_key) DO NOTHING`,
            [outboxKey, route.space, p.id, JSON.stringify(words.chat)],
          );
          out.chat = true;
        }
      });
    }
  }

  // a post in their team's Chat space, only when they let everyone celebrate (never in a test)
  const everyone = (anniversary ? p.anniversary_visibility : p.birthday_visibility) === 'EVERYONE';
  if (s.announce && !test && everyone && p.department_id) {
    const { rows: spaces } = await query(
      `SELECT space_name FROM chat_spaces WHERE kind = 'SPACE' AND active AND team_summary AND department_id = $1`,
      [p.department_id],
    );
    for (const sp of spaces) {
      const outboxKey = `greeting-space:${base}:${sp.space_name}`;
      const text = anniversary
        ? `🎉 *${chatText(p.full_name)}* completes ${yearsWords(p.years)} at ${chatText(org)} today! ${chatLink(app('/'), `Send your congratulations in ${appName}`)}`
        : `🎂 Today is *${chatText(p.full_name)}*'s birthday! ${chatLink(app('/'), `Send your wishes in ${appName}`)}`;
      await withTransaction(async (client) => {
        if (await logOnce(client, { key: `${base}:space:${sp.space_name}`, userId: p.id, year, channel: 'SPACE', status: 'QUEUED', outboxKey })) {
          await client.query(
            `INSERT INTO chat_outbox (dedupe_key, space_name, user_id, kind, payload) VALUES ($1, $2, NULL, 'GREETING', $3) ON CONFLICT (dedupe_key) DO NOTHING`,
            [outboxKey, sp.space_name, JSON.stringify({ text })],
          );
          out.spaces += 1;
        }
      });
    }
  }
  return out;
}

const minutes = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

/**
 * The reminder worker's step: on a person's birthday, from the set time until
 * the catch-up limit, greet them once on each channel. Nothing while greetings
 * are switched off. After the limit, an unsent greeting is recorded as missed.
 */
export async function sendBirthdayGreetings(now = new Date()) {
  return sendGreetings(now, 'BIRTHDAY');
}

/** The same for work anniversaries: also needs anniversaries switched on. */
export async function sendAnniversaryGreetings(now = new Date()) {
  return sendGreetings(now, 'ANNIVERSARY');
}

async function sendGreetings(now, kind) {
  const all = await getSettings();
  const s = celebrationSettings(all);
  if (!s.enabled) return { greeted: 0, why: 'Birthday greetings are switched off' };
  if (kind === 'ANNIVERSARY' && !s.anniversaries) return { greeted: 0, why: 'Work anniversaries are switched off' };
  const tz = all.organisation?.timezone || 'Asia/Kolkata';
  const today = localDate(now, tz);
  const local = hhmm(now, tz);
  if (local < s.time) return { greeted: 0 };
  const year = Number(today.slice(0, 4));
  const people = kind === 'ANNIVERSARY' ? await anniversariesOn(today) : await birthdaysOn(today);
  if (!people.length) return { greeted: 0 };
  const { rows: done } = await query(
    `SELECT DISTINCT user_id FROM celebration_log WHERE year = $1 AND kind = $3 AND NOT test AND channel = 'BELL' AND user_id = ANY($2::int[])`,
    [year, people.map((p) => p.id), kind],
  );
  const greetedAlready = new Set(done.map((r) => r.user_id));
  const branding = await currentBranding();
  const org = all.organisation?.name || branding.appName || 'the team';
  let greeted = 0;
  for (const p of people) {
    if (greetedAlready.has(p.id)) continue;
    if (minutes(local) > minutes(s.until)) {
      await logOnceAny({ query }, { key: `${KIND[kind]}:${p.id}:${year}:bell`, kind, userId: p.id, year, channel: 'BELL', status: 'SKIPPED', reason: `Missed: not sent between ${s.time} and ${s.until}` });
      continue;
    }
    const r = await greetPerson(p, { year, s, org, appName: branding.appName || 'TaskFlow', kind });
    if (r.bell) greeted += 1;
  }
  return { greeted };
}

/**
 * "Send a test to me": the administrator's own greeting, now, labelled TEST.
 * A work anniversary test counts their own years, or says 3 years when their
 * joining date is not set.
 */
export async function sendTestGreeting(user, { kind = 'BIRTHDAY' } = {}) {
  const all = await getSettings();
  const s = { ...celebrationSettings(all), announce: false };
  const branding = await currentBranding();
  const { rows: [p] } = await query(
    `SELECT u.id, u.full_name, u.email, u.department_id, u.birthday_visibility, u.anniversary_visibility, u.email_undeliverable_at,
            to_char(w.joining_date, 'YYYY-MM-DD') AS joining_date
       FROM users u LEFT JOIN employee_work_profiles w ON w.user_id = u.id WHERE u.id = $1`,
    [user.id],
  );
  const year = Number(localDate(new Date(), all.organisation?.timezone || 'Asia/Kolkata').slice(0, 4));
  const years = p.joining_date ? Math.max(1, year - Number(p.joining_date.slice(0, 4))) : 3;
  return greetPerson({ ...p, years }, { year, s, org: all.organisation?.name || branding.appName || 'the team', appName: branding.appName || 'TaskFlow', test: true, kind });
}

// ---------------------------------------------------------------- celebrating at work

/** The next date (today or later) a birthday falls on, as YYYY-MM-DD. */
export function nextOccurrence(month, day, today) {
  const [y] = today.split('-').map(Number);
  const on = (yy) => {
    const d = month === 2 && day === 29 && !isLeap(yy) ? 28 : day;
    return `${yy}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  const thisYear = on(y);
  return thisYear >= today ? thisYear : on(y + 1);
}
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * What the home page shows: today's birthdays and those in the next week, of
 * people who let everyone celebrate (day and month only, never the year), and
 * for the person themselves, the wishes they received today.
 */
export async function celebrationsFor(viewer, { now = new Date(), days = 7 } = {}) {
  const all = await getSettings();
  const tz = all.organisation?.timezone || 'Asia/Kolkata';
  const today = localDate(now, tz);
  const year = Number(today.slice(0, 4));
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.birth_month, u.birth_day, u.birthday_visibility, d.name AS department_name
       FROM users u LEFT JOIN departments d ON d.id = u.department_id
      WHERE u.is_active AND u.birth_month IS NOT NULL
        AND (u.birthday_visibility = 'EVERYONE' OR (u.id = $1 AND u.birthday_visibility <> 'NONE'))`,
    [viewer.id],
  );
  const todayKeys = birthdayKeysFor(today).map(([m, d]) => `${m}-${d}`);
  const { rows: mine } = await query('SELECT user_id FROM birthday_wishes WHERE from_user_id = $1 AND year = $2', [viewer.id, year]);
  const wishedByMe = new Set(mine.map((r) => r.user_id));
  const todayList = [];
  const upcoming = [];
  for (const r of rows) {
    const isToday = todayKeys.includes(`${r.birth_month}-${r.birth_day}`);
    const person = { id: r.id, full_name: r.full_name, department_name: r.department_name, month: r.birth_month, day: r.birth_day, mine: r.id === viewer.id };
    if (isToday) {
      todayList.push({ ...person, can_wish: r.id !== viewer.id && r.birthday_visibility === 'EVERYONE', wished: wishedByMe.has(r.id) });
      continue;
    }
    const next = nextOccurrence(r.birth_month, r.birth_day, today);
    const inDays = daysBetween(today, next);
    if (inDays > 0 && inDays <= days) upcoming.push({ ...person, date: next, in_days: inDays, words: `${r.birth_day} ${MONTHS[r.birth_month - 1]}` });
  }
  upcoming.sort((a, b) => a.in_days - b.in_days || a.full_name.localeCompare(b.full_name));
  todayList.sort((a, b) => (b.mine ? 1 : 0) - (a.mine ? 1 : 0) || a.full_name.localeCompare(b.full_name));
  const mineToday = todayList.find((p) => p.mine);
  let wishes = [];
  if (mineToday) {
    const { rows: w } = await query(
      `SELECT w.message, w.created_at, u.id AS from_id, u.full_name AS from_name FROM birthday_wishes w JOIN users u ON u.id = w.from_user_id
        WHERE w.user_id = $1 AND w.year = $2 ORDER BY w.created_at`,
      [viewer.id, year],
    );
    wishes = w;
  }
  const anniversaries = celebrationSettings(all).anniversaries
    ? await anniversariesFor(viewer, { today, year, days })
    : { anniversaries_today: [], anniversaries_upcoming: [], my_anniversary_wishes: [], is_my_anniversary: false, my_years: null };
  return { today, birthdays_today: todayList, upcoming, my_wishes: wishes, is_my_birthday: Boolean(mineToday), ...anniversaries };
}

/**
 * Work anniversaries for the home page (only while switched on): today's and
 * the next week's, of people who let everyone celebrate, with the years; and
 * for the person themselves, the congratulations they received today.
 */
async function anniversariesFor(viewer, { today, year, days }) {
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.anniversary_visibility, d.name AS department_name, to_char(p.joining_date, 'YYYY-MM-DD') AS joining_date
       FROM users u JOIN employee_work_profiles p ON p.user_id = u.id LEFT JOIN departments d ON d.id = u.department_id
      WHERE u.is_active AND p.joining_date IS NOT NULL AND (p.exit_date IS NULL OR p.exit_date > $2::date)
        AND (u.anniversary_visibility = 'EVERYONE' OR (u.id = $1 AND u.anniversary_visibility <> 'NONE'))`,
    [viewer.id, today],
  );
  const todayKeys = birthdayKeysFor(today).map(([m, d]) => `${m}-${d}`);
  const { rows: mine } = await query('SELECT user_id FROM anniversary_wishes WHERE from_user_id = $1 AND year = $2', [viewer.id, year]);
  const wishedByMe = new Set(mine.map((r) => r.user_id));
  const todayList = [];
  const upcoming = [];
  for (const r of rows) {
    const [jy, jm, jd] = r.joining_date.split('-').map(Number);
    const person = { id: r.id, full_name: r.full_name, department_name: r.department_name, mine: r.id === viewer.id };
    if (todayKeys.includes(`${jm}-${jd}`)) {
      if (year - jy < 1) continue;
      todayList.push({ ...person, years: year - jy, can_wish: r.id !== viewer.id && r.anniversary_visibility === 'EVERYONE', wished: wishedByMe.has(r.id) });
      continue;
    }
    const next = nextOccurrence(jm, jd, today);
    const inDays = daysBetween(today, next);
    const years = Number(next.slice(0, 4)) - jy;
    if (inDays > 0 && inDays <= days && years >= 1) upcoming.push({ ...person, date: next, in_days: inDays, years, words: `${jd} ${MONTHS[jm - 1]}` });
  }
  upcoming.sort((a, b) => a.in_days - b.in_days || a.full_name.localeCompare(b.full_name));
  todayList.sort((a, b) => (b.mine ? 1 : 0) - (a.mine ? 1 : 0) || a.full_name.localeCompare(b.full_name));
  const mineToday = todayList.find((p) => p.mine);
  let wishes = [];
  if (mineToday) {
    const { rows: w } = await query(
      `SELECT w.message, w.created_at, u.id AS from_id, u.full_name AS from_name FROM anniversary_wishes w JOIN users u ON u.id = w.from_user_id
        WHERE w.user_id = $1 AND w.year = $2 ORDER BY w.created_at`,
      [viewer.id, year],
    );
    wishes = w;
  }
  return {
    anniversaries_today: todayList, anniversaries_upcoming: upcoming, my_anniversary_wishes: wishes,
    is_my_anniversary: Boolean(mineToday), my_years: mineToday?.years ?? null,
  };
}

/** A colleague's wish, on the day, for someone who lets everyone celebrate. One each a year; sending again changes it. */
export async function sendWish(sender, toUserId, message, { now = new Date(), kind = 'BIRTHDAY' } = {}) {
  const text = String(message || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) throw badRequest('Write a few words');
  if (text.length > 280) throw badRequest('Keep it to 280 characters');
  if (Number(toUserId) === sender.id) throw badRequest(kind === 'ANNIVERSARY' ? 'You can\'t congratulate yourself, but happy work anniversary!' : 'You can\'t wish yourself, but happy birthday!');
  const all = await getSettings();
  const today = localDate(now, all.organisation?.timezone || 'Asia/Kolkata');
  const year = Number(today.slice(0, 4));
  if (kind === 'ANNIVERSARY') return sendAnniversaryWish(sender, Number(toUserId), text, { all, today, year });
  const { rows: [p] } = await query('SELECT id, full_name, is_active, birth_month, birth_day, birthday_visibility FROM users WHERE id = $1', [toUserId]);
  if (!p || !p.is_active || p.birthday_visibility !== 'EVERYONE' || !p.birth_month) throw notFound('No birthday to celebrate here');
  if (!birthdayKeysFor(today).some(([m, d]) => m === p.birth_month && d === p.birth_day)) throw badRequest('Wishes can be sent on the day');
  const { rows } = await query(
    `INSERT INTO birthday_wishes (user_id, year, from_user_id, message) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, year, from_user_id) DO UPDATE SET message = EXCLUDED.message, updated_at = now()
     RETURNING (xmax = 0) AS created`,
    [p.id, year, sender.id, text],
  );
  if (rows[0].created) {
    await query(
      `INSERT INTO notifications (user_id, type, title, body) VALUES ($1, 'birthday_wish', $2, $3)`,
      [p.id, `${sender.full_name} wished you a happy birthday`, text],
    );
  }
  return { sent: true, created: rows[0].created };
}

async function sendAnniversaryWish(sender, toUserId, text, { all, today, year }) {
  if (!celebrationSettings(all).anniversaries) throw notFound('Work anniversaries are not celebrated here');
  const { rows: [p] } = await query(
    `SELECT u.id, u.is_active, u.anniversary_visibility, to_char(w.joining_date, 'YYYY-MM-DD') AS joining_date, w.exit_date
       FROM users u LEFT JOIN employee_work_profiles w ON w.user_id = u.id WHERE u.id = $1`,
    [toUserId],
  );
  if (!p || !p.is_active || p.anniversary_visibility !== 'EVERYONE' || !p.joining_date) throw notFound('No work anniversary to celebrate here');
  const [jy, jm, jd] = p.joining_date.split('-').map(Number);
  if (year - jy < 1 || !birthdayKeysFor(today).some(([m, d]) => m === jm && d === jd)) throw badRequest('Congratulations can be sent on the day');
  const { rows } = await query(
    `INSERT INTO anniversary_wishes (user_id, year, from_user_id, message) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, year, from_user_id) DO UPDATE SET message = EXCLUDED.message, updated_at = now()
     RETURNING (xmax = 0) AS created`,
    [p.id, year, sender.id, text],
  );
  if (rows[0].created) {
    await query(
      `INSERT INTO notifications (user_id, type, title, body) VALUES ($1, 'anniversary_wish', $2, $3)`,
      [p.id, `${sender.full_name} congratulated you on your work anniversary`, text],
    );
  }
  return { sent: true, created: rows[0].created };
}

/** What went out for birthdays and work anniversaries recently (Settings → Celebrations). */
export async function celebrationLog({ limit = 100 } = {}) {
  const { rows } = await query(
    `SELECT l.created_at, l.kind, l.channel, l.status, l.reason, l.test, l.year, u.full_name, l.log_key,
            e.status AS email_status, e.last_error AS email_error, o.status AS chat_status, o.last_error AS chat_error
       FROM celebration_log l LEFT JOIN users u ON u.id = l.user_id
       LEFT JOIN email_outbox e ON e.dedupe_key = l.outbox_key LEFT JOIN chat_outbox o ON o.dedupe_key = l.outbox_key
      ORDER BY l.created_at DESC, l.id DESC LIMIT $1`,
    [limit],
  );
  return rows.map((r) => ({
    ...r,
    space: r.channel === 'SPACE' ? r.log_key.split(':space:')[1] : null,
    delivered: r.channel === 'EMAIL' ? r.email_status : ['CHAT', 'SPACE'].includes(r.channel) ? r.chat_status : r.status,
    error: r.email_error || r.chat_error || null,
  }));
}
