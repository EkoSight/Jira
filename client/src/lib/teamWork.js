/**
 * Team work in the browser (My tasks → Team tasks, a person's page, Managers):
 * the words, sorting and plans behind those screens, kept pure so they are
 * tested without a browser. The count definitions themselves live in
 * shared/teamWork.js, shared with the server, so a count on a person's card and
 * the Board link under it can never disagree.
 */
import {
  CARD_COUNTS, OPEN_STAGES, SCOPES, SCOPE_LABEL, VIA_LABEL, countLink, countOf, countQuery,
} from '../../../shared/teamWork.js';
import { MY_GROUPS, groupOf } from '../../../shared/deadlineHealth.js';
import { accessKey } from './access.js';

export { CARD_COUNTS, OPEN_STAGES, SCOPES, SCOPE_LABEL, VIA_LABEL, countLink, countOf, countQuery };

/**
 * What the cached answer of GET /team-work/access belongs to: this sign-in,
 * this person's access, and the Projects and Goals switches. A change in any
 * of them asks the server again; signing out (no user) keeps nothing.
 */
export function accessCacheKey(user, settings) {
  if (!user?.id) return null;
  return JSON.stringify([
    user.id, accessKey(user), settings?.projects?.enabled !== false, settings?.okr?.enabled !== false,
  ]);
}

/**
 * How a failed GET /team-work/access reads: 'denied' when the server said no
 * (403, or signed out), so the screens say they are not open; 'error' for
 * anything else (no connection, a server fault), which offers "Try again".
 * Neither opens anything.
 */
export function accessFailure(error) {
  return error?.status === 401 || error?.status === 403 ? 'denied' : 'error';
}

/** Where the last "Whose work" choice is remembered on this device. */
export const SCOPE_STORAGE_KEY = 'taskflow.teamwork.scope';

export const SORTS = [
  ['overdue', 'Most overdue'],
  ['load', 'Most loaded'],
  ['name', 'Name'],
];
export const SORT_KEYS = SORTS.map(([key]) => key);

/** A person's page: its sections, Cards first, kept in ?section=. */
export const SECTIONS = [
  ['cards', 'Cards'],
  ['projects', 'Projects and goals'],
  ['people', 'Works with'],
  ['manages', 'Manages'],
];
export const SECTION_KEYS = SECTIONS.map(([key]) => key);

/** Managers: what "Managing:" can pick. */
export const MANAGER_KINDS = [
  ['people', 'People'],
  ['departments', 'Departments'],
  ['projects', 'Projects'],
  ['goals', 'Goals'],
];
export const MANAGER_KIND_LABEL = Object.fromEntries(MANAGER_KINDS);

/** The monthly review's standing, in the same words as Performance. */
export const STANDING = {
  strong: { label: 'Strong', tone: 'good' },
  good: { label: 'On track', tone: 'good' },
  watch: { label: 'Watch', tone: 'warning' },
  needs_action: { label: 'Needs action', tone: 'critical' },
};

const isOpenStage = (stage) => stage !== 'done' && stage !== 'cancelled';
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

// ---------------------------------------------------------------- names

export const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'This person';

/** "Priya's", for "Priya's tasks". */
export const possessive = (name) => `${firstName(name)}'s`;

/** A reporting manager who has been switched off is named, never shown as nobody. */
export function personName(person) {
  if (!person?.full_name) return '';
  const off = person.is_active === false || person.active === false;
  return off ? `${person.full_name} (switched off)` : person.full_name;
}

// ---------------------------------------------------------------- whose work

/** The "Whose work" options this viewer has, in the order they are offered. */
export function scopeOptions(access) {
  const allowed = new Set(access?.scopes || []);
  return SCOPES.filter((key) => allowed.has(key)).map((key) => ({ value: key, label: SCOPE_LABEL[key] }));
}

/**
 * The scope to ask for. An option the viewer does not have falls back to their
 * default, and says which one was refused so the page can tell them.
 */
export function chooseScope(requested, access) {
  const allowed = access?.scopes || [];
  const fallback = access?.default_scope && allowed.includes(access.default_scope) ? access.default_scope : allowed[0] || null;
  if (requested && allowed.includes(requested)) return { scope: requested, refused: null };
  return { scope: fallback, refused: requested && requested !== fallback ? requested : null };
}

/** The words for a refused option: "You can't use Everyone, so this shows All my people." */
export function refusedNote(refused, scope) {
  if (!refused) return null;
  const was = SCOPE_LABEL[refused] || 'that option';
  const now = SCOPE_LABEL[scope] || 'your own people';
  return `You can't use “${was}”, so this shows “${now}” instead. A shared link always shows the opener's own people.`;
}

/** Why someone is among the viewer's people, one line per reason. */
export function viaLines(via) {
  const lines = [];
  for (const entry of via || []) {
    const label = VIA_LABEL[entry?.kind];
    if (!label) continue;
    const line = entry.kind === 'reports' || !entry.name ? label : `${label} ${entry.name}`;
    if (!lines.includes(line)) lines.push(line);
  }
  return lines;
}

/** The same, on one line: "Reports to you · In your project Website relaunch · +1 more". */
export function viaText(via, max = 2) {
  const lines = viaLines(via);
  if (lines.length <= max) return lines.join(' · ');
  return [...lines.slice(0, max), `+${lines.length - max} more`].join(' · ');
}

const byName = (a, b) => String(a.full_name || '').localeCompare(String(b.full_name || ''), 'en', { sensitivity: 'base' });

/** People in the chosen order: most overdue (the default), most loaded, or name. */
export function sortPeople(people, sort = 'overdue') {
  const list = [...(people || [])];
  if (sort === 'name') return list.sort(byName);
  if (sort === 'load') {
    const load = (p) => (p.load?.load_percent == null ? -1 : Number(p.load.load_percent));
    return list.sort((a, b) => load(b) - load(a) || byName(a, b));
  }
  return list.sort((a, b) => countOf(b.counts, 'overdue') - countOf(a.counts, 'overdue')
    || countOf(b.counts, 'open') - countOf(a.counts, 'open')
    || byName(a, b));
}

// ---------------------------------------------------------------- counts and figures

/** The four counts on a person's card, each with the Board link that gives the same number. */
export function countLinks(counts, personId, { projectId } = {}) {
  return CARD_COUNTS.map((c) => ({
    key: c.key,
    label: c.label,
    value: countOf(counts, c.key),
    href: countLink(c.key, personId, { projectId }),
  }));
}

/**
 * Counts worked out from a person's rows (OWNER or SUPPORTING, each with a
 * stage and, where the server sent it, its My tasks group), the same way the
 * server counts them. `clock` is a deadline clock for rows without a group.
 */
export function countsFromTasks(tasks, clock) {
  const counts = { open: 0, supporting: 0, groups: {} };
  for (const task of tasks || []) {
    if (!isOpenStage(task.stage)) continue;
    if (task.relation === 'SUPPORTING') { counts.supporting += 1; continue; }
    if (task.relation && task.relation !== 'OWNER') continue;
    counts.open += 1;
    const group = task.group ?? (clock ? groupOf(task, clock) : null);
    if (group) counts.groups[group] = (counts.groups[group] || 0) + 1;
  }
  return counts;
}

/** The person's public open total, from their load row, when the server sent it. */
export const publicOpenOf = (person) => {
  const value = person?.load?.open_tasks ?? person?.counts?.public_open ?? null;
  return value == null ? null : Number(value);
};

/** "3 of 12 open cards are ones you can open", for a viewer who cannot open them all. */
export function partialNote(visibleOpen, publicOpen) {
  if (publicOpen == null) return 'Counts cover the cards you can open';
  const n = Number(visibleOpen) || 0;
  if (publicOpen === 1) return `${n} of 1 open card is one you can open`;
  return `${n} of ${publicOpen} open cards are ones you can open`;
}

/** Load in words, without the load's own task figures (those are never shown beside the counts). */
export function loadWords(load) {
  if (!load) return '';
  if (load.load_basis === 'hours') return `${load.committed_hours}h planned of ${load.capacity_hours}h this week`;
  if (load.load_basis === 'hours_partial') return `At least ${load.committed_hours}h of ${load.capacity_hours}h: some work has no estimate`;
  return '';
}

/** 'up', 'down' or 'same' against the 30 days before; null when there is nothing to compare. */
export function trendOf(now, before) {
  if (now == null || before == null) return null;
  const a = Number(now);
  const b = Number(before);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  if (a > b) return 'up';
  if (a < b) return 'down';
  return 'same';
}

export const TREND_ARROW = { up: '↑', down: '↓', same: '→' };

function changeWords(trend, previous) {
  if (!trend) return 'Nothing to compare with in the 30 days before';
  if (trend === 'same') return 'The same as the 30 days before';
  return `${trend === 'up' ? 'Up' : 'Down'} from ${previous} in the 30 days before`;
}

/**
 * Done and on time in the last 30 days, each against the 30 days before.
 * Returns [] when the viewer may not see figures (the server sends null).
 */
export function figureLines(figures) {
  if (!figures) return [];
  const done = Number(figures.done_30d) || 0;
  const doneTrend = trendOf(done, figures.prev_done_30d);
  const rate = figures.on_time_rate == null ? null : Number(figures.on_time_rate);
  const prevRate = figures.prev_on_time_rate == null ? null : Number(figures.prev_on_time_rate);
  const rateTrend = rate == null ? null : trendOf(rate, prevRate);
  const onTime = Number(figures.on_time_30d) || 0;
  const late = Number(figures.late_30d) || 0;
  const lines = [
    {
      key: 'done',
      label: 'Done, last 30 days',
      value: String(done),
      trend: doneTrend,
      arrow: TREND_ARROW[doneTrend] || '',
      change: changeWords(doneTrend, figures.prev_done_30d),
      detail: null,
    },
    {
      key: 'on_time',
      label: 'On time, last 30 days',
      value: rate == null ? '—' : `${rate}%`,
      trend: rateTrend,
      arrow: TREND_ARROW[rateTrend] || '',
      change: rate == null ? 'No finished cards with a deadline yet' : changeWords(rateTrend, prevRate == null ? null : `${prevRate}%`),
      detail: onTime + late > 0 ? `${onTime} on time, ${late} late` : null,
    },
  ];
  return lines.map((line) => ({ ...line, aria: `${line.label}: ${line.value}. ${line.change}.` }));
}

/** A month key (YYYY-MM) as its review's name: "December review". */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function reviewLabel(month) {
  const m = /^(\d{4})-(\d{2})/.exec(String(month || ''));
  const name = m ? MONTHS[Number(m[2]) - 1] : null;
  return name ? `${name} review` : 'Open review';
}

/** How two people are connected, from a works-with entry: "3 cards · 1 project". */
const LINK_WORD = {
  cards: ['card', 'cards'], card: ['card', 'cards'], tasks: ['card', 'cards'], task: ['card', 'cards'],
  projects: ['project', 'projects'], project: ['project', 'projects'],
  goals: ['goal', 'goals'], goal: ['goal', 'goals'],
};
/**
 * The server sends `via` as counts by kind, { cards, projects, goals }; a kind
 * with nothing shared is left out. A list of kinds (or of { kind, count }) is
 * still read.
 */
function connectionLinks(entry) {
  const via = entry?.via ?? entry?.kinds ?? entry?.links;
  if (Array.isArray(via)) return via;
  if (via && typeof via === 'object') {
    return Object.entries(via)
      .filter(([, n]) => Number(n) > 0)
      .map(([kind, n]) => ({ kind, count: Number(n) }));
  }
  return [];
}
export function connectionWords(entry) {
  const links = connectionLinks(entry);
  const words = [];
  for (const link of links) {
    const kind = typeof link === 'string' ? link : link?.kind;
    const word = LINK_WORD[kind];
    if (!word) continue;
    const n = typeof link === 'object' && link?.count != null ? Number(link.count) : typeof link === 'object' && link?.n != null ? Number(link.n) : null;
    const text = n == null ? `Shared ${word[1]}` : `${n} shared ${n === 1 ? word[0] : word[1]}`;
    if (!words.includes(text)) words.push(text);
  }
  return words.join(' · ');
}

/**
 * What a person's page says they manage: the departments, and the projects
 * they lead and objectives they own. The server sends those as { id, name,
 * color } and { id, title } only, so health and progress come from the same
 * project and objective in the page's own `projects` and `goals.objectives`,
 * and are left empty when they are not there.
 */
export function managedItems(data) {
  const managing = data?.managing || {};
  const byId = (list) => new Map((Array.isArray(list) ? list : []).map((x) => [String(x.id), x]));
  const projects = byId(data?.projects);
  const objectives = byId(data?.goals?.objectives);
  return {
    departments: Array.isArray(managing.departments) ? managing.departments : [],
    projects: (managing.projects || []).map((p) => ({
      ...p,
      health: p.health ?? projects.get(String(p.id))?.health ?? null,
    })),
    goals: (managing.goals || []).map((g) => {
      const full = objectives.get(String(g.id));
      return {
        ...g,
        health: g.health ?? full?.health ?? null,
        progress_percent: g.progress_percent ?? full?.progress_percent ?? null,
      };
    }),
  };
}

/**
 * Whether a link from another screen (Team, Goals' "Who is behind", a
 * project's People tab) should open this person's page: only with Team tasks,
 * and only for someone whose page opens for this viewer. With Everyone that is
 * every active person; otherwise it is the ids the server sent in
 * `people_ids`. Anyone else keeps the link those screens had before (the
 * Board), so nobody is sent to "You can't open this person's page".
 */
export function opensPersonPage(access, id) {
  if (!access?.can_use || id == null) return false;
  if (access.everyone) return true;
  return Array.isArray(access.people_ids) && access.people_ids.some((x) => String(x) === String(id));
}

/** A person id as the page address has it: a whole number above 0, nothing else. */
export const isPersonId = (id) => /^[1-9]\d*$/.test(String(id ?? ''));

/**
 * The Owns / Supports switch on a person's page: how many of each are open
 * and how many were done in the last 14 days, so "Owns" never reads as a
 * different number from the Open tile above it. "8 open, 2 done", or "8 open".
 */
export function relationCounts(tasks) {
  const out = { OWNER: { open: 0, done: 0 }, SUPPORTING: { open: 0, done: 0 } };
  for (const t of tasks || []) {
    const side = out[t.relation || 'OWNER'];
    if (!side) continue;
    if (isOpenStage(t.stage)) side.open += 1;
    else if (t.stage === 'done') side.done += 1;
  }
  return out;
}
export const relationWords = ({ open = 0, done = 0 } = {}) => (done ? `${open} open, ${done} done` : `${open} open`);

/** The filters a person's page link carries along, so "Give a task" there keeps the project or goal. */
export function personLink(id, { projectId, objectiveId, section } = {}) {
  const q = new URLSearchParams();
  if (section) q.set('section', section);
  if (projectId) q.set('project_id', String(projectId));
  if (objectiveId) q.set('objective_id', String(objectiveId));
  const s = q.toString();
  return `/my-tasks/team/${id}${s ? `?${s}` : ''}`;
}

// ---------------------------------------------------------------- the Board link My tasks uses

/** The board link that shows exactly a My tasks group's cards, for the same person (moved unchanged from MyTasks). */
export const boardLink = (group, relation, userId) => {
  const q = new URLSearchParams(group.filter);
  q.set(relation === 'OWNER' ? 'assignee_id' : 'supporter_id', String(userId));
  return `/board?${q.toString()}`;
};

/** The Board's open cards for a person (all their owned open cards), or an owner filter such as 'none' or 'inactive'. */
export const openCardsLink = (owner, { projectId } = {}) => {
  const q = new URLSearchParams({ assignee_id: String(owner), stage: OPEN_STAGES.join(',') });
  if (projectId) q.set('project_id', String(projectId));
  return `/board?${q.toString()}`;
};

// ---------------------------------------------------------------- handing over

/** Whether to ask the project question: only for a project the viewer can see, with Projects on. */
export const shouldCheckMembership = (task, access) =>
  Boolean(task?.project_id && !task.project_hidden && access?.modules?.projects);

/**
 * The PATCH body for a hand-over: exactly the new owner, plus
 * add_assignee_to_project only when the server asked and the box was ticked,
 * plus follower_id: null when the new owner was the card's follower.
 */
export function handOverPlan({ task, toId, memberAsk = null, addToProject = false }) {
  const body = { assignee_id: Number(toId) };
  const asksProject = Boolean(memberAsk?.ask);
  if (asksProject && addToProject === true) body.add_assignee_to_project = true;
  const followerStops = task?.follower_id != null && String(task.follower_id) === String(toId);
  if (followerStops) body.follower_id = null;
  return { body, asksProject, followerStops };
}

/** The PATCH body that hands a card back (Undo). It never removes a project membership. */
export function undoBody(task, plan) {
  const body = { assignee_id: task?.assignee_id ?? null };
  if (plan?.followerStops) body.follower_id = task.follower_id;
  return body;
}

/** "From Ana to Sam" and "Sam gets a notice; Ana is not told." */
export function handOverWords({ fromName, toName }) {
  const to = firstName(toName);
  if (!fromName) return { route: `From no owner to ${to}`, notice: `${to} gets a notice.` };
  const from = firstName(fromName);
  return { route: `From ${from} to ${to}`, notice: `${to} gets a notice; ${from} is not told.` };
}

export const memberQuestion = (toName, projectName) =>
  `Also add ${firstName(toName)} to ${projectName || 'the project'}? Members see every card in it.`;

export const followerNote = (toName) =>
  `${firstName(toName)} stops following this card, because they will own it.`;

/** The people a card can be handed to: active, not its owner, matching the search. */
export function peopleMatch(users, search, { excludeIds = [], limit = 50 } = {}) {
  const skip = new Set(excludeIds.filter((v) => v != null).map(String));
  const term = String(search || '').trim().toLowerCase();
  return (users || [])
    .filter((u) => u.is_active !== false && !skip.has(String(u.id)))
    .filter((u) => !term
      || String(u.full_name || '').toLowerCase().includes(term)
      || String(u.department_name || '').toLowerCase().includes(term)
      || String(u.job_title || '').toLowerCase().includes(term))
    .sort(byName)
    .slice(0, limit);
}

// ---------------------------------------------------------------- a person's cards by status

/** Stages in the Board's order. */
export const STAGE_ORDER = [...OPEN_STAGES, 'done', 'cancelled'];

const stageIndex = (stage) => {
  const i = STAGE_ORDER.indexOf(stage);
  return i === -1 ? STAGE_ORDER.length : i;
};

/** Overdue first (longest first), then by deadline, undated last. */
export function byUrgency(a, b) {
  const over = (t) => (t.health?.code === 'OVERDUE' ? Number(t.health.overdue_ms) || 1 : 0);
  const due = (t) => (t.due_date ? new Date(t.due_date).getTime() : Infinity);
  return over(b) - over(a) || due(a) - due(b) || Number(a.id) - Number(b.id);
}

/** "Limit 5 for everyone": a status's limit counts the whole company, not this person. */
export const wipNote = (status) => (status?.wip_limit ? `Limit ${status.wip_limit} for everyone` : null);

/**
 * One column per status, in the Board's stage order. Done is collapsed;
 * cancelled and switched-off statuses appear only when a card sits in them.
 */
export function statusColumns(statuses, tasks) {
  const ordered = [...(statuses || [])]
    .map((s, i) => ({ s, i }))
    .sort((a, b) => stageIndex(a.s.stage) - stageIndex(b.s.stage)
      || (Number(a.s.position) || 0) - (Number(b.s.position) || 0)
      || a.i - b.i)
    .map(({ s }) => s);
  return ordered
    .map((status) => {
      const list = (tasks || []).filter((t) => String(t.status_id) === String(status.id)).sort(byUrgency);
      const finished = status.stage === 'done' || status.stage === 'cancelled';
      return { status, tasks: list, finished, collapsed: finished, wip: wipNote(status) };
    })
    .filter((col) => col.tasks.length > 0 || (col.status.is_active !== false && col.status.stage !== 'cancelled'));
}

/** The statuses a card can be moved to with "Move to…". */
export const moveTargets = (statuses, task) =>
  (statuses || []).filter((s) => String(s.id) !== String(task?.status_id) && (s.is_active !== false));

/**
 * The phone list: the same groups as Mine, then the cards done in the last 14
 * days, collapsed. Each card appears once.
 */
export function groupedForList(tasks, clock) {
  const open = (tasks || []).filter((t) => isOpenStage(t.stage));
  const done = (tasks || []).filter((t) => t.stage === 'done');
  const groupFor = (t) => t.group ?? (clock ? groupOf(t, clock) : null);
  const groups = MY_GROUPS
    .map((g) => ({ key: g.key, title: g.title, collapsed: Boolean(g.collapsed), tasks: open.filter((t) => groupFor(t) === g.key).sort(byUrgency) }))
    .filter((g) => g.tasks.length);
  if (done.length) groups.push({ key: 'done', title: 'Done in the last 14 days', collapsed: true, tasks: done });
  return groups;
}

// ---------------------------------------------------------------- managers

/** Worst first: critical, serious, warning, then the rest. */
export const TONE_ORDER = { critical: 0, serious: 1, warning: 2, brand: 3, neutral: 3, good: 4 };
const toneRank = (tone) => TONE_ORDER[tone] ?? 3;

export function sortAttention(items) {
  return (items || [])
    .map((item, i) => ({ item, i }))
    .sort((a, b) => toneRank(a.item.tone) - toneRank(b.item.tone) || a.i - b.i)
    .map(({ item }) => item);
}

/** Every manager's attention lines on one list, worst first, each naming its manager. */
export function attentionList(managers) {
  const all = [];
  for (const m of managers || []) {
    for (const item of m.attention || []) all.push({ ...item, manager_id: m.id, manager_name: m.full_name });
  }
  return sortAttention(all);
}

/** The severity a coloured dot shows, in words shown beside it: "Critical:". Empty for the rest (neutral). */
const SEVERITY_WORD = { critical: 'Critical:', serious: 'Serious:', warning: 'Warning:' };
export const severityLabel = (tone) => SEVERITY_WORD[tone] || '';

/**
 * What "Waiting for their answer" counts. The owner's-manager part is counted
 * only where the viewer may see reporting lines (`hr`), or on the viewer's own
 * card; otherwise the words leave it out, as the count does.
 */
export function waitingNote({ hr = false, isSelf = false } = {}) {
  if (hr || isSelf) {
    return 'Deadline changes and blocks where they are the reporter, the owner’s manager or a manager of the card’s department, on cards you can open.';
  }
  return 'Deadline changes and blocks where they are the reporter or a manager of the card’s department, on cards you can open. '
    + 'Requests where they are the owner’s manager are not counted, because reporting lines are not shown to you.';
}

/** "3 waiting for their answer: 2 deadline changes, 1 block · oldest 6 days". */
export function decisionsText(decisions) {
  const changes = Number(decisions?.changes) || 0;
  const blocks = Number(decisions?.blocks) || 0;
  const total = changes + blocks;
  if (!total) return 'Nothing waiting for their answer';
  const parts = [changes && plural(changes, 'deadline change'), blocks && plural(blocks, 'block')].filter(Boolean).join(', ');
  const oldest = decisions?.oldest_days != null ? ` · oldest ${plural(Number(decisions.oldest_days), 'day')}` : '';
  return `${total} waiting for their answer: ${parts}${oldest}`;
}

/**
 * Days since the lead's last update, by the existing 14-day rule. Managers
 * sends `update_days` (since the last update, or since the project was set up
 * when none was posted), `update_posted` and `update_due`; a project row that
 * has only `update_age_days` (null when none was posted) is read too.
 */
export const UPDATE_EVERY_DAYS = 14;
export function updateWords(project) {
  const raw = project?.update_days ?? project?.update_age_days ?? null;
  const days = raw == null || Number.isNaN(Number(raw)) ? null : Number(raw);
  const posted = project?.update_posted ?? (project?.update_age_days != null);
  const due = Boolean(project?.update_due ?? (posted && days != null && days >= UPDATE_EVERY_DAYS));
  if (posted) {
    if (days == null) return { text: 'The lead has posted an update', due };
    return { text: `Last update from the lead ${days === 0 ? 'today' : `${plural(days, 'day')} ago`}`, due };
  }
  const since = days ? ` · ${plural(days, 'day')} since the project was set up` : '';
  return { text: `No update from the lead yet${since}`, due };
}

/** A manager's projects or goals summed up: "3 projects · 1 off track · 1 due an update". */
export function summaryText(summary, kind = 'projects') {
  if (!summary) return '';
  if (typeof summary === 'string') return summary;
  if (summary.text) return String(summary.text);
  const parts = [];
  const count = summary.count ?? summary.total;
  if (count != null) parts.push(plural(Number(count) || 0, kind === 'goals' ? 'goal' : 'project'));
  if (summary.off_track) parts.push(`${summary.off_track} off track`);
  if (summary.at_risk) parts.push(`${summary.at_risk} at risk`);
  const updatesDue = summary.updates_due ?? summary.update_due;
  if (kind === 'projects' && updatesDue) parts.push(`${updatesDue} due an update`);
  if (kind === 'goals' && summary.stale_key_results) parts.push(`${plural(Number(summary.stale_key_results), 'key result')} not checked in`);
  return parts.join(' · ');
}

/** Their people, in short sentences. Accepts the few names the server may use for each figure. */
export function peopleSummary(people) {
  if (!people) return null;
  const count = Number(people.count ?? people.total ?? people.people ?? 0) || 0;
  return {
    count,
    open: Number(people.open) || 0,
    overdue: Number(people.overdue) || 0,
    done30: Number(people.done_30d ?? people.done) || 0,
    onTime: people.on_time_rate == null ? null : Number(people.on_time_rate),
    overloaded: Number(people.overloaded) || 0,
    stalled: Number(people.stalled) || 0,
    idle: Number(people.idle) || 0,
  };
}
