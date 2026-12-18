import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useRefData } from '../../state/AppState.jsx';
import { useLoad } from '../../lib/useLoad.js';
import {
  HIDDEN_PLACE, SHARING_FILTERS, audienceWords, isLimitedPlace, isNotFound, isSwitchedOff, listQuery, rowIsLimited, roleWords,
} from '../../lib/library.js';
import { MAX_FOLDER_DEPTH, emptyListWords, folderTotals, placeKey } from '../../lib/libraryManage.js';
import { DRAG_TYPE, dragData, dragIds, dropMoves, readDrag } from '../../lib/libraryWork.js';
import { clearLibraryAccess } from '../../lib/libraryAccessCache.js';
import { EXPECTED_SHARING_LABELS } from '../../../../shared/libraryStarter.js';
import { KINDS, KIND_GROUPS } from '../../../../shared/libraryKinds.js';
import { Badge, EmptyState, Icon, Spinner } from '../../components/ui.jsx';
import ArchiveDialog from '../../components/library/ArchiveDialog.jsx';
import DocRow from '../../components/library/DocRow.jsx';
import FilterChip from '../../components/library/FilterChip.jsx';
import { useLibraryActions } from '../../components/library/LibraryActions.jsx';
import FolderSettingsDialog from '../../components/library/FolderSettingsDialog.jsx';
import NewFolderDialog from '../../components/library/NewFolderDialog.jsx';
import PeopleList, { peopleWords } from '../../components/library/PeopleList.jsx';
import { FolderPeopleList } from '../../components/library/FolderPrivacy.jsx';
import { deepestPrivate, needsLookCount, privateFolderLabel } from '../../lib/libraryCare.js';
import { rememberSpaces } from '../../components/library/spaceCache.js';
import { ALSO_IN_DRIVE, DATE_WITHIN_CHOICES, dateWithinLabel } from '../../lib/libraryDates.js';
import { detectLink } from '../../../../shared/libraryLinks.js';
import { useItemActions } from '../../components/library/useItemActions.js';
import usePasteLinks from '../../components/library/usePasteLinks.js';
import CollectionsStrip from '../../components/library/CollectionsStrip.jsx';

const NO_FILTERS = { kind: '', status: '', tag: '', owner_id: '', sharing: '', starred: '', has_date_within: '' };
const PAGE = 50;
const MAX_PAGE = 100;
const same = (a, b) => String(a ?? '') === String(b ?? '');

/** Loads again in place (keeping the page on screen) whenever a library change is announced. */
function useReloadOnChange(load, changes) {
  const seen = useRef(changes);
  useEffect(() => {
    if (seen.current === changes) return;
    seen.current = changes;
    load.reload();
  }, [changes]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * A space (/library/s/:spaceId) or a folder in it (/library/s/:spaceId/f/:folderId):
 * where it is, who can see it, its folders first, then its documents, with
 * select-several for Copy for email, Move and Archive. At the top of a space,
 * (4) its Collections.
 */
export default function SpacePage() {
  const { spaceId, folderId } = useParams();
  const lib = useLibraryActions();
  const actions = useItemActions();
  const { users = [], refresh } = useRefData() || {};
  const [showPeople, setShowPeople] = useState(false);
  const [newFolder, setNewFolder] = useState(false);
  const [folderSettings, setFolderSettings] = useState(null);
  const [archiving, setArchiving] = useState(null);
  const [sort, setSort] = useState('newest');
  const [filters, setFilters] = useState(NO_FILTERS);
  const [archived, setArchived] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  // (phase 3) drag to move: what is being dragged, and the place it is over
  const dragging = useRef([]);
  const [dropKey, setDropKey] = useState(null);
  const [more, setMore] = useState({ items: [], cursor: null, loading: false });

  const spaceLoad = useLoad((signal) => api.library.space(spaceId, { signal }), [spaceId]);
  const peopleLoad = useLoad((signal) => api.library.spacePeople(spaceId, { signal }), [spaceId]);
  const listKey = JSON.stringify({ spaceId, folderId, sort, filters, archived });
  const latestList = useRef(listKey);
  latestList.current = listKey;
  // what the list asks for: at the top of a space, a filter looks through its folders too
  const listParams = listQuery({ spaceId, folderId, sort, filters, archived });
  // how many rows were on screen for this list, so a reload after a change brings back as many
  const shown = useRef({ key: null, n: 0 });
  const itemsLoad = useLoad(async (signal) => {
    const want = shown.current.key === listKey ? Math.max(PAGE, shown.current.n) : PAGE;
    const first = await api.library.items({ ...listParams, limit: Math.min(MAX_PAGE, want) }, { signal });
    let rows = first.items || [];
    let next = first.next_cursor || null;
    while (next && rows.length < want) {
      const page = await api.library.items({ ...listParams, limit: Math.min(MAX_PAGE, want - rows.length), cursor: next }, { signal });
      rows = [...rows, ...(page.items || [])];
      next = page.next_cursor || null;
    }
    return { ...first, items: rows, next_cursor: next, key: listKey };
  }, [listKey]);
  useReloadOnChange(spaceLoad, lib.changes);
  useReloadOnChange(itemsLoad, lib.changes);
  // the Library switched off from another tab: the menu and this page follow at once
  useEffect(() => {
    if (!isSwitchedOff(spaceLoad.error) && !isSwitchedOff(itemsLoad.error)) return;
    refresh?.();
    clearLibraryAccess();
  }, [spaceLoad.error, itemsLoad.error]); // eslint-disable-line react-hooks/exhaustive-deps

  // a new list starts with nothing selected and no extra pages
  useEffect(() => { setSelected(new Set()); setMore({ items: [], cursor: null, loading: false }); }, [listKey]);
  // a reload already holds the rows the extra pages had
  useEffect(() => { setMore((m) => ({ ...m, cursor: itemsLoad.data?.next_cursor || null, items: [] })); }, [itemsLoad.data]);

  const data = spaceLoad.data;
  const space = data?.space;
  const folders = data?.folders || [];
  const can = data?.can || {};
  const role = data?.my_role || space?.my_role;
  useEffect(() => { if (space) rememberSpaces([space]); }, [space]);

  const folder = folderId ? folders.find((f) => same(f.id, folderId)) || null : null;
  // adding in a folder follows the folder's own answer (a private folder can differ from its space)
  const canAdd = Boolean(folder ? (folder.can?.add ?? can.add) : can.add);
  const chain = useMemo(() => {
    const out = [];
    let at = folder;
    while (at && out.length < 5) {
      out.unshift(at);
      at = at.parent_id ? folders.find((f) => same(f.id, at.parent_id)) : null;
    }
    return out;
  }, [folder, folders]);
  const children = folders.filter((f) => same(f.parent_id, folder ? folder.id : null) && (archived || !f.archived));
  // each folder's documents with those of the folders inside it
  const totals = useMemo(() => folderTotals(folders, { archived }), [folders, archived]);

  const items = [...(itemsLoad.data?.items || []), ...more.items];
  shown.current = { key: itemsLoad.data?.key ?? null, n: items.length };
  const total = Number.isFinite(itemsLoad.data?.total) ? itemsLoad.data.total : items.length;
  const archivedHidden = Number(itemsLoad.data?.archived_hidden) || 0;
  const chosen = items.filter((i) => selected.has(i.id));
  // the limited-place test for here: the space, and every folder from the top down to this one
  const limited = space ? isLimitedPlace(space, chain) : true;

  usePasteLinks({
    enabled: canAdd,
    onOne: (row) => lib.onAdd({ url: row.url, title: row.title, space_id: space?.id, folder_id: folder?.id }),
    onSeveral: (rows) => lib.onAddSeveral({ rows, space_id: space?.id, folder_id: folder?.id }),
  });

  const loadMore = () => {
    if (!more.cursor || more.loading) return;
    const asked = listKey;
    setMore((m) => ({ ...m, loading: true }));
    api.library.items({ ...listParams, limit: PAGE, cursor: more.cursor }).then((page) => {
      if (asked !== latestList.current) return;
      setMore((m) => ({ items: [...m.items, ...(page.items || [])], cursor: page.next_cursor || null, loading: false }));
    }).catch(() => setMore((m) => ({ ...m, loading: false })));
  };

  if (spaceLoad.status === 'loading') return <Spinner label="Opening the space" />;
  if (spaceLoad.status === 'error' || (data && folderId && !folder)) {
    const hidden = spaceLoad.status !== 'error' || isNotFound(spaceLoad.error);
    return (
      <EmptyState
        title={hidden ? 'Not available' : 'Could not open this space'}
        action={hidden
          ? <Link className="btn btn-sm" to="/library">Back to the Library</Link>
          : <button type="button" className="btn btn-sm" onClick={spaceLoad.retry}>Try again</button>}
      >
        {hidden ? HIDDEN_PLACE : spaceLoad.error?.message}
      </EmptyState>
    );
  }
  if (!space) return null;

  // open flags and the worked-out reasons
  const needs = needsLookCount(data);
  // the same count as the space's card and a document's lock; departments by name when there are any
  const peopleCount = Number.isInteger(space.people_count) ? space.people_count : null;
  // inside a more private folder, who can see it is that folder's effective list
  const privateHere = deepestPrivate(chain);
  const who = privateHere
    ? privateFolderLabel(privateHere)
    : (peopleLoad.data?.departments || []).length
      ? peopleWords(peopleLoad.data)
      : audienceWords({ audience: space.audience, count: peopleCount });
  const tags = [...new Set(items.flatMap((i) => i.tags || []))].sort((a, b) => a.localeCompare(b));
  const anyFilter = Object.values(filters).some((v) => v !== '');
  const setFilter = (name) => (value) => setFilters((f) => ({ ...f, [name]: value }));
  const toggle = (id, on) => setSelected((s) => {
    const next = new Set(s);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const allOn = items.length > 0 && items.every((i) => selected.has(i.id));
  // drag a document (and the others selected with it) onto a folder or a crumb:
  // the Move dialog opens on that place, with the same preview and confirmations
  const dragStart = (item) => (e) => {
    const ids = dragIds(item, items, selected);
    if (!ids.length) { e.preventDefault(); return; }
    dragging.current = ids;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(DRAG_TYPE, dragData(ids));
  };
  const dragEnd = () => { dragging.current = []; setDropKey(null); };
  const dropOn = (place) => {
    const key = placeKey(place);
    return {
      onDragOver: (e) => {
        if (!dragging.current.length || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (dropKey !== key) setDropKey(key);
      },
      onDragLeave: () => setDropKey((k) => (k === key ? null : k)),
      onDrop: (e) => {
        const ids = readDrag(e.dataTransfer.getData(DRAG_TYPE));
        e.preventDefault();
        setDropKey(null);
        dragging.current = [];
        const moving = items.filter((i) => ids.includes(i.id) && i.can?.move);
        if (dropMoves(moving, place)) lib.onMove(moving, { space_id: space.id, initialTarget: key });
      },
      'data-drop': dropKey === key ? 'on' : undefined,
    };
  };
  const archivable = chosen.filter((i) => i.can?.archive);
  const movable = chosen.filter((i) => i.can?.move);
  const here = folder ? folder.name : space.name;
  // the owners of documents in this space that you can see (the server says), else the team
  const ownerOptions = (Array.isArray(data.owners) ? data.owners : users.filter((u) => u.is_active !== false))
    .map((u) => ({ value: u.id, label: u.full_name }));
  const description = folder ? folder.description : space.description;
  // (1b) Also in Drive: the folder's own Drive folder, else its space's; only a Drive folder address is ever a link here
  const driveUrl = [folder?.source_url, space.source_url].find((u) => u && detectLink(u)?.link_type === 'DRIVE_FOLDER') || null;

  return (
    <div className={`lib-page lib-space lib-color-${space.color || 'slate'}`}>
      <nav className="lib-crumbs small" aria-label="Breadcrumb">
        <Link to="/library" className="crumb-link">Library</Link>
        <span aria-hidden="true"> › </span>
        {folder ? <Link to={`/library/s/${space.id}`} className="crumb-link lib-drop" {...dropOn({ space_id: space.id })}>{space.name}</Link> : <span aria-current="page">{space.name}</span>}
        {chain.map((f, i) => (
          <span key={f.id}>
            <span aria-hidden="true"> › </span>
            {i === chain.length - 1
              ? <span aria-current="page">{f.name}</span>
              : <Link to={`/library/s/${space.id}/f/${f.id}`} className="crumb-link lib-drop" {...dropOn({ space_id: space.id, folder_id: f.id })}>{f.name}</Link>}
          </span>
        ))}
      </nav>

      <header className="lib-space-head">
        <span className="lib-space-icon" aria-hidden="true"><Icon name={folder ? 'folder' : (space.icon || 'folder')} size={20} /></span>
        <div className="grow" style={{ minWidth: 0 }}>
          <h1 className="lib-space-title">{here} {space.archived && <Badge>Archived</Badge>}</h1>
          {description && <p className="small muted lib-space-description">{description}</p>}
        </div>
        <div className="lib-space-tools">
          {can.manage && (
            <button type="button" className="btn btn-sm" onClick={() => lib.onNeedsLook(space)}>
              Needs a look{Number(needs) > 0 ? ` (${needs})` : ''}
            </button>
          )}
          {can.manage && <button type="button" className="btn btn-sm" onClick={() => lib.onManageSpace(space)}>Manage</button>}
          {folder && (folder.can?.rename || folder.can?.manage) && (
            <button type="button" className="btn btn-sm" onClick={() => setFolderSettings(folder)}>Folder settings</button>
          )}
          {/* folders go three levels deep at most */}
          {canAdd && !folder?.archived && chain.length < MAX_FOLDER_DEPTH && (
            <button type="button" className="btn btn-sm" onClick={() => setNewFolder(true)}><Icon name="folder" size={14} /> New folder</button>
          )}
          {canAdd && (
            <button type="button" className="btn btn-primary btn-sm lib-add-btn" onClick={() => lib.onAdd({ space_id: space.id, folder_id: folder?.id })}>
              <Icon name="plus" size={14} /> Add
            </button>
          )}
        </div>
      </header>

      <div className="lib-space-facts small">
        <button type="button" className="btn-link lib-who" onClick={() => setShowPeople(true)} aria-haspopup="dialog">
          <Icon name={space.audience === 'EVERYONE' && !privateHere ? 'globe' : 'lock'} size={13} />
          Who can see: {who}
        </button>
        <span>Expected at Google: {EXPECTED_SHARING_LABELS[space.expected_sharing] || 'Not set'}</span>
        {driveUrl && (
          <a className="lib-drive-link" href={driveUrl} target="_blank" rel="noopener noreferrer"
            title={folder?.source_url === driveUrl ? 'This folder’s own folder in Google Drive' : 'The space’s own folder in Google Drive'}>
            {ALSO_IN_DRIVE} <Icon name="external" size={12} /><span className="lib-sr-only"> (new tab)</span>
          </a>
        )}
        {roleWords(role) && <span className="muted">{roleWords(role)}</span>}
      </div>

      {/* (4) the space's collections, at the top of the space only */}
      {!folder && <CollectionsStrip space={space} changes={lib.changes} />}

      {children.length > 0 && (
        <nav className="lib-folders" aria-label="Folders">
          <ul>
            {children.map((f) => (
              <li key={f.id}>
                <Link to={`/library/s/${space.id}/f/${f.id}`} className={`lib-folder lib-drop ${f.archived ? 'is-archived' : ''}`}
                  {...(f.archived ? {} : dropOn({ space_id: space.id, folder_id: f.id }))}>
                  <Icon name="folder" size={16} />
                  <span className="grow lib-folder-text">
                    <span className="lib-folder-name" title={f.name}>{f.name}</span>
                    {privateFolderLabel(f) && (
                      <span className="small muted lib-folder-private"><Icon name="lock" size={11} /> {privateFolderLabel(f)}</span>
                    )}
                  </span>
                  {Number.isFinite(Number(f.item_count)) && f.item_count !== null && f.item_count !== undefined && (
                    <span className="small muted lib-folder-count">
                      {totals.get(Number(f.id)) ?? f.item_count}
                      <span className="lib-sr-only">{(totals.get(Number(f.id)) ?? Number(f.item_count)) === 1 ? ' document' : ' documents'}</span>
                    </span>
                  )}
                  {f.archived && <Badge>Archived</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <section className="lib-docs" aria-label="Documents">
        <div className="lib-toolbar">
          {items.length > 0 && (
            <label className="check lib-select-all">
              <input type="checkbox" checked={allOn} onChange={(e) => setSelected(e.target.checked ? new Set(items.map((i) => i.id)) : new Set())} />
              <span>Select all</span>
            </label>
          )}
          <label className="lib-chip is-on">
            <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
              <option value="newest">Newest (Featured first)</option>
              <option value="title">Title</option>
              <option value="date">Date</option>
            </select>
          </label>
          <FilterChip label="Kind" value={filters.kind} onChange={setFilter('kind')}
            options={KIND_GROUPS.map((g) => ({ label: g.label, options: g.kinds.map((k) => ({ value: k, label: KINDS[k].label })) }))} />
          <FilterChip label="Status" value={filters.status} onChange={setFilter('status')} options={[{ value: 'CURRENT', label: 'Current' }, { value: 'DRAFT', label: 'Draft' }]} />
          {(tags.length > 0 || filters.tag) && (
            <FilterChip label="Tag" value={filters.tag} onChange={setFilter('tag')} options={[...new Set([...tags, ...(filters.tag ? [filters.tag] : [])])].map((t) => ({ value: t, label: t }))} />
          )}
          {ownerOptions.length > 0 && (
            <FilterChip label="Owner" value={filters.owner_id} onChange={setFilter('owner_id')} options={ownerOptions} />
          )}
          <FilterChip label="Sharing" value={filters.sharing} onChange={setFilter('sharing')} options={SHARING_FILTERS} />
          <FilterChip label="Has a date in the next…" value={filters.has_date_within} onChange={setFilter('has_date_within')}
            options={DATE_WITHIN_CHOICES.map((n) => ({ value: String(n), label: dateWithinLabel(n) }))} />
          <button type="button" className={`lib-chip lib-chip-toggle ${filters.starred ? 'is-on' : ''}`} aria-pressed={Boolean(filters.starred)}
            onClick={() => setFilters((f) => ({ ...f, starred: f.starred ? '' : '1' }))}>
            <Icon name={filters.starred ? 'star-filled' : 'star'} size={13} /> Starred
          </button>
          {anyFilter && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>}
        </div>

        {chosen.length > 0 && (
          <div className="lib-selbar" role="region" aria-label="Selected documents">
            <span className="lib-selbar-count">{chosen.length} selected</span>
            <button type="button" className="btn btn-sm" onClick={() => actions.copyForEmail(chosen)}>
              <Icon name="copy" size={14} /> Copy for email ({chosen.length})
            </button>
            {movable.length > 0 && (
              <button type="button" className="btn btn-sm" onClick={() => lib.onMove(movable, { space_id: space.id })}>Move…</button>
            )}
            {archivable.length > 0 && (
              <button type="button" className="btn btn-sm btn-danger" onClick={() => setArchiving({ items: archivable, left: chosen.length - archivable.length })}>
                Archive
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set())}>Clear</button>
          </div>
        )}

        {itemsLoad.status === 'loading' && <Spinner label="Loading the documents" />}
        {itemsLoad.status === 'error' && (
          <div className="lib-results-note">
            <span className="small">Could not load the documents. {itemsLoad.error?.message}</span>
            <button type="button" className="btn btn-sm" onClick={itemsLoad.retry}>Try again</button>
          </div>
        )}
        {itemsLoad.status === 'ready' && !items.length && (
          <p className="empty small">
            {emptyListWords({
              filtered: anyFilter,
              folder: Boolean(folder),
              folders: children.filter((c) => (totals.get(Number(c.id)) || 0) > 0).length,
              archivedHidden,
              canAdd,
            })}
          </p>
        )}
        {items.length > 0 && (
          <ul className="lib-rows" aria-label={`Documents in ${here}`}>
            {items.map((item) => (
              <DocRow key={item.id} item={item} selectable selected={selected.has(item.id)} onSelect={(on) => toggle(item.id, on)}
                showLock={rowIsLimited(item, limited)} showPlace={!folder && Boolean(item.folder)}
                drag={item.can?.move ? { onDragStart: dragStart(item), onDragEnd: dragEnd } : null} />
            ))}
          </ul>
        )}
        {more.cursor && (
          <button type="button" className="btn btn-sm lib-more" onClick={loadMore} disabled={more.loading}>
            {more.loading ? 'Loading…' : `Show more (${Math.max(0, total - items.length)} left)`}
          </button>
        )}
        {(archivedHidden > 0 || archived) && (
          <div className="lib-results-note small muted">
            {archived ? 'Archived documents and folders are included.' : `${archivedHidden} archived not shown.`}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setArchived((a) => !a)} aria-pressed={archived}>
              {archived ? 'Leave them out' : 'Show them'}
            </button>
          </div>
        )}
      </section>

      {canAdd && (
        <button type="button" className="lib-fab" onClick={() => lib.onAdd({ space_id: space.id, folder_id: folder?.id })} aria-label={`Add a link to ${here}`}>
          <Icon name="plus" size={22} />
        </button>
      )}

      {showPeople && (privateHere && folder
        ? <FolderPeopleList folder={folder} spaceName={space.name} onClose={() => setShowPeople(false)} />
        : <PeopleList space={space} onClose={() => setShowPeople(false)} />)}
      {newFolder && (
        <NewFolderDialog space={space} parent={folder} onClose={() => setNewFolder(false)} onDone={() => { setNewFolder(false); lib.changed(); }} />
      )}
      {folderSettings && (
        <FolderSettingsDialog space={space} folder={folderSettings} folders={folders} onClose={() => setFolderSettings(null)}
          onDone={() => { setFolderSettings(null); lib.changed(); }} />
      )}
      {archiving && (
        <ArchiveDialog items={archiving.items} left={archiving.left} onClose={() => setArchiving(null)}
          onDone={() => { setArchiving(null); setSelected(new Set()); lib.changed(); }} />
      )}
    </div>
  );
}
