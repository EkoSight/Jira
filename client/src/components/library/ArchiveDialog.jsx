import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { Modal } from '../ui.jsx';
import useReturnFocus from './useReturnFocus.js';

/** The plan's words: archiving hides from lists, it does not hide from people. */
export const ARCHIVE_WORDS = 'Archiving keeps it out of lists. It does not change who can see it. To keep it from people, move it to a more private place, or ask a manager to withdraw the version.';

/**
 * Archive one or several documents (POST /items/archive), after a
 * confirmation with Cancel focused. `items` are the ones the person may
 * archive; `left` counts those selected that they may not.
 */
export default function ArchiveDialog({ items, left = 0, onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const cancel = useRef(null);
  const [busy, setBusy] = useState(false);
  const n = items.length;
  useEffect(() => { requestAnimationFrame(() => cancel.current?.focus()); }, []);

  const archive = async () => {
    setBusy(true);
    try {
      await api.library.archiveItems(items.map((i) => i.id));
      toast.success(n === 1 ? 'Archived. The same people can still see it.' : `Archived ${n} documents. The same people can still see them.`);
      onDone?.();
    } catch (err) {
      toast.error(err);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={n === 1 ? `Archive “${items[0]?.title}”?` : `Archive ${n} documents?`}
      onClose={onClose}
      size="sheet"
      footer={(
        <>
          <button ref={cancel} type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={archive} disabled={busy || !n}>{busy ? 'Archiving…' : 'Archive'}</button>
        </>
      )}
    >
      <div className="stack-sm">
        <p>{ARCHIVE_WORDS}</p>
        {left > 0 && (
          <p className="small muted">
            {left === 1 ? '1 of the documents you picked is' : `${left} of the documents you picked are`} not yours to archive, so {left === 1 ? 'it stays' : 'they stay'} as {left === 1 ? 'it is' : 'they are'}.
          </p>
        )}
      </div>
    </Modal>
  );
}
