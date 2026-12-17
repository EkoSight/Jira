import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth, useRefData, useToast } from '../state/AppState.jsx';
import { useLoad } from '../lib/useLoad.js';
import { useTeamWorkAccess } from '../lib/useTeamWorkAccess.js';
import { deadlineClock, setDeadlineCalendar } from '../lib/format.js';
import { HEALTH_LABEL, HEALTH_TONE } from '../lib/projects.js';
import { health as goalHealth } from '../lib/okr.js';
import {
  SECTIONS, SECTION_KEYS, STANDING, connectionWords, countLink, countOf, countsFromTasks, firstName, isPersonId, managedItems,
  partialNote, personName, possessive, publicOpenOf, relationCounts, relationWords, reviewLabel,
} from '../lib/teamWork.js';
import { LoadState, OfflineNote } from '../components/LoadState.jsx';
import { Avatar, Badge, EmptyState, Field, Icon, Modal, Spinner, Who } from '../components/ui.jsx';
import TaskDialog from '../components/TaskDialog.jsx';
import CompleteTaskDialog from '../components/CompleteTaskDialog.jsx';
import { HealthSignals } from './Projects.jsx';
import WorkTabs from '../components/teamwork/WorkTabs.jsx';
import StatusBoard from '../components/teamwork/StatusBoard.jsx';
import { CountTiles, FigureLines, LoadLine } from '../components/teamwork/PersonCard.jsx';
import { useGiveDefaults } from '../components/teamwork/useGiveDefaults.js';

const REPORTS_TO_NOTE = 'Their manager sees and approves their attendance and leave, and decides their deadline changes and blocks. This is the same change as in Settings → Attendance & pay, and is recorded.';

/**
 * The plain message for a person outside the viewer's options (or an address
 * that names nobody). Your own page, when you can't use Team tasks, points to
 * Mine instead.
 */
function CannotOpen({ userId, viewerId }) {
  if (viewerId != null && String(userId) === String(viewerId)) {
    return (
      <EmptyState
        title="This is you. Your cards are on Mine."
        action={<Link className="btn btn-sm" to="/my-tasks">Go to Mine</Link>}
      />
    );
  }
  const board = isPersonId(userId) ? `/board?assignee_id=${encodeURIComponent(userId)}` : '/board';
  return (
    <EmptyState
      title="You can't open this person's page."
      action={<Link className="btn btn-sm" to={board}>See the cards you can open on the Board</Link>}
    />
  );
}

/** A person named in a line: a link to their page when the viewer may open it. */
function PersonRef({ person, size = 18 }) {
  if (!person) return null;
  const who = <Who id={person.id} name={person.full_name} color={person.avatar_color} size={size}>{personName(person)}</Who>;
  return person.can_open ? <Link to={`/my-tasks/team/${person.id}`} className="tw-person-ref">{who}</Link> : who;
}

/** A department's name with its colour dot. */
function DepartmentName({ department }) {
  return (
    <span className="row" style={{ gap: 6, display: 'inline-flex' }}>
      {department.color && <span className="badge-dot" style={{ background: department.color }} aria-hidden="true" />}
      <span className="tw-wrap">{department.name}</span>
    </span>
  );
}

/** A project's health, from its numbers when sent, otherwise its code. */
function ProjectHealth({ project }) {
  if (project.numbers) return <HealthSignals numbers={project.numbers} compact />;
  const code = project.health?.code || project.health || project.health_from_tasks?.code;
  if (!code || !HEALTH_LABEL[code]) return null;
  return <Badge tone={HEALTH_TONE[code]}>{HEALTH_LABEL[code]}</Badge>;
}

function GoalHealth({ item }) {
  if (!item.health) return null;
  const meta = goalHealth(item.health);
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

const progressOf = (item) => {
  const v = item.progress_percent ?? item.progress;
  return v == null ? null : Math.round(Number(v));
};

/** Changing who someone reports to: the unchanged endpoint, with only that field. */
function ReportsToDialog({ person, current, onClose, onSaved }) {
  const { users } = useRefData();
  const toast = useToast();
  const [value, setValue] = useState(current?.id ? String(current.id) : '');
  const [saving, setSaving] = useState(false);
  const cancelRef = useRef(null);
  const openerRef = useRef(null);
  useEffect(() => {
    // the Modal sets no focus, so this is still the button that opened the dialog (kept from the first run only)
    if (!openerRef.current) openerRef.current = document.activeElement;
    cancelRef.current?.focus();
  }, []);
  // focus goes back to that button, after the event: a backdrop click's own mousedown would otherwise clear it again
  const giveFocusBack = useCallback(() => {
    const opener = openerRef.current;
    setTimeout(() => {
      if (opener && opener !== document.body && opener.isConnected && typeof opener.focus === 'function') opener.focus();
    }, 0);
  }, []);
  const close = useCallback(() => {
    onClose();
    giveFocusBack();
  }, [onClose, giveFocusBack]);
  const choices = users.filter((u) => u.is_active !== false && String(u.id) !== String(person.id))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
  const currentId = current?.id ? String(current.id) : '';
  // a switched-off manager is not offered, but is still shown by name (never as "Nobody")
  const currentMissing = Boolean(currentId) && !choices.some((u) => String(u.id) === currentId);
  const unchanged = value === currentId;
  const save = async () => {
    setSaving(true);
    try {
      await api.saveWorkProfile(person.id, { reporting_manager_id: value ? Number(value) : null });
      toast.success(`Changed who ${firstName(person.full_name)} reports to`);
      onSaved();
      giveFocusBack();
    } catch (err) {
      toast.error(err);
      setSaving(false);
    }
  };
  return (
    <Modal
      title={`Who ${firstName(person.full_name)} reports to`}
      onClose={close}
      size="sheet"
      footer={(
        <>
          <button type="button" ref={cancelRef} className="btn" onClick={close}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={saving || unchanged} onClick={save}>
            {saving ? 'Saving…' : 'Change Reports to'}
          </button>
        </>
      )}
    >
      <div className="stack">
        <Field label="Reports to">
          <select className="select" value={value} onChange={(e) => setValue(e.target.value)}>
            <option value="">Nobody</option>
            {currentMissing && (
              <option value={currentId} disabled>{current.is_active === false ? personName(current) : current.full_name}</option>
            )}
            {choices.map((u) => <option key={u.id} value={u.id}>{u.full_name}{u.department_name ? ` · ${u.department_name}` : ''}</option>)}
          </select>
        </Field>
        <div className="callout small" role="note"><Icon name="alert" /><span>{REPORTS_TO_NOTE}</span></div>
      </div>
    </Modal>
  );
}

function Header({ data, viewer, onGive, onChangeManager }) {
  const { person, reports_to: reportsTo, direct_reports: reports, managing, review, can } = data;
  const leads = managing?.projects || [];
  const owns = managing?.goals || [];
  const departments = managing?.departments || [];
  const standing = review ? STANDING[review.standing] : null;
  const concern = review?.top_concern ? (typeof review.top_concern === 'string' ? review.top_concern : review.top_concern.title) : null;
  const canGive = Boolean(can?.create && (can?.assign || String(person.id) === String(viewer.id)));
  return (
    <header className="card card-pad stack tw-person-header">
      <div className="tw-person-head">
        <Avatar userId={person.id} name={person.full_name} color={person.avatar_color} size={48} />
        <div className="grow stack-sm" style={{ gap: 4 }}>
          <h1>{possessive(person.full_name)} tasks</h1>
          <div className="small muted tw-wrap">
            {[person.full_name, person.job_title, person.department_name].filter(Boolean).join(' · ')}
          </div>
          {(reportsTo || can?.set_manager) && (
            <div className="row wrap small" style={{ gap: 6 }}>
              <span className="muted">Reports to</span>
              {reportsTo ? <PersonRef person={reportsTo} /> : <span>nobody yet</span>}
            </div>
          )}
          {reports?.length > 0 && (
            <div className="row wrap small" style={{ gap: 6 }}>
              <span className="muted">{reports.length === 1 ? '1 person reports to them:' : `${reports.length} people report to them:`}</span>
              {reports.slice(0, 5).map((r) => <PersonRef key={r.id} person={r} />)}
              {reports.length > 5 && <span className="muted">and {reports.length - 5} more</span>}
            </div>
          )}
          {departments.length > 0 && (
            <div className="row wrap small" style={{ gap: 6 }}>
              <span className="muted">{departments.length === 1 ? 'Manages the department' : 'Manages the departments'}</span>
              {departments.map((d) => <DepartmentName key={d.id} department={d} />)}
            </div>
          )}
          {leads.length > 0 && (
            <div className="row wrap small" style={{ gap: 6 }}>
              <span className="muted">Leads</span>
              {leads.slice(0, 4).map((p) => <Link key={p.id} to={`/projects/${p.id}`}>{p.name}</Link>)}
              {leads.length > 4 && <span className="muted">and {leads.length - 4} more</span>}
            </div>
          )}
          {owns.length > 0 && (
            <div className="row wrap small" style={{ gap: 6 }}>
              <span className="muted">Owns</span>
              {owns.slice(0, 4).map((g) => <Link key={g.id} to={`/goals/${g.objective_id ?? g.id}`}>{g.title}</Link>)}
              {owns.length > 4 && <span className="muted">and {owns.length - 4} more</span>}
            </div>
          )}
        </div>
      </div>

      {review && (
        <div className="row wrap tw-review" style={{ gap: 8 }}>
          {standing && <Badge tone={standing.tone}>{standing.label}</Badge>}
          {concern && <span className="small">Top concern: {concern}</span>}
          <Link className="small" to={`/performance/${person.id}`}>{reviewLabel(review.month)}</Link>
        </div>
      )}

      <div className="row wrap tw-actions">
        {canGive && (
          <button type="button" className="btn btn-sm btn-primary" onClick={onGive}>
            <Icon name="plus" size={13} /> Give a task
          </button>
        )}
        <Link className="btn btn-sm" to={countLink('open', person.id)}>
          <Icon name="board" size={13} /> Their cards on the Board
        </Link>
        {can?.set_manager && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={onChangeManager}>Change who they report to</button>
        )}
      </div>
    </header>
  );
}

function Figures({ data, counts, partial }) {
  const { person } = data;
  const supporting = countOf(counts, 'supporting');
  return (
    <section className="card card-pad stack-sm" aria-labelledby="tw-figures-title">
      <h2 id="tw-figures-title" className="tw-section-title">Their numbers</h2>
      <CountTiles counts={counts} personId={person.id} label={`${person.full_name}'s open cards`} />
      {partial && <div className="small muted">{partialNote(countOf(counts, 'open'), publicOpenOf({ load: data.load, counts }))}</div>}
      <div className="small">
        <Link to={countLink('supporting', person.id)}>Supports {supporting} card{supporting === 1 ? '' : 's'}</Link>
      </div>
      <LoadLine load={data.load} partial={partial} />
      <FigureLines figures={data.figures} />
    </section>
  );
}

function ProjectsAndGoals({ data }) {
  const { person, projects = [], goals } = data;
  const objectives = goals?.objectives || [];
  const keyResults = goals?.key_results || [];
  const owned = keyResults.filter((k) => k.is_owner || k.owned || String(k.owner_user_id) === String(person.id));
  const viaCards = keyResults.filter((k) => !owned.includes(k));
  const nothing = !projects.length && !objectives.length && !keyResults.length;
  if (nothing) return <div className="empty small">No projects or goals you can see.</div>;
  const goalRow = (item, kind) => {
    const pct = progressOf(item);
    const to = kind === 'objective' ? `/goals/${item.id}` : item.objective_id ? `/goals/${item.objective_id}` : null;
    return (
      <li key={`${kind}${item.id}`} className="tw-row">
        <span className="grow tw-wrap">
          {to ? <Link to={to}>{item.title}</Link> : item.title}
          {kind === 'key_result' && item.objective_title && <span className="small muted"> · {item.objective_title}</span>}
        </span>
        <span className="row wrap" style={{ gap: 6 }}>
          <GoalHealth item={item} />
          {pct != null && <span className="small muted tnum">{pct}%</span>}
        </span>
      </li>
    );
  };
  return (
    <div className="stack">
      {projects.length > 0 && (
        <section className="card card-pad stack-sm" aria-labelledby="tw-projects-title">
          <h3 id="tw-projects-title">Projects</h3>
          <ul className="tw-rows">
            {projects.map((p) => {
              // this person's cards in the project, the same as the Board links give (`open`/`overdue` are the whole project's)
              const open = p.person_open ?? null;
              const overdue = p.person_overdue ?? null;
              return (
                <li key={p.id} className="tw-row">
                  <span className="grow tw-wrap">
                    <Link to={`/projects/${p.id}`}>{p.name}</Link>{' '}
                    <Badge tone={p.is_lead ? 'brand' : 'neutral'}>{p.is_lead ? 'Lead' : 'Member'}</Badge>
                  </span>
                  <span className="row wrap" style={{ gap: 6 }}>
                    <ProjectHealth project={p} />
                    {open != null && (
                      <Link className="small tnum" to={countLink('open', person.id, { projectId: p.id })}>{open} open</Link>
                    )}
                    {overdue > 0 && (
                      <Link className="small tnum critical-text" to={countLink('overdue', person.id, { projectId: p.id })}>{overdue} overdue</Link>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {(objectives.length > 0 || owned.length > 0) && (
        <section className="card card-pad stack-sm" aria-labelledby="tw-goals-title">
          <h3 id="tw-goals-title">Goals and key results they own</h3>
          <ul className="tw-rows">
            {objectives.map((o) => goalRow(o, 'objective'))}
            {owned.map((k) => goalRow(k, 'key_result'))}
          </ul>
        </section>
      )}
      {viaCards.length > 0 && (
        <section className="card card-pad stack-sm" aria-labelledby="tw-kr-title">
          <h3 id="tw-kr-title">Key results their cards count towards</h3>
          <div className="small muted">From the cards you can open.</div>
          <ul className="tw-rows">{viaCards.map((k) => goalRow(k, 'key_result'))}</ul>
        </section>
      )}
    </div>
  );
}

function WorksWith({ people }) {
  if (!people?.length) return <div className="empty small">Nobody you can see shares cards, projects or goals with them.</div>;
  return (
    <section className="card card-pad" aria-label="Works with">
      <ul className="tw-rows">
        {people.map((p) => {
          // "1 shared card · 1 shared project" already says how many; the total only stands in when it can't
          const how = connectionWords(p) || (p.shared ? `${p.shared} shared` : 'Shared work');
          return (
            <li key={p.id} className="tw-row">
              <span className="grow"><PersonRef person={p} size={22} /></span>
              <span className="small muted tw-wrap">{how}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Manages({ data }) {
  const { managing, direct_reports: directReports } = data;
  const reports = Array.isArray(managing?.reports) ? managing.reports : directReports;
  const reportCount = typeof managing?.reports === 'number' ? managing.reports : managing?.reports?.count;
  // health and progress come from the page's own project and goal rows, never made up
  const { departments, projects, goals } = managedItems(data);
  const nothing = !reports?.length && !reportCount && !departments.length && !projects.length && !goals.length;
  // objectives only: a key result they own is on Projects and goals, not here
  if (nothing) return <div className="empty small">They don't manage anyone, lead a project or own an objective that you can see.</div>;
  return (
    <div className="stack">
      {(reports?.length > 0 || reportCount > 0) && (
        <section className="card card-pad stack-sm" aria-labelledby="tw-manages-people">
          <h3 id="tw-manages-people">Their people</h3>
          {reports?.length > 0 ? (
            <ul className="tw-rows">
              {reports.map((r) => <li key={r.id} className="tw-row"><PersonRef person={r} size={22} /></li>)}
            </ul>
          ) : (
            <div className="small">{reportCount} {reportCount === 1 ? 'person reports' : 'people report'} to them</div>
          )}
        </section>
      )}
      {departments.length > 0 && (
        <section className="card card-pad stack-sm" aria-labelledby="tw-manages-departments">
          <h3 id="tw-manages-departments">Departments they manage</h3>
          <ul className="tw-rows">
            {departments.map((d) => <li key={d.id} className="tw-row"><DepartmentName department={d} /></li>)}
          </ul>
        </section>
      )}
      {projects.length > 0 && (
        <section className="card card-pad stack-sm" aria-labelledby="tw-manages-projects">
          <h3 id="tw-manages-projects">Projects they lead</h3>
          <ul className="tw-rows">
            {projects.map((p) => (
              <li key={p.id} className="tw-row">
                <span className="grow tw-wrap"><Link to={`/projects/${p.id}`}>{p.name}</Link></span>
                <ProjectHealth project={p} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {goals.length > 0 && (
        <section className="card card-pad stack-sm" aria-labelledby="tw-manages-goals">
          <h3 id="tw-manages-goals">Goals they own</h3>
          <ul className="tw-rows">
            {goals.map((g) => (
              <li key={g.id} className="tw-row">
                <span className="grow tw-wrap"><Link to={`/goals/${g.objective_id ?? g.id}`}>{g.title}</Link></span>
                <span className="row" style={{ gap: 6 }}>
                  <GoalHealth item={g} />
                  {progressOf(g) != null && <span className="small muted tnum">{progressOf(g)}%</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * My tasks → a person: who they are and who they work with, their numbers,
 * and their cards by status, which can be moved by anyone who may edit them.
 * Every card shown is one the viewer can already open on the Board.
 */
export default function PersonWork() {
  const { userId } = useParams();
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const { statuses } = useRefData();
  const toast = useToast();
  const accessState = useTeamWorkAccess();
  const { status: accessStatus, access } = accessState;
  const allowed = accessStatus === 'ready' && Boolean(access?.can_use || access?.managers);

  // an address that names nobody (/abc, /0, /1.5) is not asked about: it gets the plain message below
  const validId = isPersonId(userId);
  const load = useLoad(() => api.teamWorkPerson(userId), [userId, allowed], { enabled: allowed && validId });
  const [data, setData] = useState(null);
  const [openTask, setOpenTask] = useState(null);
  const [completing, setCompleting] = useState(null);
  const [giving, setGiving] = useState(false);
  const [changingManager, setChangingManager] = useState(false);
  const [said, setSaid] = useState('');

  useEffect(() => {
    if (load.status === 'ready' && load.data) {
      setDeadlineCalendar(load.data.calendar);
      setData(load.data);
    } else if (load.status === 'loading') {
      setData(null);
    }
  }, [load.status, load.data]);

  const section = SECTION_KEYS.includes(params.get('section')) ? params.get('section') : 'cards';
  const relation = params.get('show') === 'supports' ? 'SUPPORTING' : 'OWNER';
  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const giveDefaults = useGiveDefaults({
    projectId: access?.modules?.projects ? params.get('project_id') : null,
    objectiveId: access?.modules?.okr ? params.get('objective_id') : null,
    okrOn: Boolean(access?.modules?.okr),
  });

  const replaceTask = useCallback((id, patch) => {
    setData((d) => d && ({ ...d, tasks: d.tasks.map((t) => (String(t.id) === String(id) ? { ...t, ...patch, relation: t.relation, can_edit: t.can_edit } : t)) }));
  }, []);

  // moving keeps the Board's rules: a done column asks for the outcome first
  const move = async (task, statusId) => {
    if (String(task.status_id) === String(statusId)) return;
    const target = statuses.find((s) => String(s.id) === String(statusId));
    const wasDone = task.stage === 'done' || task.stage === 'cancelled';
    if (target?.stage === 'done' && !wasDone) {
      setCompleting({ task, statusId: target.id });
      return;
    }
    const previous = data;
    replaceTask(task.id, { status_id: target?.id ?? statusId, stage: target?.stage ?? task.stage, status_name: target?.name ?? task.status_name });
    try {
      const result = await api.moveTask(task.id, { status_id: target?.id ?? statusId });
      if (result?.task) replaceTask(task.id, result.task);
      setSaid(`${task.ref} moved to ${target?.name || 'another status'}`);
      // the count tiles come from the server: ask again, keeping this page on screen meanwhile
      load.reload();
    } catch (err) {
      setData(previous);
      toast.error(err);
    }
  };

  if (accessStatus === 'loading') return <><WorkTabs /><Spinner label="Checking what you can see" /></>;
  // the check itself failed (no connection, a server fault): say so and offer "Try again", not "can't open"
  if (accessStatus === 'error') return <div className="stack"><WorkTabs /><LoadState load={accessState} what="what you can open" /></div>;
  if (!allowed || !validId) return <div className="stack"><WorkTabs /><CannotOpen userId={userId} viewerId={user?.id} /></div>;
  // refused, nobody there, or an address that names nobody (/abc, /0): the plain message, never "Try again"
  if (load.status === 'error' && [400, 403, 404].includes(load.error?.status)) {
    return <div className="stack"><WorkTabs /><CannotOpen userId={userId} viewerId={user?.id} /></div>;
  }
  if (!data) return <div className="stack"><WorkTabs /><LoadState load={load} label="Loading their work" what="their work" /></div>;

  const { person } = data;
  const tasks = data.tasks || [];
  const counts = person.counts || data.counts || countsFromTasks(tasks, deadlineClock());
  const partial = Boolean(access?.partial);
  const shown = tasks.filter((t) => (t.relation || 'OWNER') === relation);
  // "8 open, 2 done": the switch also holds cards done in the last 14 days, so it says so beside the Open tile
  const sides = relationCounts(tasks);

  return (
    <div className="stack tw-page" style={{ gap: 14 }}>
      <WorkTabs />
      <OfflineNote load={load} />
      <Header data={data} viewer={user} onGive={() => setGiving(true)} onChangeManager={() => setChangingManager(true)} />
      <Figures data={data} counts={counts} partial={partial} />

      <div
        className="tabs tabs-scroll"
        role="tablist"
        aria-label={`${possessive(person.full_name)} page`}
        onKeyDown={(event) => {
          // arrow keys move between the sections, as in any tab list
          if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
          const i = SECTION_KEYS.indexOf(section);
          const next = SECTION_KEYS[(i + (event.key === 'ArrowRight' ? 1 : SECTION_KEYS.length - 1)) % SECTION_KEYS.length];
          setParam('section', next === 'cards' ? '' : next);
          document.getElementById(`tw-tab-${next}`)?.focus();
        }}
      >
        {SECTIONS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`tw-tab-${key}`}
            aria-selected={section === key}
            aria-controls="tw-section"
            tabIndex={section === key ? 0 : -1}
            className={`tab${section === key ? ' active' : ''}`}
            onClick={() => setParam('section', key === 'cards' ? '' : key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div id="tw-section" role="tabpanel" aria-labelledby={`tw-tab-${section}`} className="stack" style={{ gap: 12 }}>
        {section === 'cards' && (
          <>
            <div className="row-between wrap" style={{ gap: 8 }}>
              <div className="seg" role="group" aria-label="Whose cards">
                <button type="button" className={relation === 'OWNER' ? 'is-on' : ''} aria-pressed={relation === 'OWNER'} onClick={() => setParam('show', '')}>
                  Owns <span className="tnum">· {relationWords(sides.OWNER)}</span>
                </button>
                <button type="button" className={relation === 'SUPPORTING' ? 'is-on' : ''} aria-pressed={relation === 'SUPPORTING'} onClick={() => setParam('show', 'supports')}>
                  Supports <span className="tnum">· {relationWords(sides.SUPPORTING)}</span>
                </button>
              </div>
              <span className="small muted">Open cards and cards done in the last 14 days{partial ? ', of the ones you can open' : ''}</span>
            </div>
            {shown.length === 0 ? (
              <EmptyState title={relation === 'OWNER' ? 'No cards they own that you can open' : 'No cards they support that you can open'} />
            ) : (
              <StatusBoard tasks={shown} statuses={statuses} onOpen={setOpenTask} onMove={move} label={`${possessive(person.full_name)} cards by status`} />
            )}
          </>
        )}
        {section === 'projects' && <ProjectsAndGoals data={data} />}
        {section === 'people' && <WorksWith people={data.works_with} />}
        {section === 'manages' && <Manages data={data} />}
      </div>

      <div className="sr-only" role="status" aria-live="polite">{said}</div>

      {openTask && <TaskDialog taskId={openTask} onClose={() => setOpenTask(null)} onSaved={load.reload} />}
      {completing && (
        <CompleteTaskDialog task={completing.task} targetStatusId={completing.statusId} onClose={() => setCompleting(null)} onCompleted={load.reload} />
      )}
      {giving && <TaskDialog defaults={giveDefaults(person)} onClose={() => setGiving(false)} onSaved={load.reload} />}
      {changingManager && (
        <ReportsToDialog
          person={person}
          current={data.reports_to}
          onClose={() => setChangingManager(false)}
          onSaved={() => { setChangingManager(false); load.reload(); }}
        />
      )}
    </div>
  );
}
