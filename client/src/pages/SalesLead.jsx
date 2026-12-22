import RemindMe from '../components/workspace/RemindMe.jsx';
import { OriginPanel } from '../components/workspace/OriginPanel.jsx';
import DocumentsCard from '../components/library/DocumentsCard.jsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth, useToast } from '../state/AppState.jsx';
import { Badge, EmptyState, Field, Icon, Modal, Spinner, Who } from '../components/ui.jsx';
import {
  CallStatusBadge, CategoryBadge, DestinationBadge, DueBadge, FollowUpActions, FollowUpDialog, LeadFieldInputs, LeadStatusBadge,
  Stars, WhatsAppPanel,
} from '../components/sales/parts.jsx';
import { CallStatusForm } from '../components/sales/Calling.jsx';
import { CallAction, ComplaintDialog } from '../components/sales/PhoneCall.jsx';
import {
  CallDialog, LeadCalls, LocationFields, LocationSuggestions, emptyLocation, locationChanges,
} from '../components/sales/LeadWork.jsx';
import { LeadDetails } from '../components/sales/LeadDetails.jsx';
import { agoWords } from '../lib/leadDetails.js';
import { exactTime, importedAttempts, pinProblem } from '../lib/crmWork.js';
import {
  CATEGORY, CHOOSABLE, FOLLOWUP_KIND, LEAD_STATUS, PRIORITY, ROUTING_STATUS, dayOf, editableFields, fieldValueLabel, handedOut, useSalesMeta, when,
} from '../lib/sales.js';
import { standingWords } from '../lib/broadcasts.js';
import { useLibraryAccess } from '../lib/useLibraryAccess.js';
import { SyncedChats } from '../components/sales/WaChats.jsx';

/**
 * Whether this number agreed to WhatsApp messages, and recording or removing
 * an opt-in. Broadcasts go only to numbers that agreed and have not opted out.
 */
function WhatsAppOptin({ lead, standing, onChanged }) {
  const { can } = useAuth();
  const toast = useToast();
  const [recording, setRecording] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [how, setHow] = useState('ON_CALL');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const w = standing;
  const act = async (fn, done, close) => {
    setBusy(true);
    try { await fn(); toast.success(done); close(); onChanged(); } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  const tone = w?.can_broadcast ? 'good' : w?.opted_out ? 'critical' : 'neutral';
  return (
    <div className="wab-optin" aria-label="WhatsApp opt-in">
      <div className="row wrap" style={{ gap: 8 }}>
        <Badge tone={tone}>{w?.can_broadcast ? 'Agreed to WhatsApp' : w?.opted_out ? 'Opted out of WhatsApp' : 'No WhatsApp opt-in'}</Badge>
        <span className="small">{standingWords(w)}</span>
      </div>
      {w?.optin?.note && <div className="small muted">“{w.optin.note}” · {dayOf(w.optin.recorded_at)}</div>}
      {can('crm.activity.log') && w?.phone && !w.opted_out && (
        <div className="row wrap" style={{ gap: 6 }}>
          {!w.optin && <button type="button" className="btn btn-sm" onClick={() => setRecording(true)}>Record WhatsApp opt-in…</button>}
          {w.optin && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRemoving(true)}>Remove opt-in…</button>}
        </div>
      )}
      {recording && (
        <Modal title="Record WhatsApp opt-in" onClose={() => setRecording(false)}
          footer={<><button type="button" className="btn" onClick={() => setRecording(false)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy || (how === 'OTHER' && !note.trim())} onClick={() => act(() => api.sales.post(`/leads/${lead.id}/whatsapp-optin`, { how, note: note.trim() || null }), 'Opt-in recorded', () => setRecording(false))}>Record it</button></>}>
          <div className="stack-sm">
            <p className="small" style={{ margin: 0 }}>Record this only if {lead.contact_name || 'they'} said yes to getting WhatsApp messages from us. It applies to the number {lead.phone}, and a STOP reply always overrides it.</p>
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="field-label">How they agreed</legend>
              {[['ON_CALL', 'On a call'], ['IN_PERSON', 'In person'], ['OTHER', 'Another way (say how)']].map(([k, l]) => (
                <label key={k} className="row small" style={{ gap: 6 }}><input type="radio" name="wa-how" checked={how === k} onChange={() => setHow(k)} /> {l}</label>
              ))}
            </fieldset>
            <label className="field"><span className="field-label">Note {how === 'OTHER' ? '' : '(optional)'}</span>
              <input className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="For example: asked for seed offers on the 12 Nov call" />
            </label>
          </div>
        </Modal>
      )}
      {removing && (
        <Modal title="Remove WhatsApp opt-in" onClose={() => setRemoving(false)}
          footer={<><button type="button" className="btn" onClick={() => setRemoving(false)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy || reason.trim().length < 3} onClick={() => act(() => api.sales.post(`/leads/${lead.id}/whatsapp-optin/remove`, { reason: reason.trim() }), 'Opt-in removed', () => setRemoving(false))}>Remove it</button></>}>
          <label className="field"><span className="field-label">Why</span>
            <input className="input" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="For example: recorded on the wrong lead" />
          </label>
        </Modal>
      )}
    </div>
  );
}

const EDITABLE = [
  ['organization_name', 'Organization'], ['contact_name', 'Contact person'], ['designation', 'Designation'], ['email', 'Email'],
  ['phone', 'Phone'], ['whatsapp_phone', 'WhatsApp number (if not the phone)'], ['website', 'Website'], ['requirement', 'Requirement'],
];

function EditLead({ lead, meta, onClose, onSaved }) {
  const toast = useToast();
  const fields = editableFields(meta);
  const [custom, setCustom] = useState(() => ({ ...(lead.custom_fields || {}) }));
  const [loc, setLoc] = useState(() => emptyLocation(lead));
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(() => Object.fromEntries([...EDITABLE.map(([k]) => [k, lead[k] || '']), ['priority', lead.priority],
    ['budget_amount', lead.budget_amount ?? ''], ['fit', lead.fit || ''], ['need_clarity', lead.need_clarity || ''], ['timeline', lead.timeline || ''],
    ['budget_confirmed', lead.budget_confirmed ?? ''], ['decision_maker_engaged', lead.decision_maker_engaged ?? ''],
    ['source_id', lead.source_id ?? ''], ['campaign_id', lead.campaign_id ?? '']]));
  // the same phone number and name as another lead cannot be saved (the server refuses it too)
  const [blocker, setBlocker] = useState(null);
  const IDENTITY = ['phone', 'whatsapp_phone', 'contact_name', 'organization_name'];
  const identityChanged = IDENTITY.some((k) => String(form[k] ?? '') !== String(lead[k] ?? ''));
  useEffect(() => {
    if (!identityChanged) { setBlocker(null); return undefined; }
    const probe = { id: lead.id, ...Object.fromEntries(IDENTITY.map((k) => [k, form[k] || null])) };
    const timer = setTimeout(() => api.sales.post('/leads/duplicates', probe)
      .then((r) => setBlocker((r.leads || []).find((h) => h.blocking) || null)).catch(() => {}), 450);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.phone, form.whatsapp_phone, form.contact_name, form.organization_name, identityChanged, lead.id]);
  const save = async () => {
    if (saving) return undefined;
    if (blocker) return toast.error(blocker.hidden ? 'A lead with this phone number and name already exists' : `${blocker.ref} already has this phone number and name: open that lead instead`);
    if (pinProblem(loc.pincode)) return toast.error(pinProblem(loc.pincode));
    const body = { ...locationChanges(loc, lead) };
    for (const [k, v] of Object.entries(form)) {
      const before = lead[k] ?? '';
      if (String(v) === String(before)) continue;
      body[k] = v === '' ? null : ['budget_confirmed', 'decision_maker_engaged'].includes(k) ? v === 'true' : ['budget_amount', 'source_id', 'campaign_id'].includes(k) ? Number(v) : v;
    }
    const changedFields = Object.fromEntries(fields.map((f) => f.key).filter((k) => JSON.stringify(custom[k] ?? null) !== JSON.stringify(lead.custom_fields?.[k] ?? null))
      .map((k) => [k, custom[k] === '' || (Array.isArray(custom[k]) && !custom[k].length) ? null : custom[k]]));
    if (Object.keys(changedFields).length) body.custom_fields = changedFields;
    if (!Object.keys(body).length) return onClose();
    setSaving(true);
    try { await api.sales.patch(`/leads/${lead.id}`, body); toast.success('Saved'); onSaved(); onClose(); } catch (err) { toast.error(err); } finally { setSaving(false); }
    return undefined;
  };
  const yesNo = (k, label) => (
    <Field label={label}><select className="select" value={String(form[k])} onChange={(e) => setForm({ ...form, [k]: e.target.value })}>
      <option value="">Not known</option><option value="true">Yes</option><option value="false">No</option></select></Field>
  );
  return (
    <Modal title={`Edit ${lead.ref}`} size="lg" onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={saving || Boolean(blocker)} title={blocker ? 'Another lead already has this phone number and name' : undefined} onClick={save}>{saving ? 'Saving…' : 'Save'}</button></>}>
      <div className="stack">
        <div className="grid-2">{EDITABLE.map(([k, label]) => <Field key={k} label={label}><input className="input" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field>)}
          {/* a hidden source or an ended campaign is offered only where it is already the answer */}
          <Field label="How did they hear about us? (source)"><select className="select" value={form.source_id} onChange={(e) => setForm({ ...form, source_id: e.target.value })}>
            <option value="">Not known</option>{meta.sources.filter((x) => x.is_active || x.id === lead.source_id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label="Campaign"><select className="select" value={form.campaign_id} onChange={(e) => setForm({ ...form, campaign_id: e.target.value })}>
            <option value="">None</option>{meta.campaigns.filter((x) => x.status !== 'ENDED' || x.id === lead.campaign_id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        </div>
        {blocker && (
          <div className="mkt-callout is-critical small" role="alert">
            <strong>Another lead already has this phone number and name</strong> —{' '}
            {blocker.hidden ? 'a lead you cannot open; ask a manager' : <Link to={`/sales/leads/${blocker.id}`}>{blocker.ref} {blocker.organization_name || blocker.contact_name}</Link>}.
            {' '}Change the number or the name to save, or merge the two leads.
          </div>
        )}
        <LocationFields value={loc} onChange={setLoc} legacyState />
        {fields.length > 0 && <><h3 className="small">Their answers</h3><LeadFieldInputs fields={fields} values={custom} onChange={setCustom} /></>}
        <h3 className="small">Qualification (feeds the score)</h3>
        <div className="grid-2">
          <Field label="Fit"><select className="select" value={form.fit} onChange={(e) => setForm({ ...form, fit: e.target.value })}><option value="">Not known</option><option value="STRONG">Strong</option><option value="PARTIAL">Partial</option><option value="WEAK">Weak</option></select></Field>
          <Field label="How clear is the need?"><select className="select" value={form.need_clarity} onChange={(e) => setForm({ ...form, need_clarity: e.target.value })}><option value="">Not known</option><option value="CLEAR">Clear</option><option value="PARTIAL">Partly clear</option><option value="VAGUE">Vague</option></select></Field>
          <Field label="Timeline"><select className="select" value={form.timeline} onChange={(e) => setForm({ ...form, timeline: e.target.value })}><option value="">Not known</option><option value="IMMEDIATE">Now</option><option value="QUARTER">This quarter</option><option value="HALF_YEAR">Within six months</option><option value="YEAR">Within a year</option><option value="UNKNOWN">They do not know</option></select></Field>
          <Field label="Budget"><input className="input" type="number" min="0" value={form.budget_amount} onChange={(e) => setForm({ ...form, budget_amount: e.target.value })} /></Field>
          {yesNo('budget_confirmed', 'Budget confirmed?')}
          {yesNo('decision_maker_engaged', 'Decision maker engaged?')}
          <Field label="Priority"><select className="select" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>{Object.entries(PRIORITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        </div>
      </div>
    </Modal>
  );
}

function ConvertDialog({ lead, onClose }) {
  const toast = useToast();
  const navigate = useNavigate();
  const csr = lead.category === 'CSR_NGO';
  const [form, setForm] = useState({
    account_mode: lead.account_id ? 'existing' : 'new', name: `${lead.organization_name || lead.contact_name} — ${csr ? 'CSR' : 'enquiry'}`,
    estimated_value: lead.budget_amount ?? '', next_step: csr ? 'Fit assessment call' : 'Discovery call', next_step_due: '', decision_maker: false,
  });
  const go = async () => {
    try {
      const r = await api.sales.post(`/leads/${lead.id}/convert`, {
        account: form.account_mode === 'existing' && lead.account_id ? { id: lead.account_id } : { mode: 'new' },
        contact: form.decision_maker ? { decision_roles: ['DECISION_MAKER'] } : undefined,
        opportunity: {
          name: form.name, ...(form.estimated_value !== '' ? (csr ? { requested_amount: Number(form.estimated_value) } : { estimated_value: Number(form.estimated_value) }) : {}),
          ...(form.next_step && form.next_step_due ? { next_step: form.next_step, next_step_due: form.next_step_due } : {}),
        },
      });
      toast.success(r.already ? 'Already converted' : 'Converted: the organization, contact and deal are linked to this lead');
      navigate(`/accounts/${r.accountId}?deal=${r.opportunityId}`);
    } catch (err) { toast.error(err); }
  };
  return (
    <Modal title="Convert to a deal" onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" onClick={go}>Convert</button></>}>
      <div className="stack">
        <div className="small muted">The lead keeps its record, source and history, and points at what it becomes. Its follow-ups, calls and messages move with it.</div>
        {lead.account_id ? (
          <Field label="Organization">
            <select className="select" value={form.account_mode} onChange={(e) => setForm({ ...form, account_mode: e.target.value })}>
              <option value="existing">Use {lead.account_name} (already linked)</option><option value="new">Create a new organization</option>
            </select>
          </Field>
        ) : <div className="small">A new organization is created: <strong>{lead.organization_name || lead.contact_name}</strong> ({CATEGORY[lead.category].label}).</div>}
        <Field label="Deal name"><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label={csr ? 'Funding requested (if known)' : 'Estimated value (if known)'}><input className="input" type="number" min="0" value={form.estimated_value} onChange={(e) => setForm({ ...form, estimated_value: e.target.value })} /></Field>
        <div className="grid-2">
          <Field label="Next action"><input className="input" value={form.next_step} onChange={(e) => setForm({ ...form, next_step: e.target.value })} /></Field>
          <Field label="By"><input className="input" type="date" value={form.next_step_due} onChange={(e) => setForm({ ...form, next_step_due: e.target.value })} /></Field>
        </div>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={form.decision_maker} onChange={(e) => setForm({ ...form, decision_maker: e.target.checked })} /> {lead.contact_name || 'The contact'} is the decision maker</label>
      </div>
    </Modal>
  );
}

function MergeDialog({ lead, other, onClose, onDone }) {
  const toast = useToast();
  const [preview, setPreview] = useState(null);
  const [survivor, setSurvivor] = useState(lead.id);
  const merged = survivor === lead.id ? other.id : lead.id;
  useEffect(() => { api.sales.get('/merge/preview', { entity: 'LEAD', survivor, merged }).then(setPreview).catch((err) => setPreview({ error: err.message })); }, [survivor, merged]);
  const go = async () => {
    try { await api.sales.post('/merge', { entity: 'LEAD', survivor_id: survivor, merged_id: merged, reason: 'Duplicate enquiry' }); toast.success('Merged; the other record is archived and points here'); onDone(survivor); } catch (err) { toast.error(err); }
  };
  return (
    <Modal title="Merge duplicate leads" size="lg" onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!preview || preview.error} onClick={go}>Merge</button></>}>
      {!preview ? <Spinner /> : preview.error ? <div className="critical-text small">{preview.error}</div> : (
        <div className="stack">
          <div className="row" style={{ gap: 6 }}>
            <span className="small">Keep:</span>
            {[lead, other].map((x) => <button key={x.id} type="button" className={`kind-chip${survivor === x.id ? ' is-active' : ''}`} onClick={() => setSurvivor(x.id)}>{x.ref}</button>)}
          </div>
          <div className="small muted">Why they look the same: {preview.reasons.join(', ') || 'chosen by you'}. Blank fields are filled from the other record; nothing good is overwritten with a blank. Activities, follow-ups, calls and messages all move to the one you keep.</div>
          {preview.warnings.map((w) => <div key={w} className="mkt-callout is-warning small">{w}</div>)}
          <div className="table-scroll"><table className="data-table"><thead><tr><th>Field</th><th>Kept</th><th>Other</th><th /></tr></thead>
            <tbody>{preview.comparison.filter((c) => c.survivor !== null || c.merged !== null).map((c) => (
              <tr key={c.field}><td>{c.field.replace(/_/g, ' ')}</td><td>{String(c.survivor ?? '—')}</td><td>{String(c.merged ?? '—')}</td><td className="small">{c.fills_blank ? 'fills a blank' : c.differs ? 'differs: kept stays' : ''}</td></tr>
            ))}</tbody></table></div>
          <div className="small">Moves: {Object.entries(preview.moves || {}).map(([k, n]) => `${n} ${k}`).join(', ') || 'nothing else'}</div>
        </div>
      )}
    </Modal>
  );
}

/**
 * "How did the call go?": the call button, the outcome form and what else is
 * said about calls with this lead. Closing it with something chosen or written
 * asks first.
 */
function CallOutcomeDialog({ lead, meta, calling, canEdit, onDoNotRecord, onComplaint, onClose, onSaved }) {
  const unsaved = useRef(false);
  const onDirty = useCallback((dirty) => { unsaved.current = dirty; }, []);
  const close = useCallback(() => {
    if (unsaved.current && !window.confirm('Close without saving? What you chose and wrote will be lost.')) return;
    onClose();
  }, [onClose]);
  const name = lead.contact_name || lead.display_name;
  return (
    <CallStatusForm lead={lead} meta={meta} onDirty={onDirty} onDone={onSaved} frame={(form, saveButton) => (
      <Modal label={`How did the call go? ${name}`} onClose={close}
        title={<><h2>How did the call go?</h2><div className="small muted truncate">{name}{lead.last_called_at ? ` · last call ${when(lead.last_called_at)}` : ' · no calls yet'}{lead.retry_at ? ` · tries again ${when(lead.retry_at)}` : ''}</div></>}
        footer={<><button type="button" className="btn" onClick={close}>Cancel</button>{saveButton}</>}>
        <div className="stack-sm">
          {calling.opted_out && (
            <div className="mkt-callout is-warning small">
              <strong>This number asked not to be called</strong> ({when(calling.opted_out.created_at)}). Call it only to answer a call of theirs: TaskFlow allows that for 24 hours after they ring. An administrator can lift the opt-out, with a reason.
            </div>
          )}
          {lead.phone && <CallAction phone={lead.phone} target={{ lead_id: lead.id }} label={lead.display_name} large primary />}
          {form}
          <div className="row wrap call-lead-choices" style={{ gap: 10 }}>
            {canEdit && (
              <label className="row small" style={{ gap: 6 }}>
                <input type="checkbox" checked={calling.do_not_record === true} onChange={(e) => onDoNotRecord(e.target.checked)} />
                Do not record calls with this lead
              </label>
            )}
            {!calling.opted_out?.complaint && <button type="button" className="btn btn-sm btn-ghost" onClick={onComplaint}>Customer complained…</button>}
          </div>
        </div>
      </Modal>
    )} />
  );
}

/** What is on record about how the lead came in, beside who introduced it and who has owned it. */
function CameIn({ lead, meta }) {
  const reference = (meta.lead_fields || []).filter((f) => f.key.startsWith('telecrm_'));
  const rows = [
    ['Original campaign', lead.original_campaign_name], ['UTM', Object.entries(lead.utm || {}).map(([k, v]) => `${k}=${v}`).join(' · ')],
    ['Came in by', `${String(lead.entry_channel).toLowerCase().replace('_', ' ')}${lead.source_system ? ` (${lead.source_system})` : ''}`],
    ['External id', lead.external_id], ['Captured', when(lead.captured_at)],
    ['Consent', lead.consent?.given ? `given ${dayOf(lead.consent.at)}${lead.consent.channel ? ` via ${lead.consent.channel.toLowerCase()}` : ''}` : null],
    ...reference.map((f) => [f.label, fieldValueLabel(f, lead.custom_fields?.[f.key]), f]),
  ].filter(([, v]) => v);
  return (
    <section className="card card-pad stack-sm">
      <h3 className="small">How it came in</h3>
      <dl className="sales-dl">
        {rows.map(([k, v, f]) => (
          <div key={f?.key || k} className="sales-dl-row"><dt>{k}</dt><dd>{f?.type === 'URL'
            ? <a href={v} target="_blank" rel="noreferrer noopener">{f.key === 'telecrm_link' ? 'Open in TeleCRM' : v}</a> : v}</dd></div>
        ))}
      </dl>
    </section>
  );
}

export default function SalesLead() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const toast = useToast();
  const { meta } = useSalesMeta();
  const [data, setData] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [tab, setTab] = useState('timeline');
  const load = useCallback(() => api.sales.get(`/leads/${id}`).then(setData).catch((err) => setData({ error: err })), [id]);
  useEffect(() => { load(); }, [load]);
  // "How did it go?" from the call bar (or a link to #call-outcome) opens the outcome form
  const location = useLocation();
  const here = useRef(location);
  here.current = location;
  const [callOpen, setCallOpen] = useState(false);
  useEffect(() => { if (location.hash === '#call-outcome') setCallOpen(true); }, [location.hash, location.key]);
  const closeCall = useCallback(() => {
    setCallOpen(false);
    const { pathname, search, hash, state } = here.current;
    // off the address too, so that a reload does not open it again
    if (hash) navigate({ pathname, search }, { replace: true, state });
  }, [navigate]);
  const library = useLibraryAccess();
  const tabsRef = useRef(null);

  if (!data || !meta) return <Spinner label="Opening the lead" />;
  if (data.error) return <EmptyState title={data.error.status === 404 ? 'Lead not found' : 'Could not open the lead'}>{data.error.status === 404 ? 'It does not exist, or it is outside your book.' : data.error.message}</EmptyState>;
  const { lead } = data;
  const inTaskflow = lead.destination === 'TASKFLOW';
  const target = { lead_id: lead.id };
  const update = async (body, message) => { try { await api.sales.patch(`/leads/${lead.id}`, body); toast.success(message); load(); } catch (err) { toast.error(err); } };
  const setStatus = (status) => {
    const reason = ['DISQUALIFIED', 'NURTURE'].includes(status) ? window.prompt(status === 'DISQUALIFIED' ? 'Why is it disqualified?' : 'Why nurture, and when to come back?') : null;
    if (['DISQUALIFIED', 'NURTURE'].includes(status) && !reason) return;
    update({ status, disqualify_reason: reason, reason }, `Marked ${LEAD_STATUS[status].label.toLowerCase()}`);
  };
  const route = async (category) => {
    const reason = window.prompt(`Classify as ${CATEGORY[category].label}. Why?`) || '';
    try { await api.sales.post(`/routing/leads/${lead.id}/route`, { category, reason }); toast.success(handedOut(meta, category) ? 'Queued for TeleCRM' : 'Now worked in TaskFlow'); load(); } catch (err) { toast.error(err); }
  };
  // the owner says who an unknown lead is, from what they heard on the call
  const settle = (category) => update({ category, reason: 'Said on the call' }, `Now ${CATEGORY[category].label}`);
  const canCall = inTaskflow && lead.status !== 'CONVERTED' && !lead.is_archived && !lead.merged_into_id && (data.can.edit || !lead.owner_user_id);
  const nextOpen = data.followups.filter((f) => !f.completed_at && !f.crm_cancel_reason);
  const score = data.score;
  const counted = data.calls.filter((c) => !c.voided_at);
  const imported = importedAttempts(lead, data.calls);
  const calling = data.calling || {};
  const setDoNotRecord = async (value) => {
    try {
      await api.sales.post(`/leads/${lead.id}/do-not-record`, { value });
      toast.success(value ? 'Calls with this lead will not be recorded' : 'Calls with this lead may be recorded again');
      load();
    } catch (err) { toast.error(err); }
  };

  const next = nextOpen[0];
  const openTab = (key) => {
    setTab(key);
    requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ block: 'start' }));
  };
  const reassign = (v) => {
    if (!v) return;
    const reason = window.prompt('Why is it changing hands?');
    if (reason === null) return;
    api.sales.post(`/leads/${lead.id}/assign`, v === 'auto' ? {} : { user_id: Number(v), reason }).then(() => { toast.success('Assigned'); load(); }).catch(toast.error);
  };

  return (
    <div className="stack">
      <div className="lead-head">
        <div className="stack-sm">
          <div className="small"><Link to="/sales?tab=leads" className="btn-link crumb-link">Leads</Link> / {lead.ref}</div>
          <h1>{lead.contact_name || lead.display_name}</h1>
          <div className="row wrap" style={{ gap: 6 }}>
            <CallStatusBadge lead={lead} /><Stars value={lead.rating} /><CategoryBadge category={lead.category} /><LeadStatusBadge status={lead.status} />
            {!inTaskflow && <DestinationBadge destination={lead.destination} />}
            {lead.is_archived && <Badge tone="critical">Archived{lead.archive_reason ? `: ${lead.archive_reason}` : ''}</Badge>}
            {lead.merged_into_id && <Link to={`/sales/leads/${lead.merged_into_id}`}><Badge tone="warning">Merged into another lead</Badge></Link>}
            {calling.opted_out && <Badge tone="critical" title={`Since ${when(calling.opted_out.created_at)}`}>{calling.opted_out.complaint ? 'Complained: do not call' : 'Asked not to be called'}</Badge>}
            {calling.no_messages && <Badge tone="warning">No WhatsApp or SMS</Badge>}
            {calling.do_not_record && <Badge>Calls not recorded</Badge>}
            {inTaskflow && data.can.edit && lead.status !== 'CONVERTED' && (
              <select className="select lead-head-select" aria-label="Status" value="" onChange={(e) => e.target.value && setStatus(e.target.value)}>
                <option value="">Set stage…</option>{['CONTACTED', 'QUALIFYING', 'QUALIFIED', 'NURTURE', 'WON', 'DISQUALIFIED'].filter((s) => s !== lead.status).map((s) => <option key={s} value={s}>{LEAD_STATUS[s].label}</option>)}
              </select>
            )}
          </div>
        </div>
        <div className="stack-sm">
          <div className="row wrap" style={{ gap: 6 }}>
            <RemindMe entityType="LEAD" entityId={lead.id} className="btn btn-sm" />
            {data.can.edit && <button type="button" className="btn btn-sm" onClick={() => setDialog('edit')}>Edit</button>}
            {data.can.edit && inTaskflow && lead.status !== 'CONVERTED' && <button type="button" className="btn btn-sm btn-primary" onClick={() => setDialog('convert')}>Convert to deal</button>}
            {lead.converted_opportunity_id && <Link className="btn btn-sm" to={`/accounts/${lead.converted_account_id}?deal=${lead.converted_opportunity_id}`}>Open the deal</Link>}
            {data.can.edit && (lead.is_archived
              ? <button type="button" className="btn btn-sm" onClick={() => api.sales.post(`/leads/${lead.id}/restore`).then(load).catch(toast.error)}>Restore</button>
              : <button type="button" className="btn btn-sm btn-ghost" onClick={() => { const r = window.prompt('Why archive it? (it stays, with its history)'); if (r) api.sales.post(`/leads/${lead.id}/archive`, { reason: r }).then(load).catch(toast.error); }}>Archive</button>)}
          </div>
          <div className="row wrap small" style={{ gap: 8 }}>
            <span className="muted">Owner</span>
            <strong><Who id={lead.owner_user_id} name={lead.owner_name} color={lead.owner_color} size={22} fallback="Nobody yet" /></strong>
            {data.can.assign && inTaskflow && (
              <select className="select lead-head-select" aria-label="Reassign" value="" onChange={(e) => reassign(e.target.value)}>
                <option value="">Reassign…</option><option value="auto">By the assignment rules</option>
                {meta.users.filter((u) => u.is_active && u.id !== lead.owner_user_id).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
              </select>
            )}
          </div>
        </div>
      </div>
      <div className="lead-line small">
        <span className="row wrap" style={{ gap: 6 }}>
          <span className="muted">Next follow-up:</span>
          {next ? (
            <>
              <strong className={new Date(next.due_date) < new Date() ? 'critical-text' : ''}>{FOLLOWUP_KIND[next.followup_kind]} · {when(next.due_date)}</strong>
              <DueBadge dueAt={next.due_date} />{next.title && <span className="lead-line-title">{next.title}</span>}
            </>
          ) : <strong className="warning-text">None scheduled</strong>}
        </span>
        <span><span className="muted">Last activity:</span> <strong>{lead.last_activity_at ? agoWords(lead.last_activity_at) : 'none yet'}</strong>{lead.is_stale ? ' · gone quiet' : ''}</span>
      </div>

      {!inTaskflow && (
        <div className={`mkt-callout ${lead.destination === 'TRIAGE' ? 'is-warning' : ''} small stack-sm`}>
          <div><strong>{lead.destination === 'TELECRM' ? `${CATEGORY[lead.category].label}: handled in TeleCRM.` : 'Waiting for classification.'}</strong> {ROUTING_STATUS[lead.routing_status] || ''}. It is not in Taskflow’s pipeline, assignment or sales totals.</div>
          {data.can.route && (
            <div className="row wrap" style={{ gap: 4 }}>
              <span>Classify as:</span>
              {CHOOSABLE.filter((c) => c !== lead.category).map((c) => <button key={c} type="button" className="btn btn-sm" onClick={() => route(c)}>{CATEGORY[c].label}</button>)}
            </div>
          )}
        </div>
      )}
      {inTaskflow && lead.category === 'UNCLASSIFIED' && (
        <div className="mkt-callout is-warning small stack-sm">
          <div><strong>Who is it?</strong> Not known yet. Ask on the call; until then it is not in the pipeline, scoring or the sales totals.</div>
          {(data.can.edit || data.can.route) && (
            <div className="row wrap" style={{ gap: 4 }}>
              {CHOOSABLE.map((c) => <button key={c} type="button" className="btn btn-sm" onClick={() => settle(c)}>{CATEGORY[c].label}</button>)}
            </div>
          )}
        </div>
      )}

      <LeadDetails lead={lead} fields={meta.lead_fields || []} timeline={data.timeline} target={inTaskflow ? target : null} onWhatsApp={() => openTab('whatsapp')} />
      <LocationSuggestions lead={lead} canEdit={data.can.edit} onChanged={load} />

      {inTaskflow && (
        <div className="row wrap" style={{ gap: 6 }}>
          {canCall && <button type="button" className="btn btn-sm btn-primary" aria-haspopup="dialog" onClick={() => setCallOpen(true)}><Icon name="phone" size={13} /> How did the call go?</button>}
          <button type="button" className="btn btn-sm" onClick={() => setDialog('followup')}><Icon name="calendar" size={13} /> Follow-up</button>
          <button type="button" className="btn btn-sm" onClick={() => setDialog('note')}><Icon name="note" size={13} /> Note</button>
        </div>
      )}

      <div className="tabs tabs-scroll lead-tabs" role="tablist" ref={tabsRef}>
        {[['timeline', 'Timeline'], ['calls', `Calls (${counted.length})`], ['followups', `Follow-ups (${data.followups.length})`], ['whatsapp', 'WhatsApp'],
          ...(library.on && library.shows ? [['documents', 'Documents']] : []),
          ['score', lead.effective_score === null || lead.effective_score === undefined ? 'Score' : `Score (${lead.effective_score})`], ['origin', 'Source & owners'],
          ...(data.duplicates.leads.length || data.duplicates.accounts.length ? [['duplicates', `Possible duplicates (${data.duplicates.leads.length + data.duplicates.accounts.length})`]] : [])].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tab${tab === k ? ' active' : ''}`} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab === 'timeline' && (
        <div className="card card-pad stack-sm">
          {data.timeline.length === 0 ? <div className="empty small">Nothing yet.</div> : data.timeline.map((a) => (
            <div key={a.id} className={`sales-timeline-item${a.meta?.voided ? ' is-voided' : ''}`}>
              <Badge tone={a.direction === 'INBOUND' ? 'good' : a.direction === 'OUTBOUND' ? 'brand' : 'neutral'}>{a.type === 'IMPORT_NOTE' ? 'imported' : String(a.type).toLowerCase().replace(/_/g, ' ')}</Badge>
              <div className="grow">
                <div className="small row wrap" style={{ fontWeight: 600, gap: 6 }}>
                  {a.call_id ? <button type="button" className="btn-link" onClick={() => setDialog({ call: a.call_id })}>Call #{a.call_id}: {a.subject}</button> : a.subject}
                  {a.meta?.voided && <Badge tone="warning">Repeat, not counted</Badge>}
                  {a.meta?.edited && <Badge>Edited</Badge>}
                </div>
                {a.body && <div className="small" style={{ whiteSpace: 'pre-wrap' }}>{a.body}</div>}
                <div className="small muted">
                  <span className="tnum">{a.call_id ? exactTime(a.occurred_at) : when(a.occurred_at)}</span>{a.actor_name && <> · <Who id={a.actor_id} name={a.actor_name} size={16} /></>}
                  {a.meta?.provider && !a.meta.logged_manually ? ` · from ${a.meta.provider}` : ''}{a.type === 'IMPORT_NOTE' ? ' · came in with an import' : ''}
                </div>
              </div>
            </div>
          ))}
          {data.calls.length > 0 && <div className="small muted">Calls: {counted.length} ({data.calls.filter((c) => c.has_recording).length} with a recording{data.calls.some((c) => c.can_play) ? '' : ' you cannot open'}).</div>}
        </div>
      )}
      {tab === 'calls' && (
        <div className="card card-pad"><LeadCalls calls={data.calls} importedAttempts={imported} onOpen={(cid) => setDialog({ call: cid })} /></div>
      )}
      {tab === 'followups' && (
        <div className="card card-pad stack-sm">
          {data.followups.length === 0 ? <div className="empty small">No follow-ups.</div> : data.followups.map((f) => (
            <div key={f.id} className="sales-row">
              <Badge tone={f.completed_at ? 'good' : f.crm_cancel_reason ? 'neutral' : new Date(f.due_date) < new Date() ? 'critical' : 'brand'}>{f.completed_at ? 'done' : f.crm_cancel_reason ? 'cancelled' : FOLLOWUP_KIND[f.followup_kind]}</Badge>
              <span className="grow truncate">{f.title}</span>
              {!f.completed_at && !f.crm_cancel_reason && <DueBadge dueAt={f.due_date} />}
              <span className="small muted tnum">{f.completed_at ? `${String(f.followup_outcome || '').toLowerCase().replace(/_/g, ' ')} ${when(f.completed_at)}` : f.crm_cancel_reason || exactTime(f.due_date)}</span>
              {f.completion_call_id && <button type="button" className="btn-link small" onClick={() => setDialog({ call: f.completion_call_id })}>call #{f.completion_call_id}</button>}
              {!f.completed_at && !f.crm_cancel_reason && <button type="button" className="btn btn-sm" onClick={() => setDialog({ task: f })}>Done / move</button>}
            </div>
          ))}
        </div>
      )}
      {tab === 'whatsapp' && (
        <div className="stack">
          <div className="card card-pad stack"><WhatsAppOptin lead={lead} standing={data.whatsapp} onChanged={load} /><WhatsAppPanel target={target} phone={lead.phone} /></div>
          {/* outside the company panel, which returns early when the company number is not connected */}
          <SyncedChats lead={lead} canWork={Boolean(data.can?.edit)} />
        </div>
      )}
      {tab === 'documents' && <DocumentsCard type="LEAD" id={lead.id} />}
      {tab === 'score' && (
        <div className="card card-pad stack-sm">
          {score.score === null ? <div className="small muted">Scoring is not used for this category.</div> : (
            <>
              {lead.score_override !== null && lead.score_override !== undefined && <div className="small">Set by hand to <strong>{lead.score_override}</strong>; the parts below give the calculated score.</div>}
              <div className="small muted">How well it fits; not the chance of winning. Each part says what it looked at. Missing information scores nothing and is listed, so a low score can mean “we do not know yet”.</div>
              <div className="table-scroll"><table className="data-table"><thead><tr><th>Criterion</th><th className="num">Points</th><th>Why</th></tr></thead>
                <tbody>{score.breakdown.map((b) => <tr key={b.key}><td>{b.label}</td><td className="num tnum">{b.points} / {b.weight}</td><td className="small">{b.missing ? <span className="warning-text">Not known yet</span> : b.note}</td></tr>)}</tbody></table></div>
              {score.missing.length > 0 && <div className="small">Missing: {score.missing.join(', ')}. Fill them in under Edit.</div>}
              {data.can.assign && (
                <button type="button" className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => {
                  const v = window.prompt('Set the score by hand (0–100), or leave blank to go back to the calculated score');
                  if (v === null) return;
                  const reason = v === '' ? 'Back to the calculated score' : window.prompt('Why?');
                  if (v !== '' && !reason) return;
                  update({ score_override: v === '' ? null : Number(v), score_override_reason: reason }, 'Score updated');
                }}>Override score…</button>
              )}
            </>
          )}
        </div>
      )}
      {tab === 'origin' && (
        <div className="stack">
        <OriginPanel kind="lead" id={lead.id} canEdit={data.can.edit} accountId={lead.account_id || null} ownerChanges={false} />
        <CameIn lead={lead} meta={meta} />
        <div className="card card-pad stack-sm">
          <h3 className="small">Category and routing decisions</h3>
          {data.routing.events.map((e) => <div key={e.id} className="small">{when(e.created_at)} · {e.from_category ? `${CATEGORY[e.from_category]?.short} → ` : ''}{CATEGORY[e.to_category]?.short} ({e.to_destination?.toLowerCase()}) {e.reason ? `· ${e.reason}` : ''} {e.actor_name ? `· ${e.actor_name}` : '· automatic'}</div>)}
          <h3 className="small">Ownership</h3>
          {data.routing.assignments.length === 0 ? <div className="small muted">Never assigned.</div> : data.routing.assignments.map((a) => (
            <div key={a.id} className="small">{when(a.created_at)} · {a.from_name && <><Who id={a.from_user_id} name={a.from_name} size={16} /> → </>}<Who id={a.to_user_id} name={a.to_name} size={16} fallback="nobody" /> · {String(a.method).toLowerCase()}{a.rule_name ? ` by rule “${a.rule_name}”` : ''}{a.reason ? ` · ${a.reason}` : ''}{a.actor_name && <> · <Who id={a.actor_id} name={a.actor_name} size={16} /></>}</div>
          ))}
          {data.routing.handoff && <div className="small">TeleCRM hand-off: {data.routing.handoff.status.toLowerCase()}{data.routing.handoff.external_id ? ` (${data.routing.handoff.external_id})` : ''}</div>}
        </div>
        </div>
      )}
      {tab === 'duplicates' && (
        <div className="card card-pad stack-sm">
          <div className="small muted">Shared company domains and repeat enquiries are normal; merge only the same enquiry entered twice.</div>
          {data.duplicates.leads.map((d) => (
            <div key={d.id} className="sales-row small">
              <Link to={`/sales/leads/${d.id}`} className="grow">{d.ref} {d.organization_name || d.contact_name}</Link>
              <span className="muted">{d.reasons.join(', ')}</span>
              {can('crm.merge') && <button type="button" className="btn btn-sm" onClick={() => setDialog({ merge: d })}>Compare & merge</button>}
            </div>
          ))}
          {data.duplicates.accounts.map((a) => <div key={a.id} className="small">Organization <Link to={`/accounts/${a.id}`}>{a.name}</Link> · {a.reasons.join(', ')}</div>)}
        </div>
      )}

      {callOpen && canCall && (
        <CallOutcomeDialog lead={lead} meta={meta} calling={calling} canEdit={data.can.edit} onClose={closeCall} onSaved={() => { closeCall(); load(); }}
          onDoNotRecord={setDoNotRecord} onComplaint={() => setDialog('complaint')} />
      )}
      {dialog === 'edit' && <EditLead lead={lead} meta={meta} onClose={() => setDialog(null)} onSaved={load} />}
      {dialog === 'convert' && <ConvertDialog lead={lead} onClose={() => setDialog(null)} />}
      {dialog?.call && <CallDialog callId={dialog.call} onClose={() => setDialog(null)} onChanged={load} />}
      {dialog === 'followup' && <FollowUpDialog target={target} users={meta.users} onClose={() => setDialog(null)} onSaved={load} />}
      {dialog === 'note' && <NoteDialog leadId={lead.id} onClose={() => setDialog(null)} onSaved={load} />}
      {dialog === 'complaint' && <ComplaintDialog leadId={lead.id} onClose={() => setDialog(null)} onDone={load} />}
      {dialog?.task && <FollowUpActions task={dialog.task} users={meta.users} onClose={() => setDialog(null)} onDone={load} />}
      {dialog?.merge && <MergeDialog lead={lead} other={dialog.merge} onClose={() => setDialog(null)} onDone={(sid) => { setDialog(null); navigate(`/sales/leads/${sid}`); load(); }} />}
    </div>
  );
}

function NoteDialog({ leadId, onClose, onSaved }) {
  const toast = useToast();
  const [body, setBody] = useState('');
  const save = async () => {
    try { await api.sales.post(`/leads/${leadId}/activities`, { type: 'NOTE', subject: body.split('\n')[0].slice(0, 120), body }); toast.success('Note added'); onSaved(); onClose(); } catch (err) { toast.error(err); }
  };
  return (
    <Modal title="Add a note" onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!body.trim()} onClick={save}>Add</button></>}>
      <textarea className="textarea" rows={4} autoFocus value={body} onChange={(e) => setBody(e.target.value)} placeholder="Met at the Krishi expo; wants pricing for 50 kits" />
    </Modal>
  );
}
