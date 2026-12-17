import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useRefData } from '../state/AppState.jsx';
import { useLoad } from '../lib/useLoad.js';
import { useIsNarrow } from '../lib/useMedia.js';
import { useTeamWorkAccess } from '../lib/useTeamWorkAccess.js';
import { setDeadlineCalendar } from '../lib/format.js';
import {
  SCOPE_LABEL, SCOPE_STORAGE_KEY, SORTS, SORT_KEYS, chooseScope, openCardsLink, refusedNote, scopeOptions, sortPeople,
} from '../lib/teamWork.js';
import { LoadState, OfflineNote } from '../components/LoadState.jsx';
import { EmptyState, Icon, Spinner } from '../components/ui.jsx';
import TaskDialog from '../components/TaskDialog.jsx';
import WorkTabs from '../components/teamwork/WorkTabs.jsx';
import PersonCard from '../components/teamwork/PersonCard.jsx';
import PeopleBoard from '../components/teamwork/PeopleBoard.jsx';
import { useGiveDefaults } from '../components/teamwork/useGiveDefaults.js';

const OPEN_GOAL_STATUSES = ['DRAFT', 'ACTIVE', 'ON_HOLD'];

const remembered = () => {
  try { return localStorage.getItem(SCOPE_STORAGE_KEY) || null; } catch { return null; }
};
const remember = (scope) => {
  try {
    if (scope) localStorage.setItem(SCOPE_STORAGE_KEY, scope);
    else localStorage.removeItem(SCOPE_STORAGE_KEY);
  } catch { /* a private window keeps nothing */ }
};

/** What someone sees when Team tasks is not theirs to use. */
export function NoTeamAccess() {
  return (
    <EmptyState
      title="Team tasks is not open to you"
      action={<Link className="btn btn-sm" to="/board">Open the Board</Link>}
    >
      It shows the work of the people you look after. You can still see every card you can open on the Board, and your own work on Mine.
    </EmptyState>
  );
}

/**
 * My tasks → Team tasks: the work of the viewer's people, as a grid of person
 * cards or (on wide screens) a board with a column per person. "Whose work"
 * always means the opener's own people, so a shared link keeps its filters but
 * shows the opener's people.
 */
export default function TeamWork() {
  const { departments } = useRefData();
  const accessLoad = useTeamWorkAccess();
  const { status: accessStatus, access } = accessLoad;
  const narrow = useIsNarrow();
  const [params, setParams] = useSearchParams();
  const [showMore, setShowMore] = useState(false);
  const [refusedByServer, setRefusedByServer] = useState(null);
  const [giving, setGiving] = useState(null);

  const usable = accessStatus === 'ready' && Boolean(access?.can_use);
  const fromUrl = params.get('scope');
  const requested = fromUrl || remembered();
  let { scope, refused } = chooseScope(requested, access);
  if (refusedByServer && scope === refusedByServer) {
    scope = chooseScope(access?.default_scope, access).scope;
    refused = refusedByServer;
  }
  // a remembered choice that is no longer allowed falls back quietly; one in the link is explained
  const note = refused && (fromUrl === refused || refusedByServer === refused) ? refusedNote(refused, scope) : null;

  const filters = {
    department_id: params.get('department_id') || '',
    project_id: access?.modules?.projects ? params.get('project_id') || '' : '',
    objective_id: access?.modules?.okr ? params.get('objective_id') || '' : '',
    search: params.get('search') || '',
  };
  const sort = SORT_KEYS.includes(params.get('sort')) ? params.get('sort') : 'overdue';
  // what is typed stays in the box (and keeps the focus) until Enter or leaving it puts it in the link
  const [searchText, setSearchText] = useState(filters.search);
  useEffect(() => { setSearchText(filters.search); }, [filters.search]);
  const view = !narrow && params.get('view') === 'board' ? 'board' : 'people';
  const query = useMemo(() => ({ scope, ...filters, sort }), [scope, filters.department_id, filters.project_id, filters.objective_id, filters.search, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const queryKey = JSON.stringify(query);

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const commitSearch = () => {
    const value = searchText.trim();
    if (value !== filters.search) setParam('search', value);
  };
  const pickScope = (value) => {
    remember(value);
    setRefusedByServer(null);
    setParam('scope', value);
  };

  const peopleOn = usable && view === 'people' && Boolean(scope);
  const people = useLoad((signal) => api.teamWorkPeople(query, { signal }), [queryKey, peopleOn], { enabled: peopleOn });

  useEffect(() => {
    if (people.status === 'ready') setDeadlineCalendar(people.data?.calendar);
  }, [people.status, people.data]);

  // the server refused the option: fall back to the viewer's default, and say so
  useEffect(() => {
    if (people.status !== 'error' || people.error?.status !== 403) return;
    if (!scope || scope === access?.default_scope) return;
    setRefusedByServer(scope);
    if (remembered() === scope) remember(null);
  }, [people.status, people.error]); // eslint-disable-line react-hooks/exhaustive-deps

  // the pickers: open projects and goals the viewer can see, only while each module is on
  const [projectOptions, setProjectOptions] = useState([]);
  const [goalOptions, setGoalOptions] = useState([]);
  useEffect(() => {
    if (!usable || !access.modules?.projects) { setProjectOptions([]); return; }
    api.get('/projects/options').then((r) => setProjectOptions(r.projects || [])).catch(() => setProjectOptions([]));
  }, [usable, access?.modules?.projects]);
  useEffect(() => {
    if (!usable || !access.modules?.okr) { setGoalOptions([]); return; }
    api.objectives({ limit: 200 })
      .then((r) => setGoalOptions((r.objectives || []).filter((o) => OPEN_GOAL_STATUSES.includes(o.status))))
      .catch(() => setGoalOptions([]));
  }, [usable, access?.modules?.okr]);

  const giveDefaults = useGiveDefaults({ projectId: filters.project_id, objectiveId: filters.objective_id, okrOn: Boolean(access?.modules?.okr) });

  if (accessStatus === 'loading') return <><WorkTabs /><Spinner label="Checking what you can see" /></>;
  // no connection or a server fault is not "no access": say so, with Try again
  if (accessStatus === 'error') return <div className="stack"><WorkTabs /><h1>Team tasks</h1><LoadState load={accessLoad} what="Team tasks" /></div>;
  if (!usable) return <div className="stack"><WorkTabs /><h1>Team tasks</h1><NoTeamAccess /></div>;

  const projectName = filters.project_id
    ? projectOptions.find((p) => String(p.id) === filters.project_id)?.name || 'this project'
    : null;
  const goalName = filters.objective_id
    ? goalOptions.find((o) => String(o.id) === filters.objective_id)?.title || 'this goal'
    : null;
  const moreCount = [filters.department_id, filters.project_id, filters.objective_id].filter(Boolean).length;
  const canGive = Boolean(access.can_create && access.can_assign);
  const options = scopeOptions(access);
  const data = people.status === 'ready' ? people.data : null;
  const list = data ? sortPeople(data.people || [], sort) : [];
  const anyFilter = moreCount > 0 || Boolean(filters.search);

  const moreFilters = (
    <>
      <label className="tw-filter">
        <span className="tw-filter-label">Department</span>
        <select className="select" value={filters.department_id} onChange={(e) => setParam('department_id', e.target.value)}>
          <option value="">All departments</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>
      {access.modules?.projects && (
        <label className="tw-filter">
          <span className="tw-filter-label">Project</span>
          <select className="select" value={filters.project_id} onChange={(e) => setParam('project_id', e.target.value)}>
            <option value="">Any project</option>
            {filters.project_id && !projectOptions.some((p) => String(p.id) === filters.project_id) && <option value={filters.project_id}>This project</option>}
            {projectOptions.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      {access.modules?.okr && (
        <label className="tw-filter">
          <span className="tw-filter-label">Goal</span>
          <select className="select" value={filters.objective_id} onChange={(e) => setParam('objective_id', e.target.value)}>
            <option value="">Any goal</option>
            {filters.objective_id && !goalOptions.some((o) => String(o.id) === filters.objective_id) && <option value={filters.objective_id}>This goal</option>}
            {goalOptions.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
          </select>
        </label>
      )}
    </>
  );

  return (
    <div className="stack tw-page" style={{ gap: 14 }}>
      <WorkTabs />
      <div>
        <h1>Team tasks</h1>
        <div className="small muted" aria-live="polite">
          {data ? `${data.total ?? list.length} ${(data.total ?? list.length) === 1 ? 'person' : 'people'} · ${SCOPE_LABEL[scope] || ''}` : SCOPE_LABEL[scope] || ''}
          {projectName && ` · cards in ${projectName}`}
        </div>
      </div>

      {note && <div className="callout is-quiet small" role="status"><Icon name="alert" /> <span>{note}</span></div>}

      <div className="tw-filters" role="group" aria-label="Choose whose work to show">
        <label className="tw-filter">
          <span className="tw-filter-label">Whose work</span>
          <select className="select" value={scope || ''} onChange={(e) => pickScope(e.target.value)}>
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label className="tw-filter tw-filter-search">
          <span className="tw-filter-label">Search</span>
          <input
            type="search"
            className="input"
            placeholder="Search people…"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') commitSearch(); }}
            onBlur={commitSearch}
          />
        </label>
        <label className="tw-filter">
          <span className="tw-filter-label">Sort</span>
          <select className="select" value={sort} onChange={(e) => setParam('sort', e.target.value === 'overdue' ? '' : e.target.value)}>
            {SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {!narrow && (
          <div className="tw-filter">
            <span className="tw-filter-label" id="tw-view-label">Show as</span>
            <div className="seg" role="group" aria-labelledby="tw-view-label">
              <button type="button" className={view === 'people' ? 'is-on' : ''} aria-pressed={view === 'people'} onClick={() => setParam('view', '')}>People</button>
              <button type="button" className={view === 'board' ? 'is-on' : ''} aria-pressed={view === 'board'} onClick={() => setParam('view', 'board')}>Board</button>
            </div>
          </div>
        )}
        {narrow ? (
          <button type="button" className="btn btn-sm tw-more-btn" aria-expanded={showMore} aria-controls="tw-more-filters" onClick={() => setShowMore((v) => !v)}>
            <Icon name="filter" size={13} /> {showMore ? 'Fewer filters' : `More filters${moreCount ? ` (${moreCount})` : ''}`}
          </button>
        ) : moreFilters}
        {anyFilter && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              const next = new URLSearchParams(params);
              ['department_id', 'project_id', 'objective_id', 'search'].forEach((k) => next.delete(k));
              setParams(next, { replace: true });
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      {narrow && showMore && <div className="tw-filters" id="tw-more-filters">{moreFilters}</div>}

      {goalName && (
        <div className="small muted">People on {goalName}. Their counts cover all their cards, not only this goal’s.</div>
      )}

      {view === 'board' ? (
        <PeopleBoard query={query} access={access} giveDefaults={giveDefaults} />
      ) : (
        <>
          <LoadState load={people} label="Loading the team" what="the team" />
          <OfflineNote load={people} />
          {data && (
            <>
              {data.partial && <div className="small muted">Counts are of the cards you can open.</div>}
              {scope === 'everyone' && data.inactive_open > 0 && (
                <div className="callout is-quiet small">
                  <Icon name="alert" />
                  <span>
                    {data.inactive_open} open card{data.inactive_open === 1 ? '' : 's'} you can open {data.inactive_open === 1 ? 'has an owner' : 'have owners'} who {data.inactive_open === 1 ? 'is' : 'are'} switched off.{' '}
                    <Link to={openCardsLink('inactive', { projectId: filters.project_id })}>{data.inactive_open === 1 ? 'See it on the Board' : 'See them on the Board'}</Link>
                  </span>
                </div>
              )}
              {list.length === 0 ? (
                <EmptyState title={anyFilter ? 'Nobody matches these filters' : 'Nobody to show here yet'}>
                  {anyFilter ? 'Try another department, project or goal, or clear the search.' : 'People appear here once they are in one of your options.'}
                </EmptyState>
              ) : (
                <ul className="tw-people-grid" aria-label="People">
                  {list.map((person) => (
                    <li key={person.id}>
                      <PersonCard
                        person={person}
                        partial={Boolean(data.partial)}
                        projectId={filters.project_id}
                        objectiveId={filters.objective_id}
                        canGive={canGive}
                        onGive={setGiving}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}

      {giving && (
        <TaskDialog defaults={giveDefaults(giving)} onClose={() => setGiving(null)} onSaved={people.reload} />
      )}
    </div>
  );
}
