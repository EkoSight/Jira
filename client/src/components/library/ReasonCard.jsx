import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { HIDDEN_DOCUMENT, isNotFound, problemOf } from '../../lib/library.js';
import { grantsBody, grantsFrom, narrowSpaceWords, ownerPlace } from '../../lib/libraryManage.js';
import { REASON_ACTION_WORDS, REASON_NOTE, reasonButtons, removeDepartmentPlan } from '../../lib/libraryCare.js';
import { Field, Icon, Modal } from '../ui.jsx';
import ArchiveDialog from './ArchiveDialog.jsx';
import { usePanelLink } from './DocRow.jsx';
import { ConfirmDialog } from './FormParts.jsx';
import { useLibraryActions } from './LibraryActions.jsx';
import usePlacePeople from './usePlacePeople.js';
import useReturnFocus from './useReturnFocus.js';

/**
 * A document named by a Needs a look item, loaded when a button needs it
 * (New version, Edit, Move, Fix this link…), with its current version. A
 * document moved away from the reader in the meantime answers like any
 * hidden one.
 */
export function useDocumentLoader() {
  return async (itemId) => {
    try {
      const data = await api.library.item(itemId);
      const current = (data?.versions || []).find((v) => !v.superseded_at && !v.withdrawn_at) || null;
      return { doc: { ...data.item, version: data.item?.version || current, people_summary: data.people_summary }, current, can: data.can || {} };
    } catch (err) {
      throw isNotFound(err) ? new Error(HIDDEN_DOCUMENT) : err;
    }
  };
}

/** "Open the document": its panel over Needs a look. */
export function OpenDocumentLink({ item }) {
  const panel = usePanelLink();
  if (!item?.id) return null;
  return (
    <Link {...panel(item.id)} className="btn btn-sm btn-ghost">
      Open the document
    </Link>
  );
}

/**
 * Give to…: a new owner for a document whose owner was switched off or can
 * no longer see it, chosen only among people who can see where it sits.
 */
export function GiveToDialog({ doc, onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const box = useRef(null);
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const place = ownerPlace(doc, { spaceLimited: true });
  const people = usePlacePeople(doc.space?.id ? { space_id: doc.space.id, folder_id: doc.folder?.id ?? null, ...place } : null);
  const choices = people.list.filter((p) => Number(p.id) !== Number(doc.owner?.id));
  useEffect(() => { requestAnimationFrame(() => box.current?.focus()); }, []);

  const give = async (e) => {
    e?.preventDefault();
    const person = choices.find((p) => String(p.id) === to);
    if (!person) { setError('Choose who owns it now'); return; }
    setBusy(true);
    setError(null);
    try {
      await api.library.updateItem(doc.id, { owner_user_id: Number(person.id) });
      toast.success(`${person.full_name} owns ${doc.title} now`);
      onDone?.();
      onClose();
    } catch (err) {
      setError(isNotFound(err) ? HIDDEN_DOCUMENT : err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Give “${doc.title}” to…`}
      onClose={busy ? () => {} : onClose}
      size="sheet"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="lib-give-to" className="btn btn-primary" disabled={busy || !to}>{busy ? 'Saving…' : 'Give it to them'}</button>
        </>
      )}
    >
      <form id="lib-give-to" className="stack lib-dialog" onSubmit={give} noValidate>
        {error && <div className="lib-error" role="alert">{error}</div>}
        <Field label="New owner" hint="Only people who can see where it sits can own it.">
          <select ref={box} className="input" value={to} onChange={(e) => setTo(e.target.value)} disabled={people.status === 'loading'}>
            <option value="">{people.status === 'loading' ? 'Loading…' : 'Choose a person'}</option>
            {choices.map((p) => <option key={p.id} value={String(p.id)}>{p.full_name}</option>)}
          </select>
        </Field>
        {people.status === 'error' && <p className="small">Could not load who can see it. Close this and try again.</p>}
        {people.status === 'ready' && !choices.length && <p className="small muted">Nobody else can see where it sits. Add someone to the place first.</p>}
      </form>
    </Modal>
  );
}

/**
 * One worked-out reason (from 1b): wider at Google than the space expects,
 * past its end date, an owner switched off or unable to see it, an old
 * draft, a grant to a switched-off department. Each in the server's own
 * words, with what can be done about it. They are worked out every time, so
 * they go away once the document is changed and cannot be marked resolved.
 */
export default function ReasonCard({ reason, space, onChanged }) {
  const toast = useToast();
  const lib = useLibraryActions();
  const loadDocument = useDocumentLoader();
  const panel = usePanelLink();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [giving, setGiving] = useState(null);
  const [archiving, setArchiving] = useState(null);
  const [ask, setAsk] = useState(null); // { grants, preview }
  const buttons = reasonButtons(reason);
  const department = reason.facts?.department;

  const withDocument = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      const loaded = await loadDocument(reason.item.id);
      setBusy(false);
      fn(loaded);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const markCurrent = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.library.updateItem(reason.item.id, { status: 'CURRENT' });
      toast.success('Marked as current');
      onChanged();
    } catch (err) {
      setError(isNotFound(err) ? HIDDEN_DOCUMENT : err.message);
    } finally {
      setBusy(false);
    }
  };

  // a grant to a switched-off department: it comes off the list, through the same preview as Space settings
  const prepareRemove = async () => {
    setBusy(true);
    setError(null);
    try {
      const grants = removeDepartmentPlan(grantsFrom(await api.library.spacePeople(space.id)), department.id);
      const preview = await api.library.previewSpacePeople(space.id, grantsBody(grants));
      // taking a department off only narrows; if it would widen, the list changed meanwhile
      if (Number(preview.adds) > 0) { setError('Who can see this space changed meanwhile. Check the list under Manage.'); return; }
      setAsk({ grants, preview });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const applyRemove = async () => {
    setBusy(true);
    setError(null);
    try {
      // never with confirm_widen: a widening found now is refused by the server (409) and said below
      await api.library.setSpacePeople(space.id, grantsBody(ask.grants));
      toast.success(`The ${department.name} department no longer sees ${space.name}`);
      setAsk(null);
      onChanged();
    } catch (err) {
      setAsk(null);
      setError(problemOf(err)?.code === 'WIDENS_ACCESS' ? 'Who can see it changed since you looked. Try again to see the numbers now.' : err.message);
    } finally {
      setBusy(false);
    }
  };

  const run = (action) => {
    if (action === 'MARK_CURRENT') return markCurrent();
    if (action === 'REMOVE_FROM_SPACE') return prepareRemove();
    return withDocument(({ doc, current }) => {
      if (action === 'MOVE') lib.onMove([doc], { space_id: space.id });
      else if (action === 'NEW_VERSION') lib.onNewVersion(doc);
      else if (action === 'EDIT') lib.onEdit(doc);
      else if (action === 'FIX_LINK' && current) lib.onFixLink(doc, current);
      else if (action === 'ARCHIVE') setArchiving(doc);
      else if (action === 'GIVE_TO') setGiving(doc);
    });
  };

  return (
    <li className={`lib-flag lib-reason ${reason.tone === 'amber' ? 'is-amber' : ''}`}>
      <div className="lib-flag-main">
        <Icon name={reason.item ? 'note' : 'team'} size={18} />
        <div className="grow stack-sm">
          <p className="lib-flag-text">{reason.text}</p>
          {reason.item?.title && <p className="small muted">{reason.item.title}</p>}
          {error && <div className="lib-error" role="alert">{error}</div>}
          <div className="lib-flag-actions">
            {buttons.map((a) => (a === 'CHANGE_SHARING' ? (
              // the sharing answer is changed from the document's two locks
              <Link key={a} {...panel(reason.item.id)} className="btn btn-sm">{REASON_ACTION_WORDS[a]}</Link>
            ) : (
              <button key={a} type="button" className={`btn btn-sm ${a === 'REMOVE_FROM_SPACE' ? 'btn-danger' : ''}`} disabled={busy} onClick={() => run(a)}
                aria-haspopup={['MARK_CURRENT'].includes(a) ? undefined : 'dialog'}>
                {REASON_ACTION_WORDS[a]}
              </button>
            )))}
            {reason.item && <OpenDocumentLink item={reason.item} />}
          </div>
          <p className="small muted">{REASON_NOTE}</p>
        </div>
      </div>

      {giving && <GiveToDialog doc={giving} onClose={() => setGiving(null)} onDone={onChanged} />}
      {archiving && <ArchiveDialog items={[archiving]} onClose={() => setArchiving(null)} onDone={() => { setArchiving(null); onChanged(); }} />}
      {ask && (
        <ConfirmDialog
          title={`Remove the ${department?.name || ''} department from ${space.name}?`}
          confirmLabel={REASON_ACTION_WORDS.REMOVE_FROM_SPACE}
          tone="danger"
          busy={busy}
          onCancel={() => setAsk(null)}
          onConfirm={applyRemove}
        >
          {ask.preview.removes > 0
            ? <p>{narrowSpaceWords(ask.preview, space.name, { verb: 'Remove' })}</p>
            : <p>Nobody loses sight of {space.name}: everyone in it is also named or in another department on its list.</p>}
        </ConfirmDialog>
      )}
    </li>
  );
}
