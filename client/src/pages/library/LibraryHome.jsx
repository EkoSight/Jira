import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { formatDate } from '../../lib/format.js';
import { useLoad } from '../../lib/useLoad.js';
import { audienceWords, roleWords } from '../../lib/library.js';
import { PHONE_TAB_OF, newsLine } from '../../lib/libraryDates.js';
import { whenWords } from '../../lib/libraryWork.js';
import { typingIn } from '../../lib/todos.js';
import { useLibraryAccess } from '../../lib/useLibraryAccess.js';
import { Badge, EmptyState, Icon, Spinner } from '../../components/ui.jsx';
import DocRow from '../../components/library/DocRow.jsx';
import { useLibraryActions } from '../../components/library/LibraryActions.jsx';
import SearchPanel from '../../components/library/SearchPanel.jsx';
import { rememberSpaces } from '../../components/library/spaceCache.js';
import usePasteLinks from '../../components/library/usePasteLinks.js';

const TABS = [['starred', 'Starred'], ['recent', 'Recent'], ['spaces', 'Spaces']];

/** A space as a card: icon, colour and name; who can see it; how many documents you can see; when it changed; your part. */
export function SpaceCard({ space }) {
  const role = roleWords(space.my_role);
  const count = Number(space.item_count) || 0;
  return (
    <Link to={`/library/s/${space.id}`} className={`lib-space-card lib-color-${space.color || 'slate'}`}>
      <span className="lib-space-icon" aria-hidden="true"><Icon name={space.icon || 'folder'} size={18} /></span>
      <span className="lib-space-body">
        <span className="lib-space-name">{space.name}{space.archived && <Badge>Archived</Badge>}</span>
        {space.description && <span className="lib-space-desc small muted">{space.description}</span>}
        <span className="lib-space-meta small">
          <span className="lib-space-aud">
            <Icon name={space.audience === 'EVERYONE' ? 'globe' : 'lock'} size={12} />
            {audienceWords({ audience: space.audience, count: Number.isInteger(space.people_count) ? space.people_count : null })}
          </span>
          <span>{count === 1 ? '1 document' : `${count} documents`}</span>
          {space.updated_at && <span className="muted">Changed {formatDate(space.updated_at)}</span>}
        </span>
        {role && <span className="lib-space-role small">{role}</span>}
      </span>
    </Link>
  );
}

function DocList({ items, empty, label, onStarChange, dateAlways = false, extra = null }) {
  if (!items.length) return <p className="small muted lib-list-empty">{empty}</p>;
  return (
    <ul className="lib-rows" aria-label={label}>
      {items.map((item) => (
        <DocRow key={item.id} item={item} showPlace compact onStarChange={onStarChange} dateAlways={dateAlways} extra={extra ? extra(item) : null} />
      ))}
    </ul>
  );
}

/**
 * (1b) Coming up: end, notice, review and fee dates in the next 60 days, for
 * documents you own or in spaces you manage (the server picks them). Shown
 * only when there is something. `where` keeps the ids apart for its two
 * places (above the phone's switch, and in the plan's place on a computer).
 */
function ComingUp({ items, where, onStarChange }) {
  if (!items.length) return null;
  return (
    <section className={`lib-home-coming lib-coming-${where}`} aria-labelledby={`lib-head-coming-${where}`}>
      <h2 id={`lib-head-coming-${where}`} className="lib-part-head"><Icon name="calendar" size={15} /> Coming up</h2>
      <p className="small muted lib-part-note">The next 60 days, for documents you own or spaces you manage.</p>
      {/* how many days away, in words, under each ("in 10 days", "today") */}
      <DocList items={items} label="Coming up" onStarChange={onStarChange} dateAlways extra={(item) => whenWords(item.coming?.in_days) || null} />
    </section>
  );
}

/**
 * Library home: the search box first, large and focused; below it, when not
 * searching, your Starred, your Recent, and the spaces you can see.
 */
export default function LibraryHome() {
  const access = useLibraryAccess();
  const lib = useLibraryActions();
  const search = useRef(null);
  const [searching, setSearching] = useState(false);
  const [tab, setTab] = useState(() => {
    try { return sessionStorage.getItem('taskflow.library.tab') || 'starred'; } catch { return 'starred'; }
  });
  const home = useLoad((signal) => api.library.home({ signal }), []);
  const data = home.data;
  const spaces = data?.spaces || [];
  const starred = data?.starred || [];
  const recent = data?.recent || [];
  const featured = data?.featured || [];
  const newInSpaces = data?.new_in_spaces || [];
  const comingUp = data?.coming_up || [];
  const canAdd = spaces.some((s) => s.my_role === 'ADD' || s.my_role === 'MANAGE');

  // after a change elsewhere (a star, a new document), load again in place
  const seen = useRef(lib.changes);
  useEffect(() => {
    if (seen.current === lib.changes) return;
    seen.current = lib.changes;
    home.reload();
  }, [lib.changes]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { rememberSpaces(spaces); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { sessionStorage.setItem('taskflow.library.tab', tab); } catch { /* private window */ } }, [tab]);

  // "/" focuses the search box, from anywhere on the page but a box
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target) || document.querySelector('.modal-backdrop')) return;
      e.preventDefault();
      search.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  usePasteLinks({
    enabled: canAdd,
    onOne: (row) => lib.onAdd({ url: row.url, title: row.title }),
    onSeveral: (rows) => lib.onAddSeveral({ rows }),
  });

  const noSpaces = home.status === 'ready' && !spaces.length;
  // (phase 3) Check-ups are for the people who manage a space
  const managesSpace = spaces.some((s) => s.my_role === 'MANAGE' && !s.archived);

  return (
    <div className="lib-page lib-home">
      <div className="lib-home-head">
        <h1 className="lib-sr-only">Library</h1>
        <SearchPanel inputRef={search} autoFocus filters spaces={spaces} owners={data?.owners ?? null} escClears changes={lib.changes} onSearchingChange={setSearching} />
        {canAdd && (
          <button type="button" className="btn btn-primary lib-add-btn" onClick={() => lib.onAdd({})}>
            <Icon name="plus" size={14} /> Add
          </button>
        )}
      </div>

      {!searching && (
        <>
          {home.status === 'loading' && <Spinner label="Loading the library" />}
          {home.status === 'error' && (
            <EmptyState title="Could not load the library" action={<button type="button" className="btn btn-sm" onClick={home.retry}>Try again</button>}>
              {home.error?.message}
            </EmptyState>
          )}

          {noSpaces && access.can_set_up && (
            <EmptyState title="Set up your library" action={<button type="button" className="btn btn-primary btn-sm" onClick={lib.onSetUp}>Set up your library</button>}>
              Pick the spaces to start with: company papers, investors, agreements, marketing and more. Nothing is made until you say so.
            </EmptyState>
          )}
          {noSpaces && !access.can_set_up && access.can_make_space && (
            <EmptyState title="No spaces yet" action={<button type="button" className="btn btn-primary btn-sm" onClick={lib.onNewSpace}>New space</button>}>
              A super admin sets up the first spaces. You can also make one yourself.
            </EmptyState>
          )}
          {noSpaces && !access.can_set_up && !access.can_make_space && (
            <EmptyState title="Nothing here for you yet">Ask a library manager to add you to a space.</EmptyState>
          )}

          {data && spaces.length > 0 && (
            <>
              {/* (phase 3) every date that matters, and the managers' check-ups */}
              <nav className="lib-home-links" aria-label="Library views">
                <Link to="/library/dates" className="btn btn-sm"><Icon name="calendar" size={14} /> Dates</Link>
                {managesSpace && <Link to="/library/checkups" className="btn btn-sm"><Icon name="check" size={14} /> Check-ups</Link>}
              </nav>
              {/* on a phone, Coming up sits above the switch, whichever list is shown */}
              <ComingUp items={comingUp} where="phone" onStarChange={lib.changed} />
              <div className="seg lib-home-switch" role="tablist" aria-label="Show">
                {TABS.map(([key, label]) => (
                  <button key={key} type="button" role="tab" id={`lib-tab-${key}`} aria-selected={tab === key} aria-controls={`lib-panel-${key}`}
                    className={tab === key ? 'is-on' : ''} onClick={() => setTab(key)}>
                    {label}
                  </button>
                ))}
              </div>

              <div className="lib-home-grid">
                <section id="lib-panel-starred" className={`lib-home-part ${tab === 'starred' ? 'is-current' : ''}`} aria-labelledby="lib-head-starred">
                  <h2 id="lib-head-starred" className="lib-part-head"><Icon name="star" size={15} /> Starred</h2>
                  {/* a star given or taken away from a row's ⋯ menu redraws both lists (and anything else open) */}
                  <DocList items={starred} label="Starred" empty="Nothing starred yet. Press the star on a document to keep it here." onStarChange={lib.changed} />
                </section>
                <section id="lib-panel-recent" className={`lib-home-part ${tab === 'recent' ? 'is-current' : ''}`} aria-labelledby="lib-head-recent">
                  <h2 id="lib-head-recent" className="lib-part-head"><Icon name="clock" size={15} /> Recent</h2>
                  <DocList items={recent} label="Recent" empty="Nothing opened or copied in the last 30 days. Only you see this list." onStarChange={lib.changed} />
                </section>
              </div>

              {/* (1b) on a phone, New in your spaces shows under Recent and Featured under Starred */}
              <div className="lib-home-grid">
                <section className={`lib-home-part ${tab === PHONE_TAB_OF.new_in_spaces ? 'is-current' : ''}`} aria-labelledby="lib-head-new">
                  <h2 id="lib-head-new" className="lib-part-head"><Icon name="sparkle" size={15} /> New in your spaces</h2>
                  <DocList items={newInSpaces} label="New in your spaces" onStarChange={lib.changed}
                    empty="Nothing added or given a new version in the last 14 days."
                    extra={(item) => newsLine(item, { formatDate })} />
                </section>
                <section className={`lib-home-part ${tab === PHONE_TAB_OF.featured ? 'is-current' : ''}`} aria-labelledby="lib-head-featured">
                  <h2 id="lib-head-featured" className="lib-part-head"><Icon name="flag" size={15} /> Featured</h2>
                  <DocList items={featured} label="Featured" onStarChange={lib.changed}
                    empty="Nothing featured yet. A space's managers can feature a document so it shows here and first in its space." />
                </section>
              </div>

              <ComingUp items={comingUp} where="desk" onStarChange={lib.changed} />

              <section id="lib-panel-spaces" className={`lib-home-part lib-home-spaces ${tab === 'spaces' ? 'is-current' : ''}`} aria-labelledby="lib-head-spaces">
                <h2 id="lib-head-spaces" className="lib-part-head"><Icon name="folder" size={15} /> Spaces</h2>
                <div className="lib-space-grid">
                  {spaces.map((s) => <SpaceCard key={s.id} space={s} />)}
                </div>
                {(access.can_make_space || (access.can_set_up && access.starters_left?.length > 0)) && (
                  <div className="row wrap lib-space-more">
                    {access.can_make_space && (
                      <button type="button" className="btn btn-sm" onClick={lib.onNewSpace}><Icon name="plus" size={14} /> New space</button>
                    )}
                    {access.starters_left?.length > 0 && (
                      <button type="button" className="btn btn-sm btn-ghost" onClick={lib.onSetUp}>
                        Add starter spaces ({access.starters_left.length} left)
                      </button>
                    )}
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}

      {canAdd && (
        <button type="button" className="lib-fab" onClick={() => lib.onAdd({})} aria-label="Add a link">
          <Icon name="plus" size={22} />
        </button>
      )}
    </div>
  );
}
