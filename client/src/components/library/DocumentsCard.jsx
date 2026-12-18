import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { useLoad } from '../../lib/useLoad.js';
import { useLibraryAccess } from '../../lib/useLibraryAccess.js';
import { placePath, typeName } from '../../lib/library.js';
import { Icon, Modal, Spinner } from '../ui.jsx';
import TypeTile from './TypeTile.jsx';
import useReturnFocus from './useReturnFocus.js';

/** Find a library document the person can see, to link here. */
function DocumentPicker({ linked, onPick, onClose }) {
  useReturnFocus();
  const input = useRef(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState({ status: 'idle', items: [], error: null });
  useEffect(() => { requestAnimationFrame(() => input.current?.focus()); }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setFound({ status: 'idle', items: [], error: null }); return undefined; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setFound((f) => ({ ...f, status: 'loading' }));
      api.library.search({ q: q.trim(), limit: 20 }, { signal: ctrl.signal })
        .then((r) => setFound({ status: 'ready', items: r?.items || [], error: null }))
        .catch((err) => { if (err?.name !== 'AbortError') setFound({ status: 'error', items: [], error: err }); });
    }, 250);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [q]);
  const taken = new Set(linked.map((d) => d.id));
  const items = found.items.filter((i) => !taken.has(i.id));
  return (
    <Modal title="Link a document from the Library" onClose={onClose} size="sheet" footer={<button type="button" className="btn" onClick={onClose}>Cancel</button>}>
      <div className="stack lib-dialog">
        <label className="field"><span className="field-label">Find a document</span>
          <input ref={input} className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type two letters or more" maxLength={200} />
        </label>
        {found.status === 'loading' && <Spinner label="Looking" />}
        {found.status === 'error' && <div className="lib-error" role="alert">{found.error?.message || 'Could not search just now.'}</div>}
        {found.status === 'ready' && !items.length && <p className="small muted">No document you can see matches.</p>}
        {items.length > 0 && (
          <ul className="lib-pick-list">
            {items.map((i) => (
              <li key={i.id}>
                <button type="button" className="lib-pick" onClick={() => onPick(i)}>
                  <TypeTile version={i.version} size={24} />
                  <span className="grow" style={{ minWidth: 0 }}>
                    <span className="truncate" style={{ display: 'block' }}>{i.title}</span>
                    <span className="small muted truncate" style={{ display: 'block' }}>{placePath(i)}</span>
                  </span>
                  <Icon name="link" size={13} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="small muted" style={{ margin: 0 }}>The link shows only to people who can see both this record and the document.</p>
      </div>
    </Modal>
  );
}

/**
 * The Documents card on a record (a task, an organization, a lead, a deal or
 * application, a project, a goal, a meeting): the library documents linked to
 * it that the reader can see. Shown only while the Library shows for them; a
 * record they cannot see, or an empty card they cannot add to, shows nothing.
 *
 * Props: { type: 'TASK'|'ACCOUNT'|…, id, compact? }
 */
export default function DocumentsCard({ type, id, compact = false }) {
  const access = useLibraryAccess();
  const toast = useToast();
  const location = useLocation();
  const on = Boolean(access.on && access.shows && id);
  const load = useLoad((signal) => api.library.recordDocuments(type, id, { signal }), [type, id, on], { enabled: on });
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!on || load.status === 'error') return null;
  const docs = load.data?.documents || [];

  const change = async (fn, words) => {
    setBusy(true);
    try { await fn(); toast.success(words); load.reload(); } catch (err) { toast.error(err); } finally { setBusy(false); }
  };

  return (
    <section className={`lib-docs-card ${compact ? 'is-compact' : 'card'}`} aria-labelledby={`lib-docs-${type}-${id}`}>
      <div className="lib-docs-card-head">
        <h2 id={`lib-docs-${type}-${id}`} className="lib-subhead"><Icon name="folder" size={13} /> Documents</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicking(true)} disabled={busy}><Icon name="plus" size={12} /> Link a document</button>
      </div>
      {load.status === 'loading' && <Spinner label="Loading the documents" />}
      {load.status === 'ready' && !docs.length && <p className="small muted lib-docs-card-empty">No library document linked that you can see.</p>}
      {docs.length > 0 && (
        <ul className="lib-docs-card-list">
          {docs.map((d) => (
            <li key={d.link_id} className="lib-docs-card-row">
              <TypeTile version={d.version} size={24} />
              <span className="grow" style={{ minWidth: 0 }}>
                <Link to={`/library/d/${d.id}`} state={{ background: location }} className="lib-row-title truncate" style={{ display: 'block' }}>{d.title}</Link>
                <span className="small muted truncate" style={{ display: 'block' }}>{[typeName(d.version), placePath(d)].filter(Boolean).join(' · ')}</span>
              </span>
              {d.can_end && (
                <button type="button" className="btn btn-ghost btn-sm" disabled={busy} aria-label={`Unlink ${d.title}`}
                  onClick={() => change(() => api.library.unlinkFromRecord(type, id, d.link_id), 'Unlinked')}>Unlink</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {picking && (
        <DocumentPicker linked={docs} onClose={() => setPicking(false)}
          onPick={(doc) => { setPicking(false); change(() => api.library.linkFromRecord(type, id, doc.id), `Linked ${doc.title}`); }} />
      )}
    </section>
  );
}
