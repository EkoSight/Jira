import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useRefData } from '../../state/AppState.jsx';
import { formatDate } from '../../lib/format.js';
import { SHARING_FILTERS, firstDocumentRow, isPhoneLike, linkOf, placePath, typeName, versionWords } from '../../lib/library.js';
import { collectionPath, documentCount } from '../../lib/libraryCollections.js';
import { KINDS, KIND_GROUPS } from '../../../../shared/libraryKinds.js';
import { LINK_TYPES, LINK_TYPE_CODES } from '../../../../shared/libraryLinks.js';
import { highlightParts } from '../../../../shared/librarySearch.js';
import { Badge, Icon, Spinner } from '../ui.jsx';
import AskDialog from './AskDialog.jsx';
import FilterChip from './FilterChip.jsx';
import MenuButton from './MenuButton.jsx';
import ShareMenu from './ShareMenu.jsx';
import TypeTile from './TypeTile.jsx';
import { rememberSpaces } from './spaceCache.js';
import { useItemActions } from './useItemActions.js';
import { MIN_CHARS, useLibrarySearch } from './useLibrarySearch.js';
import { ASK_OFFER } from '../../lib/libraryCare.js';
import { HOME_DATE_WITHIN, dateWithinLabel } from '../../lib/libraryDates.js';
import { DateBadge } from './KindFields.jsx';

export const SEARCH_HINT = 'Searches titles, kinds, tags and places, not the words inside documents.';
export const SEARCH_PLACEHOLDER = 'Find a deck, an MOU, a policy…';

const EMPTY_FILTERS = { space_id: '', kind: '', type: '', owner_id: '', status: '', sharing: '', has_date_within: '' };

/** The words, with the ones searched for in bold. */
function Highlighted({ text, words }) {
  return highlightParts(text, words).map((part, i) => (part.hit ? <strong key={i} className="lib-hit">{part.text}</strong> : <span key={i}>{part.text}</span>));
}

/**
 * The library's search: one box, then folders ("Go to folder"), (4)
 * collections ("Go to collection") and documents.
 * ↑ and ↓ move, Enter opens, Ctrl/⌘ Enter copies the link, Shift Enter copies
 * it for email. The box is a combobox over a grid of results: the focus stays
 * in the box while the active row moves, and each row's own buttons are there
 * for a mouse or a tap.
 *
 * onPicked: called after a row is opened or copied (the finder closes then).
 * escClears: Escape empties the box (the home page); otherwise it is left to the dialog.
 * owners: the Owner filter's choices ([{ id, full_name }], the owners of documents
 * the person can see); without them the team's active people are offered.
 */
export default function SearchPanel({ inputRef, autoFocus = false, filters: showFilters = false, spaces = [], owners = null, onPicked, escClears = false, compact = false, changes = 0, onSearchingChange }) {
  const navigate = useNavigate();
  const location = useLocation();
  const actions = useItemActions();
  const { users = [] } = useRefData() || {};
  const ownInput = useRef(null);
  const input = inputRef || ownInput;
  const gridId = useId();
  const hintId = useId();
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [archived, setArchived] = useState(false);
  const [active, setActive] = useState(0);
  const [sharing, setSharing] = useState(null);
  const [asking, setAsking] = useState(null); // the words searched for
  const search = useLibrarySearch({ q, filters, archived, changes });
  const data = search.data;

  useEffect(() => { onSearchingChange?.(search.searching); }, [search.searching]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (data?.items) rememberSpaces(data.items.map((i) => i.space).filter(Boolean)); }, [data]);

  const rows = useMemo(() => [
    ...(data?.folders || []).map((f) => ({ type: 'folder', key: `f${f.id}`, folder: f })),
    // (4) collections by name, in spaces the person can see, each with their own count
    ...(data?.collections || []).map((c) => ({ type: 'collection', key: `c${c.id}`, collection: c })),
    ...(data?.items || []).map((item) => ({ type: 'item', key: `i${item.id}`, item })),
  ], [data]);

  // a new search starts at its first document, so Ctrl Enter and Shift Enter
  // copy at once even when folders are listed above it; "Show more" (rows
  // added under the same search) and a refresh after a change keep the row
  // you were on
  useEffect(() => { setActive(firstDocumentRow(rows)); }, [search.answeredKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = rows[Math.min(active, rows.length - 1)] || null;
  const rowId = (row) => `${gridId}-${row.key}`;

  useEffect(() => {
    if (!current) return;
    document.getElementById(rowId(current))?.scrollIntoView?.({ block: 'nearest' });
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (autoFocus) requestAnimationFrame(() => input.current?.focus());
  }, [autoFocus]); // eslint-disable-line react-hooks/exhaustive-deps

  // the panel opens over a library page; from anywhere else it opens on its own
  const onLibraryPage = location.pathname.startsWith('/library');
  const panelState = onLibraryPage ? { background: location.state?.background || location } : undefined;
  const folderTo = (f) => `/library/s/${f.space?.id ?? f.space_id}/f/${f.id}`;

  const openRow = (row) => {
    if (!row) return;
    if (row.type === 'folder') navigate(folderTo(row.folder));
    else if (row.type === 'collection') navigate(collectionPath(row.collection));
    else navigate(`/library/d/${row.item.id}`, { state: panelState });
    onPicked?.();
  };
  const copied = (ok) => { if (ok) onPicked?.(); };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!rows.length) return;
      e.preventDefault();
      setActive((i) => {
        const at = Math.min(i, rows.length - 1);
        return e.key === 'ArrowDown' ? Math.min(rows.length - 1, at + 1) : Math.max(0, at - 1);
      });
    } else if (e.key === 'Home' && (e.ctrlKey || e.metaKey) && rows.length) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End' && (e.ctrlKey || e.metaKey) && rows.length) {
      e.preventDefault();
      setActive(rows.length - 1);
    } else if (e.key === 'Enter') {
      if (!current || !search.searching) return;
      e.preventDefault();
      if (current.type === 'folder' || current.type === 'collection') {
        // a copy key on a folder or a collection copies nothing and never leaves the page
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        openRow(current);
        return;
      }
      if (e.ctrlKey || e.metaKey) actions.copyLink(current.item).then(copied);
      else if (e.shiftKey) actions.copyForEmail(current.item).then(copied);
      else openRow(current);
    } else if (e.key === 'Escape' && escClears && q) {
      e.preventDefault();
      e.stopPropagation();
      setQ('');
    }
  };

  const setFilter = (name) => (value) => setFilters((f) => ({ ...f, [name]: value }));
  const phone = isPhoneLike();
  const anyFilter = Object.values(filters).some(Boolean);
  const showing = search.searching;
  const total = Number.isFinite(data?.total) ? data.total : (data?.items || []).length;
  const archivedHidden = Number(data?.archived_hidden) || 0;

  const kindOptions = KIND_GROUPS.map((g) => ({ label: g.label, options: g.kinds.map((k) => ({ value: k, label: KINDS[k].label })) }));
  const typeOptions = LINK_TYPE_CODES.map((c) => ({ value: c, label: LINK_TYPES[c].label }));
  const ownerOptions = Array.isArray(owners)
    ? owners.map((u) => ({ value: u.id, label: u.full_name }))
    : users.filter((u) => u.is_active !== false).map((u) => ({ value: u.id, label: u.full_name }));
  const spaceOptions = spaces.map((s) => ({ value: s.id, label: s.name }));

  let status = '';
  if (showing && search.status === 'loading') status = 'Searching…';
  else if (showing && search.status === 'ready') status = total === 1 ? '1 document found' : `${total} documents found`;

  return (
    <div className={`lib-search ${compact ? 'is-compact' : ''}`}>
      <div className="lib-search-box">
        <Icon name="search" size={compact ? 18 : 20} />
        <input
          ref={input}
          id={compact ? undefined : 'lib-home-search'}
          type="search"
          className="lib-search-input"
          placeholder={SEARCH_PLACEHOLDER}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-label="Search the library"
          aria-expanded={showing && rows.length > 0}
          aria-controls={gridId}
          aria-haspopup="grid"
          aria-autocomplete="list"
          aria-activedescendant={showing && current ? `${rowId(current)}-main` : undefined}
          aria-describedby={hintId}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
        />
        {search.refreshing && <span className="spinner lib-search-spin" aria-hidden="true" />}
        {q && (
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => { setQ(''); input.current?.focus(); }} aria-label="Clear the search">
            <Icon name="close" size={14} />
          </button>
        )}
      </div>
      <div id={hintId} className="lib-search-hint small muted">
        {SEARCH_HINT}
        <span className="lib-keys"> ↑ ↓ to move · Enter opens · Ctrl Enter copies the link · Shift Enter copies it for email</span>
      </div>

      {showFilters && (
        <div className="lib-chips" role="group" aria-label="Filters">
          {spaceOptions.length > 1 && <FilterChip label="Space" value={filters.space_id} onChange={setFilter('space_id')} options={spaceOptions} />}
          <FilterChip label="Kind" value={filters.kind} onChange={setFilter('kind')} options={kindOptions} />
          <FilterChip label="Type" value={filters.type} onChange={setFilter('type')} options={typeOptions} />
          {ownerOptions.length > 0 && <FilterChip label="Owner" value={filters.owner_id} onChange={setFilter('owner_id')} options={ownerOptions} />}
          <FilterChip label="Status" value={filters.status} onChange={setFilter('status')} options={[{ value: 'CURRENT', label: 'Current' }, { value: 'DRAFT', label: 'Draft' }]} />
          <FilterChip label="Sharing" value={filters.sharing} onChange={setFilter('sharing')} options={SHARING_FILTERS} />
          {/* (1b) end, notice, review and fee dates from today to 60 days on */}
          <button type="button" className={`lib-chip lib-chip-toggle ${filters.has_date_within ? 'is-on' : ''}`} aria-pressed={Boolean(filters.has_date_within)}
            onClick={() => setFilters((f) => ({ ...f, has_date_within: f.has_date_within ? '' : String(HOME_DATE_WITHIN) }))}>
            <Icon name="calendar" size={13} /> {dateWithinLabel(HOME_DATE_WITHIN)}
          </button>
          {anyFilter && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFilters(EMPTY_FILTERS)}>Clear filters</button>}
        </div>
      )}

      <div className="lib-sr-only" role="status" aria-live="polite">{status}</div>

      {showing && (
        <div className="lib-results-wrap">
          {search.status === 'loading' && !data && <Spinner label="Searching" />}
          {search.status === 'error' && (
            <div className="lib-results-note">
              <span>Could not search just now. {search.error?.message}</span>
              <button type="button" className="btn btn-sm" onClick={search.retry}>Try again</button>
            </div>
          )}
          {data && !rows.length && (
            <div className="empty small lib-no-results">
              <div>
                {q.trim().length >= MIN_CHARS
                  ? `Nothing called '${q.trim()}' that you can see. ${SEARCH_HINT}`
                  : 'Nothing matches these filters among the documents you can see.'}
              </div>
              {/* the same words whether or not a hidden document matches: it never hints that one exists */}
              {q.trim().length >= MIN_CHARS && (
                <button type="button" className="btn btn-sm lib-ask-btn" onClick={() => setAsking(q.trim())} aria-haspopup="dialog">
                  {ASK_OFFER}
                </button>
              )}
            </div>
          )}

          {rows.length > 0 && (
            <div id={gridId} role="grid" aria-label="Search results" className="lib-results" aria-rowcount={rows.length}>
              {rows.map((row, index) => {
                const isActive = current?.key === row.key;
                const id = rowId(row);
                if (row.type === 'folder') {
                  const f = row.folder;
                  const where = placePath({ space: f.space || { name: f.space_name }, path: f.path?.length ? f.path.slice(0, -1) : [] });
                  return (
                    <div key={row.key} id={id} role="row" aria-rowindex={index + 1} aria-selected={isActive} className={`lib-result is-folder ${isActive ? 'is-active' : ''}`}>
                      <div role="gridcell" id={`${id}-main`} className="lib-result-main">
                        <Link to={folderTo(f)} tabIndex={-1} className="lib-result-link" onClick={() => onPicked?.()}>
                          <span className="lib-folder-icon" aria-hidden="true"><Icon name="folder" size={18} /></span>
                          <span className="lib-result-text">
                            <span className="lib-result-title"><span className="lib-result-name"><Highlighted text={f.name} words={search.words} /></span></span>
                            <span className="lib-result-meta small muted">Go to folder{where ? ` · ${where}` : ''}</span>
                          </span>
                        </Link>
                      </div>
                    </div>
                  );
                }
                if (row.type === 'collection') {
                  const c = row.collection;
                  return (
                    <div key={row.key} id={id} role="row" aria-rowindex={index + 1} aria-selected={isActive} className={`lib-result is-folder ${isActive ? 'is-active' : ''}`}>
                      <div role="gridcell" id={`${id}-main`} className="lib-result-main">
                        <Link to={collectionPath(c)} tabIndex={-1} className="lib-result-link" onClick={() => onPicked?.()}>
                          <span className="lib-folder-icon" aria-hidden="true"><Icon name="layers" size={18} /></span>
                          <span className="lib-result-text">
                            <span className="lib-result-title"><span className="lib-result-name"><Highlighted text={c.name} words={search.words} /></span></span>
                            <span className="lib-result-meta small muted">Go to collection · {[c.space?.name, documentCount(c.count)].filter(Boolean).join(' · ')}</span>
                          </span>
                        </Link>
                      </div>
                    </div>
                  );
                }
                const item = row.item;
                const link = linkOf(item.version);
                const version = versionWords(item.version);
                return (
                  <div key={row.key} id={id} role="row" aria-rowindex={index + 1} aria-selected={isActive} className={`lib-result ${isActive ? 'is-active' : ''} ${item.archived ? 'is-archived' : ''}`}>
                    <div role="gridcell" id={`${id}-main`} className="lib-result-main">
                      <Link to={`/library/d/${item.id}`} state={panelState} tabIndex={-1} className="lib-result-link" onClick={() => onPicked?.()}>
                        <TypeTile version={item.version} size={compact ? 30 : 34} />
                        <span className="lib-result-text">
                          <span className="lib-result-title">
                            {/* the title alone is cut short, so the version and Draft stay in view */}
                            <span className="lib-result-name"><Highlighted text={item.title} words={search.words} /></span>
                            {version && <span className="lib-row-version">{version}</span>}
                            {item.status === 'DRAFT' && !item.archived && <Badge>Draft</Badge>}
                            {item.archived && <Badge>Archived</Badge>}
                            {item.featured && !item.archived && <Badge tone="brand">Featured</Badge>}
                            <DateBadge item={item} />
                          </span>
                          <span className="lib-result-meta small muted" title={[typeName(item.version), placePath(item)].filter(Boolean).join(' · ')}>
                            <span className="lib-type-name">{typeName(item.version)}</span>
                            {placePath(item) && <> · <span>{placePath(item)}</span></>}
                            {item.created_at && <span className="lib-result-date"> · Added {formatDate(item.created_at)}</span>}
                          </span>
                        </span>
                      </Link>
                    </div>
                    <div role="gridcell" className="lib-result-actions">
                      {link && !phone && (
                        <a className="btn btn-ghost btn-sm lib-result-open" href={link} target="_blank" rel="noopener noreferrer" tabIndex={-1}
                          onClick={() => { actions.opened(item); onPicked?.(); }} aria-label={`Open ${item.title} (new tab)`}>
                          Open <Icon name="external" size={12} />
                        </a>
                      )}
                      {link && (
                        <button type="button" className="btn btn-ghost btn-sm" tabIndex={-1} onClick={() => actions.copyLink(item).then(copied)}
                          aria-label={`Copy link to ${item.title}`} title="Copy link (Ctrl Enter)">
                          <Icon name="link" size={14} /><span className="lib-result-copy-word">Copy link</span>
                        </button>
                      )}
                      <MenuButton
                        label={`More for ${item.title}`}
                        tabIndex={-1}
                        items={[
                          // on a phone the Open button gives way to the title: it is here instead
                          link && phone && { label: 'Open', icon: 'external', href: link, onSelect: () => { actions.opened(item); onPicked?.(); } },
                          // the key is no hint on a phone
                          link && { label: 'Copy for email', icon: 'copy', hint: phone ? undefined : 'Shift Enter', onSelect: () => actions.copyForEmail(item).then(copied) },
                          link && { label: 'Share…', icon: 'share', onSelect: () => setSharing(item) },
                          { label: 'Details', icon: 'note', onSelect: () => openRow(row) },
                        ]}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {data?.next_cursor && (
            <button type="button" className="btn btn-sm lib-more" onClick={search.loadMore} disabled={search.loadingMore}>
              {search.loadingMore ? 'Loading…' : 'Show more'}
            </button>
          )}

          {(archivedHidden > 0 || archived) && (
            <div className="lib-results-note small muted">
              {archived ? 'Archived documents are included.' : `${archivedHidden} archived not shown.`}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setArchived((a) => !a)} aria-pressed={archived}>
                {archived ? 'Leave them out' : 'Show them'}
              </button>
            </div>
          )}
        </div>
      )}

      {sharing && <ShareMenu item={sharing} onClose={() => setSharing(null)} />}
      {asking !== null && <AskDialog words={asking} onClose={() => setAsking(null)} />}
    </div>
  );
}
