import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { Badge, Field, Modal, Spinner } from '../ui.jsx';
import { CATEGORY, CHOOSABLE, stageGroups } from '../../lib/sales.js';

const LIFECYCLE = {
  NEW: 'New — not called yet', CONTACTED: 'Being tried', QUALIFYING: 'Interested, finding out more', QUALIFIED: 'Ready to buy',
  NURTURE: 'Keep warm, not now', WON: 'Won — the lead is closed', DISQUALIFIED: 'Lost — the lead is closed',
};
const OUTCOME = { NONE: 'No call (a starting status)', NOT_CONNECTED: 'Called, did not connect', CONNECTED: 'Spoke to them' };
const TYPES = { TEXT: 'Short text', LONG_TEXT: 'Long text', SELECT: 'One choice', MULTI_SELECT: 'Several choices', NUMBER: 'Number', DATE: 'Date', DATETIME: 'Date and time', URL: 'Web address' };

// ---------------------------------------------------------------- lead statuses and lost reasons

function StatusDialog({ status, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState(() => ({
    label: status?.label || '', lifecycle: status?.lifecycle || 'QUALIFYING', outcome: status?.outcome || 'CONNECTED',
    retry_after_minutes: status?.retry_after_minutes ?? '', max_attempts: status?.max_attempts ?? '', needs_reason: status?.needs_reason || false,
    implies_category: status?.implies_category || '', color: status?.color || '#0ea5e9',
  }));
  const save = async () => {
    const body = { ...f, retry_after_minutes: f.retry_after_minutes === '' ? null : Number(f.retry_after_minutes), max_attempts: f.max_attempts === '' ? null : Number(f.max_attempts), implies_category: f.implies_category || null };
    try {
      if (status) await api.sales.patch(`/call-statuses/${status.id}`, body); else await api.sales.post('/call-statuses', body);
      toast.success('Saved'); onSaved(); onClose();
    } catch (err) { toast.error(err); }
  };
  return (
    <Modal title={status ? `Edit “${status.label}”` : 'New status'} onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={f.label.trim().length < 2} onClick={save}>Save</button></>}>
      <div className="stack">
        <Field label="Name, as the team says it *"><input className="input" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="Switched off" /></Field>
        <div className="grid-2">
          <Field label="What happened on the call"><select className="select" value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}>{Object.entries(OUTCOME).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Where it leaves the lead"><select className="select" value={f.lifecycle} onChange={(e) => setF({ ...f, lifecycle: e.target.value })}>{Object.entries(LIFECYCLE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Try again after (minutes)" hint="Blank: no automatic retry"><input className="input" type="number" min="5" value={f.retry_after_minutes} onChange={(e) => setF({ ...f, retry_after_minutes: e.target.value })} /></Field>
          <Field label="Stop retrying after (attempts)" hint="Then it asks the caller to close it or book a callback"><input className="input" type="number" min="1" value={f.max_attempts} onChange={(e) => setF({ ...f, max_attempts: e.target.value })} /></Field>
          <Field label="Also says who they are" hint="Sets the category of a lead nobody has classified">
            <select className="select" value={f.implies_category} onChange={(e) => setF({ ...f, implies_category: e.target.value })}><option value="">No</option>{CHOOSABLE.map((c) => <option key={c} value={c}>{CATEGORY[c].label}</option>)}</select>
          </Field>
          <Field label="Colour"><input className="input" type="color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} /></Field>
        </div>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f.needs_reason} onChange={(e) => setF({ ...f, needs_reason: e.target.checked })} /> Ask why (a lost reason) when it is chosen</label>
      </div>
    </Modal>
  );
}

const tries = (s) => (s.retry_after_minutes
  ? `comes back after ${s.retry_after_minutes >= 120 ? `${Math.round(s.retry_after_minutes / 60)} h` : `${s.retry_after_minutes} min`}${s.max_attempts ? `, up to ${s.max_attempts} tries` : ''}` : null);

/** The statuses a lead can have, grouped as they are offered: add, rename, reorder, remove. */
export function StatusChoices({ onSaved }) {
  const toast = useToast();
  const [statuses, setStatuses] = useState(null);
  const [editing, setEditing] = useState(null);
  const close = useCallback(() => setEditing(null), []);
  const load = useCallback(() => api.sales.get('/call-statuses').then((r) => setStatuses(r.statuses)).catch(toast.error), [toast]);
  useEffect(() => { load(); }, [load]);
  const swap = async (a, b) => {
    const ids = statuses.map((s) => (s.id === a.id ? b.id : s.id === b.id ? a.id : s.id));
    try { const r = await api.sales.post('/call-statuses/order', { ids }); setStatuses(r.statuses); onSaved(); } catch (err) { toast.error(err); }
  };
  const flip = async (s) => { try { await api.sales.patch(`/call-statuses/${s.id}`, { is_active: !s.is_active }); load(); onSaved(); } catch (err) { toast.error(err); } };
  if (!statuses) return <Spinner />;
  const removed = statuses.filter((s) => !s.is_active);
  const name = (s) => <span className="call-status" style={{ '--status-color': s.color || 'var(--ink-muted)' }}><span className="call-status-dot" aria-hidden="true" />{s.label}</span>;
  return (
    <div className="stack">
      {stageGroups(statuses).map(([key, label, list]) => (
        <div key={key} className="stack-xs">
          <h4 className="small muted">{label}</h4>
          <ul className="status-choices">
            {list.map((s, i) => (
              <li key={s.id}>
                <div className="grow stack-xs">
                  <div>{name(s)}</div>
                  <div className="small muted">{[LIFECYCLE[s.lifecycle], tries(s), s.needs_reason && 'asks why', s.implies_category && `says: ${CATEGORY[s.implies_category].label}`].filter(Boolean).join(' · ')}</div>
                </div>
                <div className="row" style={{ gap: 4 }}>
                  <button type="button" className="btn btn-sm btn-ghost" disabled={i === 0} aria-label={`Move ${s.label} up`} onClick={() => swap(s, list[i - 1])}>↑</button>
                  <button type="button" className="btn btn-sm btn-ghost" disabled={i === list.length - 1} aria-label={`Move ${s.label} down`} onClick={() => swap(s, list[i + 1])}>↓</button>
                  <button type="button" className="btn btn-sm" aria-label={`Edit ${s.label}`} onClick={() => setEditing(s)}>Edit</button>
                  <button type="button" className="btn btn-sm btn-ghost" aria-label={`Remove ${s.label}`} onClick={() => flip(s)}>Remove</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div><button type="button" className="btn btn-sm btn-primary" onClick={() => setEditing({})}>Add a status</button></div>
      {removed.length > 0 && (
        <div className="stack-xs">
          <h4 className="small muted">No longer offered</h4>
          <p className="small muted">Leads that have one of these keep it, here and in reports.</p>
          <div className="row wrap" style={{ gap: 8 }}>
            {removed.map((s) => <span key={s.id} className="row" style={{ gap: 4 }}>{name(s)}<button type="button" className="btn btn-sm btn-ghost" aria-label={`Bring back ${s.label}`} onClick={() => flip(s)}>Bring back</button></span>)}
          </div>
        </div>
      )}
      {editing && <StatusDialog status={editing.id ? editing : null} onClose={close} onSaved={() => { load(); onSaved(); }} />}
    </div>
  );
}

/** The reasons offered when a lead is lost. */
export function LostReasons({ meta, onSaved }) {
  const toast = useToast();
  const [reasons, setReasons] = useState((meta.settings.calling?.lostReasons || []).join('\n'));
  const save = async () => {
    try {
      await api.sales.put('/settings', { calling: { lostReasons: reasons.split('\n').map((r) => r.trim()).filter(Boolean) } });
      toast.success('Saved'); onSaved();
    } catch (err) { toast.error(err); }
  };
  return (
    <div className="stack-sm">
      <Field label="Reasons offered when a lead is lost" hint="One per line. People can also type their own."><textarea className="textarea" rows={7} value={reasons} onChange={(e) => setReasons(e.target.value)} /></Field>
      <div><button type="button" className="btn btn-sm" onClick={save}>Save reasons</button></div>
    </div>
  );
}

export function CallingSettings({ meta, onSaved }) {
  const toast = useToast();
  const [newFirst, setNewFirst] = useState(meta.settings.calling?.newLeadsFirst !== false);
  const saveOrder = async (value) => {
    setNewFirst(value);
    try { await api.sales.put('/settings', { calling: { newLeadsFirst: value } }); toast.success('Saved'); onSaved(); } catch (err) { setNewFirst(!value); toast.error(err); }
  };
  return (
    <div className="stack">
      <section className="card">
        <div className="card-head"><h3>Lead statuses</h3></div>
        <div className="card-pad stack-sm">
          <p className="small muted">Where a lead stands, chosen after a call or on the lead’s page. The names are your team’s own (these started as TeleCRM’s); each says what happened and where that leaves the lead, which is what reports and the call list go by.</p>
          <StatusChoices onSaved={onSaved} />
        </div>
      </section>
      <section className="card card-pad stack">
        <h3>Lost reasons and the call list</h3>
        <LostReasons meta={meta} onSaved={onSaved} />
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={newFirst} onChange={(e) => saveOrder(e.target.checked)} /> In the call list, new leads come before retries (callbacks that are due always come first)</label>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- lead fields

/** A lead field and its choices. `onSaved` gets the field as saved. */
export function FieldDialog({ field, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState(() => ({
    label: field?.label || '', type: field?.type || 'SELECT', help: field?.help || '', show_in_list: field?.show_in_list || false, filterable: field?.filterable || false,
    options: (field?.options || []).map((o) => ({ ...o, aliases: (o.aliases || []).join('; ') })),
  }));
  const choices = f.type.includes('SELECT');
  const setOption = (i, patch) => setF({ ...f, options: f.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
  const live = f.options.map((o, i) => [o, i]).filter(([o]) => !o.retired);
  const retired = f.options.map((o, i) => [o, i]).filter(([o]) => o.retired);
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const save = async () => {
    // a choice typed again after it was retired is the old one, brought back
    const again = (o) => !o.value && !o.retired && retired.some(([r]) => same(r.label, o.label));
    const options = f.options.filter((o) => o.label.trim() && !again(o))
      .map((o) => (o.retired && f.options.some((n) => again(n) && same(n.label, o.label)) ? { ...o, retired: false } : o));
    const body = {
      label: f.label, help: f.help || null, show_in_list: f.show_in_list, filterable: f.filterable,
      ...(field ? {} : { type: f.type }),
      ...(choices ? { options: options.map((o) => ({ value: o.value || undefined, label: o.label.trim(), aliases: o.aliases.split(';').map((a) => a.trim()).filter(Boolean), category: o.category || null, retired: Boolean(o.retired) })) } : {}),
    };
    try {
      const { field: saved } = field ? await api.sales.patch(`/lead-fields/${field.id}`, body) : await api.sales.post('/lead-fields', body);
      // removed here, but leads hold it: the server keeps it, out of the list
      const kept = (saved.options || []).filter((o) => o.retired && !options.some((x) => x.retired && x.value === o.value)).map((o) => `“${o.label}”`);
      toast.success(kept.length ? `Saved. ${kept.join(', ')} stays on the leads that have it, and is no longer offered` : 'Saved');
      onSaved(saved); onClose();
    } catch (err) { toast.error(err); }
  };
  return (
    <Modal title={field ? `Edit “${field.label}”` : 'New lead field'} size="lg" onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={f.label.trim().length < 2} onClick={save}>Save</button></>}>
      <div className="stack">
        <div className="grid-2">
          <Field label="Question or name *"><input className="input" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="Crops grown" /></Field>
          <Field label="Kind of answer" hint={field ? 'Fixed once leads hold answers' : undefined}><select className="select" value={f.type} disabled={Boolean(field)} onChange={(e) => setF({ ...f, type: e.target.value })}>{Object.entries(TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        </div>
        <Field label="Help text"><input className="input" value={f.help} onChange={(e) => setF({ ...f, help: e.target.value })} /></Field>
        <div className="row wrap" style={{ gap: 16 }}>
          <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f.show_in_list} onChange={(e) => setF({ ...f, show_in_list: e.target.checked })} /> Show in the lead list and call card</label>
          {choices && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f.filterable} onChange={(e) => setF({ ...f, filterable: e.target.checked })} /> Filter the lead list by it</label>}
        </div>
        {choices && (
          <div className="stack-sm">
            <h3 className="small">Choices</h3>
            <p className="small muted">Other wordings (Hindi, how a form or a file writes it) go in “also written as”, separated by semicolons, so imports and forms find the right choice. A choice can say who the lead is.</p>
            {live.map(([o, i], n) => (
              <div key={i} className="choice-row">
                <Field label={n === 0 ? 'Choice' : undefined}><input className="input" aria-label={`Choice ${n + 1}`} value={o.label} onChange={(e) => setOption(i, { label: e.target.value })} /></Field>
                <Field label={n === 0 ? 'Also written as' : undefined}><input className="input" aria-label={`Choice ${n + 1}, also written as`} value={o.aliases} onChange={(e) => setOption(i, { aliases: e.target.value })} /></Field>
                <Field label={n === 0 ? 'Means the lead is' : undefined}>
                  <select className="select" aria-label={`Choice ${n + 1} means the lead is`} value={o.category || ''} onChange={(e) => setOption(i, { category: e.target.value || null })}><option value="">—</option>{CHOOSABLE.map((c) => <option key={c} value={c}>{CATEGORY[c].label}</option>)}</select>
                </Field>
                <button type="button" className="btn btn-sm btn-ghost" aria-label={`Remove ${o.label || 'this choice'}`} onClick={() => setF({ ...f, options: f.options.filter((_, j) => j !== i) })}>Remove</button>
              </div>
            ))}
            <div><button type="button" className="btn btn-sm" onClick={() => setF({ ...f, options: [...f.options, { label: '', aliases: '', category: null }] })}>Add a choice</button></div>
            {retired.length > 0 && (
              <div className="stack-xs">
                <h3 className="small">No longer offered</h3>
                <p className="small muted">Leads still have these answers, so they stay on those leads and in reports.</p>
                {retired.map(([o, i]) => <div key={o.value} className="row small" style={{ gap: 8 }}><span>{o.label}</span><button type="button" className="btn btn-sm btn-ghost" aria-label={`Bring back ${o.label}`} onClick={() => setOption(i, { retired: false })}>Bring back</button></div>)}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function LeadFieldsSettings({ onSaved }) {
  const toast = useToast();
  const [fields, setFields] = useState(null);
  const [editing, setEditing] = useState(null);
  const load = useCallback(() => api.sales.get('/lead-fields').then((r) => setFields(r.fields)).catch(toast.error), [toast]);
  useEffect(() => { load(); }, [load]);
  const flip = async (f) => { try { await api.sales.patch(`/lead-fields/${f.id}`, { is_active: !f.is_active }); load(); onSaved(); } catch (err) { toast.error(err); } };
  if (!fields) return <Spinner />;
  return (
    <section className="card">
      <div className="card-head"><h3>Lead fields</h3><button type="button" className="btn btn-sm btn-primary" onClick={() => setEditing({})}>New field</button></div>
      <div className="card-pad stack-sm">
        <p className="small muted">The questions your forms and callers ask, kept on each lead, shown on its page, used in imports, filters and reports. Edit a field to add, rename or remove its choices. A removed choice that leads still have stays on those leads and is no longer offered.</p>
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th>Field</th><th>Kind</th><th>Choices</th><th /></tr></thead>
            <tbody>{fields.map((f) => (
              <tr key={f.id} className={f.is_active ? '' : 'muted'}>
                <td><strong>{f.label}</strong>{!f.is_active && <> <Badge>hidden</Badge></>}<div className="small muted">{[f.show_in_list && 'in the list', f.filterable && 'filterable'].filter(Boolean).join(' · ')}</div></td>
                <td className="small">{TYPES[f.type]}</td>
                <td className="small">{(f.options || []).filter((o) => !o.retired).map((o) => `${o.label}${o.category ? ` (→ ${CATEGORY[o.category].short})` : ''}`).join(', ') || '—'}</td>
                <td className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-sm" onClick={() => setEditing(f)}>Edit</button>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => flip(f)}>{f.is_active ? 'Hide' : 'Show'}</button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </div>
      {editing && <FieldDialog field={editing.id ? editing : null} onClose={() => setEditing(null)} onSaved={() => { load(); onSaved(); }} />}
    </section>
  );
}
