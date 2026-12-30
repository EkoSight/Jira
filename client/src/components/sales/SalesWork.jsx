import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, downloadFile, postDownload } from '../../api/client.js';
import { useAuth, useToast } from '../../state/AppState.jsx';
import { Avatar, Badge, EmptyState, Field, Icon, Modal, Spinner, Who } from '../ui.jsx';
import {
  CATEGORY, CHOOSABLE, FOLLOWUP_KIND, PRIORITY, dayOf, editableFields, fieldValueLabel, handedOut, money, when, matchWords,
} from '../../lib/sales.js';
import {
  CallStatusBadge, CategoryBadge, DestinationBadge, DueBadge, EditChoices, FollowUpActions, LeadFieldInput, LeadStatusBadge, Stars,
} from './parts.jsx';
import { WorkQueue } from './WorkQueue.jsx';
import { BROADCAST_VIEWS, broadcastFilters } from '../../lib/broadcasts.js';
import { CallAction } from './PhoneCall.jsx';
import { DistrictField, LocationFields, StateField, emptyLocation } from './LeadWork.jsx';
import { PLACED_FIELDS } from '../../lib/leadDetails.js';
import { FieldDialog } from './SalesCallingSettings.jsx';
import { Campaigns, Sources } from './SalesSources.jsx';
import { INDIAN_STATES, NOT_PROVIDED, exactTime, pinProblem } from '../../lib/crmWork.js';
import { CHAT_FILTER_KEYS, CHAT_STATE_FILTER, chatFilterActive, waChat } from '../../lib/waChat.js';
import { ChatChips } from './WaChatThread.jsx';

// ---------------------------------------------------------------- my day

const BUCKETS = [
  ['missed', 'Missed', 'critical', 'Overdue past the escalation time: your manager has been told'],
  ['overdue', 'Overdue', 'warning', 'Past their time, not yet escalated'],
  ['today', 'Today', 'brand', null],
  ['upcoming', 'Coming up', null, null],
  ['snoozed', 'Snoozed', null, null],
  ['done_today', 'Done today', 'good', null],
];

function FollowUpRow({ task, onOpen }) {
  const about = task.lead_name || task.opportunity_name || task.account_name;
  const callTarget = task.crm_lead_id ? { lead_id: task.crm_lead_id } : task.opportunity_id ? { opportunity_id: task.opportunity_id }
    : task.account_id ? { account_id: task.account_id } : null;
  const to = task.crm_lead_id ? `/sales/leads/${task.crm_lead_id}` : task.account_id ? `/accounts/${task.account_id}${task.opportunity_id ? `?deal=${task.opportunity_id}` : ''}` : null;
  return (
    <div className="sales-row">
      <div className="grow stack-xs" style={{ minWidth: 0 }}>
        <div className="row" style={{ gap: 6 }}>
          <Badge>{FOLLOWUP_KIND[task.followup_kind] || 'Follow-up'}</Badge>
          <span className="truncate" style={{ fontWeight: 600 }}>{task.title}</span>
        </div>
        <div className="small muted row wrap" style={{ gap: 6 }}>
          <span className="tnum">{task.completed_at ? `done ${when(task.completed_at)}` : exactTime(task.due_date)}</span>
          {!task.completed_at && <DueBadge dueAt={task.due_date} />}
          {to && <Link to={to} className="btn-link truncate">{about}</Link>}
          {task.assignee_name && <span>· <Who id={task.assignee_id} name={task.assignee_name} size={16} /></span>}
          {task.due_date_changes > 0 && <span title="Times its date was moved">· moved {task.due_date_changes}×</span>}
        </div>
      </div>
      {!task.completed_at && (
        <div className="row" style={{ gap: 4 }}>
          {task.phone && callTarget && <CallAction phone={task.phone} target={callTarget} label={about} showNumber={false} />}
          <button type="button" className="btn btn-sm" onClick={() => onOpen(task, 'complete')}>Done</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onOpen(task, 'reschedule')}>Move</button>
        </div>
      )}
    </div>
  );
}

export function MyDay({ meta }) {
  const { can, user } = useAuth();
  const [params] = useSearchParams();
  const [team, setTeam] = useState(params.get('team') === '1');
  const [person, setPerson] = useState('');
  const [day, setDay] = useState(null);
  const [acting, setActing] = useState(null);
  const canTeam = can('crm.view.team') || can('crm.view.all');
  const load = useCallback(() => {
    setDay(null);
    api.sales.get('/my-day', { team: team ? 'true' : undefined, user_id: person || undefined }).then(setDay).catch((err) => setDay({ error: err.message }));
  }, [team, person]);
  useEffect(load, [load]);
  // the lead queue covers leads; this list keeps follow-ups on organizations and deals (or, for a team, everything)
  const keep = (t) => team || !t.crm_lead_id;
  return (
    <div className="stack">
      <div className="row-between wrap">
        <div className="small muted">{team ? 'Every follow-up of your team, by when it is due' : 'Work from the top: overdue first, then today, then the rest.'}</div>
        {canTeam && (
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className={`kind-chip${!team && !person ? ' is-active' : ''}`} onClick={() => { setTeam(false); setPerson(''); }}>My day</button>
            <button type="button" className={`kind-chip${team ? ' is-active' : ''}`} onClick={() => { setTeam(true); setPerson(''); }}>Team follow-ups</button>
            <select className="select" style={{ width: 'auto' }} value={person} aria-label="Someone's day" onChange={(e) => { setPerson(e.target.value); setTeam(false); }}>
              <option value="">Someone’s day…</option>
              {meta.users.filter((u) => u.is_active).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </select>
          </div>
        )}
      </div>
      {!team && <WorkQueue meta={meta} userId={person ? Number(person) : user.id} />}
      {!day ? <Spinner label="Loading follow-ups" /> : day.error ? <EmptyState title="Could not load the follow-ups">{day.error}</EmptyState> : (
        <>
          {day.meetings_today.length > 0 && (
            <div className="card card-pad stack-sm">
              <h3>Meetings today</h3>
              {day.meetings_today.map((m) => <Link key={m.id} to={`/accounts/${m.account_id}`} className="sales-row"><Badge tone="brand">{when(m.scheduled_at)}</Badge><span className="grow truncate">{m.title}</span><span className="small muted">{m.account_name}</span></Link>)}
            </div>
          )}
          {BUCKETS.some(([key]) => day[key].some(keep)) && <h2 className="h3-like">{team ? 'Team follow-ups' : 'Organizations and deals'}</h2>}
          {BUCKETS.map(([key, label, tone, note]) => {
            const list = day[key].filter(keep);
            if (!list.length) return null;
            return (
              <div key={key} className="card">
                <div className="card-head"><h3>{tone && <span className="badge-dot" style={{ background: `var(--${tone})`, marginRight: 6 }} />}{label}</h3><span className="small muted">{list.length}{note ? ` · ${note}` : ''}</span></div>
                <div className="card-pad stack-sm">
                  {list.map((t) => <FollowUpRow key={t.id} task={t} onOpen={(task, mode) => setActing({ task, mode })} />)}
                </div>
              </div>
            );
          })}
        </>
      )}
      {acting && <FollowUpActions task={acting.task} initial={acting.mode} users={meta.users} onClose={() => setActing(null)} onDone={load} />}
    </div>
  );
}

// ---------------------------------------------------------------- new lead

/**
 * A lead typed in by hand. Only the full name and the mobile number are
 * needed; everything else can be left blank, whoever the lead is.
 */
export function NewLeadDialog({ meta, onClose, onSaved, onListsChanged }) {
  const { user, can } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({
    category: 'UNCLASSIFIED', organization_name: '', contact_name: '', designation: '', email: '', phone: '', whatsapp_phone: '', website: '',
    requirement: '', first_call_note: '', source_id: '', campaign_id: '', priority: 'MEDIUM', owner_user_id: '', budget_amount: '',
  });
  const [more, setMore] = useState(false);
  const [dupes, setDupes] = useState(null);
  const [saving, setSaving] = useState(false);
  const [custom, setCustom] = useState({});
  const [loc, setLoc] = useState(() => emptyLocation());
  const set = (patch) => setForm((c) => ({ ...c, ...patch }));
  const fields = editableFields(meta);
  // who they are: as chosen, or as an answer says ("Agri retailer" → Retailer), the same as the server reads it
  const answered = fields.filter((f) => f.type === 'SELECT').map((f) => f.options.find((o) => o.value === custom[f.key])?.category).find(Boolean);
  const category = form.category === 'UNCLASSIFIED' ? answered || form.category : form.category;
  const excluded = handedOut(meta, category);
  // the list behind a dropdown, opened over the form: a lead field, 'sources' or 'campaigns'
  const [editing, setEditing] = useState(null);
  const editList = can('crm.settings') && onListsChanged ? setEditing : undefined;
  const ask = (key) => {
    const f = fields.find((x) => x.key === key);
    return f && <LeadFieldInput key={key} field={f} value={custom[key]} onChange={(v) => setCustom((c) => ({ ...c, [key]: v }))} onEditChoices={editList} />;
  };
  const closeList = useCallback(() => setEditing(null), []);
  const incomplete = !form.contact_name.trim() || !form.phone.trim();

  // possible duplicates, with why, as the person types
  useEffect(() => {
    const probe = { email: form.email, phone: form.phone, whatsapp_phone: form.whatsapp_phone, website: form.website, organization_name: form.organization_name, contact_name: form.contact_name };
    const long = (v, n) => String(v || '').trim().length >= n;
    if (!long(probe.email, 3) && !long(probe.phone, 8) && !long(probe.whatsapp_phone, 8) && !long(probe.website, 4)
      && !long(probe.organization_name, 3) && !long(probe.contact_name, 3)) { setDupes(null); return undefined; }
    const timer = setTimeout(() => api.sales.post('/leads/duplicates', probe).then(setDupes).catch(() => {}), 450);
    return () => clearTimeout(timer);
  }, [form.email, form.phone, form.whatsapp_phone, form.website, form.organization_name, form.contact_name]);

  const hits = dupes ? [...dupes.leads, ...dupes.accounts.map((a) => ({ ...a, isAccount: true }))] : [];
  // same phone and same name as a lead that exists: not added again (the server refuses it too)
  const blocker = hits.find((h) => h.blocking && !h.isAccount);
  const others = hits.filter((h) => h !== blocker);

  const save = async () => {
    if (saving) return;
    if (incomplete) { toast.error('Give the full name and the mobile number'); return; }
    if (blocker) { toast.error(blocker.hidden ? 'A lead with this phone number and name already exists' : `${blocker.ref} already has this phone number and name: open that lead instead of adding a new one`); return; }
    if (pinProblem(loc.pincode)) { toast.error(pinProblem(loc.pincode)); return; }
    setSaving(true);
    try {
      const body = Object.fromEntries([...Object.entries(form), ...Object.entries(loc).map(([k, v]) => [k, String(v).trim()])].filter(([, v]) => v !== '' && v !== null));
      for (const k of ['source_id', 'campaign_id', 'owner_user_id']) if (body[k]) body[k] = Number(body[k]);
      const answers = Object.fromEntries(Object.entries(custom).filter(([, v]) => v !== '' && v !== null && !(Array.isArray(v) && !v.length)));
      if (Object.keys(answers).length) body.custom_fields = answers;
      if (body.budget_amount) body.budget_amount = Number(body.budget_amount);
      const r = await api.sales.post('/leads', body);
      toast.success(r.lead.destination === 'TASKFLOW' ? `${r.lead.ref} added${r.lead.owner_name ? ` for ${r.lead.owner_name}` : ''}${r.lead.category === 'UNCLASSIFIED' ? ' — ask who they are on the call' : ''}`
        : r.lead.destination === 'TELECRM' ? `${r.lead.ref} queued for TeleCRM` : `${r.lead.ref} is waiting for classification`);
      onSaved(r.lead);
      onClose();
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
    <Modal title="New lead" size="lg" onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={saving || incomplete || Boolean(blocker)} title={blocker ? 'A lead with this phone number and name already exists' : incomplete ? 'Give the full name and the mobile number' : undefined} onClick={save}>{saving ? 'Saving…' : excluded ? 'Send to TeleCRM queue' : 'Add lead'}</button></>}>
      <div className="stack">
        <div className="grid-2">
          <Field label="Full name *"><input className="input" autoFocus required value={form.contact_name} onChange={(e) => set({ contact_name: e.target.value })} placeholder="Priya Nair" /></Field>
          <Field label="Mobile number *"><input className="input" type="tel" inputMode="tel" required value={form.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="98765 43210" /></Field>
        </div>
        {blocker && (
          <div className="mkt-callout is-critical small" role="alert">
            <strong>This lead already exists</strong> — the same phone number and name are on{' '}
            {blocker.hidden ? 'a lead you cannot open; ask a manager' : <Link to={`/sales/leads/${blocker.id}`}>{blocker.ref} {blocker.organization_name || blocker.contact_name}</Link>}.
            {' '}It cannot be added again: change the number or the name, or open the existing lead.
          </div>
        )}
        {others.length > 0 && (
          <div className="mkt-callout small">
            <strong>Possible duplicates</strong> — check before adding; nothing is merged automatically.
            <ul>{others.slice(0, 5).map((h, i) => (
              <li key={i}>{h.hidden ? <>A record you cannot open{h.owner_name && <> (owned by <Who id={h.owner_user_id} name={h.owner_name} size={16} />)</>}</> : h.isAccount
                ? <Link to={`/accounts/${h.id}`}>{h.name}</Link> : <Link to={`/sales/leads/${h.id}`}>{h.ref} {h.organization_name || h.contact_name}</Link>}
                {' — '}{(h.reasons || []).join(', ')}</li>
            ))}</ul>
          </div>
        )}
        <p className="small muted">Only the name and the mobile number are needed. Fill in the rest if you know it.</p>
        {excluded && <div className="mkt-callout is-warning small">{CATEGORY[category].label} enquiries are still handed to TeleCRM (Settings → Visibility, routing & calendar). This is kept and queued for the hand-off; it does not enter TaskFlow’s pipeline.</div>}
        <div className="grid-2">
          {ask('lead_date')}
          <Field label="First call description" hint="What was said; kept as a note on the lead"><textarea className="textarea" rows={2} value={form.first_call_note} onChange={(e) => set({ first_call_note: e.target.value })} /></Field>
          {ask('agri_role')}
          {ask('service_needed')}
          <StateField value={loc} onChange={setLoc} />
          <Field label="Company or shop name"><input className="input" value={form.organization_name} onChange={(e) => set({ organization_name: e.target.value })} placeholder="Krishna Agro Kendra" /></Field>
          {ask('shop_duration')}
          {ask('event_name')}
          <DistrictField value={loc} onChange={setLoc} />
          <Field label="Designation"><input className="input" value={form.designation} onChange={(e) => set({ designation: e.target.value })} /></Field>
          <Field label="Email"><input className="input" type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} /></Field>
          <Field label="Campaign">
            <select className="select" value={form.campaign_id} onChange={(e) => set({ campaign_id: e.target.value })}>
              <option value="">None</option>{meta.campaigns.filter((c) => c.status !== 'ENDED').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <EditChoices label="Campaign" onClick={editList && (() => editList('campaigns'))} />
          </Field>
          <Field label="How did they hear about us? (source)">
            <select className="select" value={form.source_id} onChange={(e) => set({ source_id: e.target.value })}>
              <option value="">Not known</option>{meta.sources.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <EditChoices label="How did they hear about us?" onClick={editList && (() => editList('sources'))} />
          </Field>
          {fields.filter((f) => !PLACED_FIELDS.includes(f.key)).map((f) => ask(f.key))}
          {!excluded && (
            <Field label="Owner" hint={can('crm.assign') ? 'Blank: the assignment rules choose' : undefined}>
              <select className="select" value={form.owner_user_id} onChange={(e) => set({ owner_user_id: e.target.value })}>
                <option value="">Assign automatically</option>
                {can('crm.assign') ? meta.users.filter((u) => u.is_active).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>) : <option value={user.id}>Me</option>}
              </select>
            </Field>
          )}
        </div>
        <button type="button" className="btn-link small" aria-expanded={more} onClick={() => setMore((v) => !v)}>{more ? 'Fewer details' : 'More details (who it is, WhatsApp, need, address, website, budget, priority)'}</button>
        {more && (
          <>
            <Field label="Who is it?" hint={form.category !== 'UNCLASSIFIED' ? undefined : answered ? `${CATEGORY[answered].label}, from the answer above` : 'Can be left as it is: ask on the call. Someone who works at a company is a B2B contact, not an individual.'}>
              <div className="row wrap" role="radiogroup" aria-label="Who is it?" style={{ gap: 6 }}>
                {['UNCLASSIFIED', ...CHOOSABLE].map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={form.category === k} className={`kind-chip${form.category === k ? ' is-active' : ''}`} onClick={() => set({ category: k })}>
                    {CATEGORY[k].label}{handedOut(meta, k) ? ' (TeleCRM)' : ''}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="What do they need?"><textarea className="textarea" rows={2} value={form.requirement} onChange={(e) => set({ requirement: e.target.value })} placeholder="A Soil Doctor kit for the shop" /></Field>
            <div className="grid-2">
              <Field label="WhatsApp number (if different)" hint="Only when they use WhatsApp on another number">
                <input className="input" type="tel" inputMode="tel" value={form.whatsapp_phone} onChange={(e) => set({ whatsapp_phone: e.target.value })} placeholder="98000 00000" />
              </Field>
              <Field label="Website"><input className="input" value={form.website} onChange={(e) => set({ website: e.target.value })} placeholder="https://" /></Field>
              <Field label="Budget (if they said)"><input className="input" type="number" min="0" value={form.budget_amount} onChange={(e) => set({ budget_amount: e.target.value })} /></Field>
              <Field label="Priority">
                <select className="select" value={form.priority} onChange={(e) => set({ priority: e.target.value })}>
                  {Object.entries(PRIORITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </Field>
            </div>
            <LocationFields value={loc} onChange={setLoc} />
          </>
        )}
      </div>
    </Modal>
    {editing?.key && <FieldDialog field={editing} onClose={closeList} onSaved={onListsChanged} />}
    {typeof editing === 'string' && (
      <Modal title={editing === 'sources' ? 'How did they hear about us?' : 'Campaigns'} onClose={closeList} footer={<button type="button" className="btn btn-primary" onClick={closeList}>Done</button>}>
        {editing === 'sources' ? <Sources meta={meta} onSaved={onListsChanged} /> : <Campaigns meta={meta} onSaved={onListsChanged} />}
      </Modal>
    )}
    </>
  );
}

// ---------------------------------------------------------------- the lead list

const VIEW_LABEL = {
  open: 'Open', mine: 'Mine', team: 'Team', unassigned: 'Unassigned', new: 'New', overdue: 'Overdue', stale: 'Stale', retry: 'Retry due now',
  retry_later: 'Retry later', nurture: 'Nurture', won: 'Won', converted: 'Converted', disqualified: 'Lost', all: 'All', needs_classification: 'Who is it?',
  telecrm: 'TeleCRM queue', archived: 'Archived', location_missing: 'No location',
  // the My Day groups, shown when opened from there
  fu_overdue: 'Overdue follow-ups', fu_today: 'Due later today', new_uncalled: 'New, not called', no_next_action: 'No next step',
};
const QUEUE_VIEWS = ['fu_overdue', 'fu_today', 'new_uncalled', 'no_next_action'];
// filters a link (from My Day, or a report) can set
// a report can open the list already narrowed, synced-chat filters included (the WhatsApp chats report)
const LINKABLE = ['owner_id', 'for_user', 'call_status_id', 'state', 'district', 'pincode', ...CHAT_FILTER_KEYS];
const CHAT_DAYS = [7, 30, 90, 180, 365];
const shortPlace = (l) => [l.city, l.district && l.district !== l.city ? l.district : null, l.state].filter(Boolean).join(', ');

const CHAT_BROADCAST_WHY = 'Broadcasts cannot use synced-chat filters: clear the WhatsApp chat filters first.';

/**
 * The "Synced WhatsApp chats" filters: with a salesperson, on a staff number,
 * who wrote last, a chat in the last N days. Used together they apply to the
 * same chat. Personal numbers show as their last four digits to others.
 */
function ChatFilters({ meta, filters, chatOn, onChange }) {
  const [numbers, setNumbers] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    if (!chatOn) return undefined;
    const t = setTimeout(() => { waChat.numberPicker(q).then((r) => setNumbers(r.numbers)).catch(() => setNumbers([])); }, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [q, chatOn]);
  const active = chatFilterActive(filters);
  const chosen = numbers?.find((n) => String(n.id) === String(filters.wa_chat_number));
  return (
    <fieldset className="filters wa-chat-filters" style={{ border: 0, padding: 0, margin: 0 }}>
      <legend className="small muted" style={{ padding: 0, marginBottom: 4 }}>Synced WhatsApp chats</legend>
      <select className="select" aria-label="Synced chats with salesperson" value={filters.wa_chat_user} onChange={(e) => onChange({ wa_chat_user: e.target.value })}>
        <option value="">With anyone</option>
        {meta.users.filter((u) => u.is_active).map((u) => <option key={u.id} value={u.id}>With {u.full_name}</option>)}
        {meta.users.some((u) => !u.is_active) && <optgroup label="Former accounts">{meta.users.filter((u) => !u.is_active).map((u) => <option key={u.id} value={u.id}>With {u.full_name} (former)</option>)}</optgroup>}
      </select>
      {numbers && numbers.length >= 20 && (
        <input className="input" style={{ maxWidth: 170 }} placeholder="Find a number" aria-label="Find a staff WhatsApp number by person, label or digits" value={q} onChange={(e) => setQ(e.target.value)} />
      )}
      <select className="select" aria-label="Synced chats on staff number" value={filters.wa_chat_number} onChange={(e) => onChange({ wa_chat_number: e.target.value })}>
        <option value="">On any number</option>
        {filters.wa_chat_number && !chosen && <option value={filters.wa_chat_number}>The chosen number</option>}
        {(numbers || []).map((n) => <option key={n.id} value={n.id}>{n.label ? `${n.label} · ` : ''}{n.number}{n.holder_name ? ` · ${n.holder_name}` : ''}{n.state === 'REMOVED' ? ' (removed)' : ''}</option>)}
      </select>
      <select className="select" aria-label="Who wrote last" value={filters.wa_chat_state} onChange={(e) => onChange({ wa_chat_state: e.target.value })}>
        <option value="">Synced chat: any or none</option>
        {Object.entries(CHAT_STATE_FILTER).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      <select className="select" aria-label="Synced chat in the last" value={filters.wa_chat_days} onChange={(e) => onChange({ wa_chat_days: e.target.value })}>
        <option value="">At any time</option>
        {CHAT_DAYS.map((d) => <option key={d} value={d}>In the last {d} days</option>)}
      </select>
      {active && <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(Object.fromEntries(CHAT_FILTER_KEYS.map((k) => [k, ''])))}>Clear chat filters</button>}
    </fieldset>
  );
}

export function Leads({ meta, onListsChanged }) {
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') || 'all';
  // a report or a My Day group can open the list already narrowed
  const [filters, setFilters] = useState(() => ({
    q: '', category: '', status: '', owner_id: '', source_id: '', call_status_id: '', state: '', district: '', pincode: '', for_user: '', wa_optin: '', sort: 'newest',
    wa_chat_user: '', wa_chat_number: '', wa_chat_state: '', wa_chat_days: '',
    ...Object.fromEntries(LINKABLE.filter((k) => params.get(k)).map((k) => [k, params.get(k)])),
  }));
  // the lead's own questions that can narrow the list, and the ones worth a glance in each row
  const choiceFields = (meta.lead_fields || []).filter((f) => f.is_active && f.filterable && f.type.includes('SELECT'));
  const rowFields = (meta.lead_fields || []).filter((f) => f.is_active && f.show_in_list);
  const [data, setData] = useState(null);
  const [counts, setCounts] = useState({});
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(new Set());
  // ?new=1 (from My workspace's Add menu) opens the usual dialog
  const [creating, setCreating] = useState(() => new URLSearchParams(window.location.search).get('new') === '1');
  // one function for the dialog's life: a new one would reorder the stack of open dialogs
  const closeNew = useCallback(() => setCreating(false), []);
  const [bulk, setBulk] = useState(null);
  const [savedViews, setSavedViews] = useState([]);
  const asking = useRef(0);
  const routing = can('crm.routing');
  // WhatsApp chat sync: chips and filters only while it is on
  const chatOn = meta.settings?.whatsapp?.chatSync?.enabled === true;
  const chatFiltered = chatFilterActive(filters);
  const timeZone = meta.settings?.calendar?.timezone;

  const query = useMemo(() => ({ ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), view, page, page_size: 50 }), [filters, view, page]);
  // what the number of leads depends on: the page and the order do not change it
  const asked = useMemo(() => JSON.stringify({ ...query, page: undefined, sort: undefined }), [query]);
  const load = useCallback(() => {
    // a slow answer to an earlier search never replaces a newer one
    asking.current += 1;
    const turn = asking.current;
    api.sales.get('/leads', query).then((r) => { if (turn === asking.current) { setData({ ...r, asked }); setSelected(new Set()); } })
      .catch((err) => { if (turn === asking.current) setData({ error: err.message }); });
    api.sales.get('/leads/counts').then((r) => setCounts(r.counts)).catch(() => {});
  }, [query, asked]);
  useEffect(() => { const t = setTimeout(load, filters.q ? 300 : 0); return () => clearTimeout(t); }, [load, filters.q]);
  useEffect(() => { api.sales.get('/views', { area: 'leads' }).then((r) => setSavedViews(r.views)).catch(() => {}); }, []);

  const views = [...(QUEUE_VIEWS.includes(view) ? [view] : []), 'all', 'open', 'mine', ...(can('crm.view.team') ? ['team'] : []), 'unassigned', 'new', 'overdue', 'retry', 'retry_later', 'stale',
    'location_missing', 'nurture', 'won', 'converted', 'disqualified',
    ...(routing ? ['needs_classification'] : []), ...(routing && (!meta.tele_sales_here || counts.telecrm_pending) ? ['telecrm'] : []), 'archived'];
  const narrowed = Object.entries(filters).some(([k, v]) => k !== 'sort' && v);
  // nothing here at all, rather than nothing matching
  const noneYet = view === 'open' || (view === 'all' && !narrowed);
  const forUser = filters.for_user && meta.users.find((u) => String(u.id) === String(filters.for_user));
  const setView = (v) => { setPage(1); setParams({ tab: 'leads', view: v }, { replace: true }); };
  // every filter, those from a link included; the tab and the order stay
  const clearFilters = () => {
    setPage(1);
    setFilters({ ...Object.fromEntries(Object.keys(filters).map((k) => [k, ''])), sort: filters.sort });
    setParams({ tab: 'leads', view }, { replace: true });
  };
  const found = data && !data.error && data.asked === asked ? matchWords({ total: data.total, of: counts[view], tab: VIEW_LABEL[view], narrowed }) : null;
  const toggle = (id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const runBulk = async (action, value, reason) => {
    if (action === 'call_status') {
      try {
        const r = await api.sales.post('/leads/bulk-call-status', { ids: [...selected], status_id: Number(value), lost_reason: reason || null });
        toast.success(`${r.changed} changed${r.skipped.length ? `, ${r.skipped.length} not changed (${r.skipped[0].why})` : ''}`);
        setBulk(null);
        load();
      } catch (err) { toast.error(err); }
      return;
    }
    try {
      const r = await api.sales.post('/leads/bulk', { ids: [...selected], action, value, reason });
      toast.success(`${r.done.length} changed${r.refused.length ? `, ${r.refused.length} refused (${r.refused[0].error})` : ''}`);
      setBulk(null);
      load();
    } catch (err) { toast.error(err); }
  };
  const saveView = async () => {
    const name = window.prompt('Name this view');
    if (!name) return;
    try {
      const { view: v } = await api.sales.post('/views', { area: 'leads', name, filters: { ...filters, view } });
      setSavedViews((s) => [...s, v]);
      toast.success('View saved');
    } catch (err) { toast.error(err); }
  };

  return (
    <div className="stack">
      <div className="row-between wrap">
        <div className="tabs tabs-scroll" role="tablist" aria-label="Lead views">
          {views.map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} className={`tab${view === v ? ' active' : ''}`} onClick={() => setView(v)}>
              {VIEW_LABEL[v]}{counts[v] !== undefined ? ` (${counts[v]})` : v === 'telecrm' && counts.telecrm_pending !== undefined ? ` (${counts.telecrm_pending})` : ''}
            </button>
          ))}
        </div>
        <div className="row" style={{ gap: 6 }}>
          {can('crm.export') && <button type="button" className="btn btn-sm" onClick={() => downloadFile(api.sales.url('/exports/leads', { ...query, format: 'XLSX' }), 'leads.xlsx').catch(toast.error)}><Icon name="download" size={13} /> Export</button>}
          {can('marketing.manage') && (
            <button type="button" className="btn btn-sm" disabled={!BROADCAST_VIEWS.includes(view) || chatFiltered}
              aria-describedby={chatFiltered ? 'wa-chat-broadcast-why' : undefined}
              title={chatFiltered ? CHAT_BROADCAST_WHY : BROADCAST_VIEWS.includes(view) ? 'Start a WhatsApp broadcast to the leads in this list who agreed to WhatsApp' : 'Broadcasts start from Open, Mine, Unassigned, New, Stale, Nurture, Won, Converted, Lost or All'}
              onClick={() => navigate(`/sales?tab=broadcasts&new=1&filters=${encodeURIComponent(JSON.stringify(broadcastFilters(view, filters)))}`)}>
              WhatsApp broadcast…
            </button>
          )}
          {can('crm.create') && <button type="button" className="btn btn-sm btn-primary" onClick={() => setCreating(true)}><Icon name="plus" size={13} /> New lead</button>}
        </div>
      </div>
      <div className="filters">
        <input className="input" style={{ maxWidth: 240 }} placeholder="Search name, phone, email, ref" aria-label="Search leads" value={filters.q} onChange={(e) => { setPage(1); setFilters({ ...filters, q: e.target.value }); }} />
        <select className="select" aria-label="Category" value={filters.category} onChange={(e) => { setPage(1); setFilters({ ...filters, category: e.target.value }); }}>
          <option value="">Every category</option>{Object.entries(CATEGORY).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
        </select>
        <select className="select" aria-label="Owner" value={filters.owner_id} onChange={(e) => { setPage(1); setFilters({ ...filters, owner_id: e.target.value }); }}>
          <option value="">Any owner</option><option value="none">Nobody</option>{meta.users.filter((u) => u.is_active).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          {/* leads can still belong to someone who has left: they stay findable, labelled */}
          {meta.users.some((u) => !u.is_active) && <optgroup label="Former accounts">{meta.users.filter((u) => !u.is_active).map((u) => <option key={u.id} value={u.id}>{u.full_name} (former)</option>)}</optgroup>}
        </select>
        <select className="select" aria-label="Source" value={filters.source_id} onChange={(e) => { setPage(1); setFilters({ ...filters, source_id: e.target.value }); }}>
          <option value="">Any source</option>{meta.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select className="select" aria-label="Lead status" value={filters.call_status_id} onChange={(e) => { setPage(1); setFilters({ ...filters, call_status_id: e.target.value }); }}>
          <option value="">Any status</option><option value="none">No status yet</option>
          {(meta.call_statuses || []).map((s) => <option key={s.id} value={s.id}>{s.label}{s.is_active ? '' : ' (retired)'}</option>)}
        </select>
        {choiceFields.map((f) => (
          <select key={f.key} className="select" aria-label={f.label} value={filters[`cf_${f.key}`] || ''} onChange={(e) => { setPage(1); setFilters({ ...filters, [`cf_${f.key}`]: e.target.value }); }}>
            <option value="">{f.label}: any</option>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ))}
        <select className="select" aria-label="State" value={filters.state} onChange={(e) => { setPage(1); setFilters({ ...filters, state: e.target.value }); }}>
          <option value="">Any state</option><option value="none">State {NOT_PROVIDED.toLowerCase()}</option>
          {INDIAN_STATES.map((st) => <option key={st} value={st}>{st}</option>)}
        </select>
        <input className="input" style={{ maxWidth: 150 }} placeholder="District" aria-label="District (type none for missing)" value={filters.district} onChange={(e) => { setPage(1); setFilters({ ...filters, district: e.target.value }); }} />
        <input className="input" style={{ maxWidth: 110 }} placeholder="PIN starts" inputMode="numeric" aria-label="PIN code starts with" value={filters.pincode} onChange={(e) => { setPage(1); setFilters({ ...filters, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) }); }} />
        <select className="select" aria-label="WhatsApp opt-in" value={filters.wa_optin} onChange={(e) => { setPage(1); setFilters({ ...filters, wa_optin: e.target.value }); }}>
          <option value="">WhatsApp: any</option><option value="yes">Agreed to WhatsApp</option><option value="no">Not agreed to WhatsApp</option>
        </select>
        <select className="select" aria-label="Sort" value={filters.sort} onChange={(e) => setFilters({ ...filters, sort: e.target.value })}>
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="score">Highest score</option><option value="rating">Highest rating</option>
          <option value="follow_up">Next follow-up</option><option value="retry">Next retry</option><option value="activity">Recent activity</option><option value="organization">Organization A–Z</option>
        </select>
        {savedViews.length > 0 && (
          <select className="select" aria-label="Saved views" value="" onChange={(e) => { const v = savedViews.find((x) => String(x.id) === e.target.value); if (v) { const { view: vv, ...f } = v.filters; setPage(1); setFilters({ ...filters, ...f }); if (vv) setView(vv); } }}>
            <option value="">Saved views…</option>{savedViews.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        )}
        <button type="button" className="btn btn-sm btn-ghost" onClick={saveView}>Save this view</button>
      </div>
      {(chatOn || chatFiltered) && <ChatFilters meta={meta} filters={filters} chatOn={chatOn} onChange={(patch) => { setPage(1); setFilters({ ...filters, ...patch }); }} />}
      {chatFiltered && can('marketing.manage') && <div id="wa-chat-broadcast-why" className="small muted">{CHAT_BROADCAST_WHY}</div>}
      {data?.chat_filter_off && <div className="mkt-callout is-warning small">{data.chat_filter_off}</div>}
      {forUser && (
        <div className="row wrap small" style={{ gap: 6 }}>
          <Badge tone="brand">Follow-ups assigned to <Who id={forUser.id} name={forUser.full_name} color={forUser.avatar_color} size={16} />{forUser.is_active ? '' : ' (former account)'}</Badge>
          <button type="button" className="btn-link" onClick={() => { setPage(1); setFilters({ ...filters, for_user: '' }); }}>Show everyone’s</button>
        </div>
      )}
      {view === 'telecrm' && routing && <TeleCrmQueue onChanged={load} />}
      {view === 'needs_classification' && routing && <div className="mkt-callout small">These arrived without a category anyone could trust. {meta.tele_sales_here ? 'Their owners work them and say who they are on the call; you can classify them here too.' : 'Open one to classify it: B2B or CSR/NGO enters TaskFlow (and is assigned); retailer, FPO and individual go to the TeleCRM queue.'} Nothing here is lost or deleted.</div>}
      {selected.size > 0 && (
        <div className="row wrap sales-bulk" role="region" aria-label="Bulk actions">
          <strong className="small">{selected.size} selected</strong>
          {can('crm.assign') && <button type="button" className="btn btn-sm" onClick={() => setBulk('assign')}>Assign…</button>}
          {can('crm.assign') && <button type="button" className="btn btn-sm" onClick={() => setBulk('call_status')}>Status…</button>}
          <button type="button" className="btn btn-sm" onClick={() => setBulk('priority')}>Priority…</button>
          <button type="button" className="btn btn-sm" onClick={() => setBulk('tag')}>Tag…</button>
          {routing && <button type="button" className="btn btn-sm" onClick={() => setBulk('category')}>Category…</button>}
          <button type="button" className="btn btn-sm" onClick={() => setBulk('archive')}>Archive…</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}
      {!data?.error && (
        <div className="row wrap leads-found">
          <span role="status" aria-live="polite">{found ? <><strong className="tnum">{found.main}</strong>{found.rest && <span className="muted tnum"> {found.rest}</span>}</> : <span className="muted">Counting…</span>}</span>
          {narrowed && <button type="button" className="btn-link" onClick={clearFilters}>Clear filters</button>}
        </div>
      )}
      {!data ? <Spinner /> : data.error ? <EmptyState title="Could not load leads">{data.error}</EmptyState> : data.leads.length === 0 ? (
        <EmptyState title={view === 'open' ? 'No open leads' : noneYet ? 'No leads yet' : 'Nothing in this view'}>
          {noneYet ? 'New enquiries from forms, imports, the API and people appear here.' : 'Try another view or clear the filters.'}
        </EmptyState>
      ) : (
        <>
          <div className="table-scroll sales-table-wrap">
            <table className="data-table sales-table">
              <thead><tr>
                <th><input type="checkbox" aria-label="Select all on this page" checked={selected.size === data.leads.length} onChange={(e) => setSelected(e.target.checked ? new Set(data.leads.map((l) => l.id)) : new Set())} /></th>
                <th>Lead</th><th>Category</th><th>Status</th><th>Owner</th><th>Place</th><th>Score</th><th>Next follow-up</th><th>Last contact</th><th>Source</th>
              </tr></thead>
              <tbody>{data.leads.map((l) => (
                <tr key={l.id} className={l.overdue_followups ? 'is-late' : ''}>
                  <td><input type="checkbox" aria-label={`Select ${l.ref}`} checked={selected.has(l.id)} onChange={() => toggle(l.id)} /></td>
                  <td className="sales-lead-cell">
                    <Link to={`/sales/leads/${l.id}`} style={{ fontWeight: 600 }}>{l.display_name}</Link> <Stars value={l.rating} />
                    <div className="small muted">{l.ref}{l.contact_name && l.organization_name ? ` · ${l.contact_name}` : ''}{l.phone && l.display_name !== l.phone ? ` · ${l.phone}` : ''}</div>
                    {rowFields.some((f) => l.custom_fields?.[f.key]) && <div className="small muted truncate">{rowFields.map((f) => fieldValueLabel(f, l.custom_fields?.[f.key])).filter(Boolean).join(' · ')}</div>}
                    {l.wa_chat_chips?.length > 0 && <div style={{ marginTop: 2 }}><ChatChips chips={l.wa_chat_chips} timeZone={timeZone} max={3} /></div>}
                  </td>
                  <td><CategoryBadge category={l.category} />{l.destination !== 'TASKFLOW' && <> <DestinationBadge destination={l.destination} /></>}</td>
                  <td>
                    {l.call_status_label ? <CallStatusBadge lead={l} /> : <LeadStatusBadge status={l.status} />}
                    {l.is_stale && <> <Badge tone="warning">stale</Badge></>}
                    {l.retry_at && <div className="small muted">retry {when(l.retry_at)}{l.call_attempts ? ` · ${l.call_attempts} tr${l.call_attempts === 1 ? 'y' : 'ies'}` : ''}</div>}
                  </td>
                  <td>{l.owner_name ? <span className="row" style={{ gap: 6 }}><Avatar userId={l.owner_user_id} name={l.owner_name} color={l.owner_color} size={20} />{l.owner_name}</span> : <span className="muted">Nobody</span>}</td>
                  <td className="small">{shortPlace(l) || <span className="muted">{NOT_PROVIDED}</span>}{l.pincode ? <div className="muted tnum">{l.pincode}</div> : null}</td>
                  <td className="tnum">{l.effective_score ?? '—'}</td>
                  <td>{l.next_followup_due ? <span className={new Date(l.next_followup_due) < new Date() ? 'critical-text' : ''}>{when(l.next_followup_due)} <DueBadge dueAt={l.next_followup_due} /></span> : <span className="muted">none</span>}</td>
                  <td className="small">{l.last_contacted_at ? when(l.last_contacted_at) : <span className="muted">never</span>}</td>
                  <td className="small">{l.original_source_name || l.source_name || '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="sales-cards">
            {data.leads.map((l) => (
              <button key={l.id} type="button" className="link-row sales-card" onClick={() => navigate(`/sales/leads/${l.id}`)}>
                <div className="grow stack-xs" style={{ minWidth: 0 }}>
                  <div className="row" style={{ gap: 6 }}><CategoryBadge category={l.category} /><span className="truncate" style={{ fontWeight: 600 }}>{l.display_name}</span></div>
                  <div className="small muted">{l.ref} · <Who id={l.owner_user_id} name={l.owner_name} color={l.owner_color} size={16} fallback="unassigned" /> · {l.next_followup_due ? `next ${when(l.next_followup_due)}` : l.retry_at ? `retry ${when(l.retry_at)}` : 'no follow-up'}</div>
                  <div className="small muted truncate">{shortPlace(l) || `Place ${NOT_PROVIDED.toLowerCase()}`}</div>
                  {l.wa_chat_chips?.length > 0 && <ChatChips chips={l.wa_chat_chips} timeZone={timeZone} max={2} />}
                </div>
                {l.call_status_label ? <CallStatusBadge lead={l} /> : <LeadStatusBadge status={l.status} />}
              </button>
            ))}
          </div>
          <div className="row-between small">
            <span className="muted">{data.total} lead{data.total === 1 ? '' : 's'}</span>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <span>Page {page} of {Math.max(1, Math.ceil(data.total / data.page_size))}</span>
              <button type="button" className="btn btn-sm" disabled={page * data.page_size >= data.total} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          </div>
        </>
      )}
      {creating && <NewLeadDialog meta={meta} onListsChanged={onListsChanged} onClose={closeNew} onSaved={(lead) => (lead.destination === 'TASKFLOW' ? navigate(`/sales/leads/${lead.id}`) : load())} />}
      {bulk && <BulkDialog kind={bulk} meta={meta} count={selected.size} onClose={() => setBulk(null)} onRun={runBulk} />}
    </div>
  );
}

function BulkDialog({ kind, meta, count, onClose, onRun }) {
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const status = kind === 'call_status' ? (meta.call_statuses || []).find((s) => String(s.id) === String(value)) : null;
  const needsReason = ['assign', 'category', 'archive'].includes(kind) || Boolean(status?.needs_reason);
  return (
    <Modal title={`${{ assign: 'Assign', priority: 'Set priority of', tag: 'Tag', category: 'Reclassify', archive: 'Archive', call_status: 'Set the status of' }[kind]} ${count} lead${count === 1 ? '' : 's'}`} onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={(kind !== 'archive' && !value) || (needsReason && reason.trim().length < 3)} onClick={() => onRun(kind, kind === 'assign' ? Number(value) : value, reason)}>Apply</button></>}>
      <div className="stack">
        {kind === 'assign' && <select className="select" value={value} onChange={(e) => setValue(e.target.value)}><option value="">Choose…</option>{meta.users.filter((u) => u.is_active).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select>}
        {kind === 'priority' && <select className="select" value={value} onChange={(e) => setValue(e.target.value)}><option value="">Choose…</option>{Object.entries(PRIORITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
        {kind === 'tag' && <input className="input" value={value} onChange={(e) => setValue(e.target.value)} placeholder="kharif-2026" />}
        {kind === 'call_status' && <select className="select" value={value} onChange={(e) => setValue(e.target.value)}><option value="">Choose…</option>{(meta.call_statuses || []).filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>}
        {kind === 'call_status' && <div className="small muted">Only the status changes: no call is recorded and no attempt is counted.</div>}
        {kind === 'category' && <select className="select" value={value} onChange={(e) => setValue(e.target.value)}><option value="">Choose…</option>{Object.entries(CATEGORY).filter(([k]) => k !== 'UNCLASSIFIED').map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}</select>}
        {needsReason && <Field label="Why (kept on each lead's history) *"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
        <div className="small muted">Each lead is checked on its own; any you may not change are listed as refused.</div>
      </div>
    </Modal>
  );
}

/** The TeleCRM hand-off: export, then confirm each one in TeleCRM. */
function TeleCrmQueue({ onChanged }) {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [status, setStatus] = useState('PENDING');
  const load = useCallback(() => api.sales.get('/routing/handoffs', { status }).then((r) => setList(r.handoffs)).catch(() => setList([])), [status]);
  useEffect(() => { load(); }, [load]);
  const exportNow = async () => {
    if (!list?.length) return;
    try {
      await postDownload(api.sales.url('/routing/handoffs/export'), { ids: list.map((h) => h.id), format: 'XLSX' }, `telecrm-handoff-${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast.success('Exported. Upload the file to TeleCRM, then confirm each lead here.');
      load(); onChanged();
    } catch (err) { toast.error(err); }
  };
  const confirm = async (h, failed = false) => {
    const note = window.prompt(failed ? 'What went wrong?' : 'TeleCRM reference (optional)') ?? null;
    if (failed && !note) return;
    try {
      await api.sales.post(`/routing/handoffs/${h.id}/confirm`, failed ? { failed: true, error: note } : { external_id: note || null });
      toast.success(failed ? 'Marked as failed' : 'Confirmed in TeleCRM');
      load(); onChanged();
    } catch (err) { toast.error(err); }
  };
  return (
    <div className="card">
      <div className="card-head">
        <h3>TeleCRM hand-off</h3>
        <div className="row" style={{ gap: 6 }}>
          <select className="select" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Hand-off status">
            <option value="PENDING">Waiting to export</option><option value="EXPORTED">Exported, to confirm</option><option value="CONFIRMED">Confirmed</option><option value="FAILED">Failed</option>
          </select>
          {status === 'PENDING' && <button type="button" className="btn btn-sm btn-primary" disabled={!list?.length} onClick={exportNow}>Export {list?.length || 0} for TeleCRM</button>}
        </div>
      </div>
      <div className="card-pad stack-sm">
        <div className="small muted">No TeleCRM API is connected: leads are handed over by exporting this file and uploading it to TeleCRM. Only a person confirming it marks a lead as handed over.</div>
        {!list ? <Spinner /> : list.length === 0 ? <div className="empty small">Nothing here.</div> : list.slice(0, 50).map((h) => (
          <div key={h.id} className="sales-row small">
            <Badge tone="warning">{CATEGORY[h.lead_category || h.account_category]?.short || 'TeleCRM'}</Badge>
            {h.lead_id ? <Link to={`/sales/leads/${h.lead_id}`} className="grow truncate">{h.lead_ref} {h.organization_name || h.contact_name}</Link>
              : <Link to={`/accounts/${h.account_id}`} className="grow truncate">{h.account_name}</Link>}
            <span className="muted">{h.status.toLowerCase()}{h.exported_at ? ` · exported ${dayOf(h.exported_at)}` : ''}{h.external_id ? ` · ${h.external_id}` : ''}</span>
            {status === 'EXPORTED' && <><button type="button" className="btn btn-sm" onClick={() => confirm(h)}>Confirm</button><button type="button" className="btn btn-sm btn-ghost" onClick={() => confirm(h, true)}>Failed</button></>}
          </div>
        ))}
      </div>
    </div>
  );
}

export { money };
