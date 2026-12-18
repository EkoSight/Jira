import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { useLoad } from '../../lib/useLoad.js';
import { HIDDEN_PLACE, isNotFound, writeClipboard } from '../../lib/library.js';
import { collectionLinks, collectionPath, documentCount, moveBy } from '../../lib/libraryCollections.js';
import { Badge, EmptyState, Icon, Modal, Spinner } from '../../components/ui.jsx';
import DocRow from '../../components/library/DocRow.jsx';
import { useLibraryActions } from '../../components/library/LibraryActions.jsx';
import { AddDocumentsDialog, CollectionFormDialog, CollectionShareMenu } from '../../components/library/CollectionDialogs.jsx';
import { useItemActions } from '../../components/library/useItemActions.js';
import useReturnFocus from '../../components/library/useReturnFocus.js';

/** Archive: the collection goes; its documents stay where they are. */
function ArchiveCollectionDialog({ collection, onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const out = await api.library.archiveCollection(collection.id);
      toast.success('Collection archived. Its documents stay where they are.');
      onDone(out);
    } catch (err) {
      toast.error(err);
      setBusy(false);
    }
  };
  return (
    <Modal title="Archive this collection?" onClose={onClose} size="sheet"
      footer={<><button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button><button type="button" className="btn btn-danger" onClick={go} disabled={busy}>{busy ? 'Archiving…' : 'Archive'}</button></>}>
      <p className="small" style={{ margin: 0 }}>
        “{collection.name}” will show only to the space’s managers, who can restore it. No document is moved, archived or changed.
      </p>
    </Modal>
  );
}

/**
 * A collection (/library/s/:spaceId/c/:id): its documents the reader can see,
 * in order, with Copy for email (all of them), Copy links and Share…; and,
 * for the space's managers and its maker, Add documents, Remove, Reorder,
 * Rename and Archive. A collection the reader cannot see reads like one that
 * was never made.
 */
export default function CollectionPage() {
  const { spaceId, id } = useParams();
  const toast = useToast();
  const lib = useLibraryActions();
  const actions = useItemActions();
  const [dialog, setDialog] = useState(null); // 'rename' | 'add' | 'share' | 'archive'
  const [ordering, setOrdering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState(false);
  const load = useLoad((signal) => api.library.collection(id, { signal }), [id]);
  const seen = useRef(lib.changes);
  useEffect(() => {
    if (seen.current === lib.changes) return;
    seen.current = lib.changes;
    load.reload();
  }, [lib.changes]); // eslint-disable-line react-hooks/exhaustive-deps

  if (gone) return <Navigate to={`/library/s/${spaceId}`} replace />;
  if (load.status === 'loading' && !load.data) return <Spinner label="Opening the collection" />;
  if (load.status === 'error' && !load.data) {
    const hidden = isNotFound(load.error);
    return (
      <EmptyState
        title={hidden ? 'Not available' : 'Could not open this collection'}
        action={hidden
          ? <Link className="btn btn-sm" to="/library">Back to the Library</Link>
          : <button type="button" className="btn btn-sm" onClick={load.retry}>Try again</button>}
      >
        {hidden ? HIDDEN_PLACE : load.error?.message}
      </EmptyState>
    );
  }
  const data = load.data;
  if (!data) return null;
  const coll = data.collection;
  // an old address with another space in it goes to the collection's own
  if (String(coll.space?.id) !== String(spaceId)) return <Navigate to={collectionPath(coll)} replace />;
  const items = data.items || [];
  const can = data.can || {};
  const withLink = items.filter((i) => i.version?.url);

  const run = async (fn, words) => {
    setBusy(true);
    try {
      await fn();
      if (words) toast.success(words);
      load.reload();
    } catch (err) {
      toast.error(err);
      load.reload();
    } finally {
      setBusy(false);
    }
  };
  const copyLinks = async () => {
    const block = collectionLinks(items);
    if (!block.count) { toast.error('None of these documents has a link right now'); return; }
    try {
      await writeClipboard({ plain: block.plain });
    } catch (err) {
      toast.error(err.message);
      return;
    }
    for (const i of withLink) api.library.used(i.id, 'COPY');
    toast.success(`Copied ${block.count === 1 ? '1 link' : `${block.count} links`}${block.skipped ? ` · ${block.skipped} without a link left out` : ''}`);
  };
  const move = (itemId, by) => run(() => api.library.orderCollection(coll.id, moveBy(items.map((i) => i.id), itemId, by)), null);
  const doneWith = (out) => { setDialog(null); if (out) load.reload(); };

  return (
    <div className="lib-page lib-space lib-collection-page">
      <nav className="lib-crumbs small" aria-label="Breadcrumb">
        <Link to="/library" className="crumb-link">Library</Link>
        <span aria-hidden="true"> › </span>
        <Link to={`/library/s/${coll.space.id}`} className="crumb-link">{coll.space.name}</Link>
        <span aria-hidden="true"> › </span>
        <span aria-current="page">{coll.name}</span>
      </nav>

      <header className="lib-space-head">
        <span className="lib-space-icon" aria-hidden="true"><Icon name="layers" size={20} /></span>
        <div className="grow" style={{ minWidth: 0 }}>
          <h1 className="lib-space-title">{coll.name} {coll.archived && <Badge>Archived</Badge>}</h1>
          {coll.description && <p className="small muted lib-space-description">{coll.description}</p>}
          <p className="small muted" style={{ margin: 0 }}>
            Collection in {coll.space.name} · {documentCount(items.length)} you can see
            {coll.created_by ? ` · Made by ${coll.created_by.full_name}` : ''}
          </p>
        </div>
        {can.edit && (
          <div className="lib-space-tools">
            {can.add && <button type="button" className="btn btn-sm" onClick={() => setDialog('add')} aria-haspopup="dialog"><Icon name="plus" size={14} /> Add documents</button>}
            {can.add && items.length > 1 && (
              <button type="button" className="btn btn-sm" onClick={() => setOrdering((o) => !o)} aria-pressed={ordering}>
                {ordering ? 'Done ordering' : 'Reorder'}
              </button>
            )}
            {!coll.archived && <button type="button" className="btn btn-sm" onClick={() => setDialog('rename')} aria-haspopup="dialog">Rename</button>}
            {can.archive && <button type="button" className="btn btn-sm" onClick={() => setDialog('archive')} aria-haspopup="dialog">Archive</button>}
            {can.restore && (
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => run(() => api.library.restoreCollection(coll.id), 'Collection restored')}>Restore</button>
            )}
          </div>
        )}
      </header>

      <div className="lib-coll-bar" role="group" aria-label="All the documents in this collection">
        <button type="button" className="btn btn-sm btn-primary" disabled={!withLink.length} onClick={() => actions.copyForEmail(items)}>
          <Icon name="copy" size={14} /> Copy for email{withLink.length > 1 ? ` (${withLink.length})` : ''}
        </button>
        <button type="button" className="btn btn-sm" disabled={!withLink.length} onClick={copyLinks}>
          <Icon name="link" size={14} /> Copy links
        </button>
        <button type="button" className="btn btn-sm" disabled={!withLink.length} onClick={() => setDialog('share')} aria-haspopup="dialog">
          <Icon name="share" size={14} /> Share…
        </button>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Each document opens where it lives, from its own Open. TaskFlow sends nothing: these hand the links to you or to your own app.
      </p>

      <section className="lib-docs" aria-label="Documents">
        {!items.length && (
          <p className="empty small">
            {can.add ? 'No documents you can see yet. Add documents of this space with Add documents.' : 'No documents you can see in this collection.'}
          </p>
        )}
        {items.length > 0 && (
          <ul className="lib-rows" aria-label={`Documents in ${coll.name}`}>
            {items.map((item, index) => (
              <DocRow key={item.id} item={item} showPlace={Boolean(item.folder)} showLock={item.limited}
                extra={can.add ? (
                  <span className="lib-coll-tools">
                    {ordering && (
                      <>
                        <button type="button" className="btn btn-ghost btn-sm" disabled={busy || index === 0} onClick={() => move(item.id, -1)} aria-label={`Move ${item.title} up`}>
                          <Icon name="up" size={13} /> Up
                        </button>
                        <button type="button" className="btn btn-ghost btn-sm" disabled={busy || index === items.length - 1} onClick={() => move(item.id, 1)} aria-label={`Move ${item.title} down`}>
                          <Icon name="down" size={13} /> Down
                        </button>
                      </>
                    )}
                    <button type="button" className="btn btn-ghost btn-sm" disabled={busy}
                      onClick={() => run(() => api.library.removeFromCollection(coll.id, item.id), 'Taken out of the collection. The document stays where it is.')}
                      aria-label={`Remove ${item.title} from the collection`}>
                      Remove
                    </button>
                  </span>
                ) : null} />
            ))}
          </ul>
        )}
        {Number(data.archived_hidden) > 0 && (
          <p className="small muted lib-results-note">{data.archived_hidden === 1 ? '1 archived document not shown.' : `${data.archived_hidden} archived documents not shown.`}</p>
        )}
      </section>

      {dialog === 'rename' && (
        <CollectionFormDialog space={coll.space} collection={coll} onClose={() => setDialog(null)} onDone={doneWith} />
      )}
      {dialog === 'add' && <AddDocumentsDialog collection={coll} items={items} onClose={() => setDialog(null)} onDone={doneWith} />}
      {dialog === 'share' && <CollectionShareMenu collection={coll} items={items} onClose={() => setDialog(null)} />}
      {dialog === 'archive' && (
        <ArchiveCollectionDialog collection={coll} onClose={() => setDialog(null)}
          onDone={(out) => { setDialog(null); if (out?.collection?.id && out.items) load.reload(); else setGone(true); }} />
      )}
    </div>
  );
}
