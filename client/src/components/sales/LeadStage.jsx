import { useCallback, useState } from 'react';
import { api } from '../../api/client.js';
import { useAuth, useToast } from '../../state/AppState.jsx';
import { Icon, Modal } from '../ui.jsx';
import { LEAD_STATUS, closesLead, stageGroups } from '../../lib/sales.js';
import { CallStatusBadge, EditChoices, LeadStatusBadge } from './parts.jsx';
import { LostReason } from './Calling.jsx';
import { LostReasons, StatusChoices } from './SalesCallingSettings.jsx';

/** Asked before a lead is closed, since that also cancels its follow-ups. */
function CloseLead({ status, meta, openFollowUps, onClose, onConfirm }) {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const confirm = async () => { setSaving(true); await onConfirm(reason || null); setSaving(false); };
  return (
    <Modal title={`Close the lead as “${status.label}”?`} onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" aria-busy={saving} disabled={saving || (status.needs_reason && !reason)} onClick={confirm}>{saving ? 'Saving…' : 'Close the lead'}</button></>}>
      <div className="stack">
        {status.needs_reason && <LostReason meta={meta} onChange={setReason} />}
        <p className="small muted">
          {openFollowUps ? `Its ${openFollowUps === 1 ? 'open follow-up is' : `${openFollowUps} open follow-ups are`} cancelled, and it leaves the call list.` : 'It leaves the call list.'} Choosing another status later opens it again.
        </p>
      </div>
    </Modal>
  );
}

/**
 * Where the lead stands: one dropdown of the team's statuses, saved as soon as
 * one is chosen. No call is logged; the call form does that, from the same
 * list. Whoever may change the settings edits the list from here.
 */
export function LeadStage({ lead, meta, canEdit, openFollowUps = 0, onChanged, onListsChanged }) {
  const { can } = useAuth();
  const toast = useToast();
  const [closing, setClosing] = useState(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const cancel = useCallback(() => setClosing(null), []);
  const done = useCallback(() => setEditing(false), []);
  // a deal now, or not one this person changes: said, not offered
  if (!canEdit || lead.status === 'CONVERTED') {
    return <><CallStatusBadge lead={lead} />{(lead.status === 'CONVERTED' || !lead.call_status_id) && <LeadStatusBadge status={lead.status} />}</>;
  }
  const statuses = meta.call_statuses || [];
  const save = async (status, reason = null) => {
    setSaving(true);
    try {
      await api.sales.post(`/leads/${lead.id}/call-status`, { status_id: status.id, lost_reason: reason, log_call: false });
      toast.success(`Now ${status.label}`);
      setClosing(null);
      await onChanged();
    } catch (err) { toast.error(err); } finally { setSaving(false); }
  };
  const choose = (value) => {
    const status = statuses.find((s) => String(s.id) === value);
    if (!status || status.id === lead.call_status_id) return;
    if (closesLead(status) || status.needs_reason) setClosing(status); else save(status);
  };
  return (
    <>
      <span className="lead-stage" style={{ '--status-color': lead.call_status_color || 'var(--ink-muted)' }}>
        <span className="call-status-dot" aria-hidden="true" />
        <select className="select" aria-label="Status" value={lead.call_status_id || ''} disabled={saving} onChange={(e) => choose(e.target.value)}>
          {!lead.call_status_id && <option value="">{LEAD_STATUS[lead.status]?.label || 'Choose…'}</option>}
          {stageGroups(statuses, lead.call_status_id).map(([key, label, list]) => (
            <optgroup key={key} label={label}>{list.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</optgroup>
          ))}
        </select>
        <Icon name="chevron" size={13} />
      </span>
      <EditChoices label="Status" onClick={can('crm.settings') ? () => setEditing(true) : undefined} />
      {closing && <CloseLead status={closing} meta={meta} openFollowUps={openFollowUps} onClose={cancel} onConfirm={(reason) => save(closing, reason)} />}
      {editing && (
        <Modal title="Lead statuses" size="lg" onClose={done} footer={<button type="button" className="btn btn-primary" onClick={done}>Done</button>}>
          <div className="stack">
            <p className="small muted">The same list is used on this page, in the call form, and in the lead list and its filters. Changes are saved as you make them.</p>
            <StatusChoices onSaved={onListsChanged} />
            <LostReasons meta={meta} onSaved={onListsChanged} />
          </div>
        </Modal>
      )}
    </>
  );
}
