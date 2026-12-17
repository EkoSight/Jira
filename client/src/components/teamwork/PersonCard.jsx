import { Link } from 'react-router-dom';
import { Avatar, Badge, Icon } from '../ui.jsx';
import { LoadMeter } from '../charts.jsx';
import { AwayBadge } from '../Availability.jsx';
import { WORKLOAD_STATUS } from '../../lib/format.js';
import {
  countLink, countLinks, countOf, figureLines, loadWords, partialNote, personLink, publicOpenOf, viaText,
} from '../../lib/teamWork.js';

/** A person's load: the meter and its status only, never its task figures. */
export function LoadLine({ load, partial }) {
  if (!load) return null;
  const state = WORKLOAD_STATUS[load.status] || WORKLOAD_STATUS.unknown;
  const words = loadWords(load);
  return (
    <div className="tw-load">
      <LoadMeter percent={load.load_percent} status={load.status} />
      <div className="row wrap" style={{ gap: 6 }}>
        <Badge tone={state.tone} title={state.note}>{state.label}</Badge>
        {load.away_today && typeof load.away_today === 'object' && <AwayBadge entry={load.away_today} compact />}
        {words && <span className="small muted">{words}</span>}
        {partial && <span className="small muted">Load counts all their cards</span>}
      </div>
    </div>
  );
}

/**
 * The four counts, each a link to the Board filter that gives the same number.
 * Each link's name starts with what it shows ("8 Open"), so voice control can
 * reach it by the words on screen.
 */
export function CountTiles({ counts, personId, projectId, label }) {
  return (
    <ul className="tw-counts" aria-label={label}>
      {countLinks(counts, personId, { projectId }).map((c) => (
        <li key={c.key}>
          <Link
            className={`tw-count${c.key === 'overdue' && c.value ? ' is-critical' : ''}${c.key === 'blocked' && c.value ? ' is-warning' : ''}`}
            to={c.href}
            aria-label={`${c.value} ${c.label}, show them on the Board`}
          >
            <span className="tw-count-value tnum">{c.value}</span>{' '}
            <span className="tw-count-label">{c.label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Done and on time in the last 30 days, with an arrow against the 30 days before. */
export function FigureLines({ figures }) {
  const lines = figureLines(figures);
  if (!lines.length) return null;
  return (
    <ul className="tw-figures">
      {lines.map((line) => (
        <li key={line.key} aria-label={line.aria}>
          <span className="tw-figure-value tnum" aria-hidden="true">{line.value}</span>
          <span className="tw-figure-label" aria-hidden="true">{line.label}</span>
          <span className={`tw-trend tw-trend-${line.trend || 'none'}`} aria-hidden="true">
            {line.arrow && <span className="tw-arrow">{line.arrow}</span>} {line.change}
          </span>
          {line.detail && <span className="small muted" aria-hidden="true">{line.detail}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Up to three project and goal chips, with "+N more" pointing at the person's page. */
function Chips({ person, href }) {
  const projects = person.projects || [];
  const goals = person.goals || [];
  const more = Math.max(0, (person.projects_total ?? projects.length) - projects.length)
    + Math.max(0, (person.goals_total ?? goals.length) - goals.length);
  if (!projects.length && !goals.length) return null;
  return (
    <ul className="tw-chips" aria-label="Projects and goals">
      {projects.map((p) => (
        <li key={`p${p.id}`}>
          <Link className="tw-chip" to={`/projects/${p.id}`} title={p.is_lead ? `Leads ${p.name}` : `In ${p.name}`}>
            <span className="badge-dot" style={{ background: p.color || 'var(--brand)' }} aria-hidden="true" />
            <span className="truncate">{p.name}</span>
            {p.is_lead && <span className="tw-chip-note">Lead</span>}
          </Link>
        </li>
      ))}
      {goals.map((g) => {
        const objectiveId = g.objective_id ?? (g.kind === 'objective' ? g.id : null);
        const inner = (
          <>
            <Icon name="target" size={11} />
            <span className="truncate">{g.title}</span>
          </>
        );
        return (
          <li key={`g${g.kind}${g.id}`}>
            {objectiveId
              ? <Link className="tw-chip" to={`/goals/${objectiveId}`} title={g.title}>{inner}</Link>
              : <span className="tw-chip" title={g.title}>{inner}</span>}
          </li>
        );
      })}
      {more > 0 && (
        <li><Link className="tw-chip is-more" to={href} aria-label={`${more} more projects and goals`}>+{more} more</Link></li>
      )}
    </ul>
  );
}

/** The people they share cards with (the person's page also counts shared projects and goals). */
function WorksWith({ people }) {
  if (!people?.length) return null;
  return (
    <div className="row" style={{ gap: 6 }}>
      <span className="small muted">Shares cards with</span>
      <ul className="tw-faces">
        {people.slice(0, 3).map((p) => (
          <li key={p.id} title={`${p.full_name}: ${p.shared} shared`}>
            <Avatar userId={p.id} name={p.full_name} color={p.avatar_color} size={24} />
            <span className="sr-only">{p.full_name}, {p.shared} shared</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One person on Team tasks: who they are, why they are here, their load and
 * counts (each a Board link with the same number), done and on time when the
 * viewer may see figures, their projects and goals, who they work with.
 */
export default function PersonCard({ person, partial, projectId, objectiveId, canGive, onGive }) {
  const headingId = `tw-person-${person.id}`;
  const page = personLink(person.id, { projectId, objectiveId });
  const via = viaText(person.via);
  const supporting = countOf(person.counts, 'supporting');
  return (
    <article className="card tw-person" aria-labelledby={headingId}>
      <div className="tw-person-head">
        <Avatar userId={person.id} name={person.full_name} color={person.avatar_color} size={40} />
        <div className="grow">
          {/* the page's h1 is "Team tasks", so each person is an h2 (.tw-person-name keeps the size) */}
          <h2 id={headingId} className="tw-person-name">
            <Link to={page}>{person.full_name}</Link>
          </h2>
          <div className="small muted tw-wrap">
            {[person.job_title, person.department_name].filter(Boolean).join(' · ') || 'No department'}
          </div>
          {via && <div className="small tw-via">{via}</div>}
        </div>
      </div>

      <LoadLine load={person.load} partial={partial} />

      <CountTiles counts={person.counts} personId={person.id} projectId={projectId} label={`${person.full_name}'s open cards`} />
      {partial && (
        <div className="small muted">
          {/* with a project filter the counts cover that project only, while the public total covers all their cards */}
          {projectId ? 'Counts cover the cards you can open in this project.' : partialNote(countOf(person.counts, 'open'), publicOpenOf(person))}
        </div>
      )}
      <div className="small">
        <Link to={countLink('supporting', person.id, { projectId })}>
          Supports {supporting} card{supporting === 1 ? '' : 's'}
        </Link>
      </div>

      <FigureLines figures={person.figures} />
      <Chips person={person} href={personLink(person.id, { projectId, objectiveId, section: 'projects' })} />
      <WorksWith people={person.works_with} />

      <div className="row wrap tw-actions">
        <Link className="btn btn-sm" to={page} aria-label={`Open ${person.full_name}'s page`}>Open</Link>
        {canGive && (
          <button type="button" className="btn btn-sm btn-primary" onClick={() => onGive(person)} aria-label={`Give a task to ${person.full_name}`}>
            <Icon name="plus" size={13} /> Give a task
          </button>
        )}
      </div>
    </article>
  );
}
