import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useLoad } from '../lib/useLoad.js';
import { useTeamWorkAccess } from '../lib/useTeamWorkAccess.js';
import { HEALTH_LABEL, HEALTH_TONE } from '../lib/projects.js';
import { health as goalHealth } from '../lib/okr.js';
import {
  MANAGER_KINDS, MANAGER_KIND_LABEL, attentionList, countLink, decisionsText, peopleSummary, severityLabel, sortAttention,
  summaryText, updateWords, waitingNote,
} from '../lib/teamWork.js';
import { LoadState, OfflineNote } from '../components/LoadState.jsx';
import { Avatar, Badge, EmptyState, Icon, Spinner } from '../components/ui.jsx';
import WorkTabs from '../components/teamwork/WorkTabs.jsx';

const TONE_DOT = { critical: 'is-critical', serious: 'is-serious', warning: 'is-warning', good: 'is-good' };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The coloured dot for a line's severity. Its colour is never the only sign: see SeverityWord. */
function SeverityDot({ tone }) {
  return <span className={`tw-dot ${TONE_DOT[tone] || ''}`} aria-hidden="true" />;
}

/** "Critical:" or "Warning:" written at the start of the line, for everyone. Neutral lines get no word. */
function SeverityWord({ tone }) {
  const word = severityLabel(tone);
  if (!word) return null;
  return <><strong className={tone === 'critical' ? 'critical-text' : undefined}>{word}</strong>{' '}</>;
}

function AttentionItems({ items, label }) {
  const sorted = sortAttention(items);
  if (!sorted.length) return <div className="small muted">Nothing needs a look right now.</div>;
  return (
    <ul className="tw-attention" aria-label={label}>
      {sorted.map((item, i) => (
        <li key={`${item.text}-${i}`} className="tw-attention-item">
          <SeverityDot tone={item.tone} />
          <span className="grow tw-wrap"><SeverityWord tone={item.tone} />{item.text}</span>
        </li>
      ))}
    </ul>
  );
}

function ProjectHealthBadge({ project }) {
  const code = project.health?.code || project.health || project.health_from_tasks?.code || project.numbers?.health_from_tasks?.code;
  if (!code || !HEALTH_LABEL[code]) return null;
  return <Badge tone={HEALTH_TONE[code]}>{HEALTH_LABEL[code]}</Badge>;
}

function Block({ title, children }) {
  return (
    <div className="tw-block">
      <h4 className="tw-block-title">{title}</h4>
      {children}
    </div>
  );
}

/**
 * One person who manages others, through the ties the viewer may see.
 * `linesOpen`: the viewer may see everyone's reporting lines (the answer's `hr`).
 */
function ManagerCard({ manager: m, linesOpen }) {
  const headingId = `tw-manager-${m.id}`;
  const people = peopleSummary(m.people);
  const departments = m.departments || [];
  const projects = m.projects || [];
  const goals = m.goals || [];
  const decisions = m.decisions;
  return (
    <article className="card tw-manager" aria-labelledby={headingId}>
      <div className="tw-person-head">
        <Avatar userId={m.id} name={m.full_name} color={m.avatar_color} size={40} />
        <div className="grow">
          <h3 id={headingId} className="tw-person-name"><Link to={`/my-tasks/team/${m.id}`}>{m.full_name}</Link></h3>
          <div className="small muted tw-wrap">{[m.job_title, m.department_name].filter(Boolean).join(' · ') || 'No department'}</div>
          {m.kinds?.length > 0 && (
            <div className="row wrap" style={{ gap: 4, marginTop: 4 }}>
              {m.kinds.map((k) => <Badge key={k} tone="neutral">{MANAGER_KIND_LABEL[k] || k}</Badge>)}
            </div>
          )}
        </div>
      </div>

      <Block title="Needs attention">
        <AttentionItems items={m.attention} label={`What needs a look for ${m.full_name}`} />
      </Block>

      {people && (
        <Block title="Their people">
          <div className="small">
            <strong className="tnum">{plural(people.count, 'person', 'people')}</strong>
            {' · '}<span className="tnum">{people.open} open</span>
            {' · '}<span className={`tnum${people.overdue ? ' critical-text' : ''}`}>{people.overdue} overdue</span>
            {' · '}<span className="tnum">{people.done30} done in 30 days</span>
          </div>
          <div className="small muted">
            On time: {people.onTime == null ? 'no finished cards with a deadline' : `${people.onTime}%`}
            {' · '}{people.overloaded} overloaded · {people.stalled} stalled · {people.idle} idle
          </div>
        </Block>
      )}

      {departments.length > 0 && (
        <Block title="Their departments">
          <ul className="tw-rows">
            {departments.map((d) => (
              <li key={d.id} className="tw-row small">
                <span className="grow tw-wrap">{d.name}</span>
                <span className="tnum muted tw-wrap">
                  {d.people != null && `${plural(Number(d.people) || 0, 'person', 'people')} · `}
                  {Number(d.open) || 0} open · <span className={d.overdue ? 'critical-text' : ''}>{Number(d.overdue) || 0} overdue</span> · {Number(d.unowned ?? d.no_owner) || 0} with no owner
                </span>
              </li>
            ))}
          </ul>
        </Block>
      )}

      {decisions && (
        <Block title="Waiting for their answer">
          <div className="small">{decisionsText(decisions)}</div>
          <div className="small muted">{waitingNote({ hr: linesOpen, isSelf: Boolean(m.is_self) })}</div>
        </Block>
      )}

      {projects.length > 0 && (
        <Block title="Their projects">
          {summaryText(m.projects_summary, 'projects') && <div className="small muted">{summaryText(m.projects_summary, 'projects')}</div>}
          <ul className="tw-rows">
            {projects.map((p) => {
              const update = updateWords(p);
              const overdue = Number(p.overdue ?? p.numbers?.overdue) || 0;
              const unassigned = Number(p.unassigned ?? p.numbers?.unassigned) || 0;
              return (
                <li key={p.id} className="tw-row small">
                  <span className="grow tw-wrap"><Link to={`/projects/${p.id}`}>{p.name}</Link></span>
                  <span className="row wrap" style={{ gap: 6 }}>
                    <ProjectHealthBadge project={p} />
                    {overdue > 0 && <span className="critical-text tnum">{overdue} overdue</span>}
                    {unassigned > 0 && <span className="tnum">{unassigned} with no owner</span>}
                    <span className={update.due ? 'critical-text' : 'muted'}>{update.text}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </Block>
      )}

      {goals.length > 0 && (
        <Block title="Their goals">
          {summaryText(m.goals_summary, 'goals') && <div className="small muted">{summaryText(m.goals_summary, 'goals')}</div>}
          <ul className="tw-rows">
            {goals.map((g) => {
              const meta = g.health ? goalHealth(g.health) : null;
              const pct = g.progress_percent ?? g.progress;
              const stale = Number(g.stale_key_results ?? g.stale) || 0;
              return (
                <li key={g.id} className="tw-row small">
                  <span className="grow tw-wrap"><Link to={`/goals/${g.objective_id ?? g.id}`}>{g.title}</Link></span>
                  <span className="row wrap" style={{ gap: 6 }}>
                    {meta && <Badge tone={meta.tone}>{meta.label}</Badge>}
                    {pct != null && <span className="muted tnum">{Math.round(Number(pct))}%</span>}
                    {stale > 0 && <span className="critical-text">{plural(stale, 'key result')} not checked in</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </Block>
      )}

      {m.own && (
        <Block title="Their own cards">
          <div className="small row wrap" style={{ gap: 10 }}>
            <Link className="tnum" to={countLink('open', m.id)}>{Number(m.own.open) || 0} open</Link>
            <Link className={`tnum${m.own.overdue ? ' critical-text' : ''}`} to={countLink('overdue', m.id)}>{Number(m.own.overdue) || 0} overdue</Link>
          </div>
        </Block>
      )}

      <div className="tw-actions">
        {/* the name starts with the words on the button, so voice control finds it by what it shows */}
        <Link className="btn btn-sm" to={`/my-tasks/team/${m.id}`} aria-label={`Open their page: ${m.full_name}`}>Open their page</Link>
      </div>
    </article>
  );
}

const EMPTY = {
  people: 'Nobody has people reporting to them yet.',
  departments: 'Nobody manages a department yet.',
  projects: 'Nobody leads an open project you can see.',
  goals: 'Nobody owns an open goal yet.',
};

/**
 * My tasks → Managers (report.view): one card per person who manages
 * anyone, through the ties the viewer may see, with what needs their look
 * first.
 */
export default function ManagersWork() {
  const accessState = useTeamWorkAccess();
  const { status: accessStatus, access } = accessState;
  const [params, setParams] = useSearchParams();
  const [allAttention, setAllAttention] = useState(false);
  const allowed = accessStatus === 'ready' && Boolean(access?.managers);

  // People only where reporting lines may be seen (and the default there); otherwise departments
  const offered = MANAGER_KINDS.filter(([key]) => (key !== 'people' || access?.hr)
    && (key !== 'projects' || access?.modules?.projects)
    && (key !== 'goals' || access?.modules?.okr));
  const fallback = access?.hr ? 'people' : 'departments';
  const asked = params.get('kind');
  const kind = offered.some(([key]) => key === asked) ? asked : fallback;

  const load = useLoad(() => api.teamWorkManagers({ kind }), [kind, allowed], { enabled: allowed });
  useEffect(() => { setAllAttention(false); }, [kind]);

  if (accessStatus === 'loading') return <><WorkTabs /><Spinner label="Checking what you can see" /></>;
  // the check itself failed (no connection, a server fault): say so and offer "Try again", not "not open to you"
  if (accessStatus === 'error') {
    return (
      <div className="stack">
        <WorkTabs />
        <h1>Managers</h1>
        <LoadState load={accessState} what="what you can open" />
      </div>
    );
  }
  if (!allowed) {
    return (
      <div className="stack">
        <WorkTabs />
        <h1>Managers</h1>
        <EmptyState title="Managers is not open to you" action={<Link className="btn btn-sm" to="/my-tasks">Back to My tasks</Link>}>
          It shows how the people who manage others are managing, for people who can read monthly reviews.
        </EmptyState>
      </div>
    );
  }

  const data = load.status === 'ready' ? load.data : null;
  const kindOptions = data?.kinds?.length
    ? offered.filter(([key]) => data.kinds.includes(key) || key === kind)
    : offered;
  const managers = data?.managers || [];
  const attention = attentionList(managers);
  const shownAttention = allAttention ? attention : attention.slice(0, 8);

  return (
    <div className="stack tw-page" style={{ gap: 14 }}>
      <WorkTabs />
      <div>
        <h1>Managers</h1>
        <div className="small muted">How the people who manage a person, a department, a project or a goal are managing.</div>
      </div>

      <div className="tw-filters">
        <label className="tw-filter">
          <span className="tw-filter-label">Managing:</span>
          <select
            className="select"
            value={kind}
            onChange={(e) => {
              const next = new URLSearchParams(params);
              if (e.target.value === fallback) next.delete('kind');
              else next.set('kind', e.target.value);
              setParams(next, { replace: true });
            }}
          >
            {kindOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        {data && <span className="small muted tnum" aria-live="polite">{plural(managers.length, 'manager')}</span>}
      </div>

      <LoadState load={load} label="Loading managers" what="managers" />
      <OfflineNote load={load} />

      {data && managers.length === 0 && (
        <EmptyState title={EMPTY[kind] || 'Nobody to show yet.'}>
          {kind === 'people' && access.can_set_manager ? 'Set Reports to on a person’s page.' : null}
        </EmptyState>
      )}

      {data && attention.length > 0 && (
        <section className="card card-pad stack-sm" aria-labelledby="tw-attention-title">
          <h2 id="tw-attention-title" className="tw-section-title">Needs attention, worst first</h2>
          <ul className="tw-attention">
            {shownAttention.map((item, i) => (
              <li key={`${item.manager_id}-${i}`} className="tw-attention-item">
                <SeverityDot tone={item.tone} />
                <span className="grow tw-wrap">
                  <SeverityWord tone={item.tone} />
                  <Link to={`/my-tasks/team/${item.manager_id}`}>{item.manager_name}</Link>: {item.text}
                </span>
              </li>
            ))}
          </ul>
          {attention.length > 8 && (
            <div>
              <button type="button" className="btn btn-sm btn-ghost" aria-expanded={allAttention} onClick={() => setAllAttention((v) => !v)}>
                {allAttention ? 'Show fewer' : `Show all ${attention.length}`}
              </button>
            </div>
          )}
        </section>
      )}

      {managers.length > 0 && (
        <div>
          {/* each card's name is an h3, so the grid sits under its own h2, with or without "Needs attention" above */}
          <h2 id="tw-managers-list" className="sr-only">The managers</h2>
          <ul className="tw-manager-grid" aria-labelledby="tw-managers-list">
            {managers.map((m) => <li key={m.id}><ManagerCard manager={m} linesOpen={Boolean(data.hr ?? access?.hr)} /></li>)}
          </ul>
        </div>
      )}

      {data?.hr === false && kind !== 'people' && (
        <div className="small muted"><Icon name="alert" size={12} /> Reporting lines are shown only to people who look after attendance or pay.</div>
      )}
    </div>
  );
}
