import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useLoad } from '../../lib/useLoad.js';
import { collectionLine, collectionPath } from '../../lib/libraryCollections.js';
import { Icon } from '../ui.jsx';
import { CollectionFormDialog } from './CollectionDialogs.jsx';

/**
 * The "Collections" strip on a space's page: its collections, each with the
 * number of its documents the reader can see, and New collection for those
 * who may add in the space. Nothing shows when there is none and the reader
 * cannot make one.
 */
export default function CollectionsStrip({ space, changes = 0 }) {
  const navigate = useNavigate();
  const [making, setMaking] = useState(false);
  const load = useLoad((signal) => api.library.collections(space.id, {}, { signal }), [space.id, changes]);
  const list = load.data?.collections || [];
  const canMake = Boolean(load.data?.can?.make);
  if (load.status !== 'ready' || (!list.length && !canMake)) return null;

  return (
    <section className="lib-collections" aria-labelledby="lib-collections-head">
      <div className="lib-collections-head">
        <h2 id="lib-collections-head" className="lib-subhead"><Icon name="layers" size={13} /> Collections</h2>
        {canMake && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMaking(true)} aria-haspopup="dialog">
            <Icon name="plus" size={12} /> New collection
          </button>
        )}
      </div>
      {!list.length && (
        <p className="small muted" style={{ margin: 0 }}>
          A collection groups documents of this space to open, copy or share together, such as an investor pack.
        </p>
      )}
      {list.length > 0 && (
        <ul className="lib-collection-list">
          {list.map((c) => (
            <li key={c.id}>
              <Link to={collectionPath(c)} className="lib-collection-card">
                <span className="lib-collection-name">{c.name}</span>
                <span className="small muted lib-collection-line">{collectionLine(c)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {making && (
        <CollectionFormDialog space={space} onClose={() => setMaking(false)}
          onDone={(out) => { setMaking(false); navigate(collectionPath(out.collection)); }} />
      )}
    </section>
  );
}
