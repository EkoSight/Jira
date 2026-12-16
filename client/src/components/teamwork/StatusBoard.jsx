import { useState } from 'react';
import { useMediaQuery } from '../../lib/useMedia.js';
import { deadlineClock } from '../../lib/format.js';
import { groupedForList, moveTargets, statusColumns } from '../../lib/teamWork.js';
import { Badge, Icon, Who } from '../ui.jsx';
import TaskCard from '../TaskCard.jsx';

const GROUP_TONE = { overdue: 'critical', today: 'warning', upcoming: 'serious', blocked: 'critical', review: 'warning', undated: 'warning', later: 'neutral', deferred: 'neutral', done: 'good' };

/**
 * Under a card: "Move to…" (its own class, always shown, so a card can be
 * moved without dragging), or a plain note when the viewer may not move it.
 * Choosing a status only picks it (arrow keys on a closed list change it on
 * some systems); the Move button beside it moves the card.
 */
function MoveControl({ task, statuses, onMove }) {
  const [choice, setChoice] = useState('');
  if (!task.can_edit) return <div className="tw-no-move small muted">You can open this card but not move it</div>;
  const targets = moveTargets(statuses, task);
  const picked = targets.find((s) => String(s.id) === choice) || null;
  return (
    <div className="tw-move-row">
      <select
        className="select tw-move"
        value={picked ? choice : ''}
        onChange={(e) => setChoice(e.target.value)}
        aria-label={`Status to move ${task.ref} to`}
      >
        <option value="">Move to…</option>
        {targets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <button
        type="button"
        className="btn btn-sm tw-move-btn"
        disabled={!picked}
        onClick={() => {
          if (!picked) return;
          setChoice('');
          onMove(task, Number(picked.id));
        }}
        aria-label={picked ? `Move ${task.ref} to ${picked.name}` : `Move ${task.ref}: pick a status first`}
      >
        Move
      </button>
    </div>
  );
}

function SupportLine({ task }) {
  if (task.relation !== 'SUPPORTING') return null;
  return (
    <div className="row small muted" style={{ gap: 5, marginBottom: 3 }}>
      <Icon name="team" size={12} />
      Owner: <Who id={task.assignee_id} name={task.assignee_name} color={task.assignee_color} size={16} fallback="nobody yet" />
    </div>
  );
}

/** Phones: the same grouped list as Mine, with the move control on each card. */
function GroupedList({ tasks, statuses, onOpen, onMove, label }) {
  const [open, setOpen] = useState({});
  const groups = groupedForList(tasks, deadlineClock());
  if (!groups.length) return <div className="empty small">No cards here.</div>;
  return (
    <div className="stack" aria-label={label} role="group">
      {groups.map((group) => {
        const collapsed = group.collapsed && !open[group.key];
        const id = `tw-group-${group.key}`;
        return (
          <section key={group.key} className="card" aria-labelledby={id}>
            <div className="card-head">
              <div className="row">
                <h3 id={id} style={{ margin: 0 }}>{group.title}</h3>
                <Badge tone={GROUP_TONE[group.key] || 'neutral'}>{group.tasks.length}</Badge>
              </div>
              {group.collapsed && (
                <button type="button" className="btn btn-sm btn-ghost" aria-expanded={!collapsed} onClick={() => setOpen((o) => ({ ...o, [group.key]: !o[group.key] }))}>
                  {collapsed ? 'Show' : 'Hide'}
                </button>
              )}
            </div>
            {!collapsed && (
              <div className="card-pad stack-sm">
                {group.tasks.map((task) => (
                  <div key={task.id} className="tw-card">
                    <SupportLine task={task} />
                    <TaskCard task={task} compact onOpen={() => onOpen(task.id)} onOpenParent={(parentId) => onOpen(parentId)} />
                    <MoveControl task={task} statuses={statuses} onMove={onMove} />
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

/**
 * A person's cards by status. On wide screens, a column per status (done
 * collapsed); a card the viewer may edit can be dragged to another column or
 * moved with "Move to…". On phones (900px or less), the grouped list instead.
 */
export default function StatusBoard({ tasks, statuses, onOpen, onMove, label }) {
  const narrow = useMediaQuery('(max-width: 900px)');
  const touch = useMediaQuery('(hover: none)');
  const [dragging, setDragging] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const [showDone, setShowDone] = useState(false);

  if (narrow) return <GroupedList tasks={tasks} statuses={statuses} onOpen={onOpen} onMove={onMove} label={label} />;

  const columns = statusColumns(statuses, tasks);
  return (
    <div className="tw-board-scroll" role="region" aria-label={label} tabIndex={0}>
      {columns.map((column) => {
        const s = column.status;
        const headId = `tw-status-${s.id}`;
        const collapsed = column.collapsed && !showDone;
        const canDrop = Boolean(dragging) && !touch && String(dragging.status_id) !== String(s.id);
        return (
          <section
            key={s.id}
            className={`board-col tw-col${dropTarget === s.id ? ' drop-target' : ''}`}
            aria-labelledby={headId}
            onDragOver={(event) => {
              if (!canDrop) return;
              event.preventDefault();
              setDropTarget(s.id);
            }}
            onDragLeave={() => setDropTarget((current) => (current === s.id ? null : current))}
            onDrop={(event) => {
              event.preventDefault();
              setDropTarget(null);
              if (canDrop) onMove(dragging, s.id);
              setDragging(null);
            }}
          >
            <header className="board-col-head">
              <span className="badge-dot" style={{ background: s.color }} aria-hidden="true" />
              <span className="board-col-title" id={headId}>{s.name}</span>
              <span className="board-col-count tnum" aria-hidden="true">{column.tasks.length}</span>
              <span className="sr-only">{column.tasks.length} {column.tasks.length === 1 ? 'card' : 'cards'}</span>
            </header>
            {column.wip && <div className="tw-col-sub small muted">{column.wip}</div>}
            <div className="board-col-body">
              {collapsed ? (
                <div className="center stack-sm" style={{ padding: 14 }}>
                  <span className="small muted">
                    {column.tasks.length} {s.stage === 'done' ? 'done in the last 14 days' : 'finished'}, collapsed
                  </span>
                  {column.tasks.length > 0 && (
                    <button type="button" className="btn btn-sm" aria-expanded="false" onClick={() => setShowDone(true)}>Show</button>
                  )}
                </div>
              ) : (
                <>
                  {column.tasks.length === 0 && <div className="small muted center" style={{ padding: 14 }}>Empty</div>}
                  {column.tasks.map((task) => {
                    const draggable = Boolean(task.can_edit) && !touch;
                    return (
                      <div key={task.id} className="tw-card">
                        <SupportLine task={task} />
                        <TaskCard
                          task={task}
                          compact
                          onOpen={() => onOpen(task.id)}
                          onOpenParent={(parentId) => onOpen(parentId)}
                          draggable={draggable}
                          onDragStart={draggable ? (event) => {
                            try { event.dataTransfer.setData('text/plain', task.ref); event.dataTransfer.effectAllowed = 'move'; } catch { /* some browsers */ }
                            setDragging(task);
                          } : undefined}
                          onDragEnd={draggable ? () => { setDragging(null); setDropTarget(null); } : undefined}
                        />
                        <MoveControl task={task} statuses={statuses} onMove={onMove} />
                      </div>
                    );
                  })}
                  {column.finished && showDone && (
                    <button type="button" className="btn btn-sm btn-ghost" aria-expanded="true" onClick={() => setShowDone(false)}>Collapse</button>
                  )}
                </>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
