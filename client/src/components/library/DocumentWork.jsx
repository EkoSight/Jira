import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { useLoad } from '../../lib/useLoad.js';
import {
  KEY_DATE_KINDS, KEY_DATE_LABELS, KEY_NOTE_MAX, REMIND_DAYS_MAX, blankKeyDate, dateTone, dayWords, groupRecords, keyDateBody, keyDateForm,
  keyDateProblem, remindWords, whenWords,
} from '../../lib/libraryWork.js';
import { alsoLinkedLine } from '../../lib/libraryCollections.js';
import RemindMe from '../workspace/RemindMe.jsx';
import { Badge, Icon, Modal, Spinner } from '../ui.jsx';
import useReturnFocus from './useReturnFocus.js';

/** Add or change a key date. */
function KeyDateDialog({ item, keyDate, onClose, onSaved }) {
  useReturnFocus();
  const [form, setForm] = useState(() => (keyDate ? keyDateForm(keyDate) : blankKeyDate()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (e) => { setError(''); setForm((f) => ({ ...f, [key]: e.target.value })); };
  useEffect(() => { requestAnimationFrame(() => document.getElementById('lib-key-kind')?.focus()); }, []);
  const save = async () => {
    const problem = keyDateProblem(form);
    if (problem) { setError(problem); return; }
    setBusy(true);
    try {
      const out = keyDate ? await api.library.updateKeyDate(item.id, keyDate.id, keyDateBody(form)) : await api.library.addKeyDate(item.id, keyDateBody(form));
      onSaved(out);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal title={keyDate ? 'Change the key date' : 'Add a key date'} onClose={onClose} size="sheet"
      footer={<><button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button><button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <div className="stack lib-dialog">
        <div className="lib-form-row">
          <label className="field"><span className="field-label">What it is</span>
            <select id="lib-key-kind" className="input" value={form.kind} onChange={set('kind')}>
              {KEY_DATE_KINDS.map((k) => <option key={k} value={k}>{KEY_DATE_LABELS[k]}</option>)}
            </select>
          </label>
          <label className="field"><span className="field-label">Date</span>
            <input className="input" type="date" value={form.due_on} onChange={set('due_on')} required />
          </label>
        </div>
        <label className="field"><span className="field-label">Remind how many days before</span>
          <input className="input" type="number" min={0} max={REMIND_DAYS_MAX} inputMode="numeric" value={form.remind_days} onChange={set('remind_days')} />
        </label>
        <label className="field"><span className="field-label">Note (optional)</span>
          <input className="input" maxLength={KEY_NOTE_MAX} value={form.note} onChange={set('note')} placeholder="What has to be done" />
        </label>
        <p className="small muted" style={{ margin: 0 }}>
          The owner and the people who follow its dates get a reminder in TaskFlow. In Chat and email the title and the note are left out when the document sits in a limited place.
        </p>
        {error && <div className="lib-error" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}

/** Link the document to a record (a task, an organization, a deal…) the person can see. */
export function RecordPicker({ linked = [], onPick, onClose, title = 'Link to a record' }) {
  useReturnFocus();
  const input = useRef(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState({ status: 'idle', results: [], error: null });
  useEffect(() => { requestAnimationFrame(() => input.current?.focus()); }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setFound({ status: 'idle', results: [], error: null }); return undefined; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setFound((f) => ({ ...f, status: 'loading' }));
      api.library.searchRecords({ q: q.trim() }, { signal: ctrl.signal })
        .then((r) => setFound({ status: 'ready', results: r?.results || [], error: null }))
        .catch((err) => { if (err?.name !== 'AbortError') setFound({ status: 'error', results: [], error: err }); });
    }, 250);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [q]);
  const groups = groupRecords(found.results, linked);
  return (
    <Modal title={title} onClose={onClose} size="sheet" footer={<button type="button" className="btn" onClick={onClose}>Cancel</button>}>
      <div className="stack lib-dialog">
        <label className="field"><span className="field-label">Find a task, organization, lead, deal, application, project, goal or meeting</span>
          <input ref={input} className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type two letters or more" maxLength={100} />
        </label>
        {found.status === 'loading' && <Spinner label="Looking" />}
        {found.status === 'error' && <div className="lib-error" role="alert">{found.error?.message || 'Could not search just now.'}</div>}
        {found.status === 'ready' && !groups.length && <p className="small muted">Nothing you can see matches.</p>}
        {groups.map((g) => (
          <section key={g.type} className="lib-pick-group" aria-label={g.label}>
            <h3 className="lib-subhead">{g.label}</h3>
            <ul className="lib-pick-list">
              {g.rows.map((r) => (
                <li key={`${r.type}:${r.id}`}>
                  <button type="button" className="lib-pick" onClick={() => onPick(r)}>
                    <span className="grow truncate">{r.label}</span>
                    <Icon name="link" size={13} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <p className="small muted" style={{ margin: 0 }}>The link shows only to people who can see both the document and the record.</p>
      </div>
    </Modal>
  );
}

/**
 * (4) Also linked from: where this document's address already appears in
 * TaskFlow (a task's attached link, an organization's links, a deal's
 * agreement…), read-only. Each record shows only to people who can see it
 * under its own rule; the server leaves out the rest and counts none of them.
 */
export function AlsoLinkedFrom({ doc }) {
  const load = useLoad((signal) => api.library.alsoLinked(doc.id, { signal }), [doc.id, doc.version?.id]);
  const hits = load.data?.hits || [];
  return (
    <section className="lib-section" aria-labelledby="lib-also-head">
      <h3 id="lib-also-head" className="lib-subhead"><Icon name="link" size={13} /> Also linked from</h3>
      {load.status === 'loading' && !load.data && <Spinner label="Looking for the same link elsewhere" />}
      {load.status === 'error' && !load.data && (
        <div className="small">Could not look just now. <button type="button" className="btn-link" onClick={load.retry}>Try again</button></div>
      )}
      {load.data && !hits.length && <p className="small muted" style={{ margin: 0 }}>Not saved anywhere else you can see.</p>}
      {hits.length > 0 && (
        <ul className="lib-used lib-also">
          {hits.map((h) => (
            <li key={`${h.type}:${h.id}`} className="lib-also-row">
              <Link to={h.url} className="lib-used-link lib-also-link">{h.label}</Link>
              <span className="small muted">{alsoLinkedLine(h)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        The same file saved as a link on a task, an organization, a deal, an application or a meeting. Only records you can see are shown. Nothing changes here.
      </p>
    </section>
  );
}

/**
 * The work around a document, in its panel: key dates (patents and
 * trademarks), Follow its dates and Remind me, and Where it's used.
 * Everything here starts from what the reader can see.
 */
export default function DocumentWork({ doc, onChanged }) {
  const toast = useToast();
  const load = useLoad((signal) => api.library.work(doc.id, { signal }), [doc.id, doc.kind, doc.owner?.id, doc.space?.id, doc.folder?.id, doc.archived]);
  const data = load.data;
  const [editing, setEditing] = useState(null); // { keyDate|null }
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async (fn, words) => {
    setBusy(true);
    try {
      await fn();
      if (words) toast.success(words);
      load.reload();
      onChanged?.();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  if (load.status === 'loading' && !data) return <Spinner label="Loading its dates and links" />;
  if (load.status === 'error' && !data) {
    return <div className="small">Could not load its dates and links. <button type="button" className="btn-link" onClick={load.retry}>Try again</button></div>;
  }
  if (!data) return null;
  const keyDates = data.key_dates || [];
  const links = data.links || [];
  const showKeys = data.can?.add_dates || keyDates.length > 0;

  return (
    <>
      {showKeys && (
        <section className="lib-section" aria-labelledby="lib-keys-head">
          <div className="row-between wrap">
            <h3 id="lib-keys-head" className="lib-subhead"><Icon name="calendar" size={13} /> Key dates</h3>
            {data.can?.add_dates && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing({ keyDate: null })}><Icon name="plus" size={12} /> Add a key date</button>}
          </div>
          {!keyDates.length && <p className="small muted" style={{ margin: 0 }}>None yet. Add a filing, a reply due, a hearing or a renewal, each with its own reminder.</p>}
          {keyDates.length > 0 && (
            <ul className="lib-keys">
              {keyDates.map((k) => (
                <li key={k.id} className={`lib-key ${k.done ? 'is-done' : ''}`}>
                  <div className="grow">
                    <div className="row wrap" style={{ gap: 6 }}>
                      <strong>{k.label}</strong>
                      <span>{dayWords(k.due_on)}</span>
                      {k.done ? <Badge>Done</Badge> : <Badge tone={dateTone(k.in_days)}>{whenWords(k.in_days)}</Badge>}
                    </div>
                    <div className="small muted">{k.done ? `Marked done${k.done_by ? ` by ${k.done_by.full_name}` : ''}` : remindWords(k.remind_days)}</div>
                    {k.note && <div className="small lib-key-note">{k.note}</div>}
                  </div>
                  {data.can?.edit_dates && (
                    <div className="lib-key-tools">
                      <button type="button" className="btn btn-ghost btn-sm" disabled={busy}
                        onClick={() => run(() => api.library.updateKeyDate(doc.id, k.id, { done: !k.done }), k.done ? 'Opened again' : 'Marked done')}
                        aria-label={`${k.done ? 'Not done' : 'Mark done'}: ${k.label}`}>
                        <Icon name="check" size={13} /> {k.done ? 'Not done' : 'Done'}
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing({ keyDate: k })} aria-label={`Change ${k.label}`}>Change</button>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={busy}
                        onClick={() => run(() => api.library.endKeyDate(doc.id, k.id), 'Key date removed')} aria-label={`Remove ${k.label}`}>Remove</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="lib-section" aria-labelledby="lib-follow-head">
        <h3 id="lib-follow-head" className="lib-subhead"><Icon name="bell" size={13} /> Reminders</h3>
        <div className="lib-follow">
          <label className="check lib-follow-switch">
            <input type="checkbox" checked={Boolean(data.watching)} disabled={busy}
              onChange={(e) => run(() => (e.target.checked ? api.library.follow(doc.id) : api.library.unfollow(doc.id)),
                e.target.checked ? 'You will get its date reminders too' : 'You no longer follow its dates')} />
            <span>Follow its dates</span>
          </label>
          <RemindMe entityType="LIBRARY_ITEM" entityId={doc.id} label="Remind me" className="btn btn-sm" />
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          The owner gets its date reminders; following adds you, while you can see it. Remind me is a reminder for you alone, at the time you choose.
        </p>
      </section>

      <section className="lib-section" aria-labelledby="lib-used-head">
        <div className="row-between wrap">
          <h3 id="lib-used-head" className="lib-subhead"><Icon name="link" size={13} /> Where it’s used</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicking(true)}><Icon name="plus" size={12} /> Link to a record</button>
        </div>
        {!links.length && <p className="small muted" style={{ margin: 0 }}>Not linked to a record you can see.</p>}
        {links.length > 0 && (
          <ul className="lib-used">
            {links.map((l) => (
              <li key={l.id} className="lib-used-row">
                <Badge>{l.word}</Badge>
                <Link to={l.url} className="grow truncate lib-used-link">{l.label}</Link>
                {l.can_end && (
                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy} aria-label={`Unlink ${l.label}`}
                    onClick={() => run(() => api.library.endLink(doc.id, l.id), 'Unlinked')}>Unlink</button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="small muted" style={{ margin: 0 }}>Each link shows only to people who can see both the document and the record.</p>
      </section>

      <AlsoLinkedFrom doc={doc} />

      {editing && (
        <KeyDateDialog item={doc} keyDate={editing.keyDate} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); toast.success('Key date saved. Its reminder is planned.'); load.reload(); onChanged?.(); }} />
      )}
      {picking && (
        <RecordPicker linked={links} onClose={() => setPicking(false)}
          onPick={(r) => { setPicking(false); run(() => api.library.addLink(doc.id, { entity_type: r.type, entity_id: r.id }), `Linked to ${r.label}`); }} />
      )}
    </>
  );
}
