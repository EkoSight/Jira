import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useAuth, useToast } from '../../state/AppState.jsx';
import { Field, Icon } from '../ui.jsx';
import { phoneLabel } from '../../lib/sales.js';
import { detailChange, detailsToShow, draftOf, isEmpty, leadDetails, nameDetail, qualificationDetails } from '../../lib/leadDetails.js';
import { DistrictField } from './LeadWork.jsx';
import { LeadFieldInput } from './parts.jsx';
import { CallAction } from './PhoneCall.jsx';

const dateTime = (at) => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

const VIEW_KEY = 'taskflow.lead-details';
const savedView = () => { try { return JSON.parse(localStorage.getItem(VIEW_KEY)) || {}; } catch { return {}; } };

/** Which colour a chosen answer gets: one per question, so the eye finds it in the same colour on every lead. */
const TONE = { agri_role: 'brand', service_needed: 'accent', state: 'blue', source: 'brand', campaign: 'accent', event_name: 'blue' };

function Value({ d }) {
  if (isEmpty(d)) return <span className="lead-detail-empty">Empty</span>;
  if (d.tags) return <span className="row wrap" style={{ gap: 6 }}>{d.tags.map((t) => <span key={t} className={`lead-tag is-${TONE[d.key] || 'plain'}`}>{t}</span>)}</span>;
  if (d.key === 'phone' || d.key === 'whatsapp_phone') return <span className="tnum">{phoneLabel(d.text)}</span>;
  if (d.at) return <>{d.text} <span className="small muted">· {dateTime(d.at)}{d.by ? ` · by ${d.by}` : ''}</span></>;
  return d.text;
}

const webAddress = (text) => (/^https?:\/\//i.test(text) ? text : `https://${text}`);

/** What can be done with a value besides changing it: beside it, so that a click on the value itself always means "change it". */
function Beside({ d, lead, target, onWhatsApp }) {
  if (isEmpty(d)) return null;
  if (d.key === 'phone') {
    return (
      <>
        {target && <CallAction phone={d.text} target={target} label={lead.display_name} primary showNumber={false} />}
        {onWhatsApp && <button type="button" className="btn btn-sm" onClick={onWhatsApp}>WhatsApp</button>}
      </>
    );
  }
  if (d.key === 'organization' && lead.account_id) return <Link className="btn-link small" to={`/accounts/${lead.account_id}`}>Open organization</Link>;
  if (d.key === 'email') return <a className="btn-link small" href={`mailto:${d.text}`}>Write email</a>;
  if (d.key === 'website' || d.link) return <a className="btn-link small" href={webAddress(d.text)} target="_blank" rel="noreferrer noopener">Open link</a>;
  return null;
}

/** The input for one detail, by what kind of detail it is. */
function DetailInput({ d, lead, draft, onChange, error }) {
  const { edit } = d;
  if (edit.field) return <><LeadFieldInput field={edit.field} value={draft} onChange={onChange} />{error && <div className="field-error" role="alert">{error}</div>}</>;
  if (edit.input === 'district') return <><DistrictField value={{ state: lead.state || '', district: draft }} onChange={(v) => onChange(v.district)} />{error && <div className="field-error" role="alert">{error}</div>}</>;
  if (edit.input === 'address') {
    const line = (k, label, placeholder) => <Field label={label}><input className="input" value={draft[k]} maxLength={300} placeholder={placeholder} onChange={(e) => onChange({ ...draft, [k]: e.target.value })} /></Field>;
    return <>{line('address_line1', 'Address (line 1)', 'House, street, landmark')}{line('address_line2', 'Address (line 2)')}{error && <div className="field-error" role="alert">{error}</div>}</>;
  }
  const shared = { value: draft, 'aria-invalid': Boolean(error), onChange: (e) => onChange(e.target.value) };
  const alert = error && <span role="alert">{error}</span>;
  if (edit.input === 'choice') {
    return (
      <Field label={d.label} error={alert}>
        <select className="select" {...shared}>
          {edit.blank !== null && <option value="">{edit.blank}</option>}
          {edit.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </Field>
    );
  }
  if (edit.input === 'long' || edit.input === 'note') {
    return (
      <Field label={d.label} error={alert} hint={edit.input === 'note' && d.text ? 'Saved as a new note; the earlier one stays in the timeline' : undefined}>
        <textarea className="textarea" rows={3} maxLength={edit.input === 'note' ? 5000 : 20000} {...shared} />
      </Field>
    );
  }
  const kind = { tel: { type: 'tel', inputMode: 'tel' }, email: { inputMode: 'email' }, url: { inputMode: 'url' }, money: { inputMode: 'decimal' }, pin: { inputMode: 'numeric', maxLength: 7 } }[edit.input];
  return <Field label={d.label} error={alert}><input className="input" maxLength={300} autoComplete="off" {...kind} {...shared} /></Field>;
}

/**
 * One detail, changed where it stands: a click on it (or its pencil) turns it
 * into its input, with Save and Cancel. What was typed is kept until it is
 * saved or cancelled, whatever else on the lead is saved meanwhile. `children`
 * draws the detail, given the pencil and what to put on the value.
 */
function InlineEdit({ d, lead, canEdit, onSaved, returnTo, onFilled, children }) {
  const { can } = useAuth();
  const toast = useToast();
  const [draft, setDraft] = useState();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const form = useRef(null);
  const pencil = useRef(null);
  const allowed = canEdit && d.edit && (d.edit.input !== 'note' || can('crm.activity.log'));

  useEffect(() => { if (open) form.current?.querySelector('input, select, textarea, button')?.focus(); }, [open]);
  // back to the detail that was being changed, wherever saving moved it to
  useEffect(() => {
    if (open || returnTo.current !== d.key || !pencil.current) return;
    returnTo.current = null;
    pencil.current.focus({ preventScroll: true });
    if (document.activeElement !== pencil.current) pencil.current.closest('details')?.querySelector('summary')?.focus({ preventScroll: true });
  });

  if (!allowed) return children({});
  const start = () => { setDraft(draftOf(d, lead)); setError(null); setOpen(true); };
  const close = () => { returnTo.current = d.key; setOpen(false); };
  if (!open) {
    return children({
      // selecting the text to copy it is not asking to change it
      value: { className: 'lead-click', onClick: () => { if (!window.getSelection()?.toString()) start(); } },
      pencil: <button ref={pencil} type="button" className="lead-pencil" aria-label={`Change ${d.label}`} title={`Change ${d.label}`} onClick={start}><Icon name="edit" size={13} /></button>,
    });
  }
  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    // a half-typed date or number reads as blank: it must not clear what is there
    if ([...form.current.elements].some((el) => el.validity?.badInput)) { setError({ text: 'This is not complete: fill in every part of it, or clear it' }); return; }
    const change = detailChange(d, draft, lead);
    if (!change) { close(); return; }
    if (change.error) { setError({ text: change.error }); return; }
    setSaving(true);
    setError(null);
    try {
      if (change.note) await api.sales.post(`/leads/${lead.id}/activities`, { type: 'NOTE', subject: 'First call', body: change.note });
      else await api.sales.patch(`/leads/${lead.id}`, change.body);
    } catch (err) {
      const twin = err.details?.duplicate;
      setError(twin ? { text: 'Another lead already has this phone number and name: ', twin } : { text: err.message });
      setSaving(false);
      return;
    }
    toast.success(`${d.label.replace(/\?$/, '')} saved`);
    onFilled?.(d);
    returnTo.current = d.key;
    await onSaved();
    setSaving(false);
    setOpen(false);
  };
  return (
    <form ref={form} className={`lead-edit${d.edit.input === 'address' ? ' has-lines' : ''}`} noValidate aria-label={`Change ${d.label}`} onSubmit={save}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); if (!saving) close(); } }}>
      <DetailInput d={d} lead={lead} draft={draft} onChange={(v) => { setDraft(v); setError(null); }}
        error={error && <>{error.text}{error.twin && <Link to={`/sales/leads/${error.twin.id}`}>{error.twin.ref}</Link>}</>} />
      <div className="row" style={{ gap: 6 }}>
        <button type="submit" className="btn btn-sm btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn btn-sm" disabled={saving} onClick={close}>Cancel</button>
      </div>
    </form>
  );
}

/** Details as question and answer, each changed where it stands. */
function DetailList({ rows, lead, target, onWhatsApp, ...editing }) {
  return (
    <dl className="lead-details">
      {rows.map((d) => (
        <div key={d.key}>
          <dt>{d.label}</dt>
          <dd>
            <InlineEdit d={d} lead={lead} {...editing}>
              {({ value, pencil }) => <div className="lead-detail"><span {...value}><Value d={d} /></span>{pencil}<Beside d={d} lead={lead} target={target} onWhatsApp={onWhatsApp} /></div>}
            </InlineEdit>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The person's name at the head of the page. A lead without one is headed by its company, and the name is among the empty fields. */
export function LeadName({ lead, canEdit, onSaved }) {
  const returnTo = useRef(null);
  return (
    <InlineEdit d={nameDetail(lead)} lead={lead} canEdit={canEdit && Boolean(lead.contact_name)} onSaved={onSaved} returnTo={returnTo}>
      {({ value, pencil }) => <div className="lead-detail"><h1 {...value}>{lead.contact_name || lead.display_name}</h1>{pencil}</div>}
    </InlineEdit>
  );
}

/** What the score is worked out from. */
export function LeadQualification({ lead, canEdit, onSaved }) {
  const returnTo = useRef(null);
  return <DetailList rows={qualificationDetails(lead)} lead={lead} canEdit={canEdit} onSaved={onSaved} returnTo={returnTo} />;
}

/**
 * Every detail of the lead at a glance, as TeleCRM shows it: the ones asked on
 * the New lead form in the same order, then whatever else is filled in, then
 * the blank ones under "Empty fields". Each is changed where it stands. How
 * much is shown is remembered on this device.
 */
export function LeadDetails({ lead, meta, timeline, target, onWhatsApp, canEdit, onSaved }) {
  const [view, setView] = useState(savedView);
  const change = (patch) => setView((now) => {
    const next = { ...now, ...patch };
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(next)); } catch { /* private window: it lasts until the page closes */ }
    return next;
  });
  const returnTo = useRef(null);
  const folded = view.folded === true;
  const details = leadDetails(lead, { fields: meta.lead_fields, timeline, sources: meta.sources, campaigns: meta.campaigns });
  const { main, rest, empty } = detailsToShow(details);
  // a blank one just filled in goes to its place above: shown there, not folded away
  const onFilled = (d) => { if (isEmpty(d) && !d.main && folded) change({ folded: false }); };
  const shared = { lead, target, onWhatsApp, canEdit, onSaved, returnTo, onFilled };
  return (
    <section className="card" aria-label="Lead details">
      <DetailList rows={main} {...shared} />
      <div className={`lead-details-fold${folded ? ' is-folded' : ''}`}>
        <i aria-hidden="true" />
        <button type="button" className="btn btn-sm" aria-expanded={!folded} aria-controls="lead-details-rest" onClick={() => change({ folded: !folded })}>
          {folded ? 'Show more' : 'Show less'} <Icon name="chevron" size={12} style={{ transform: `rotate(${folded ? 90 : -90}deg)` }} />
        </button>
        <i aria-hidden="true" />
      </div>
      {/* hidden, not removed: a half-typed change survives folding it away */}
      <div id="lead-details-rest" hidden={folded}><DetailList rows={rest} {...shared} /></div>
      {empty.length > 0 && (
        <details className="lead-empty" open={view.showEmpty === true} onToggle={(e) => { if (e.currentTarget.open !== (view.showEmpty === true)) change({ showEmpty: e.currentTarget.open }); }}>
          <summary><Icon name="chevron" size={13} /> Empty fields ({empty.length})</summary>
          <DetailList rows={empty} {...shared} />
        </details>
      )}
    </section>
  );
}
