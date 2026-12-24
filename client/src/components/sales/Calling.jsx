import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useAuth, useToast } from '../../state/AppState.jsx';
import { EmptyState, Field, Icon, Spinner } from '../ui.jsx';
import { closesLead, fieldValueLabel, phoneLabel, stageGroups, toIso, when } from '../../lib/sales.js';
import { newRequestId } from '../../lib/attendance.js';
import { NO_AUTOMATIC_WIN, STATUS_EXPLAINED, exactTime } from '../../lib/crmWork.js';
import { CategoryBadge, CallStatusBadge, Stars } from './parts.jsx';
import { CallAction, useCallSession } from './PhoneCall.jsx';
import { estimateMinutes, lengthWords } from '../../lib/phoneCalls.js';

/** Times a callback is usually booked for, in the person's own clock. */
function callbackChoices() {
  const at = (days, h, m = 0) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d; };
  const inHour = new Date(Date.now() + 3600_000);
  const tomorrow = at(1, 10, 30);
  const evening = at(0, 17, 30);
  return [
    ['In an hour', inHour],
    ...(evening > new Date(Date.now() + 30 * 60_000) ? [['This evening', evening]] : []),
    ['Tomorrow morning', tomorrow],
    ['In 3 days', at(3, 10, 30)],
  ];
}

/** Warns before the page is closed or reloaded while something typed is unsaved. */
export function useUnsavedWarning(dirty) {
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
}

/** What a call outcome, a lead's status and a deal's stage each mean. */
export function StatusExplainer() {
  return (
    <details className="small explainer">
      <summary>Call outcome, lead status, deal stage: what is the difference?</summary>
      <dl className="explainer-list">
        {STATUS_EXPLAINED.map(([term, text]) => <div key={term}><dt>{term}</dt><dd>{text}</dd></div>)}
      </dl>
      <p className="muted">{NO_AUTOMATIC_WIN}</p>
    </details>
  );
}

/** Why a lead is lost: one of the team's reasons, or typed. `onChange` gets the words. */
export function LostReason({ meta, onChange }) {
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  // asked afresh each time it comes up, so a reason picked before is never sent unseen
  useEffect(() => { onChange(''); }, [onChange]);
  return (
    <Field label="Why? *">
      <select className="select" value={reason} onChange={(e) => { setReason(e.target.value); onChange(e.target.value === '__other' ? other.trim() : e.target.value); }}>
        <option value="">Choose a reason</option>{(meta.settings?.calling?.lostReasons || []).map((r) => <option key={r} value={r}>{r}</option>)}<option value="__other">Something else…</option>
      </select>
      {reason === '__other' && <input className="input" style={{ marginTop: 6 }} aria-label="What happened" value={other} onChange={(e) => { setOther(e.target.value); onChange(e.target.value.trim()); }} placeholder="What happened" />}
    </Field>
  );
}

/**
 * How the call went, in one form: the calling status, a note, a lost reason
 * when the lead is lost, a callback if one was agreed, and stars. Saving logs
 * the call (unless the status means nobody was called).
 *
 * Each save carries a request id. A double tap, a retry after a slow or lost
 * answer, or a second tab sends the same id, and the server answers with the
 * first result instead of recording a second call. The id is kept if a save
 * fails (so trying again is safe) and replaced once a save succeeds.
 *
 * `frame` draws the form somewhere with its own place for the Save button (a
 * pop-up's footer): it is given the form and the button.
 */
export function CallStatusForm({ lead, meta, onDone, onDirty, submitLabel = 'Save', frame }) {
  const toast = useToast();
  const groups = stageGroups(meta.call_statuses).filter(([g]) => g !== 'NONE');
  const statuses = groups.flatMap(([, , list]) => list);
  const [statusId, setStatusId] = useState(null);
  const [note, setNote] = useState('');
  const [lostReason, setLostReason] = useState('');
  const [callback, setCallback] = useState('');
  const [rating, setRating] = useState(lead.rating || null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(null);
  const requestId = useRef(newRequestId());
  const busy = useRef(false);
  // the call started from TaskFlow for this lead, if one is going on: the outcome is saved onto it
  const callSession = useCallSession();
  const active = callSession.activeFor({ lead_id: lead.id });
  const measured = active?.live?.duration_source === 'DEVICE_LOG' ? active.live.talk_sec : null;
  const [minutes, setMinutes] = useState('');
  const [minutesTyped, setMinutesTyped] = useState(false);
  const [stopCalls, setStopCalls] = useState(false);
  const [stopMessages, setStopMessages] = useState(false);
  // the estimate fills in the length until the person types one
  useEffect(() => {
    if (!minutesTyped && active?.estimate && measured === null) setMinutes(String(estimateMinutes(active.estimate)));
  }, [active?.estimate, measured, minutesTyped]);
  const status = statuses.find((s) => s.id === statusId);
  const closes = closesLead(status);
  const clear = () => {
    setStatusId(null); setNote(''); setLostReason(''); setCallback('');
    setMinutes(''); setMinutesTyped(false); setStopCalls(false); setStopMessages(false);
  };
  useEffect(() => { clear(); setSaved(null); setRating(lead.rating || null); requestId.current = newRequestId(); }, [lead.id]);
  const dirty = Boolean(statusId || note.trim());
  useUnsavedWarning(dirty);
  useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);

  const save = async () => {
    // one save at a time, even if the button is pressed again before it disables
    if (!status || busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      const sendLength = measured === null && minutes !== '' && status.outcome !== 'NOT_CONNECTED';
      const r = await api.sales.post(`/leads/${lead.id}/call-status`, {
        status_id: status.id, note: note.trim() || null, lost_reason: status.needs_reason ? lostReason : null,
        callback_at: callback && !closes && !stopCalls ? toIso(callback) : null, rating: rating || null, request_id: requestId.current,
        call_id: active?.callId || null,
        duration_sec: sendLength ? Math.round(Number(minutes) * 60) : null,
        duration_source: sendLength && !minutesTyped && active?.estimate ? 'ESTIMATED' : 'TYPED',
        opt_out: stopCalls ? { calls: true, messages: stopMessages } : null,
      });
      requestId.current = newRequestId();
      clear();
      if (active) callSession.finish();
      setSaved({ ...r, label: status.label });
      const retry = r.lead?.retry_at ? ` It comes up again ${when(r.lead.retry_at)}.` : '';
      toast.success(r.duplicate ? 'That was already saved; nothing was added twice.'
        : r.opted_out ? `${r.call ? `Call #${r.call.id} saved` : 'Saved'}. This number will not be called again.`
          : r.exhausted ? `${status.label}: tried ${r.attempts} times, so no more automatic retries. Close it or book a callback.`
            : `${r.call ? `Call #${r.call.id} saved` : 'Saved'}: ${status.label}.${retry}`);
      onDone?.(r);
    } catch (err) {
      // the same request id stays, so pressing Save again cannot record it twice
      toast.error(err);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  const saveButton = (
    <button type="button" className="btn btn-primary" aria-busy={saving} disabled={!status || saving || (status.needs_reason && !lostReason)} onClick={save}>
      {saving ? 'Saving…' : submitLabel}
    </button>
  );
  const form = (
    <div className="stack-sm call-form">
      {saved && (
        <div className="call-saved small" role="status">
          <Icon name="check" size={14} />
          <span>
            {saved.duplicate ? 'Already saved' : saved.call ? <>Call <strong>#{saved.call.id}</strong> saved</> : 'Saved'}
            {saved.call?.started_at ? <> at <span className="tnum">{exactTime(saved.call.started_at)}</span></> : null}
            {' '}as {saved.label}.
            {saved.closed_followups?.length ? ` Closed ${saved.closed_followups.length === 1 ? 'the follow-up' : `${saved.closed_followups.length} follow-ups`} it answered.` : ''}
            {saved.callback ? ` Call back booked for ${when(saved.callback.due_date)}.` : ''}
          </span>
        </div>
      )}
      {groups.map(([g, label, list]) => (
        <div key={g} className="stack-xs">
          <span className="small muted" id={`call-group-${g}`}>{label}</span>
          <div className="row wrap" style={{ gap: 6 }} role="radiogroup" aria-labelledby={`call-group-${g}`}>
            {list.map((s) => (
              <button key={s.id} type="button" role="radio" aria-checked={statusId === s.id}
                className={`kind-chip call-chip${statusId === s.id ? ' is-active' : ''}`} style={{ '--status-color': s.color || 'var(--brand)' }}
                onClick={() => { setStatusId(s.id); setSaved(null); }}>{s.label}</button>
            ))}
          </div>
        </div>
      ))}
      {status?.needs_reason && <LostReason meta={meta} onChange={setLostReason} />}
      {active && (
        <div className="call-for small" role="status">
          For the call started <span className="tnum">{exactTime(active.dialledAt)}</span>
          {measured !== null ? <> · {lengthWords(measured, 'DEVICE_LOG')}</> : active.live?.connected === false ? ' · the phone says nobody answered' : ''}
        </div>
      )}
      <Field label="What was said">
        <textarea className="textarea" rows={2} value={note} onChange={(e) => { setNote(e.target.value); if (saved) setSaved(null); }} placeholder={status?.outcome === 'NOT_CONNECTED' ? 'Optional' : 'Crops, shop, what they want, objections…'} />
      </Field>
      {status && status.outcome !== 'NOT_CONNECTED' && measured === null && (
        <Field label="How long did you talk? (minutes)" hint={!minutesTyped && active?.estimate ? `About ${estimateMinutes(active.estimate)} min, estimated from the time away from TaskFlow (it includes ringing). Change it if you know better.` : 'Leave blank if you don’t know.'}>
          <input className="input" type="number" min="0" step="0.5" inputMode="decimal" style={{ maxWidth: 140 }} value={minutes}
            onChange={(e) => { setMinutes(e.target.value); setMinutesTyped(true); }} />
        </Field>
      )}
      {status && !closes && !stopCalls && (
        <Field label="Call back" hint={status.retry_after_minutes && !callback ? `Left blank, it comes up again in ${status.retry_after_minutes >= 120 ? `${Math.round(status.retry_after_minutes / 60)} hours` : `${status.retry_after_minutes} minutes`}` : 'They asked to be called at a time'}>
          <div className="row wrap" style={{ gap: 6 }}>
            {callbackChoices().map(([label, d]) => {
              const v = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
              return <button key={label} type="button" aria-pressed={callback === v} className={`kind-chip${callback === v ? ' is-active' : ''}`} onClick={() => setCallback(callback === v ? '' : v)}>{label}</button>;
            })}
            <input className="input" type="datetime-local" aria-label="Call back at" style={{ maxWidth: 220 }} value={callback} onChange={(e) => setCallback(e.target.value)} />
          </div>
        </Field>
      )}
      {status && (
        <div className="stack-xs call-optout">
          <label className="row small" style={{ gap: 6 }}>
            <input type="checkbox" checked={stopCalls} onChange={(e) => { setStopCalls(e.target.checked); if (!e.target.checked) setStopMessages(false); }} />
            Asked not to be called again
          </label>
          {stopCalls && (
            <label className="row small" style={{ gap: 6, paddingLeft: 22 }}>
              <input type="checkbox" checked={stopMessages} onChange={(e) => setStopMessages(e.target.checked)} />
              and no WhatsApp or SMS
            </label>
          )}
          {stopCalls && <span className="small muted">The number goes on the opt-out list: no retries, call-backs or call list. Only an administrator can lift it, with a reason.</span>}
        </div>
      )}
      <div className="row-between wrap" style={{ gap: 8 }}>
        <span className="row small" style={{ gap: 6 }}>Rating <Stars value={rating} onChange={setRating} /></span>
        {!frame && saveButton}
      </div>
      <StatusExplainer />
    </div>
  );
  return frame ? frame(form, saveButton) : form;
}

const REASON = { CALLBACK: ['Call back', 'brand'], NEW: ['New lead', 'good'], RETRY: ['Try again', 'warning'] };

/** The day's calling, one lead at a time, as TeleCRM's dialler list did. */
export function Calling({ meta }) {
  const { user, can } = useAuth();
  const [who, setWho] = useState(user.id);
  const [data, setData] = useState(null);
  const [skipped, setSkipped] = useState(new Set());
  const load = useCallback(() => {
    api.sales.get('/call-queue', { user_id: who, limit: 60 }).then(setData).catch((err) => setData({ error: err.message }));
  }, [who]);
  useEffect(() => { setData(null); load(); }, [load]);
  const items = useMemo(() => (data?.items || []).filter((i) => !skipped.has(i.id)), [data, skipped]);
  const current = items[0];
  const rowFields = (meta.lead_fields || []).filter((f) => f.is_active && f.show_in_list);
  const fieldsOf = (l) => rowFields.map((f) => fieldValueLabel(f, l.custom_fields?.[f.key])).filter(Boolean).join(' · ');
  const others = can('crm.assign') || can('crm.view.team');

  if (!data) return <Spinner label="Finding who to call" />;
  if (data.error) return <EmptyState title="The call list could not load">{data.error}</EmptyState>;
  const c = data.counts;
  return (
    <div className="stack">
      <div className="row-between wrap" style={{ gap: 8 }}>
        <div className="row wrap small call-counts">
          <span><strong className="tnum">{c.callbacks_due}</strong> callbacks due</span>
          <span><strong className="tnum">{c.new}</strong> new</span>
          <span><strong className="tnum">{c.retries_due}</strong> to try again</span>
          <span className="muted"><strong className="tnum">{c.retries_later}</strong> later</span>
          <span className="muted"><strong className="tnum">{c.calls_today}</strong> calls today</span>
        </div>
        {others && (
          <select className="select" style={{ width: 'auto' }} aria-label="Whose calls" value={who} onChange={(e) => { setSkipped(new Set()); setWho(Number(e.target.value)); }}>
            <option value={user.id}>My calls</option>
            {meta.users.filter((u) => u.is_active && u.id !== user.id).map((u) => <option key={u.id} value={u.id}>{u.full_name}’s calls</option>)}
          </select>
        )}
      </div>
      {!current ? (
        <EmptyState title={skipped.size ? 'You have skipped the rest' : 'Nobody to call right now'}>
          {skipped.size ? <button type="button" className="btn btn-sm" onClick={() => setSkipped(new Set())}>Show the skipped ones again</button>
            : c.retries_later ? `${c.retries_later} lead${c.retries_later === 1 ? '' : 's'} will come up again later. New leads and callbacks appear here as they arrive.` : 'New leads and callbacks appear here as they arrive.'}
        </EmptyState>
      ) : (
        <section className="card call-card" aria-label="Lead to call now">
          <div className="card-pad stack-sm">
            <div className="row-between wrap" style={{ gap: 6 }}>
              <span className={`badge badge-${REASON[current.queue_reason][1]}`}>{REASON[current.queue_reason][0]}{current.queue_reason === 'CALLBACK' && current.callback_due ? ` · ${when(current.callback_due)}` : ''}</span>
              <span className="small muted">{items.length} in the list{current.call_attempts ? ` · tried ${current.call_attempts}×` : ''}</span>
            </div>
            <div className="stack-xs">
              <Link to={`/sales/leads/${current.id}`} className="call-name">{current.display_name === current.phone ? phoneLabel(current.phone) : current.display_name}</Link>
              <div className="row wrap small" style={{ gap: 6 }}>
                <CategoryBadge category={current.category} /><CallStatusBadge lead={current} /><Stars value={current.rating} />
                <span className="muted">{[current.contact_name !== current.display_name && current.contact_name, current.city, current.state].filter(Boolean).join(' · ')}</span>
              </div>
              {fieldsOf(current) && <div className="small">{fieldsOf(current)}</div>}
              {current.requirement && <div className="small">{current.requirement}</div>}
              {current.last_note && <blockquote className="call-note small">{current.last_note}</blockquote>}
            </div>
            {current.phone ? (
              <CallAction phone={current.phone} target={{ lead_id: current.id }} label={current.display_name} primary large />
            ) : <div className="small critical-text">No phone number on this lead.</div>}
            <div className="small muted">Your phone dials. Afterwards, say how it went here.</div>
            <CallStatusForm lead={current} meta={meta} submitLabel="Save and next" onDone={() => load()} />
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSkipped((s) => new Set([...s, current.id]))}>Skip for now</button>
              <Link to={`/sales/leads/${current.id}`} className="btn btn-sm btn-ghost">Open the lead</Link>
            </div>
          </div>
        </section>
      )}
      {items.length > 1 && (
        <section className="card">
          <div className="card-head"><h3>Next up</h3></div>
          <div className="card-pad stack-xs">
            {items.slice(1, 12).map((l) => (
              <div key={l.id} className="sales-row small">
                <span className={`badge badge-${REASON[l.queue_reason][1]}`}>{REASON[l.queue_reason][0]}</span>
                <Link to={`/sales/leads/${l.id}`} className="grow truncate">{l.display_name}</Link>
                <CallStatusBadge lead={l} />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
