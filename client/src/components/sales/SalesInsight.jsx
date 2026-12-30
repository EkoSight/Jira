import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, downloadFile, fetchBlobUrl } from '../../api/client.js';
import { useAuth, useToast } from '../../state/AppState.jsx';
import { Avatar, Badge, EmptyState, Field, Icon, Modal, Spinner, Who } from '../ui.jsx';
import { RECORDED_VIA, exactTime } from '../../lib/crmWork.js';
import { lengthWords } from '../../lib/phoneCalls.js';
import { RecordingPlayer } from './PhoneCall.jsx';
import { CallDialog } from './LeadWork.jsx';
import { CALL_OUTCOME, CATEGORY, dayOf, localDay, money, when } from '../../lib/sales.js';
import { Metric } from './parts.jsx';
import CallReport from './CallReport.jsx';
import { numberName, waChat } from '../../lib/waChat.js';

// what each number counts, in the words docs/CRM_METRICS.md uses
const DEFINE = {
  captured: 'Leads that arrived in the period (by the date they were captured), in Taskflow categories. TeleCRM and unclassified leads are not counted.',
  cohort: 'Of the leads captured in the period, the share already converted to a deal. A cohort figure: it rises as those leads convert later.',
  converted: 'Leads converted to a deal during the period, whenever they arrived.',
  unassigned: 'Open Taskflow leads with no owner, right now.',
  pipeline: 'Open deals with money in them, at their estimated value (or the CSR amount requested), in the chosen currency only.',
  weighted: 'Each open deal’s value × its probability (the deal’s own, else its stage’s). Stages set not to count, and deals marked “omitted”, are left out.',
  closing: 'Open deals whose expected close date falls in the period.',
  won: 'Deals marked won with a close date in the period, B2B and CSR together.',
  winrate: 'Won ÷ (won + lost), among deals closed in the period. Paused and open deals are not in it.',
  cycle: 'Average days from a won deal’s creation to its close, for deals won in the period.',
  bookings: 'Agreed value of B2B deals won in the period, in the chosen currency. A booking is not cash and not accounting revenue.',
  csr: 'Funding committed on CSR deals won in the period. A commitment is not money received.',
  receipts: 'Money received in the period (receipts, not counting refunds), in the chosen currency.',
  refunds: 'Refunds paid in the period.',
  outstanding: 'For won deals with a payment schedule: scheduled minus received (net of refunds), now.',
  invoiced: 'Invoices issued in the period.',
  stale: 'Open deals with no two-way contact for the stale period set in Settings, whatever is scheduled. Different from an overdue follow-up.',
  overdue: 'Open follow-ups whose time has passed.',
};

function Drill({ metric, filters, onClose }) {
  const toast = useToast();
  const { can } = useAuth();
  const [data, setData] = useState(null);
  useEffect(() => { api.sales.get('/reports/drill', { ...filters, metric }).then(setData).catch((err) => setData({ error: err.message })); }, [metric, filters]);
  return (
    <Modal title="The records behind this number" size="lg" onClose={onClose}
      footer={can('crm.export') && <button type="button" className="btn btn-sm" onClick={() => downloadFile(api.sales.url('/exports/report', { ...filters, metric, format: 'XLSX' }), `${metric}.xlsx`).catch(toast.error)}><Icon name="download" size={13} /> Export</button>}>
      {!data ? <Spinner /> : data.error ? <div className="small critical-text">{data.error}</div> : data.rows.length === 0 ? <div className="empty small">No records.</div> : (
        <div className="table-scroll">
          <table className="data-table">
            {data.kind === 'lead' ? (
              <><thead><tr><th>Lead</th><th>Category</th><th>Status</th><th>Owner</th><th>Source</th><th>Captured</th></tr></thead>
                <tbody>{data.rows.map((r) => <tr key={r.id}><td><Link to={`/sales/leads/${r.id}`}>{r.ref} {r.organization_name || r.contact_name}</Link></td><td>{CATEGORY[r.category]?.short}</td><td>{r.status.toLowerCase()}</td><td><Who id={r.owner_user_id} name={r.owner_name} size={18} fallback="—" /></td><td>{r.source_name || '—'}</td><td>{dayOf(r.captured_at)}</td></tr>)}</tbody></>
            ) : (
              <><thead><tr><th>Deal</th><th>Organization</th><th>Pipeline</th><th>Stage</th><th className="num">Value</th><th>Owner</th><th>Closed / expected</th></tr></thead>
                <tbody>{data.rows.map((r) => <tr key={r.id}><td>{r.name}</td><td>{r.account_name}</td><td>{r.pipeline}</td><td>{r.stage}</td>
                  <td className="num tnum">{!r.is_monetary ? 'non-monetary' : money(r.status === 'WON' ? (r.agreed_value ?? r.committed_amount) : r.open_value, r.currency)}</td><td><Who id={r.owner_user_id} name={r.owner_name} size={18} fallback="—" /></td><td>{dayOf(r.closed_at || r.expected_close)}</td></tr>)}</tbody></>
            )}
          </table>
        </div>
      )}
    </Modal>
  );
}

const REPORT_NAMES = { summary: 'Summary', sources: 'Sources & campaigns', agents: 'People', stages: 'Stages' };
// a schedule sends the headline summary; the calling report is read on screen
const FREQUENCY = { DAILY: 'Every morning (yesterday)', WEEKLY: 'Every Monday (last week)', MONTHLY: 'On the 1st (last month)' };

/** Reports sent on a schedule as in-app notices; each person's numbers stay within their own access. */
function ReportSchedules({ meta, report, filters, onClose }) {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [form, setForm] = useState({ name: '', report: REPORT_NAMES[report] ? report : 'summary', frequency: 'WEEKLY', recipient_ids: [] });
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { api.sales.get('/report-schedules').then((r) => setList(r.schedules)).catch((err) => { setList([]); toast.error(err); }); }, [toast]);
  useEffect(load, [load]);
  // the filters on screen, except the dates: each delivery covers its own period
  const kept = Object.fromEntries(Object.entries(filters).filter(([k, v]) => v && !['from', 'to'].includes(k)));
  const toggle = (id) => setForm({ ...form, recipient_ids: form.recipient_ids.includes(id) ? form.recipient_ids.filter((x) => x !== id) : [...form.recipient_ids, id] });
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.sales.post('/report-schedules', { ...form, filters: kept });
      toast.success('Scheduled');
      setForm({ ...form, name: '', recipient_ids: [] });
      load();
    } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  const flip = async (x) => {
    try { await api.sales.patch(`/report-schedules/${x.id}`, { is_enabled: !x.is_enabled }); load(); } catch (err) { toast.error(err); }
  };
  const people = meta.users.filter((u) => u.is_active);
  return (
    <Modal title="Send reports regularly" size="lg" onClose={onClose}>
      <div className="stack">
        <p className="small muted">Each person gets an in-app notice with the headline numbers for the period, counted only from the records they may open themselves. They can open Reports for the detail.</p>
        {!list ? <Spinner /> : list.length > 0 && (
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th>Name</th><th>Report</th><th>When</th><th>To</th><th>Last sent</th><th /></tr></thead>
              <tbody>
                {list.map((x) => (
                  <tr key={x.id} className={x.is_enabled ? '' : 'muted'}>
                    <td>{x.name}</td><td>{REPORT_NAMES[x.report] || x.report}</td><td>{FREQUENCY[x.frequency]}</td>
                    <td className="small">{x.recipients.map((r) => r.full_name + (r.is_active ? '' : ' (inactive)')).join(', ')}</td>
                    <td className="small">{x.last_sent_on ? dayOf(x.last_sent_on) : 'Not yet'}</td>
                    <td><button type="button" className="btn btn-sm" onClick={() => flip(x)}>{x.is_enabled ? 'Pause' : 'Resume'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <form className="stack-sm" onSubmit={save}>
          <h3 className="small">New schedule</h3>
          <Field label="Name"><input className="input" required minLength={2} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Weekly sales summary" /></Field>
          <div className="grid-2">
            <Field label="Report"><select className="select" value={form.report} onChange={(e) => setForm({ ...form, report: e.target.value })}>{Object.entries(REPORT_NAMES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="When"><select className="select" value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>{Object.entries(FREQUENCY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          </div>
          <div className="small muted">Filters kept from the screen: {Object.keys(kept).length ? Object.entries(kept).map(([k, v]) => `${k.replace('_id', '').replace('_', ' ')} ${k === 'owner_id' ? people.find((u) => String(u.id) === String(v))?.full_name || v : v}`).join(' · ') : 'none'}</div>
          <div className="field">
            <span className="small">Send to</span>
            <div className="row wrap" style={{ gap: 6 }}>
              {people.map((u) => <button key={u.id} type="button" aria-pressed={form.recipient_ids.includes(u.id)} className={`kind-chip${form.recipient_ids.includes(u.id) ? ' is-active' : ''}`} onClick={() => toggle(u.id)}><Avatar userId={u.id} name={u.full_name} color={u.avatar_color} size={16} />{u.full_name}</button>)}
            </div>
          </div>
          <div className="row"><button type="submit" className="btn btn-primary btn-sm" disabled={busy || !form.recipient_ids.length}>Schedule</button></div>
        </form>
      </div>
    </Modal>
  );
}

/** The lead list, opened narrowed to one person's synced chats on one number. */
const chatLeadsLink = (r, extra = {}) => `/sales?${new URLSearchParams({
  tab: 'leads', view: 'all', wa_chat_user: String(r.user_id), ...(r.staff_number_id ? { wa_chat_number: String(r.staff_number_id) } : {}), ...extra,
}).toString()}`;

/**
 * Synced WhatsApp chats, per salesperson and number: leads chatted with,
 * messages sent and received, and leads waiting for a reply longer than the
 * chosen hours. Counts only what was synced (the server's note says so).
 */
function ChatReport({ from, to }) {
  const [hours, setHours] = useState('');
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    setData(null);
    const t = setTimeout(() => {
      waChat.report({ from, to, waiting_hours: hours || undefined })
        .then((r) => { if (live) setData(r); })
        .catch((err) => { if (live) setData({ error: err.message }); });
    }, hours ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [from, to, hours]);
  if (!data) return <Spinner />;
  if (data.error) return <EmptyState title="Could not load the report">{data.error}</EmptyState>;
  if (!data.enabled) return <EmptyState title="WhatsApp chat sync is off">An administrator switches it on in Settings → Sales CRM.</EmptyState>;
  return (
    <div className="stack-sm">
      <div className="row wrap small" style={{ gap: 8 }}>
        <span className="muted">{dayOf(data.from)} – {dayOf(data.to)} · times in {data.time_zone}</span>
        <label className="row small" style={{ gap: 6 }}>
          Waiting longer than
          <input className="input" type="number" min={1} max={720} inputMode="numeric" style={{ width: 70 }} aria-label="Waiting longer than, in hours"
            value={hours || data.waiting_hours} onChange={(e) => setHours(e.target.value.replace(/\D/g, '').slice(0, 3))} />
          hours
        </label>
      </div>
      <div className="small muted">{data.note}</div>
      {data.rows.length === 0 ? <EmptyState title="No synced chats in this period">Chats brought in by chat file or automatic sync show here.</EmptyState> : (
        <div className="table-scroll"><table className="data-table">
          <thead><tr><th>Person</th><th>Number</th><th className="num">Leads chatted with</th><th className="num">Sent</th><th className="num">Received</th><th className="num">Waiting longer than {data.waiting_hours} h</th></tr></thead>
          <tbody>{data.rows.map((r) => (
            <tr key={`${r.user_id}-${r.staff_number_id}`}>
              <td><Who id={r.user_id} name={r.user_name} size={20} /></td>
              <td className="small">{numberName(r.staff_number)}</td>
              <td className="num tnum">{r.leads ? <Link to={chatLeadsLink(r)} title="Open these leads">{r.leads}</Link> : 0}</td>
              <td className="num tnum">{r.sent}</td>
              <td className="num tnum">{r.received}</td>
              <td className={`num tnum${r.waiting ? ' critical-text' : ''}`}>
                {r.waiting ? <Link to={chatLeadsLink(r, { wa_chat_state: 'they_last' })} title="Open the leads where they wrote last">{r.waiting}</Link> : 0}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

export function Reports({ meta }) {
  const toast = useToast();
  const { can } = useAuth();
  const [scheduling, setScheduling] = useState(false);
  const [filters, setFilters] = useState({ from: `${localDay(0).slice(0, 8)}01`, to: localDay(0), currency: meta.settings.calendar?.currency || 'INR', owner_id: '', category: '', pipeline: '', source_id: '' });
  // the report is in the address, so Back from a lead returns to it
  const [params, setParams] = useSearchParams();
  const setTab = (key) => setParams({ tab: 'reports', ...(key === 'summary' ? {} : { report: key }) }, { replace: true });
  const [data, setData] = useState(null);
  const [drill, setDrill] = useState(null);
  const clean = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
  const key = JSON.stringify(clean);
  const [by, setBy] = useState('state');
  const chatOn = meta.settings?.whatsapp?.chatSync?.enabled === true;
  const tabs = [['summary', 'Summary'], ['calls', 'Calls'], ['calling', 'Funnel & statuses'], ['sources', 'Sources & campaigns'], ['agents', 'People'], ['stages', 'Stages'], ['targets', 'Targets'], ...(chatOn ? [['wa_chats', 'WhatsApp chats']] : [])];
  const tab = tabs.some(([k]) => k === params.get('report')) ? params.get('report') : 'summary';
  const load = useCallback(() => {
    // the calls report and the synced WhatsApp chats load themselves (their own routes and filters)
    if (tab === 'wa_chats' || tab === 'calls') { setData({ forTab: tab }); return; }
    setData(null);
    // each answer is kept with the tab that asked for it, so a tab never draws another tab's numbers
    api.sales.get(`/reports/${tab}`, tab === 'calling' ? { ...clean, by } : clean).then((r) => setData({ ...r, forTab: tab })).catch((err) => { setData({ error: err.message, forTab: tab }); toast.error(err); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, key, by]);
  useEffect(load, [load]);
  const preset = (kind) => {
    const today = localDay(0);
    if (kind === 'today') setFilters({ ...filters, from: today, to: today });
    if (kind === 'week') setFilters({ ...filters, from: localDay(-6), to: today });
    if (kind === 'month') setFilters({ ...filters, from: `${today.slice(0, 8)}01`, to: today });
    if (kind === 'fy') { const y = Number(today.slice(0, 4)); const m = Number(today.slice(5, 7)); const start = m >= (meta.settings.calendar?.fyStartMonth || 4) ? y : y - 1; setFilters({ ...filters, from: `${start}-${String(meta.settings.calendar?.fyStartMonth || 4).padStart(2, '0')}-01`, to: today }); }
  };
  const c = filters.currency;
  const tabBar = (
    <div className="tabs tabs-scroll" role="tablist" aria-label="Reports">
      {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tab${tab === k ? ' active' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
    </div>
  );
  // the calls report has its own period and filters
  if (tab === 'calls') return <div className="stack">{tabBar}<CallReport meta={meta} /></div>;
  return (
    <div className="stack">
      {tabBar}
      <div className="filters">
        {[['today', 'Today'], ['week', '7 days'], ['month', 'This month'], ['fy', 'Financial year']].map(([k, l]) => <button key={k} type="button" className="btn btn-sm" onClick={() => preset(k)}>{l}</button>)}
        <input className="input" type="date" aria-label="From" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        <input className="input" type="date" aria-label="To" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        <select className="select" aria-label="Category" value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
          <option value="">Every category worked here</option>{Object.entries(CATEGORY).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
        </select>
        <select className="select" aria-label="Owner" value={filters.owner_id} onChange={(e) => setFilters({ ...filters, owner_id: e.target.value })}><option value="">Everyone I can see</option>{meta.users.filter((u) => u.is_active).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select>
        <select className="select" aria-label="Source" value={filters.source_id} onChange={(e) => setFilters({ ...filters, source_id: e.target.value })}><option value="">Any source</option>{meta.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <input className="input" aria-label="Currency" style={{ width: 70 }} maxLength={3} value={filters.currency} onChange={(e) => setFilters({ ...filters, currency: e.target.value.toUpperCase() })} />
        {can('crm.settings') && tab !== 'wa_chats' && <button type="button" className="btn btn-sm" onClick={() => setScheduling(true)}><Icon name="bell" size={13} /> Send regularly</button>}
      </div>
      {scheduling && <ReportSchedules meta={meta} report={tab} filters={filters} onClose={() => setScheduling(false)} />}
      {!data || data.forTab !== tab ? <Spinner /> : data.error ? <EmptyState title="Could not load the report">{data.error}</EmptyState> : (
        <>
          {tab === 'summary' && (
            <div className="stack">
              <div className="small muted">{dayOf(data.filters.from)} – {dayOf(data.filters.to)} · money in {c}{data.other_currencies.length ? `; deals in ${data.other_currencies.join(', ')} are counted separately, never added in` : ''} · only records you may see</div>
              <h3 className="small">Leads</h3>
              <div className="stat-grid">
                <Metric label="Captured" value={data.leads.captured} define={DEFINE.captured} onDrill={() => setDrill('captured')} />
                <Metric label="Captured today" value={data.leads.captured_today} />
                <Metric label="Cohort conversion" value={data.leads.cohort_conversion_rate === null ? '—' : `${data.leads.cohort_conversion_rate}%`} note={`${data.leads.cohort_converted} of ${data.leads.captured}`} define={DEFINE.cohort} onDrill={() => setDrill('cohort_converted')} />
                <Metric label="Converted in period" value={data.leads.converted_in_period} define={DEFINE.converted} onDrill={() => setDrill('converted_in_period')} />
                <Metric label="Unassigned now" value={data.leads.unassigned_now} tone={data.leads.unassigned_now ? 'warning' : undefined} define={DEFINE.unassigned} onDrill={() => setDrill('unassigned_now')} />
                <Metric label="First response (median)" value={data.leads.median_first_response_hours === null ? '—' : `${data.leads.median_first_response_hours} h`} />
              </div>
              <h3 className="small">Pipeline (open now)</h3>
              <div className="stat-grid">
                <Metric label="Open deals" value={data.pipeline.open_count} note={`${data.pipeline.open_non_monetary} non-monetary`} onDrill={() => setDrill('open_deals')} />
                <Metric label="Pipeline value" value={money(data.pipeline.value, c)} note={`${data.pipeline.open_valued} with a value`} define={DEFINE.pipeline} />
                <Metric label="Weighted forecast" value={money(data.pipeline.weighted_forecast, c)} define={DEFINE.weighted} />
                <Metric label="Expected to close" value={data.pipeline.expected_to_close} note={money(data.pipeline.expected_to_close_value, c)} define={DEFINE.closing} onDrill={() => setDrill('expected_to_close')} />
                <Metric label="Stale deals" value={data.pipeline.stale} tone={data.pipeline.stale ? 'warning' : undefined} define={DEFINE.stale} />
              </div>
              <h3 className="small">Outcomes in the period</h3>
              <div className="stat-grid">
                <Metric label="Won" value={data.outcomes.won} define={DEFINE.won} onDrill={() => setDrill('won')} tone="good" />
                <Metric label="Lost" value={data.outcomes.lost} onDrill={() => setDrill('lost')} />
                <Metric label="Win rate" value={data.outcomes.win_rate === null ? '—' : `${data.outcomes.win_rate}%`} define={DEFINE.winrate} />
                <Metric label="Average cycle" value={data.outcomes.avg_cycle_days === null ? '—' : `${data.outcomes.avg_cycle_days} days`} define={DEFINE.cycle} />
              </div>
              <h3 className="small">Money — kept apart on purpose</h3>
              <div className="stat-grid">
                <Metric label="Commercial bookings" value={money(data.outcomes.commercial_bookings, c)} define={DEFINE.bookings} />
                <Metric label="CSR committed" value={money(data.outcomes.csr_committed, c)} note={data.outcomes.csr_non_monetary_won ? `+${data.outcomes.csr_non_monetary_won} non-monetary` : undefined} define={DEFINE.csr} />
                <Metric label="Invoiced" value={money(data.money.invoiced, c)} define={DEFINE.invoiced} />
                <Metric label="Received (commercial)" value={money(data.money.commercial_receipts, c)} define={DEFINE.receipts} />
                <Metric label="Received (CSR)" value={money(data.money.csr_receipts, c)} define={DEFINE.receipts} />
                <Metric label="Refunds" value={money(data.money.refunds, c)} define={DEFINE.refunds} />
                <Metric label="Outstanding on schedules" value={money(data.money.outstanding_on_schedules, c)} define={DEFINE.outstanding} />
              </div>
              <h3 className="small">Follow-ups</h3>
              <div className="stat-grid">
                <Metric label="Open" value={data.work.followups_open} />
                <Metric label="Due today" value={data.work.followups_today} />
                <Metric label="Overdue" value={data.work.followups_overdue} tone={data.work.followups_overdue ? 'critical' : undefined} define={DEFINE.overdue} />
                <Metric label="Completed in period" value={data.work.followups_completed} />
                <Metric label="No answer / not done" value={data.work.followups_missed} />
              </div>
              <div className="small muted">{data.unavailable.pipeline_as_of_past_dates}</div>
            </div>
          )}
          {tab === 'sources' && (
            <div className="stack-sm">
              <div className="small muted">{data.attribution}</div>
              <div className="table-scroll"><table className="data-table"><thead><tr><th>Source</th><th>Campaign</th><th className="num">Leads</th><th className="num">Converted</th><th className="num">Conversion</th><th className="num">Won deals</th><th className="num">Bookings</th><th className="num">CSR committed</th><th className="num">Spend</th></tr></thead>
                <tbody>{data.rows.map((r, i) => <tr key={i}><td>{r.source_name || 'Not recorded'}</td><td>{r.campaign_name || '—'}</td><td className="num">{r.leads}</td><td className="num">{r.converted}</td><td className="num">{r.conversion_rate === null ? '—' : `${r.conversion_rate}%`}</td><td className="num">{r.won}</td><td className="num tnum">{money(r.won_value, c)}</td><td className="num tnum">{money(r.csr_committed, c)}</td><td className="num tnum">{r.spend === null ? '—' : money(r.spend, r.spend_currency)}</td></tr>)}</tbody></table></div>
            </div>
          )}
          {tab === 'agents' && (
            <div className="table-scroll"><table className="data-table"><thead><tr><th>Person</th><th className="num">Leads received</th><th className="num">Converted</th><th className="num">Calls, messages, meetings</th><th className="num">Follow-ups done</th><th className="num">Overdue now</th><th className="num">Open deals</th><th className="num">Won</th><th className="num">Lost</th><th className="num">Win rate</th><th className="num">Bookings</th><th className="num">CSR committed</th></tr></thead>
              <tbody>{data.rows.map((r) => <tr key={r.id}><td><Who id={r.id} name={r.full_name} size={20} /></td><td className="num">{r.leads_received}</td><td className="num">{r.leads_converted}</td><td className="num">{r.activities}</td><td className="num">{r.followups_done}</td><td className={`num${r.followups_overdue ? ' critical-text' : ''}`}>{r.followups_overdue}</td><td className="num">{r.open_deals}</td><td className="num">{r.won}</td><td className="num">{r.lost}</td><td className="num">{r.win_rate === null ? '—' : `${r.win_rate}%`}</td><td className="num tnum">{money(r.bookings, c)}</td><td className="num tnum">{money(r.csr_committed, c)}</td></tr>)}</tbody></table></div>
          )}
          {tab === 'stages' && (
            <div className="stack-sm">
              <div className="row" style={{ gap: 6 }}>{[['b2b', 'B2B'], ['csr', 'CSR / NGO']].map(([k, l]) => <button key={k} type="button" className={`kind-chip${(filters.pipeline || 'b2b') === k ? ' is-active' : ''}`} onClick={() => setFilters({ ...filters, pipeline: k })}>{l}</button>)}</div>
              <div className="small muted">{data.note}</div>
              <div className="table-scroll"><table className="data-table"><thead><tr><th>Stage</th><th className="num">Open deals</th><th className="num">Value</th><th className="num">Ageing</th><th className="num">Stays ended in period</th><th className="num">Average days in stage</th></tr></thead>
                <tbody>{data.stages.map((s) => <tr key={s.id}><td>{s.name}</td><td className="num">{s.open_deals}</td><td className="num tnum">{money(s.open_value, c)}</td><td className="num">{s.aging_days ? s.ageing : '—'}</td><td className="num">{s.stays_ended}</td><td className="num">{s.avg_days_in_stage ?? '—'}</td></tr>)}</tbody></table></div>
            </div>
          )}
          {tab === 'calling' && (
            <div className="stack">
              <div className="small muted">{dayOf(data.filters.from)} – {dayOf(data.filters.to)} · {data.note} Only records you may see.</div>
              {data.funnel && (
                <section className="stack-sm" aria-labelledby="funnel-title">
                  <h3 id="funnel-title" className="small">From calls to money, in the period</h3>
                  <div className="funnel-steps">
                    {data.funnel.steps.map((st) => (
                      <div key={st.key} className="funnel-step">
                        <span className="funnel-value tnum">{st.money ? money(st.value, data.funnel.currency) : st.value}</span>
                        <span className="funnel-label">{st.label}</span>
                        <span className="funnel-note">{st.note}</span>
                      </div>
                    ))}
                  </div>
                  <div className="small muted">
                    {data.funnel.note}
                    {data.funnel.inbound ? ` ${data.funnel.inbound} call${data.funnel.inbound === 1 ? '' : 's'} came in from them (not counted as attempts).` : ''}
                    {data.funnel.repeats_marked ? ` ${data.funnel.repeats_marked} call${data.funnel.repeats_marked === 1 ? ' was' : 's were'} marked as accidental repeats and left out.` : ''}
                    {data.funnel.imported_attempts ? ` Imported, with no call record: ${data.funnel.imported_attempts} attempt${data.funnel.imported_attempts === 1 ? '' : 's'}.` : ''}
                  </div>
                </section>
              )}
              <h3 className="small">Leads captured in the period, by status now</h3>
              <div className="call-bars">
                {(() => {
                  const max = Math.max(1, ...data.statuses.map((s) => s.leads));
                  return data.statuses.map((s) => (
                    <Link key={s.id ?? 'none'} className="call-bar" to={`/sales?tab=leads&view=all&call_status_id=${s.id ?? 'none'}`} title="See these leads">
                      <span className="call-bar-label">{s.label}</span>
                      <span className="call-bar-track"><span className="call-bar-fill" style={{ width: `${(s.leads / max) * 100}%`, background: s.color || 'var(--ink-muted)' }} /></span>
                      <span className="tnum call-bar-value">{s.leads}</span>
                    </Link>
                  ));
                })()}
              </div>
              {data.people.some((p) => p.won || p.closed_lost) && (
                <>
                  <h3 className="small">Leads closed in the period, by who closed them</h3>
                  <div className="table-scroll"><table className="data-table">
                    <thead><tr><th>Person</th><th className="num">Won</th><th className="num">Lost</th></tr></thead>
                    <tbody>{data.people.filter((p) => p.won || p.closed_lost).map((p) => (
                      <tr key={p.id}><td><Who id={p.id} name={p.full_name} size={20} /></td><td className="num tnum">{p.won}</td><td className="num tnum">{p.closed_lost}</td></tr>
                    ))}</tbody>
                  </table></div>
                </>
              )}
              <div className="small muted">Each person’s calls, connections and talk time are in <button type="button" className="btn-link" onClick={() => setTab('calls')}>Calls</button>.</div>
              <div className="row-between wrap">
                <h3 className="small">Leads captured in the period, by</h3>
                <select className="select" style={{ width: 'auto' }} aria-label="Break down by" value={by} onChange={(e) => setBy(e.target.value)}>
                  <option value="state">State</option><option value="category">Category</option><option value="source">Source</option><option value="owner">Owner</option>
                  {(meta.lead_fields || []).filter((f) => f.is_active && f.type.includes('SELECT')).map((f) => <option key={f.key} value={`cf:${f.key}`}>{f.label}</option>)}
                </select>
              </div>
              <div className="table-scroll"><table className="data-table">
                <thead><tr><th>{by.startsWith('cf:') ? (meta.lead_fields || []).find((f) => `cf:${f.key}` === by)?.label : { state: 'State', category: 'Category', source: 'Source', owner: 'Owner' }[by]}</th><th className="num">Leads</th><th className="num">Won or converted</th><th className="num">Lost</th></tr></thead>
                <tbody>{data.breakdown.map((b) => {
                  const field = by.startsWith('cf:') ? (meta.lead_fields || []).find((f) => `cf:${f.key}` === by) : null;
                  const label = field ? (field.options.find((o) => o.value === b.value)?.label || b.value) : by === 'category' ? (CATEGORY[b.value]?.label || b.value) : b.value;
                  return <tr key={b.value}><td>{label}</td><td className="num tnum">{b.leads}</td><td className="num tnum">{b.won_or_converted}</td><td className="num tnum">{b.lost}</td></tr>;
                })}</tbody>
              </table></div>
            </div>
          )}
          {tab === 'wa_chats' && <ChatReport from={filters.from} to={filters.to} />}
          {tab === 'targets' && (
            data.targets.length === 0 ? <EmptyState title="No targets for this period">An administrator sets targets in Settings → Sales CRM → Targets.</EmptyState> : (
              <div className="table-scroll"><table className="data-table"><thead><tr><th>Period</th><th>For</th><th>Measure</th><th className="num">Target</th><th className="num">Actual</th><th className="num">Attainment</th></tr></thead>
                <tbody>{data.targets.map((t) => <tr key={t.id}><td>{dayOf(t.period_start)} – {dayOf(t.period_end)}</td><td>{t.user_name ? <Who id={t.user_id} name={t.user_name} size={18} /> : (t.department_name || 'Company')}{t.pipeline_key ? ` · ${t.pipeline_key.toUpperCase()}` : ''}</td><td>{t.metric.toLowerCase().replace(/_/g, ' ')}</td><td className="num tnum">{t.currency ? money(t.target, t.currency) : t.target}</td><td className="num tnum">{t.actual === null ? '—' : t.currency ? money(t.actual, t.currency) : t.actual}</td><td className="num">{t.attainment === null ? '—' : `${t.attainment}%`}</td></tr>)}</tbody></table></div>
            )
          )}
        </>
      )}
      {drill && <Drill metric={drill} filters={clean} onClose={() => setDrill(null)} />}
    </div>
  );
}

export function Approvals() {
  const toast = useToast();
  const [list, setList] = useState(null);
  const load = () => api.sales.get('/approvals').then((r) => setList(r.approvals)).catch(() => setList([]));
  useEffect(() => { load(); }, []);
  const decide = (a, decision) => {
    const comment = decision === 'REJECTED' ? window.prompt('What needs to change?') : null;
    if (decision === 'REJECTED' && !comment) return;
    api.sales.post(`/approvals/${a.id}/decide`, { decision, comment }).then(() => { toast.success(decision === 'APPROVED' ? 'Approved' : 'Returned'); load(); }).catch(toast.error);
  };
  if (!list) return <Spinner />;
  if (!list.length) return <EmptyState title="Nothing waiting for your approval">Quotations and proposals that need your sign-off appear here.</EmptyState>;
  return (
    <div className="stack-sm">
      {list.map((a) => (
        <div key={a.id} className="card card-pad stack-sm">
          <div className="row-between wrap">
            <div><strong>{a.number} v{a.version}</strong> · {a.account_name} · <Link to={`/accounts/${a.account_id}?deal=${a.opportunity_id}`} className="btn-link">{a.opportunity_name}</Link></div>
            <strong className="tnum">{money(a.total, a.currency)}</strong>
          </div>
          <div className="small muted">Asked by {a.requested_by_name} on {when(a.requested_at)} · {a.reasons.join('; ')}</div>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => decide(a, 'APPROVED')}>Approve</button>
            <button type="button" className="btn btn-sm" onClick={() => decide(a, 'REJECTED')}>Return for changes</button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function Calls() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [mine, setMine] = useState(false);
  const [playing, setPlaying] = useState({});
  const [open, setOpen] = useState(null);
  const load = () => api.sales.get('/calls', { mine: mine ? '1' : undefined }).then(setData).catch(() => setData({ calls: [] }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); load(); }, [mine]);
  const play = async (c) => {
    try {
      const url = await fetchBlobUrl(api.sales.url(`/calls/${c.id}/recording`));
      setPlaying((p) => ({ ...p, [c.id]: url }));
    } catch (err) { toast.error(err); }
  };
  if (!data) return <Spinner />;
  return (
    <div className="stack-sm">
      <div className="row" style={{ gap: 6 }}><button type="button" className={`kind-chip${!mine ? ' is-active' : ''}`} onClick={() => setMine(false)}>All I can see</button><button type="button" className={`kind-chip${mine ? ' is-active' : ''}`} onClick={() => setMine(true)}>My calls</button></div>
      {data.calls.length === 0 ? <EmptyState title="No calls yet">Calls logged by hand, and calls from a connected phone system, appear here.</EmptyState> : (
        <div className="table-scroll"><table className="data-table"><thead><tr><th>Call</th><th>When</th><th>About</th><th>Who</th><th>Direction</th><th>Outcome</th><th className="num">Length</th><th>Source</th><th>Recording</th></tr></thead>
          <tbody>{data.calls.map((c) => (
            <tr key={c.id} className={c.voided_at ? 'is-voided' : ''}>
              <td><button type="button" className="btn-link tnum" onClick={() => setOpen(c.id)} aria-label={`Open call ${c.id}`}>#{c.id}</button></td>
              <td className="tnum nowrap">{exactTime(c.started_at || c.created_at)}</td>
              <td>{c.lead_id ? <Link to={`/sales/leads/${c.lead_id}`}>{c.about}</Link> : c.account_id ? <Link to={`/accounts/${c.account_id}`}>{c.about}</Link> : c.about}</td>
              <td><Who id={c.agent_user_id} name={c.agent_name} size={18} fallback="—" /></td><td>{c.direction.toLowerCase()}</td>
              <td>
                {CALL_OUTCOME[c.outcome] || String(c.status).toLowerCase().replace('_', ' ')}
                {c.voided_at && <> <Badge tone="warning">Repeat, not counted</Badge></>}{c.edit_count > 0 && <> <Badge>Edited</Badge></>}
              </td>
              <td className="num tnum nowrap">{lengthWords(c.talk_sec ?? c.duration_sec, c.duration_source)}</td>
              <td className="small">{RECORDED_VIA[c.recorded_via] || (c.logged_manually ? 'logged by hand' : c.provider)}</td>
              <td>
                {c.recording_kind === 'STORED' ? (c.can_play ? <RecordingPlayer call={c} /> : <span className="small muted">restricted</span>)
                  : playing[c.id] ? <audio controls src={playing[c.id]} /> : c.can_play ? <button type="button" className="btn btn-sm" onClick={() => play(c)}>Play</button> : c.has_recording ? <span className="small muted">restricted</span> : '—'}
              </td>
            </tr>
          ))}</tbody></table></div>
      )}
      {open && <CallDialog callId={open} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  );
}

