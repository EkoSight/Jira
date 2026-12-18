import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { ASKED_TOAST, ASK_HINT, ASK_MAX, askPrefill, askProblem, askRefusal } from '../../lib/libraryCare.js';
import { Field, Modal } from '../ui.jsx';
import useReturnFocus from './useReturnFocus.js';

/**
 * Ask for it (anyone who can use the Library), where a search finds
 * nothing: a small box with the words from the search, sent as an in-app
 * notice to the people who manage the Library. It names no space, so it
 * never hints that a hidden document exists.
 *
 * Props: { words (the search), onClose }
 */
export default function AskDialog({ words = '', onClose }) {
  useReturnFocus();
  const toast = useToast();
  const [text, setText] = useState(() => askPrefill(words));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const box = useRef(null);
  useEffect(() => { requestAnimationFrame(() => { box.current?.focus(); box.current?.select(); }); }, []);

  const send = async (e) => {
    e?.preventDefault();
    const problem = askProblem(text);
    if (problem) { setError(problem); box.current?.focus(); return; }
    setBusy(true);
    setError(null);
    try {
      await api.library.ask(text.trim());
      toast.success(ASKED_TOAST);
      onClose();
    } catch (err) {
      setError(askRefusal(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Ask for a document"
      onClose={busy ? () => {} : onClose}
      size="sheet"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="lib-ask" className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Ask'}</button>
        </>
      )}
    >
      <form id="lib-ask" className="stack lib-dialog" onSubmit={send} noValidate>
        {error && <div className="lib-error" role="alert">{error}</div>}
        <Field label="What are you looking for?" hint={`${ASK_HINT} Up to ${ASK_MAX} characters.`}>
          <textarea ref={box} className="input" rows={3} value={text} maxLength={ASK_MAX} onChange={(e) => setText(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}
