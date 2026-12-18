import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { SEND_MAX, SEND_NOTE_MAX, sendLabel, sendProblem, togglePick } from '../../lib/libraryWork.js';
import { Avatar, Modal, Spinner } from '../ui.jsx';
import useReturnFocus from './useReturnFocus.js';

/**
 * Send to a colleague: a notice in their TaskFlow bell, "Ana Example sent you
 * a document: …", with a note. Only people who can see the document now are
 * listed (the server checks again when it sends, and the bell when it is
 * read). It never goes to Google Chat or email, and nothing is shared at
 * Google or Canva.
 *
 * Props: { item (a document row), onClose, onDone }
 */
export default function SendDialog({ item, onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const search = useRef(null);
  const [q, setQ] = useState('');
  const [people, setPeople] = useState({ status: 'loading', rows: [], error: null });
  const [chosen, setChosen] = useState([]);
  const [names, setNames] = useState(() => new Map());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { requestAnimationFrame(() => search.current?.focus()); }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setPeople((p) => ({ ...p, status: 'loading' }));
      api.library.sendPeople(item.id, q.trim() ? { q: q.trim() } : {}, { signal: ctrl.signal })
        .then((r) => setPeople({ status: 'ready', rows: r?.people || [], error: null }))
        .catch((err) => { if (err?.name !== 'AbortError') setPeople({ status: 'error', rows: [], error: err }); });
    }, q ? 250 : 0);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [item.id, q]);

  const pick = (p) => {
    setError('');
    setNames((m) => new Map(m).set(p.id, p.full_name));
    setChosen((c) => togglePick(c, p.id));
  };
  const problem = sendProblem(chosen, note);

  const send = async () => {
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError('');
    try {
      const r = await api.library.sendTo(item.id, { user_ids: chosen, note: note.trim() || null });
      toast.success(r?.message || 'Sent. It is in their bell in TaskFlow.');
      onDone?.(r);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Send “${item.title}” to a colleague`}
      onClose={onClose}
      size="sheet"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={send} disabled={busy || !chosen.length}>{busy ? 'Sending…' : sendLabel(chosen.length)}</button>
        </>
      )}
    >
      <div className="stack lib-dialog lib-send">
        <p className="small muted" style={{ margin: 0 }}>
          It goes to their bell in TaskFlow, not to Chat or email. Only people who can see this document are listed. It does not change sharing at Google or Canva.
        </p>
        <label className="field">
          <span className="field-label">Find a colleague</span>
          <input ref={search} className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a name" maxLength={100} />
        </label>
        {chosen.length > 0 && (
          <div className="lib-send-chosen" aria-live="polite">
            <span className="small muted">To:</span>
            {chosen.map((id) => (
              <button key={id} type="button" className="lib-chip is-on" onClick={() => setChosen((c) => c.filter((x) => x !== id))} aria-label={`Remove ${names.get(id) || 'this person'}`}>
                {names.get(id) || 'Someone'} <span aria-hidden="true">×</span>
              </button>
            ))}
          </div>
        )}
        {people.status === 'loading' && <Spinner label="Finding people who can see it" />}
        {people.status === 'error' && <div className="lib-error" role="alert">{people.error?.message || 'Could not load the people.'}</div>}
        {people.status === 'ready' && !people.rows.length && (
          <p className="small muted">{q ? 'Nobody by that name can see this document.' : 'Nobody else can see this document yet.'}</p>
        )}
        {people.status === 'ready' && people.rows.length > 0 && (
          <ul className="lib-send-people" aria-label="People who can see it">
            {people.rows.map((p) => {
              const on = chosen.includes(p.id);
              return (
                <li key={p.id}>
                  <label className={`lib-send-person ${on ? 'is-on' : ''}`}>
                    <input type="checkbox" checked={on} onChange={() => pick(p)} disabled={!on && chosen.length >= SEND_MAX} />
                    <Avatar userId={p.id} name={p.full_name} color={p.avatar_color} size={24} />
                    <span className="grow lib-send-name">{p.full_name}{p.department && <span className="small muted"> · {p.department}</span>}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        <label className="field">
          <span className="field-label">Note (optional)</span>
          <textarea className="input" rows={2} maxLength={SEND_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why you are sending it" />
        </label>
        {error && <div className="lib-error" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}
