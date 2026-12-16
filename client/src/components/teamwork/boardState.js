/**
 * The Team tasks board's state, kept pure so it can be tested without a
 * browser: what is on screen, how a hand-over changes it, how a column
 * refresh or "Show more people" is folded in, and when an answer is too old
 * to use.
 */
import { byUrgency, openCardsLink } from '../../lib/teamWork.js';

export const same = (a, b) => String(a) === String(b);

export const isOverdue = (t) => (t.group ? t.group === 'overdue' : t.health?.code === 'OVERDUE' && t.stage !== 'blocked');

/** The board from its first page. People are paged by who is on screen, never by offset. */
export function firstBoard(data) {
  const people = data?.people || [];
  return {
    people,
    unowned: data?.unowned || null,
    total: data?.total ?? people.length,
    partial: Boolean(data?.partial),
  };
}

/** How many more people the list has after the ones on screen. */
export const moreCount = (board) => Math.max(0, (board?.total ?? 0) - (board?.people?.length ?? 0));

/** The ids of the person columns on screen, in order ("Show more people" leaves these out). */
export const shownIds = (board) => (board?.people || []).map((p) => p.id);

/** Take a card off a column (a person's, or "none" for No owner), keeping its counts right. */
export function withoutCard(board, columnId, taskId) {
  if (columnId === 'none') {
    if (!board.unowned) return board;
    return { ...board, unowned: { ...board.unowned, tasks: board.unowned.tasks.filter((t) => !same(t.id, taskId)) } };
  }
  return {
    ...board,
    people: board.people.map((p) => {
      if (!same(p.id, columnId)) return p;
      const card = p.tasks.find((t) => same(t.id, taskId));
      if (!card) return p;
      return {
        ...p,
        tasks: p.tasks.filter((t) => !same(t.id, taskId)),
        counts: { ...p.counts, open: Math.max(0, (p.counts?.open || 0) - 1), overdue: Math.max(0, (p.counts?.overdue || 0) - (isOverdue(card) ? 1 : 0)) },
      };
    }),
  };
}

/** Put a card on a column, when that column is on screen. */
export function withCard(board, columnId, task) {
  if (columnId === 'none') {
    if (!board.unowned) return board;
    return { ...board, unowned: { ...board.unowned, tasks: [task, ...board.unowned.tasks.filter((t) => !same(t.id, task.id))].sort(byUrgency) } };
  }
  return {
    ...board,
    people: board.people.map((p) => (same(p.id, columnId)
      ? {
        ...p,
        tasks: [task, ...p.tasks.filter((t) => !same(t.id, task.id))].sort(byUrgency),
        counts: { ...p.counts, open: (p.counts?.open || 0) + 1, overdue: (p.counts?.overdue || 0) + (isOverdue(task) ? 1 : 0) },
      }
      : p)),
  };
}

/**
 * Which columns a refresh asks for: the person columns on screen among `ids`
 * (as user_ids), and whether the No owner column should be taken from the
 * answer too ("none" among `ids`, and the column is on screen).
 */
export function refreshPlan(board, ids) {
  const list = (ids || []).filter((id) => id != null);
  const people = board?.people || [];
  const userIds = [...new Set(list.filter((id) => id !== 'none' && people.some((p) => same(p.id, id))).map(String))];
  return { userIds, unowned: Boolean(board?.unowned) && list.includes('none') };
}

/**
 * Fold a column refresh (GET /board?user_ids=) into the board. Columns come
 * back in place; a person the filters no longer keep (listed in `gone`) loses
 * their column. `isFresh(columnId)` says no newer change touched that column
 * since the refresh was asked for: a column that fails it keeps what is on
 * screen, because the newer change's own refresh is on its way. `quiet`
 * means nothing at all changed since, so the answer's total can be used.
 */
export function applyRefresh(board, result, { isFresh = () => true, quiet = true, unowned = false } = {}) {
  if (!board || !result) return board;
  const fresh = (id) => Boolean(isFresh(id));
  const back = new Map((result.people || []).map((p) => [String(p.id), p]));
  const gone = new Set((Array.isArray(result.gone) ? result.gone : []).map(String).filter(fresh));
  const people = board.people
    .filter((p) => !gone.has(String(p.id)))
    .map((p) => (back.has(String(p.id)) && fresh(p.id) ? back.get(String(p.id)) : p));
  const next = { ...board, people };
  if (unowned && board.unowned && 'unowned' in result && fresh('none')) next.unowned = result.unowned;
  if (quiet && typeof result.total === 'number') next.total = result.total;
  return next;
}

/**
 * Fold a "Show more people" answer (GET /board?exclude_ids=) into the board.
 * Anyone already on screen is never shown twice. When the server says how
 * many remain, the total is what is on screen plus that, so the button and
 * "Showing N of M" agree.
 */
export function appendPage(board, result) {
  const have = new Set(board.people.map((p) => String(p.id)));
  const added = [];
  for (const p of result?.people || []) {
    if (have.has(String(p.id))) continue;
    have.add(String(p.id));
    added.push(p);
  }
  const people = [...board.people, ...added];
  const total = typeof result?.remaining === 'number' ? people.length + result.remaining : (result?.total ?? board.total);
  return { board: { ...board, people, total }, added };
}

/**
 * A log of the board's own changes (hand-over, Undo, a saved card), each
 * stamped with a rising number, per column ("none" for No owner) or for every
 * column ("*"). An answer asked for at snapshot `s` is fresh for a column when
 * no change to that column was stamped after `s`.
 */
export function createWriteLog() {
  let clock = 0;
  let everything = 0;
  const last = new Map();
  return {
    now: () => clock,
    stamp(columns) {
      clock += 1;
      if (columns === '*') everything = clock;
      else for (const c of columns || []) if (c != null) last.set(String(c), clock);
      return clock;
    },
    fresh(snapshot, column) {
      if (everything > snapshot) return false;
      return column == null || (last.get(String(column)) ?? 0) <= snapshot;
    },
    quiet: (snapshot) => clock <= snapshot,
  };
}

/**
 * A countdown that can be paused (Undo waits while the pointer is over it or
 * it has the keyboard focus). `start()` starts or resumes it and gives the ms
 * left; `pause()` stops the clock and gives the ms left.
 */
export function createCountdown(ms, now = () => Date.now()) {
  let left = ms;
  let since = null;
  return {
    start() {
      if (since === null) since = now();
      return left;
    },
    pause() {
      if (since !== null) {
        left = Math.max(0, left - (now() - since));
        since = null;
      }
      return left;
    },
    left: () => (since === null ? left : Math.max(0, left - (now() - since))),
  };
}

const withParam = (href, key, value) => {
  if (value == null || value === '') return href;
  const [path, search = ''] = href.split('?');
  const q = new URLSearchParams(search);
  q.set(key, String(value));
  return `${path}?${q.toString()}`;
};

/**
 * The No owner column's links to the Board, for when it has more cards than
 * it shows. They carry the department and project the column is narrowed to.
 * When the server says the column is held to several departments or projects
 * (`narrowed`), which one Board filter cannot repeat, the links say they open
 * all such cards, with a note that the Board shows a wider list. An older
 * answer without these fields falls back to the filters on screen.
 */
export function unownedLinks(unowned, query = {}) {
  const told = unowned && 'department_id' in unowned;
  const departmentId = told ? unowned.department_id : query.department_id || null;
  const projectId = unowned && 'project_id' in unowned ? unowned.project_id : query.project_id || null;
  const narrowed = Boolean(unowned?.narrowed);
  const link = (owner) => withParam(openCardsLink(owner, { projectId }), 'department_id', departmentId);
  return {
    narrowed,
    links: [
      { key: 'none', href: link('none'), label: narrowed ? 'Open all cards with no owner on the Board' : 'Cards with no owner on the Board' },
      { key: 'inactive', href: link('inactive'), label: narrowed ? 'Open all cards whose owner is switched off on the Board' : 'Cards whose owner is switched off' },
    ],
    note: narrowed ? 'The Board shows a wider list than this column.' : null,
  };
}
