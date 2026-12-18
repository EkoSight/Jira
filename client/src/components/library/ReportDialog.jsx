import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { HIDDEN_DOCUMENT, isNotFound } from '../../lib/library.js';
import { REPORTED_TOAST, REPORT_REASONS, reportBody, reportProblem } from '../../lib/libraryCare.js';
import { Field, Modal } from '../ui.jsx';
import { ChoiceChips } from './FormParts.jsx';
import useReturnFocus from './useReturnFocus.js';

/**
 * Report a problem (anyone who can see the document): one of four reasons
 * and an optional note. The space's managers see it under Needs a look; it
 * clears when an editor fixes the link, adds a version or presses Resolved.
 *
 * Props: { item: { id, title }, onClose, onDone? }
 */
export default function ReportDialog({ item, onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const box = useRef(null);
  useEffect(() => { requestAnimationFrame(() => box.current?.querySelector('input')?.focus()); }, []);

  const send = async (e) => {
    e?.preventDefault();
    const problem = reportProblem({ reason, note });
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    try {
      await api.library.report(item.id, reportBody({ reason, note }));
      toast.success(REPORTED_TOAST);
      onDone?.();
      onClose();
    } catch (err) {
      setError(isNotFound(err) ? HIDDEN_DOCUMENT : err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Report a problem"
      onClose={busy ? () => {} : onClose}
      size="sheet"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="lib-report" className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Report'}</button>
        </>
      )}
    >
      <form id="lib-report" className="stack lib-dialog" onSubmit={send} noValidate>
        <p className="small muted">About <strong>{item.title}</strong>. The space’s managers see it under Needs a look.</p>
        {error && <div className="lib-error" role="alert">{error}</div>}
        <div ref={box}>
          <ChoiceChips name="lib-report-reason" legend="What is wrong?" value={reason} options={REPORT_REASONS} onChange={setReason} />
        </div>
        <Field label="Note (optional)" hint="Leave web addresses out.">
          <textarea className="input" rows={3} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}
