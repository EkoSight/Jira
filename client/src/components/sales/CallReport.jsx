import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, downloadFile } from '../../api/client.js';
import { useAuth, useToast } from '../../state/AppState.jsx';
import { ColumnChart } from '../charts.jsx';
import { EmptyState, Icon, Modal, Spinner, Who } from '../ui.jsx';
import { CallStatusBadge } from './parts.jsx';
import { lengthWords } from '../../lib/phoneCalls.js';
import { CATEGORY, localDay, money, when } from '../../lib/sales.js';
import { useIsNarrow } from '../../lib/useMedia.js';
import {
  BREAK_DOWN, PERIODS, UNIT_NAME, barSelection, baseQuery, bucketName, bucketTick, count, moneyShort, movePeriod, parseSelection, periodLabel, periodRange,
  readView, recordsQuery, rowSelection, scaleFor, share, shownBuckets, talkWords, whoSelection, writeView,
} from '../../lib/callReport.js';

// what each number counts, in the words docs/CRM_METRICS.md uses
const DEFINE = {
  calls: 'Every call made or received in the period on a lead, an organization or a deal. Calls a manager marked as accidental repeats are left out. Connected means someone was reached: not no answer, busy, wrong number or a left message.',
  talk: 'The total length of those calls, where a length is known. The average is over the calls that have one.',
  sales: 'Agreed value of commercial deals won in the period, credited to the deal’s owner. These deals did not necessarily come from this period’s calls. CSR funding is not in it, nor a lead marked won with no deal.',
};
// three colours that stay apart for colour-blind readers, in this order, then grey
const PART_COLOR = ['var(--call-part-1)', 'var(--call-part-2)', 'var(--call-part-3)', 'var(--call-part-rest)'];
const RESULT_COLOR = { CONNECTED: PART_COLOR[0], NOT_CONNECTED: PART_COLOR[2], NOT_GIVEN: PART_COLOR[3] };
const FEW_ROWS = 12;

/** Asks the server whenever what is asked changes; the last answer stays on screen, dimmed, until the next one is in. */
function useReport(path, params) {
  const key = JSON.stringify(params);
  const [state, setState] = useState({ data: null, error: null, key: null });
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    api.sales.get(path, JSON.parse(key))
      .then((data) => { if (live) setState({ data, error: null, key }); })
      .catch((err) => { if (live) setState({ data: null, error: err.message, key }); });
    return () => { live = false; };
  }, [path, key, again]);
  return { ...state, busy: state.key !== key, retry: () => setAgain((n) => n + 1) };
}

const Pick = ({ label, value, onChange, children }) => (
  <span className="cr-pick"><select className="select" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{children}</select></span>
);

function Failed({ report, title }) {
  return <EmptyState title={title} action={<button type="button" className="btn btn-sm" onClick={report.retry}>Try again</button>}>{report.error}</EmptyState>;
}

/** The leads (or won deals) behind what is selected, a page at a time. */
function useRecords(query) {
  const key = JSON.stringify(query);
  const first = useReport('/reports/calls/records', query);
  const [more, setMore] = useState({ key: null, rows: [], busy: false });
  const toast = useToast();
  const extra = more.key === key ? more.rows : [];
  const rows = [...(first.data?.rows || []), ...extra];
  const next = async () => {
    setMore({ key, rows: extra, busy: true });
    try {
      const r = await api.sales.get('/reports/calls/records', { ...query, offset: rows.length });
      // by now something else may be selected; then this page is nobody's
      setMore((m) => (m.key === key ? { key, rows: [...extra, ...r.rows], busy: false } : m));
    } catch (err) { setMore((m) => (m.key === key ? { ...m, busy: false } : m)); toast.error(err); }
  };
  return { ...first, rows, total: first.data?.total, left: first.data ? first.data.total.records - rows.length : 0, next, loadingMore: more.key === key && more.busy };
}

function RecordRow({ row, kind }) {
  const orders = kind === 'orders';
  const to = orders ? `/accounts/${row.account_id}?deal=${row.id}` : row.lead_id ? `/sales/leads/${row.lead_id}` : `/accounts/${row.account_id}`;
  const Row = row.can_open ? Link : 'div';
  return (
    <Row className="cr-lead" {...(row.can_open ? { to } : { title: 'You called them, but the lead belongs to someone else' })}>
      <span className="cr-lead-name truncate">{row.name}</span>
      {orders ? <strong className="tnum">{row.is_monetary ? money(row.agreed_value, row.currency) : 'non-monetary'}</strong>
        : row.lead_id ? (row.call_status_label ? <CallStatusBadge lead={row} /> : <span />) : <span className="badge">Organization</span>}
      {orders ? <span className="small dim truncate">{row.account_name}</span> : (
        <><span className="small dim tnum">{count(row.calls, 'call')}{row.talk_seconds ? ` · ${lengthWords(row.talk_seconds)}` : ''}</span>
          <span className="small dim cr-lead-result">{row.last_result_label}</span></>
      )}
      <span className="small muted cr-lead-when">{orders ? `Won ${when(row.closed_at)} · ${row.owner_name || 'no owner'}` : `${row.last_caller_name || 'Not known'} · ${when(row.last_at)}`}</span>
    </Row>
  );
}

function RecordList({ records, kind }) {
  if (records.error) return <Failed report={records} title="Could not load the list" />;
  if (!records.data) return <Spinner />;
  if (!records.rows.length) return <div className="empty small">{kind === 'orders' ? 'No orders won in this period.' : 'No calls in this period.'}</div>;
  return (
    <div className={records.busy ? 'cr-stale' : ''}>
      {records.rows.map((r) => <RecordRow key={kind === 'orders' ? r.id : `${r.lead_id}-${r.account_id}`} row={r} kind={records.data.kind} />)}
      {records.left > 0 && <div className="cr-more"><button type="button" className="btn btn-sm" disabled={records.loadingMore} onClick={records.next}>{records.loadingMore ? 'Loading…' : `Show more (${records.left.toLocaleString('en-IN')} left)`}</button></div>}
    </div>
  );
}

const leadWords = (t) => [t.leads || !t.organizations ? count(t.leads, 'lead') : null, t.organizations ? count(t.organizations, 'organization') : null].filter(Boolean).join(' + ');

/**
 * Reports → Calls: how much calling was done, when, by whom, and to whom. The
 * tiles choose what the bars show; a bar, a row of the breakdown or a person's
 * number fills the list beside them with exactly the leads it counts (on a
 * phone the list opens over the page). What is chosen is kept in the address.
 */
export default function CallReport({ meta }) {
  const { can } = useAuth();
  const toast = useToast();
  const narrow = useIsNarrow();
  const [params, setParams] = useSearchParams();
  const today = localDay(0);
  const fyStartMonth = meta.settings.calendar?.fyStartMonth || 4;
  const currency = meta.settings.calendar?.currency || 'INR';
  const options = { today, fyStartMonth, currency };
  const view = useMemo(() => readView(params, { today }), [params, today]);
  const [explained, setExplained] = useState(null);
  const [allRows, setAllRows] = useState(false);

  const go = (change, { push = false } = {}) => setParams(writeView(params, { ...view, ...change }, { today }), { replace: !push });
  // a different period, filter or tile starts again from the whole period
  const change = (next) => go({ sel: '', ...next });
  // opening a list on a phone is a step Back can undo; elsewhere it only changes the panel
  const select = (sel) => go({ sel: view.sel === sel ? '' : sel }, { push: narrow && !view.sel });
  const clear = () => go({ sel: '' });

  const base = baseQuery(view, options);
  const overview = useReport('/reports/calls', base);
  const breakdown = useReport('/reports/calls/breakdown', { ...base, by: view.by, split: view.split });
  const wanted = { ...base, ...recordsQuery(view) };
  const records = useRecords(wanted);

  const d = overview.data;
  const cash = (v) => money(v, currency);
  const fields = (meta.lead_fields || []).filter((f) => f.is_active && f.type.includes('SELECT'));
  const byName = BREAK_DOWN.find(([k]) => k === view.by)?.[1] || fields.find((f) => `cf:${f.key}` === view.by)?.label || 'Breakdown';
  const range = periodRange(view, options);
  const sel = parseSelection(view.sel);
  const label = periodLabel(view, options);

  // ------------------------------------------------ the bars
  const amount = { calls: (b) => b.calls, talk: (b) => b.talk_seconds, sales: (b) => Number(b.sales) }[view.measure];
  const short = { calls: (v) => v.toLocaleString('en-IN'), talk: talkWords, sales: (v) => moneyShort(v, currency) }[view.measure];
  const buckets = d ? shownBuckets(d.buckets, d.unit) : [];
  const tallest = Math.max(0, ...buckets.map(amount));
  const bars = buckets.map((b, i) => {
    const value = amount(b);
    const chosen = sel?.type === 'bar' && sel.bucket === b.key;
    const roomy = buckets.length <= (narrow ? 7 : 14);
    return {
      key: b.key, value, name: bucketName(b, d.unit), tick: bucketTick(b, d.unit, i, buckets.length),
      cap: value && (roomy || chosen || i === buckets.findIndex((x) => amount(x) === tallest)) ? short(value) : '',
      lines: [`${count(b.calls, 'call')} · ${b.connected.toLocaleString('en-IN')} connected`, `${talkWords(b.talk_seconds)} talk time`, `${count(b.orders, 'order')} · ${cash(b.sales)}`],
      disabled: view.measure === 'sales' ? !b.orders : !b.calls, faint: d.unit !== 'hour' && b.from > today,
    };
  });

  // ------------------------------------------------ the breakdown
  const br = breakdown.data;
  const counted = view.split ? 'calls' : view.count;
  const rows = br ? [...br.rows] : [];
  // the server's order is by leads; by calls it can differ (ratings, months and numbers of calls keep their own order)
  if (counted === 'calls' && !['rating', 'created', 'made'].includes(br?.by)) rows.sort((a, b) => b.calls - a.calls);
  const widest = Math.max(1, ...rows.map((r) => r[counted]));
  const shownRows = allRows ? rows : rows.slice(0, FEW_ROWS);
  const partColor = (part, i) => (br.split === 'result' ? RESULT_COLOR[part.key] : part.key === 'other' ? PART_COLOR[3] : PART_COLOR[i]);
  const repeated = br && counted === 'leads' && rows.reduce((n, r) => n + r.leads, 0) > br.total.leads;

  // ------------------------------------------------ what the list is of
  const kind = wanted.kind;
  const selected = !sel || sel.type === 'all' ? null
    : sel.type === 'bar' ? (() => { const b = d?.buckets.find((x) => x.key === sel.bucket); return b ? bucketName(b, d.unit) : 'One bar'; })()
      : sel.type === 'row' ? `${byName}: ${br?.rows.find((r) => r.value === sel.value)?.label ?? '…'}`
        : `${d?.people.find((p) => String(p.id ?? 'none') === sel.person)?.full_name ?? '…'}: ${{ calls: 'all calls', connected: 'connected calls', orders: 'sales' }[sel.number]}`;
  const title = records.error ? 'No list' : !records.data ? 'Loading…' : records.data.kind === 'orders' ? `${count(records.total.records, 'order')} · ${cash(records.total.sales)}` : `${leadWords(records.total)} · ${count(records.total.calls, 'call')}`;
  const [exporting, setExporting] = useState(false);
  const exportList = async () => {
    setExporting(true);
    try { await downloadFile(api.sales.url('/exports/calls-report', { ...wanted, format: 'XLSX' }), `calls-${kind}-${range.from}-${range.to}.xlsx`); } catch (err) { toast.error(err); } finally { setExporting(false); }
  };
  const exportButton = can('crm.export') && records.total?.records > 0
    && <button type="button" className="btn btn-sm" disabled={exporting} onClick={exportList}><Icon name="download" size={13} /> {exporting ? 'Exporting…' : 'Export'}</button>;
  const chip = selected && <span className="cr-chip"><span className="truncate">{selected}</span><button type="button" aria-label="Show everything again" onClick={clear}><Icon name="close" size={13} /></button></span>;

  const tile = (key, name, value, note) => (
    <div key={key} className={`cr-tile${view.measure === key ? ' is-on' : ''}`}>
      <button type="button" className="cr-tile-main" aria-pressed={view.measure === key} onClick={() => change({ measure: key })}>
        <span className="cr-tile-label">{name}</span><span className="cr-tile-value tnum">{value}</span><span className="cr-tile-note">{note}</span>
      </button>
      <button type="button" className="cr-ask" aria-expanded={explained === key} aria-label={`What “${name}” counts`} onClick={() => setExplained(explained === key ? null : key)}>?</button>
    </div>
  );
  const number = (person, which, text) => {
    const key = whoSelection(person.id, which);
    return <button type="button" className={`cr-number tnum${view.sel === key ? ' is-on' : ''}`} aria-pressed={view.sel === key} onClick={() => select(key)}>{text}</button>;
  };

  if (overview.error) return <Failed report={overview} title="Could not load the report" />;
  const callers = meta.users.filter((u) => u.is_active || String(u.id) === view.caller);
  const leftOut = d && [
    d.repeats ? `${count(d.repeats, 'call')} marked as accidental repeats ${d.repeats === 1 ? 'is' : 'are'} left out.` : null,
    d.unlinked ? `${count(d.unlinked, 'call')} linked to no lead or organization ${d.unlinked === 1 ? 'is' : 'are'} not counted.` : null,
    d.totals.orders_other_currency ? `${count(d.totals.orders_other_currency, 'order')} in another currency ${d.totals.orders_other_currency === 1 ? 'is' : 'are'} counted, but not added to the money.` : null,
  ].filter(Boolean).join(' ');

  return (
    <div className="cr">
      <div className="cr-bar">
        <div className="seg cr-periods" role="group" aria-label="Period">
          {PERIODS.map(([k, l]) => <button key={k} type="button" className={view.period === k ? 'is-on' : ''} aria-pressed={view.period === k} onClick={() => change({ period: k, day: today })}>{l}</button>)}
        </div>
        {view.period === 'custom' ? (
          <div className="cr-dates">
            <input className="input" type="date" aria-label="From" value={view.from} max={view.to} onChange={(e) => e.target.value && e.target.value <= view.to && change({ from: e.target.value })} />
            <span className="muted">to</span>
            <input className="input" type="date" aria-label="To" value={view.to} min={view.from} onChange={(e) => e.target.value >= view.from && change({ to: e.target.value })} />
          </div>
        ) : (
          <div className="cr-step">
            <button type="button" className="cr-prev" aria-label="Previous" onClick={() => change({ day: movePeriod(view, -1, options) })}><Icon name="chevron" /></button>
            <strong className="tnum" aria-live="polite">{label}</strong>
            <button type="button" aria-label="Next" disabled={range.to >= today} onClick={() => change({ day: movePeriod(view, 1, options) })}><Icon name="chevron" /></button>
          </div>
        )}
        <div className="cr-filters">
          <Pick label="Caller" value={view.caller} onChange={(caller) => change({ caller })}><option value="">All callers</option>{callers.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</Pick>
          <Pick label="Category" value={view.category} onChange={(category) => change({ category })}><option value="">All categories</option>{Object.entries(CATEGORY).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}</Pick>
          <Pick label="Source" value={view.source} onChange={(source) => change({ source })}><option value="">Any source</option>{meta.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Pick>
        </div>
      </div>

      {!d ? <Spinner /> : (
        <div className="cr-cols">
          <div className={`cr-main${overview.busy ? ' cr-stale' : ''}`}>
            <div className="cr-tiles">
              {tile('calls', 'Calls', d.totals.calls.toLocaleString('en-IN'), `${d.totals.connected.toLocaleString('en-IN')} connected${d.totals.calls ? ` · ${share(d.totals.connected, d.totals.calls)}` : ''}`)}
              {tile('talk', 'Talk time', talkWords(d.totals.talk_seconds), d.totals.timed_calls ? `${lengthWords(d.totals.talk_seconds / d.totals.timed_calls)} a call` : 'No lengths recorded')}
              {tile('sales', 'Sales', narrow ? moneyShort(d.totals.sales, currency) : cash(d.totals.sales), count(d.totals.orders, 'order'))}
            </div>
            {explained && (
              <div className="cr-define">{DEFINE[explained]}
                {explained === 'talk' && d.totals.talk_seconds > 0 && ` Here: ${talkWords(d.totals.talk_measured_seconds)} measured, ${talkWords(d.totals.talk_typed_seconds)} typed in, ${talkWords(d.totals.talk_estimated_seconds)} estimated.`}
              </div>
            )}

            <section className="card" aria-labelledby="cr-chart">
              <div className="cr-head"><h2 id="cr-chart">{{ calls: 'Calls', talk: 'Talk time', sales: 'Sales' }[view.measure]} by {UNIT_NAME[d.unit]}</h2>
                <span className="small muted">{narrow ? 'Tap' : 'Click'} a bar to see its {view.measure === 'sales' ? 'orders' : 'leads'}</span></div>
              <ColumnChart items={bars} scale={scaleFor(tallest, view.measure)} format={short} selected={sel?.type === 'bar' ? sel.bucket : null} onSelect={(b) => select(barSelection(b.key))} label={`${label}, by ${UNIT_NAME[d.unit]}`} />
              {narrow && records.total?.records > 0 && <div className="cr-more"><button type="button" className="btn btn-sm" onClick={() => select('all')}>See {view.measure === 'sales' ? 'all orders' : `all ${leadWords(d.totals)}`}</button></div>}
            </section>
            {leftOut && <div className="small muted">{leftOut}</div>}

            <section className="card" aria-labelledby="cr-by">
              <div className="cr-head">
                <h2 id="cr-by">Break down by</h2>
                <Pick label="Break down by" value={view.by} onChange={(by) => { setAllRows(false); go({ by, sel: sel?.type === 'row' ? '' : view.sel }); }}>
                  {BREAK_DOWN.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  {fields.length > 0 && <optgroup label="Lead fields">{fields.map((f) => <option key={f.key} value={`cf:${f.key}`}>{f.label}</option>)}</optgroup>}
                </Pick>
                <div className="seg cr-count" role="group" aria-label="Count">
                  {[['leads', 'Leads'], ['calls', 'Calls']].map(([k, l]) => <button key={k} type="button" className={counted === k ? 'is-on' : ''} aria-pressed={counted === k} disabled={k === 'leads' && Boolean(view.split)} onClick={() => go({ count: k })}>{l}</button>)}
                </div>
                <Pick label="Split by" value={view.split} onChange={(split) => go({ split })}><option value="">No split</option><option value="caller">Split by caller</option><option value="result">Split by result</option></Pick>
              </div>
              {breakdown.error ? <Failed report={breakdown} title="Could not load the breakdown" /> : !br ? <Spinner /> : (
                <div className={breakdown.busy ? 'cr-stale' : ''}>
                  {br.parts && rows.length > 0 && <div className="cr-legend">{br.parts.map((p, i) => <span key={p.key}><i style={{ background: partColor(p, i) }} />{p.label}</span>)}</div>}
                  {rows.length === 0 ? <div className="empty small">{br.by === 'lost' ? 'None of the leads called in this period is lost.' : 'No calls in this period.'}</div> : (
                    <div className="cr-rows">
                      {shownRows.map((r) => {
                        const key = rowSelection(br.by, r.value);
                        const on = view.sel === key;
                        const parts = br.parts ? br.parts.map((p, i) => ({ ...p, n: r.parts[p.key] || 0, color: partColor(p, i) })).filter((p) => p.n) : [{ key: 'all', n: r[counted], color: 'var(--call-bar)' }];
                        const said = br.parts ? parts.map((p) => `${p.label}: ${p.n}`).join(', ') : `${count(r.leads, 'lead')}, ${count(r.calls, 'call')}`;
                        return (
                          <button key={r.value} type="button" className={`cr-row${on ? ' is-on' : ''}`} aria-pressed={on} title={said} aria-label={`${nameOf(br.by, r)}: ${said}`} onClick={() => select(key)}>
                            <span className="cr-row-name">{br.by === 'status' && <span className="call-status-dot" style={{ '--status-color': r.color || 'var(--ink-muted)' }} />}<span>{nameOf(br.by, r)}</span></span>
                            <span className="cr-track">{parts.map((p) => <i key={p.key} style={{ width: `${(p.n / widest) * 100}%`, background: p.color }} />)}</span>
                            <span className="cr-row-n tnum">{r[counted].toLocaleString('en-IN')}</span><span className="cr-row-share tnum">{share(r[counted], br.total[counted])}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {rows.length > FEW_ROWS && <div className="cr-more"><button type="button" className="btn btn-sm" onClick={() => setAllRows(!allRows)}>{allRows ? 'Show fewer' : `Show all ${rows.length}`}</button></div>}
                  {rows.length > 0 && (br.split || repeated || br.by === 'lost' || br.more > 0) && (
                    <div className="cr-foot small muted">
                      {br.split && 'A split counts calls, because one lead can be on both sides of it. '}
                      {repeated && `A lead can be in more than one row, so the rows add up to more than ${br.total.leads.toLocaleString('en-IN')}. `}
                      {br.by === 'lost' && 'Only leads that are lost now. '}
                      {br.more > 0 && `${br.more} smaller rows are not shown.`}
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="card" aria-labelledby="cr-people">
              <div className="cr-head"><h2 id="cr-people">People</h2><span className="small muted">{narrow ? 'Tap' : 'Click'} a number to see what is behind it</span></div>
              {d.people.length === 0 ? <div className="empty small">No calls or sales in this period.</div> : (
                <div className="table-scroll cr-people"><table className="data-table">
                  <thead><tr><th>Caller</th><th className="num">Calls</th><th className="num">Connected</th><th className="num">Rate</th><th className="num">Leads</th><th className="num">Talk time</th><th className="num">Orders</th><th className="num">Sales</th></tr></thead>
                  <tbody>{d.people.map((p) => (
                    <tr key={p.id ?? 'none'}>
                      <td><Who id={p.id} name={p.full_name} color={p.avatar_color} size={22} /></td>
                      <td className="num">{p.calls ? number(p, 'calls', p.calls.toLocaleString('en-IN')) : 0}</td>
                      <td className="num">{p.connected ? number(p, 'connected', p.connected.toLocaleString('en-IN')) : 0}</td>
                      <td className="num tnum">{share(p.connected, p.calls)}</td><td className="num tnum">{p.leads.toLocaleString('en-IN')}</td><td className="num tnum">{talkWords(p.talk_seconds)}</td>
                      <td className="num tnum">{p.orders}</td>
                      <td className="num">{p.orders ? number(p, 'orders', cash(p.sales)) : <span className="tnum">{cash(0)}</span>}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </section>
            <div className="small muted">Only records you may see. Times are in {d.filters.tz}.</div>
          </div>

          {!narrow && (
            <aside className="card cr-panel" aria-label="The records behind the numbers">
              <div className="cr-panel-head">
                <div className="row-between"><h2 className="tnum" aria-live="polite">{title}</h2>{exportButton}</div>
                {chip || <span className="small muted">Everything in {label}</span>}
              </div>
              <RecordList records={records} kind={kind} />
            </aside>
          )}
        </div>
      )}

      {narrow && sel && (
        <Modal label="The records behind this number" title={<div className="cr-sheet-title"><h2 className="tnum truncate">{title}</h2><span className="small muted truncate">{selected || `Everything in ${label}`}</span></div>} onClose={clear}
          footer={exportButton || undefined}>
          <div className="cr-sheet"><RecordList records={records} kind={kind} /></div>
        </Modal>
      )}
    </div>
  );
}

const MONTH = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const nameOf = (by, row) => (by === 'created' ? MONTH.format(new Date(`${row.value}-01T00:00:00Z`)) : by === 'category' ? CATEGORY[row.value]?.label || row.label : row.label);
