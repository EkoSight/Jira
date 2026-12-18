import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { isPhoneLike, placePath, typeName, writeClipboard } from '../../lib/library.js';
import {
  COLLECTION_DESCRIPTION_MAX, COLLECTION_NAME_MAX, collectionGmailUrl, collectionLinks, collectionMailtoUrl, collectionTextProblem,
  collectionWhatsappUrl, limitedWords, notIn, shareText,
} from '../../lib/libraryCollections.js';
import { Field, Icon, Modal, Spinner } from '../ui.jsx';
import TypeTile from './TypeTile.jsx';
import { GMAIL_WORDS } from './ShareMenu.jsx';
import { useItemActions } from './useItemActions.js';
import useReturnFocus from './useReturnFocus.js';

/**
 * New collection, or Rename (the name and description of one). A collection
 * belongs to its space: everyone who can see the space sees it, and each of
 * them sees only the documents in it they can see.
 */
export function CollectionFormDialog({ space, collection = null, onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const input = useRef(null);
  const [name, setName] = useState(collection?.name || '');
  const [description, setDescription] = useState(collection?.description || '');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { requestAnimationFrame(() => input.current?.focus()); }, []);

  const save = async (e) => {
    e?.preventDefault();
    const problem = collectionTextProblem({ name, description });
    if (problem) { setError(problem); input.current?.focus(); return; }
    setBusy(true);
    setError(null);
    const body = { name: name.trim(), description: description.trim() || null };
    try {
      const out = collection
        ? await api.library.updateCollection(collection.id, body)
        : await api.library.createCollection({ space_id: space.id, ...body });
      toast.success(collection ? 'Collection saved' : `Collection “${body.name}” made`);
      onDone?.(out);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={collection ? 'Rename the collection' : 'New collection'}
      onClose={onClose}
      size="sheet"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="lib-collection-form" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : collection ? 'Save' : 'Make collection'}
          </button>
        </>
      )}
    >
      <form id="lib-collection-form" className="stack lib-dialog" onSubmit={save}>
        {!collection && (
          <p className="small muted" style={{ margin: 0 }}>
            In {space?.name}. Everyone who can see this space sees the collection, and only the documents in it they can see.
          </p>
        )}
        <Field label="Name" error={error}>
          <input ref={input} className="input" value={name} maxLength={COLLECTION_NAME_MAX} onChange={(e) => { setError(null); setName(e.target.value); }}
            autoComplete="off" placeholder="For example, Investor pack" />
        </Field>
        <Field label="Description (optional)">
          <textarea className="input" rows={2} value={description} maxLength={COLLECTION_DESCRIPTION_MAX}
            onChange={(e) => { setError(null); setDescription(e.target.value); }} />
        </Field>
      </form>
    </Modal>
  );
}

/**
 * Add documents: documents of the collection's space that the person can
 * see, found by a search (or the first ones by title), each ticked.
 */
export function AddDocumentsDialog({ collection, items = [], onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const input = useRef(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState({ status: 'loading', rows: [], error: null });
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const spaceId = collection.space?.id;
  useEffect(() => { requestAnimationFrame(() => input.current?.focus()); }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    const text = q.trim();
    const timer = setTimeout(() => {
      setFound((f) => ({ ...f, status: 'loading' }));
      const ask = text.length >= 2
        ? api.library.search({ q: text, space_id: spaceId, limit: 30 }, { signal: ctrl.signal })
        : api.library.items({ space_id: spaceId, within: 1, sort: 'title', limit: 50 }, { signal: ctrl.signal });
      ask.then((r) => setFound({ status: 'ready', rows: r?.items || [], error: null }))
        .catch((err) => { if (err?.name !== 'AbortError') setFound({ status: 'error', rows: [], error: err }); });
    }, text ? 250 : 0);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [q, spaceId]);

  const rows = notIn(found.rows, items).filter((r) => !r.archived);
  const toggle = (id) => setPicked((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const add = async () => {
    if (!picked.size) return;
    setBusy(true);
    try {
      const out = await api.library.addToCollection(collection.id, [...picked]);
      toast.success(out.added === 1 ? 'Added 1 document' : `Added ${out.added} documents`);
      onDone?.(out);
    } catch (err) {
      toast.error(err);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Add documents to “${collection.name}”`}
      onClose={onClose}
      size="sheet"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={add} disabled={busy || !picked.size}>
            {busy ? 'Adding…' : picked.size ? `Add (${picked.size})` : 'Add'}
          </button>
        </>
      )}
    >
      <div className="stack lib-dialog">
        <label className="field"><span className="field-label">Find a document in {collection.space?.name}</span>
          <input ref={input} className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} placeholder="Type two letters or more" />
        </label>
        {found.status === 'loading' && <Spinner label="Looking" />}
        {found.status === 'error' && <div className="lib-error" role="alert">{found.error?.message || 'Could not search just now.'}</div>}
        {found.status === 'ready' && !rows.length && <p className="small muted" style={{ margin: 0 }}>Nothing more you can see in this space matches.</p>}
        {rows.length > 0 && (
          <ul className="lib-coll-pick" aria-label="Documents">
            {rows.map((r) => (
              <li key={r.id}>
                <label className={`lib-coll-pick-row ${picked.has(r.id) ? 'is-on' : ''}`}>
                  <input type="checkbox" checked={picked.has(r.id)} onChange={() => toggle(r.id)} />
                  <TypeTile version={r.version} size={28} />
                  <span className="grow lib-coll-pick-text">
                    <span className="lib-coll-pick-title">{r.title}</span>
                    <span className="small muted truncate">{[typeName(r.version), placePath(r)].filter(Boolean).join(' · ')}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          Only documents of this space can be added. People who cannot see a document where it sits will not see it in the collection.
        </p>
      </div>
    </Modal>
  );
}

/**
 * Share… for a whole collection: the person's own Gmail, email app or
 * WhatsApp with every link the reader can see, or the phone's share sheet.
 * TaskFlow sends nothing.
 */
export function CollectionShareMenu({ collection, items, onClose }) {
  useReturnFocus();
  const toast = useToast();
  const actions = useItemActions();
  const first = useRef(null);
  const phone = isPhoneLike();
  const text = shareText(collection.name, items);
  const warn = limitedWords(items);
  const canShareSheet = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  useEffect(() => { requestAnimationFrame(() => first.current?.focus()); }, []);
  const usedAll = (action) => { for (const i of items) if (i.version?.url) api.library.used(i.id, action); };

  if (!text.count) {
    return (
      <Modal title="Share" onClose={onClose} size="sheet">
        <p className="small">None of these documents has a link right now, so there is nothing to share.</p>
      </Modal>
    );
  }

  const copyLinks = async () => {
    const block = collectionLinks(items);
    try {
      await writeClipboard({ plain: block.plain });
    } catch (err) {
      toast.error(err.message);
      return;
    }
    usedAll('COPY');
    toast.success(`Copied ${block.count === 1 ? '1 link' : `${block.count} links`}${block.skipped ? ` · ${block.skipped} without a link left out` : ''}`);
    onClose();
  };
  const sheet = async () => {
    if (canShareSheet) {
      try {
        await navigator.share({ title: text.subject, text: text.body });
        usedAll('SHARE');
        onClose();
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    try {
      await writeClipboard({ plain: text.body });
    } catch (err) {
      toast.error(err.message);
      return;
    }
    usedAll('COPY');
    toast.info('This app has no share menu here, so the links were copied. Paste them where you want to send them.');
    onClose();
  };

  return (
    <Modal title={`Share “${collection.name}”`} onClose={onClose} size="sheet">
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>
          {text.count === 1 ? '1 document' : `${text.count} documents`} you can see{text.skipped ? ` (${text.skipped} without a link left out)` : ''}.
        </p>
        {warn && (
          <div className="lib-callout" role="note">
            <Icon name="lock" size={15} />
            <span>{warn}</span>
          </div>
        )}
        <div className="lib-share-list">
          {phone && (
            <button ref={first} type="button" className="lib-share-option" onClick={sheet}>
              <Icon name="share" size={18} />
              <span className="grow">
                <span className="lib-share-name">Share…</span>
                <span className="lib-share-hint">{canShareSheet ? 'Opens your phone’s share menu' : 'Copies the links, because this app has no share menu'}</span>
              </span>
            </button>
          )}
          {!phone && (
            <a ref={first} className="lib-share-option" href={collectionGmailUrl(collection.name, items)} target="_blank" rel="noopener noreferrer"
              onClick={() => { usedAll('EMAIL'); onClose(); }}>
              <Icon name="mail" size={18} />
              <span className="grow">
                <span className="lib-share-name">Open in Gmail <Icon name="external" size={12} /></span>
                <span className="lib-share-hint">A new message with every link, in the account you last used here</span>
              </span>
            </a>
          )}
          <a className="lib-share-option" href={collectionMailtoUrl(collection.name, items)} onClick={() => { usedAll('EMAIL'); onClose(); }}>
            <Icon name="send" size={18} />
            <span className="grow">
              <span className="lib-share-name">{phone ? 'Email' : 'Other email'}</span>
              <span className="lib-share-hint">Opens your email app with the links</span>
            </span>
          </a>
          <a className="lib-share-option" href={collectionWhatsappUrl(collection.name, items, { phone })} target="_blank" rel="noopener noreferrer"
            onClick={() => { usedAll('SHARE'); onClose(); }}>
            <Icon name="phone" size={18} />
            <span className="grow">
              <span className="lib-share-name">WhatsApp</span>
              <span className="lib-share-hint">Opens your own WhatsApp. TaskFlow sends nothing.</span>
            </span>
          </a>
          <button type="button" className="lib-share-option" onClick={async () => { if (await actions.copyForEmail(items)) onClose(); }}>
            <Icon name="copy" size={18} />
            <span className="grow">
              <span className="lib-share-name">Copy for email</span>
              <span className="lib-share-hint">Every title as a clickable link, ready to paste into Gmail</span>
            </span>
          </button>
          <button type="button" className="lib-share-option" onClick={copyLinks}>
            <Icon name="link" size={18} />
            <span className="grow">
              <span className="lib-share-name">Copy links</span>
              <span className="lib-share-hint">The bare addresses, one per line</span>
            </span>
          </button>
        </div>
        <p className="small muted">{GMAIL_WORDS}</p>
      </div>
    </Modal>
  );
}
