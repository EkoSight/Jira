import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { useLoad } from '../../lib/useLoad.js';
import { useMediaQuery } from '../../lib/useMedia.js';
import { setDeadlineCalendar } from '../../lib/format.js';
import { firstName, personLink, undoBody } from '../../lib/teamWork.js';
import { LoadState } from '../LoadState.jsx';
import { Avatar, Badge, EmptyState, Icon } from '../ui.jsx';
import TaskCard from '../TaskCard.jsx';
import TaskDialog from '../TaskDialog.jsx';
import HandOverDialog, { nameBeside } from './HandOverDialog.jsx';
import {
  appendPage, applyRefresh, createCountdown, createWriteLog, firstBoard, moreCount, refreshPlan, same, shownIds,
  unownedLinks, withCard, withoutCard,
} from './boardState.js';

const PAGE = 12;
const PER_PERSON = 25;
const UNDO_MS = 10_000;
// after a pause, Undo stays at least this long, so it never vanishes the moment the pointer leaves
const RESUME_MS = 2_000;
const NO_HOLD = { focus: false, pointer: false };

// a keyboard user's focus holds Undo open; a mouse click's leftover focus does not
const keyboardFocus = (el) => {
  try { return el.matches(':focus-visible'); } catch { return true; }
};

/**
 * Team tasks as a board: one column per person (their owned open cards, most
 * urgent first), 12 people at a time, and a first "No owner" column when the
 * server sends one. A card is handed over by dragging it to another person
 * (pointer screens, with task.assign) or with its "Hand over…" button; both
 * open the same dialog. After a hand-over, Undo shows for 10 seconds, waits
 * while the pointer is over it or it has the keyboard focus, and takes the
 * focus itself so a keyboard user can reach it.
 *
 * Column refreshes and "Show more people" are numbered against the board's
 * own changes: an answer older than a newer hand-over, Undo or saved card is
 * not painted over it, and nothing asked for under other filters lands here.
 */
export default function PeopleBoard({ query, access, giveDefaults }) {
  const toast = useToast();
  const touch = useMediaQuery('(hover: none)');
  const canAssign = Boolean(access?.can_assign);
  const canDrag = canAssign && !touch;
  const canGive = Boolean(access?.can_create && access?.can_assign);
  const key = JSON.stringify(query);
  const pageOf = (id) => personLink(id, { projectId: query.project_id, objectiveId: query.objective_id });

  const first = useLoad((signal) => api.teamWorkBoard({ ...query, offset: 0, limit: PAGE, per_person: PER_PERSON }, { signal }), [key]);
  const [board, setBoard] = useState(null);
  const [moreLoading, setMoreLoading] = useState(false);
  const [stale, setStale] = useState(false);
  const [dragging, setDragging] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const [handing, setHanding] = useState(null);
  const [undo, setUndo] = useState(null);
  const [undoingOf, setUndoingOf] = useState(null);
  const [hold, setHold] = useState(NO_HOLD);
  const [openTask, setOpenTask] = useState(null);
  const [giving, setGiving] = useState(null);

  const boardRef = useRef(null);
  boardRef.current = board;
  const queryRef = useRef(query);
  queryRef.current = query;
  const undoRef = useRef(null);
  undoRef.current = undo;
  const reloadRef = useRef(first.reload);
  reloadRef.current = first.reload;

  const epoch = useRef(0); // which filters the board's own requests belong to
  const requests = useRef(new Set()); // their AbortControllers
  const writes = useRef(createWriteLog());
  const countdown = useRef({ undo: null, clock: null });
  const focusUndo = useRef(false);
  const undoBusy = useRef(false); // a second click before the next render sends nothing
  const undoBar = useRef(null);
  const undoButton = useRef(null);
  const scrollBox = useRef(null);
  const moreButton = useRef(null);
  const focusAfterMore = useRef(null); // { id, keyboard } once a page of people has come

  const undoing = Boolean(undo) && undoingOf === undo;
  const held = hold.focus || hold.pointer;

  useEffect(() => {
    if (first.status !== 'ready' || !first.data) return;
    setDeadlineCalendar(first.data.calendar);
    setBoard(firstBoard(first.data));
    setStale(false);
  }, [first.status, first.data]);

  // new filters: whatever was still on its way for the old ones is dropped
  useEffect(() => {
    epoch.current += 1;
    setMoreLoading(false);
    setStale(false);
    const live = requests.current;
    return () => {
      for (const controller of live) controller.abort();
      live.clear();
    };
  }, [key]);

  // Undo's 10 seconds run only while nobody is using it and no Undo is on its way
  useEffect(() => {
    if (!undo || held || undoing) return undefined;
    if (countdown.current.undo !== undo) countdown.current = { undo, clock: createCountdown(UNDO_MS) };
    const { clock } = countdown.current;
    const timer = setTimeout(() => {
      // a focus left on the bar (put there by a mouse hand-over) moves to the board, not to the page
      if (undoBar.current?.contains(document.activeElement)) scrollBox.current?.focus();
      setUndo((u) => (u === undo ? null : u));
      setHold(NO_HOLD);
    }, Math.max(clock.start(), RESUME_MS));
    return () => {
      clearTimeout(timer);
      clock.pause();
    };
  }, [undo, held, undoing]);

  // after a hand-over the focus goes to Undo, so it can be reached from the keyboard
  useEffect(() => {
    if (!undo || !focusUndo.current) return;
    focusUndo.current = false;
    undoButton.current?.focus();
  }, [undo]);

  // after "Show more people" from the keyboard, or when the button is gone (nobody
  // left), the focus goes to the first new person's name, else to the board, never
  // to the top of the page; a focus moved elsewhere meanwhile is left alone
  useEffect(() => {
    const want = focusAfterMore.current;
    if (!want) return;
    focusAfterMore.current = null;
    const button = moreButton.current;
    if (!want.keyboard && button) return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== button) return;
    const link = want.id != null ? document.getElementById(`tw-col-${want.id}`)?.querySelector('a') : null;
    (link || scrollBox.current)?.focus();
  }, [board]);

  const track = () => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    if (controller) requests.current.add(controller);
    return controller;
  };
  const untrack = (controller) => { if (controller) requests.current.delete(controller); };

  // fetch only the columns that changed, and keep everything else on screen
  const fetchColumns = useCallback(async ({ userIds, unowned }) => {
    if (!userIds.length) return;
    const mine = epoch.current;
    const log = writes.current;
    const snapshot = log.now();
    const controller = track();
    try {
      const result = await api.teamWorkBoard(
        { ...queryRef.current, user_ids: userIds.join(','), per_person: PER_PERSON },
        { signal: controller?.signal },
      );
      if (mine !== epoch.current) return;
      setBoard((b) => applyRefresh(b, result, { isFresh: (id) => log.fresh(snapshot, id), quiet: log.quiet(snapshot), unowned }));
    } catch {
      if (mine !== epoch.current || controller?.signal.aborted) return;
      setStale(true);
    } finally {
      untrack(controller);
    }
  }, []);

  const refresh = useCallback((ids) => fetchColumns(refreshPlan(boardRef.current, ids)), [fetchColumns]);

  const reloadBoard = () => {
    setStale(false);
    reloadRef.current();
  };

  const showMore = async (event) => {
    const current = boardRef.current;
    if (!current || moreLoading) return;
    const keyboard = event?.detail === 0; // Enter or Space: a click from the keyboard counts no presses
    const mine = epoch.current;
    const log = writes.current;
    const snapshot = log.now();
    const controller = track();
    setMoreLoading(true);
    try {
      // the people on screen are left out by id, so a hand-over that reorders the list never skips anyone
      const result = await api.teamWorkBoard(
        { ...queryRef.current, exclude_ids: shownIds(current).join(','), offset: current.people.length, limit: PAGE, per_person: PER_PERSON },
        { signal: controller?.signal },
      );
      if (mine !== epoch.current) return;
      focusAfterMore.current = { id: boardRef.current ? appendPage(boardRef.current, result).added[0]?.id ?? null : null, keyboard };
      setBoard((b) => (b ? appendPage(b, result).board : b));
      // a column changed by a hand-over while this was on its way is asked for again
      const older = (result.people || []).filter((p) => !log.fresh(snapshot, p.id)).map((p) => String(p.id));
      if (older.length) fetchColumns({ userIds: older, unowned: false });
    } catch (err) {
      if (mine !== epoch.current || controller?.signal.aborted) return;
      toast.error(err);
    } finally {
      untrack(controller);
      if (mine === epoch.current) setMoreLoading(false);
    }
  };

  /** Close Undo (only `target`, when given); a focus inside it moves to the board. */
  const closeUndo = (target) => {
    const live = undoRef.current;
    if (target && live !== target) return;
    const hadFocus = Boolean(undoBar.current?.contains(document.activeElement));
    setUndo(null);
    setHold(NO_HOLD);
    if (hadFocus) scrollBox.current?.focus();
  };

  const closeHandOver = useCallback(() => setHanding(null), []);
  const handedOver = ({ task, previous, plan, to }) => {
    const fromId = handing?.fromId ?? (previous.assignee_id ?? 'none');
    const updated = { ...previous, ...task, can_edit: previous.can_edit };
    writes.current.stamp([fromId, to.id]);
    setBoard((b) => b && withCard(withoutCard(b, fromId, previous.id), to.id, updated));
    setHanding(null);
    focusUndo.current = true;
    setHold(NO_HOLD);
    setUndo({ previous, plan, fromId, toId: to.id, toName: to.full_name, ref: previous.ref });
    refresh([fromId, to.id]);
  };

  const undoHandOver = async () => {
    const mine = undo;
    if (!mine || undoBusy.current) return;
    undoBusy.current = true;
    setUndoingOf(mine);
    const startedFor = epoch.current;
    const { previous, plan, fromId, toId } = mine;
    try {
      const result = await api.updateTask(previous.id, undoBody(previous, plan));
      const back = { ...previous, ...result.task, can_edit: previous.can_edit };
      writes.current.stamp([fromId, toId]);
      toast.success(previous.assignee_name ? `${previous.ref} is back with ${previous.assignee_name}` : `${previous.ref} has no owner again`);
      closeUndo(mine);
      if (startedFor === epoch.current) {
        setBoard((b) => b && withCard(withoutCard(b, toId, previous.id), fromId, back));
        refresh([fromId, toId]);
      } else {
        // the filters changed meanwhile: the new board may have been read before the card went back
        reloadRef.current();
      }
    } catch (err) {
      toast.error(err);
      // Undo stays, with its time back, so it can be tried again
      setUndo((u) => (u === mine ? { ...mine } : u));
    } finally {
      undoBusy.current = false;
      setUndoingOf(null);
    }
  };

  if (first.status !== 'ready' || !board) return <LoadState load={first} label="Loading the board" what="the board" />;

  const columns = [
    ...(board.unowned ? [{ id: 'none', person: null, tasks: board.unowned.tasks || [], more: board.unowned.more || 0 }] : []),
    ...board.people.map((p) => ({ id: p.id, person: p, tasks: p.tasks || [], more: p.more || 0 })),
  ];
  const more = moreCount(board);
  const overflow = unownedLinks(board.unowned, query);

  const dropProps = (column) => {
    if (!canDrag || !column.person) return {};
    return {
      onDragOver: (event) => {
        if (!dragging || same(dragging.fromId, column.id)) return;
        event.preventDefault();
        setDropTarget(column.id);
      },
      onDragLeave: () => setDropTarget((current) => (same(current, column.id) ? null : current)),
      onDrop: (event) => {
        event.preventDefault();
        setDropTarget(null);
        if (dragging && !same(dragging.fromId, column.id)) {
          setHanding({ task: dragging.task, fromId: dragging.fromId, to: column.person });
        }
        setDragging(null);
      },
    };
  };

  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row-between wrap small muted">
        <span className="tnum">
          Showing {board.people.length} of {board.total} {board.total === 1 ? 'person' : 'people'}
          {board.partial && ' · columns show the cards you can open'}
        </span>
        {canAssign && (
          <span>{canDrag ? 'Drag a card to another person, or use its “Hand over…” button.' : 'Use a card’s “Hand over…” button to give it to someone else.'}</span>
        )}
      </div>

      {/* hand-over results are read out; Undo comes before the columns in the tab order and waits while in use */}
      <div
        ref={undoBar}
        className={`tw-undo${undo ? ' is-on' : ''}`}
        role="status"
        aria-live="polite"
        onFocus={(e) => setHold((h) => ({ ...h, focus: keyboardFocus(e.target) }))}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHold((h) => ({ ...h, focus: false })); }}
        onPointerEnter={() => setHold((h) => ({ ...h, pointer: true }))}
        onPointerLeave={() => setHold((h) => ({ ...h, pointer: false }))}
      >
        {undo && (
          <>
            <span className="grow">{undo.ref} is now {nameBeside(undo.toName, undo.previous?.assignee_name)}’s.</span>
            <button
              ref={undoButton}
              type="button"
              className="btn btn-sm"
              onClick={undoHandOver}
              aria-disabled={undoing || undefined}
              aria-label={undoing ? undefined : `Undo: give ${undo.ref} back`}
            >
              {undoing ? 'Handing back…' : 'Undo'}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost btn-icon"
              onClick={() => { if (!undoing) closeUndo(undo); }}
              aria-disabled={undoing || undefined}
              aria-label="Dismiss"
            >
              <Icon name="close" size={14} />
            </button>
          </>
        )}
      </div>

      {stale && (
        <div className="callout is-quiet small" role="status">
          <Icon name="alert" />
          <span className="grow">Some columns could not be brought up to date, so they may be out of date.</span>
          <button type="button" className="btn btn-sm" onClick={reloadBoard}>Reload the board</button>
        </div>
      )}

      {columns.length === 0 ? (
        <EmptyState title="Nobody matches these filters" />
      ) : (
        // the board scrolls inside its own box, never the page
        <div ref={scrollBox} className="tw-board-scroll" role="region" aria-label="Open cards by person" tabIndex={0}>
          {columns.map((column) => {
            const p = column.person;
            const title = p ? p.full_name : 'No owner';
            const headId = `tw-col-${column.id}`;
            const open = p ? (p.counts?.open ?? column.tasks.length) : column.tasks.length + column.more;
            return (
              <section
                key={column.id}
                className={`board-col tw-col${same(dropTarget, column.id) ? ' drop-target' : ''}`}
                aria-labelledby={headId}
                {...dropProps(column)}
              >
                <header className="board-col-head tw-col-head">
                  {p ? <Avatar userId={p.id} name={p.full_name} color={p.avatar_color} size={24} /> : <Icon name="user" />}
                  <span className="grow tw-col-title" id={headId}>
                    {p ? <Link to={pageOf(p.id)}>{title}</Link> : title}
                  </span>
                  <span className="board-col-count tnum" title="Open cards" aria-hidden="true">{open}</span>
                  <span className="sr-only">{open} open {open === 1 ? 'card' : 'cards'}</span>
                  {p?.counts?.overdue > 0 && <Badge tone="critical">{p.counts.overdue} overdue</Badge>}
                  {p && canGive && (
                    <button type="button" className="btn btn-ghost btn-sm" style={{ padding: '0 6px' }} onClick={() => setGiving(p)} aria-label={`Give ${p.full_name} a task`}>
                      <Icon name="plus" size={14} />
                    </button>
                  )}
                </header>
                {p?.job_title || p?.department_name ? (
                  <div className="tw-col-sub small muted truncate">{[p.job_title, p.department_name].filter(Boolean).join(' · ')}</div>
                ) : !p ? (
                  <div className="tw-col-sub small muted">Cards with no owner, or an owner who is switched off</div>
                ) : null}
                <div className="board-col-body">
                  {column.tasks.length === 0 && <div className="small muted center" style={{ padding: 14 }}>No open cards</div>}
                  {column.tasks.map((task) => (
                    <div key={task.id} className="tw-card">
                      <TaskCard
                        task={task}
                        compact
                        onOpen={() => setOpenTask(task.id)}
                        onOpenParent={(parentId) => setOpenTask(parentId)}
                        draggable={canDrag}
                        onDragStart={canDrag ? (event) => {
                          try { event.dataTransfer.setData('text/plain', task.ref); event.dataTransfer.effectAllowed = 'move'; } catch { /* some browsers */ }
                          setDragging({ task, fromId: column.id });
                        } : undefined}
                        onDragEnd={canDrag ? () => { setDragging(null); setDropTarget(null); } : undefined}
                      />
                      {canAssign && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost tw-handover-btn"
                          onClick={() => setHanding({ task, fromId: column.id, to: null })}
                          aria-label={`Hand over ${task.ref} ${task.title}`}
                        >
                          <Icon name="team" size={13} /> Hand over…
                        </button>
                      )}
                    </div>
                  ))}
                  {column.more > 0 && (p ? (
                    <Link className="btn btn-sm btn-ghost" to={pageOf(p.id)}>{column.more} more on {firstName(p.full_name)}’s page</Link>
                  ) : (
                    <div className="stack-sm small">
                      <span className="muted">{column.more} more</span>
                      {overflow.links.map((l) => <Link key={l.key} to={l.href}>{l.label}</Link>)}
                      {overflow.note && <span className="muted">{overflow.note}</span>}
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {more > 0 && (
        <div className="center">
          <button ref={moreButton} type="button" className="btn btn-sm" onClick={showMore} disabled={moreLoading}>
            {moreLoading ? 'Loading more people…' : `Show more people (${more} more)`}
          </button>
        </div>
      )}

      {handing && (
        <HandOverDialog task={handing.task} to={handing.to} access={access} onClose={closeHandOver} onDone={handedOver} />
      )}
      {openTask && (
        <TaskDialog
          taskId={openTask}
          onClose={() => setOpenTask(null)}
          onSaved={() => {
            // the card may have moved to or from any column, No owner included
            writes.current.stamp('*');
            if (boardRef.current?.people.length) refresh([...shownIds(boardRef.current), 'none']);
            else reloadRef.current();
          }}
        />
      )}
      {giving && (
        <TaskDialog
          defaults={giveDefaults(giving)}
          onClose={() => setGiving(null)}
          onSaved={(created) => {
            const ids = [giving.id, created?.assignee_id ?? 'none'];
            writes.current.stamp(ids);
            refresh(ids);
          }}
        />
      )}
    </div>
  );
}
