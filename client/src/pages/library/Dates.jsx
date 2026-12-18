import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useAuth, useRefData, useToast } from '../../state/AppState.jsx';
import { useLoad } from '../../lib/useLoad.js';
import { placePath } from '../../lib/library.js';
import {
  DATES_WITHIN_CHOICES, dateLine, dateTone, groupDates, remindStart, taskDefaults, todoInput, whenWords,
} from '../../lib/libraryWork.js';
import { Badge, EmptyState, Icon, Spinner } from '../../components/ui.jsx';
import { usePanelLink } from '../../components/library/DocRow.jsx';
import { useLibraryActions } from '../../components/library/LibraryActions.jsx';
import TypeTile from '../../components/library/TypeTile.jsx';
import RemindMe from '../../components/workspace/RemindMe.jsx';
import TaskDialog from '../../components/TaskDialog.jsx';

/** One date: the document, what is due and when, and the three ways to act on it. */
function DateRow({ row, today, canTask, todosOn, onTask, onTodo, busy }) {
  const panel = usePanelLink();
  const item = row.item;
  return (
    <li className={`lib-date-row ${row.overdue ? 'is-overdue' : ''}`}>
      <TypeTile version={item.version} size={30} />
      <div className="lib-date-main">
        <div className="lib-row-line">
          <Link {...panel(item.id)} className="lib-row-title">{item.title}</Link>
          <Badge tone={dateTone(row.in_days)}>{whenWords(row.in_days)}</Badge>
        </div>
        <div className="small">{dateLine(row)}{row.key_date?.note ? ` · ${row.key_date.note}` : ''}</div>
        <div className="small muted truncate" title={placePath(item) || undefined}>
          {item.limited && <Icon name="lock" size={11} />} {placePath(item)}
        </div>
      </div>
      <div className="lib-date-actions">
        {canTask && (
          <button type="button" className="btn btn-sm" onClick={() => onTask(row)} disabled={busy} aria-label={`Make a task: ${row.work_title}, for ${item.title}`}>
            <Icon name="plus" size={13} /> Make a task
          </button>
        )}
        {todosOn && (
          <button type="button" className="btn btn-sm" onClick={() => onTodo(row)} disabled={busy} aria-label={`Add to my to-dos: ${item.title}`}>
            <Icon name="check" size={13} /> Add to my to-dos
          </button>
        )}
        <RemindMe entityType="LIBRARY_ITEM" entityId={item.id} label="Remind me" className="btn btn-sm" initial={remindStart(row, today)} lazy
          ariaLabel={`Remind me about ${item.title}`} />
      </div>
    </li>
  );
}

/**
 * The Dates view (/library/dates): every date that matters on the documents
 * you can see (ends, notice, review, fees, key dates), nearest first, with
 * Make a task, Add to my to-dos and Remind me. In a limited place a task's
 * title is general ("Renewal due: see Library"), because everyone who can see
 * a task reads its title; the task links to the document, which only its
 * own people can open.
 */
export default function Dates() {
  const { can } = useAuth();
  const { settings } = useRefData() || {};
  const toast = useToast();
  const lib = useLibraryActions();
  const [within, setWithin] = useState(90);
  const [mine, setMine] = useState(false);
  const [params] = useSearchParams();
  const [spaceId, setSpaceId] = useState(() => (/^\d+$/.test(params.get('space_id') || '') ? params.get('space_id') : ''));
  const [task, setTask] = useState(null); // the row a task is being made for
  const linkedTask = useRef(null);
  const [busy, setBusy] = useState(false);
  const home = useLoad((signal) => api.library.home({ signal }), []);
  const load = useLoad(
    (signal) => api.library.dates({ within, ...(mine ? { mine: 1 } : {}), ...(spaceId ? { space_id: spaceId } : {}) }, { signal }),
    [within, mine, spaceId, lib.changes],
  );
  const today = load.data?.today;
  const groups = groupDates(load.data?.dates || []);
  const spaces = home.data?.spaces || [];
  const canTask = Boolean(can?.('task.create'));
  const todosOn = settings?.todos?.enabled !== false;

  const addTodo = async (row) => {
    setBusy(true);
    try {
      const r = await api.post('/todos', todoInput(row, today));
      toast.success(r?.duplicate ? 'It is on your to-dos already' : 'Added to your to-dos');
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  // a new task is linked to the document once, as soon as it is created
  const taskSaved = async (created) => {
    if (!created?.id || !task || linkedTask.current === created.id) return;
    linkedTask.current = created.id;
    try {
      await api.library.addLink(task.item.id, { entity_type: 'TASK', entity_id: created.id });
      toast.success('Task made, and linked to the document');
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <div className="lib-page lib-dates">
      <nav className="lib-crumbs small" aria-label="Breadcrumb">
        <Link to="/library" className="crumb-link">Library</Link>
        <span aria-hidden="true"> › </span>
        <span aria-current="page">Dates</span>
      </nav>
      <div className="lib-dates-head">
        <h1 className="lib-space-title"><Icon name="calendar" size={20} /> Dates</h1>
        <p className="small muted" style={{ margin: 0 }}>
          Ends, notice and review dates, fees and key dates on the documents you can see. Key dates not marked done stay here for 60 days after they pass.
        </p>
      </div>

      <div className="lib-toolbar" role="group" aria-label="Show">
        <label className="lib-chip is-on">
          <select value={within} onChange={(e) => setWithin(Number(e.target.value))} aria-label="How far ahead">
            {DATES_WITHIN_CHOICES.map((n) => <option key={n} value={n}>{n === 365 ? 'The next year' : `The next ${n} days`}</option>)}
          </select>
        </label>
        {spaces.length > 1 && (
          <label className={`lib-chip ${spaceId ? 'is-on' : ''}`}>
            <select value={spaceId} onChange={(e) => setSpaceId(e.target.value)} aria-label="Space">
              <option value="">Every space</option>
              {spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
        <button type="button" className={`lib-chip lib-chip-toggle ${mine ? 'is-on' : ''}`} aria-pressed={mine} onClick={() => setMine((m) => !m)}>
          <Icon name="user" size={13} /> Mine and followed
        </button>
      </div>

      {load.status === 'loading' && <Spinner label="Loading the dates" />}
      {load.status === 'error' && (
        <EmptyState title="Could not load the dates" action={<button type="button" className="btn btn-sm" onClick={load.retry}>Try again</button>}>
          {load.error?.message}
        </EmptyState>
      )}
      {load.status === 'ready' && !groups.length && (
        <EmptyState title="Nothing coming up">
          {mine ? 'No date on the documents you look after or follow in this time.' : 'No date on the documents you can see in this time.'}
        </EmptyState>
      )}
      {groups.map((g) => (
        <section key={g.key} className="lib-date-group" aria-labelledby={`lib-dates-${g.key}`}>
          <h2 id={`lib-dates-${g.key}`} className="lib-part-head">{g.label} <span className="small muted">({g.rows.length})</span></h2>
          <ul className="lib-date-list">
            {g.rows.map((row) => (
              <DateRow key={row.key} row={row} today={today} canTask={canTask} todosOn={todosOn} busy={busy}
                onTask={(r) => { linkedTask.current = null; setTask(r); }} onTodo={addTodo} />
            ))}
          </ul>
        </section>
      ))}
      {load.status === 'ready' && groups.length > 0 && (
        <p className="small muted">
          In a limited place, a task or to-do made here is called by what is due (“Renewal due: see Library”), not by the document’s title. It links to the document, which opens only for the people who can see it.
        </p>
      )}

      {task && (
        <TaskDialog defaults={taskDefaults(task, today)} onClose={() => { setTask(null); load.reload(); }} onSaved={taskSaved} />
      )}
    </div>
  );
}
