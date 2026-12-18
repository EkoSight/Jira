import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { problemOf } from '../../lib/library.js';
import { findChoice, moveWords, parsePlaceKey, previewIsFor } from '../../lib/libraryManage.js';
import { Modal } from '../ui.jsx';
import { Callout, PlaceSelect } from './FormParts.jsx';
import usePlaces from './usePlaces.js';
import useReturnFocus from './useReturnFocus.js';

/**
 * Move (plan, "Move"): choose a place the person may add to; before anything
 * moves, the preview says who will gain or lose sight of it. A move that lets
 * more people see a document needs a manager of the space it leaves; for
 * anyone else the words say whom to ask, and Move stays off. When the move
 * widens, Cancel has the focus.
 *
 * Props: { items: [document rows], space_id?, initialTarget?, onClose, onDone }.
 * initialTarget (a placeKey, such as 'f:4:12') is the place already chosen
 * when a drag dropped the documents on a folder: the preview and every
 * confirmation are the same as when it is picked here.
 */
export default function MoveDialog({ items = [], initialTarget = '', onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const places = usePlaces();
  const cancel = useRef(null);
  const [target, setTarget] = useState(initialTarget || '');
  const [preview, setPreview] = useState({ status: 'idle', data: null, error: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ids = items.map((i) => i.id);
  const n = items.length;
  const loadingFolders = places.status === 'loading' || places.spaces.some((s) => s.folders === null);

  useEffect(() => { requestAnimationFrame(() => document.getElementById('lib-move-place')?.focus()); }, []);

  const place = parsePlaceKey(target);
  const choice = findChoice(places.choices, place);

  // only the answer to the latest question counts: a slow answer for a place
  // chosen earlier must never be shown (or confirmed) for the place chosen now
  const asking = useRef(0);
  const ask = async (p, key = target) => {
    const mine = ++asking.current;
    if (!p) { setPreview({ status: 'idle', data: null, error: null, key: null }); return null; }
    setPreview({ status: 'loading', data: null, error: null, key });
    try {
      const data = await api.library.previewMove({ item_ids: ids, space_id: p.space_id, ...(p.folder_id ? { folder_id: p.folder_id } : {}) });
      if (mine !== asking.current) return null;
      setPreview({ status: 'ready', data, error: null, key });
      return data;
    } catch (err) {
      if (mine === asking.current) setPreview({ status: 'error', data: null, error: err, key });
      return null;
    }
  };

  useEffect(() => { setError(''); ask(place, target); }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  // the numbers on screen are for the place chosen now, or they are not shown
  const current = preview.status === 'ready' && preview.key === target && previewIsFor(preview.data, place);
  const shown = current ? preview.data : null;
  // the spaces the documents leave that the person does not manage (the server's needs_manager_spaces comes first)
  const needManager = (shown?.from || [])
    .filter((f) => places.spaces.find((s) => Number(s.id) === Number(f.space?.id))?.my_role !== 'MANAGE')
    .map((f) => f.space?.name)
    .filter(Boolean);
  const words = shown ? moveWords({ ...shown, to: { ...shown.to, place: shown.to?.place || choice?.label } }, { needManager }) : null;

  useEffect(() => {
    if (words?.widens) requestAnimationFrame(() => cancel.current?.focus());
  }, [words?.widens, words?.text]);

  const move = async () => {
    if (!place || !words || words.blocked || !current) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.library.moveItems({
        item_ids: ids, space_id: place.space_id, ...(place.folder_id ? { folder_id: place.folder_id } : {}), ...(words.widens ? { confirm_widen: true } : {}),
      });
      const moved = Number(result?.moved) || 0;
      toast.success(moved === 1 ? `Moved to ${choice?.label || 'its new place'}` : `Moved ${moved} documents to ${choice?.label || 'their new place'}`);
      onDone?.(result);
    } catch (err) {
      const p = problemOf(err);
      if (p?.code === 'WIDENS_ACCESS') {
        // someone changed who can see it meanwhile: show the new numbers before asking again
        await ask(place, target);
        setError('Who can see it changed since you looked. Check the numbers again.');
      } else {
        setError(err.message);
      }
      setBusy(false);
    }
  };

  return (
    <Modal
      title={n === 1 ? `Move “${items[0]?.title}”` : `Move ${n} documents`}
      onClose={onClose}
      size="sheet"
      footer={(
        <>
          <button ref={cancel} type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={move} disabled={busy || !words || words.blocked || !current}>
            {busy ? 'Moving…' : 'Move'}
          </button>
        </>
      )}
    >
      <div className="stack lib-dialog">
        <PlaceSelect id="lib-move-place" label="Move to" choices={places.choices} value={target} onChange={setTarget} loading={loadingFolders} />
        {places.status === 'error' && <div className="small">Could not load your places. <button type="button" className="btn-link" onClick={places.retry}>Try again</button></div>}
        {preview.status === 'loading' && <p className="small muted" aria-live="polite">Working out who would see {n === 1 ? 'it' : 'them'}…</p>}
        {preview.status === 'error' && <div className="lib-error" role="alert">{preview.error?.message || 'Could not check this move.'}</div>}
        {words && (
          <div aria-live="polite">
            <Callout tone={words.tone === 'warning' ? 'warning' : 'neutral'} icon={words.widens ? 'alert' : 'lock'}>{words.text}</Callout>
          </div>
        )}
        {error && <div className="lib-error" role="alert">{error}</div>}
        <p className="small muted">Moving changes who can find {n === 1 ? 'it' : 'them'} in TaskFlow. It does not change sharing in Google or Canva.</p>
      </div>
    </Modal>
  );
}
