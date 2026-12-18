import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useLoad } from '../../lib/useLoad.js';
import { allClear, checkupLines } from '../../lib/libraryWork.js';
import { Badge, EmptyState, Icon, Spinner } from '../../components/ui.jsx';
import { usePanelLink } from '../../components/library/DocRow.jsx';
import { useLibraryActions } from '../../components/library/LibraryActions.jsx';

const TONE = { critical: 'critical', warning: 'warning' };

/**
 * Check-ups (/library/checkups): what Needs a look holds, and the dates in
 * the next 30 days, across every space you manage, the most pressing first.
 * Anyone else sees that there is nothing for them here. Each space's own
 * Needs a look page is where things are dealt with.
 */
export default function Checkups() {
  const lib = useLibraryActions();
  const panel = usePanelLink();
  const load = useLoad((signal) => api.library.checkups({ signal }), [lib.changes]);
  const data = load.data;
  const spaces = data?.spaces || [];
  const reasons = data?.reasons || [];

  return (
    <div className="lib-page lib-checkups">
      <nav className="lib-crumbs small" aria-label="Breadcrumb">
        <Link to="/library" className="crumb-link">Library</Link>
        <span aria-hidden="true"> › </span>
        <span aria-current="page">Check-ups</span>
      </nav>
      <div>
        <h1 className="lib-space-title"><Icon name="check" size={20} /> Check-ups</h1>
        <p className="small muted" style={{ margin: 0 }}>Across the spaces you manage: reports, alerts and worked-out reasons to look, and the dates coming up.</p>
      </div>

      {load.status === 'loading' && <Spinner label="Loading the check-ups" />}
      {load.status === 'error' && (
        <EmptyState title="Could not load the check-ups" action={<button type="button" className="btn btn-sm" onClick={load.retry}>Try again</button>}>
          {load.error?.message}
        </EmptyState>
      )}
      {load.status === 'ready' && !spaces.length && (
        <EmptyState title="No spaces to check">Check-ups are for the people who manage a space.</EmptyState>
      )}
      {load.status === 'ready' && spaces.length > 0 && allClear(data.totals) && (
        <p className="lib-callout"><Icon name="check" size={14} /> <span>All clear: nothing needs a look and no date comes up in the next 30 days.</span></p>
      )}

      {spaces.length > 0 && (
        <ul className="lib-checkup-grid" aria-label="Spaces you manage">
          {spaces.map((s) => {
            const lines = checkupLines(s);
            return (
              <li key={s.space.id} className="lib-checkup">
                <div className="lib-checkup-head">
                  <Link to={`/library/s/${s.space.id}`} className="lib-checkup-name">{s.space.name}</Link>
                  {s.needs_look > 0 ? <Badge tone="warning">{s.needs_look} to look at</Badge> : <Badge>Nothing to look at</Badge>}
                </div>
                {lines.length ? (
                  <ul className="lib-checkup-lines small">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
                ) : (
                  <p className="small muted" style={{ margin: 0 }}>Nothing to do here.</p>
                )}
                <div className="row wrap" style={{ gap: 6 }}>
                  {s.needs_look > 0 && <Link to={`/library/s/${s.space.id}/needs-look`} className="btn btn-sm">Needs a look</Link>}
                  {s.dates_soon > 0 && <Link to={`/library/dates?space_id=${s.space.id}`} className="btn btn-sm btn-ghost">Its dates</Link>}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {reasons.length > 0 && (
        <section className="lib-section" aria-labelledby="lib-checkup-reasons">
          <h2 id="lib-checkup-reasons" className="lib-part-head">Worked out from the documents</h2>
          <ul className="lib-checkup-reasons">
            {reasons.map((r, i) => (
              <li key={`${r.code}-${r.item?.id ?? i}-${r.space.id}`} className="lib-checkup-reason">
                <Badge tone={TONE[r.tone] || 'neutral'}>{r.space.name}</Badge>
                <span className="grow small">
                  {r.item ? <Link {...panel(r.item.id)} className="lib-row-title">{r.item.title}</Link> : null}
                  {r.item ? ': ' : ''}{r.text}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
