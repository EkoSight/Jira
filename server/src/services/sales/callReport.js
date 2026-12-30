/**
 * Reports → Calls: how much calling was done in a period, who was called, and
 * the records behind every number (docs/CRM_METRICS.md has the definitions).
 *
 * One function, `callSet`, says which calls are in: the period, what the
 * person may see, and the caller, category and source chosen. The totals, the
 * bars, the breakdown, the lists and the export all read that same set, so a
 * number and the list behind it cannot disagree.
 *
 * A call belongs to its lead. A call on a deal belongs to the lead the deal
 * came from; with no such lead, or a call on an organization, it belongs to
 * the organization. Leads and organizations are counted once each, however
 * many calls they had.
 */
import { query } from '../../db/pool.js';
import { badRequest } from '../../lib/errors.js';
import { CATEGORY_LABEL, callScopeCondition, scopeCondition, workedCategories } from './core.js';
import { CONVERSATION, DEAL_FROM, builder, fmt, ratio, reportFilters } from './reports.js';

const DAY_MS = 86_400_000;
const LONGEST_DAYS = 3660;
const PAGE = 20;
const EXPORT_LIMIT = 10_000;
const ROWS = 100;

// what a call came to, in one word: reached someone, or why not
const RESULT = `CASE WHEN ${CONVERSATION} THEN 'CONNECTED'
      WHEN c.outcome IN ('NO_ANSWER', 'BUSY', 'WRONG_NUMBER', 'LEFT_MESSAGE') THEN c.outcome
      WHEN c.status IN ('NO_ANSWER', 'BUSY', 'FAILED', 'CANCELLED') THEN c.status
      ELSE 'NOT_GIVEN' END`;
export const RESULT_LABEL = {
  CONNECTED: 'Connected', NO_ANSWER: 'No answer', BUSY: 'Busy', WRONG_NUMBER: 'Wrong number', LEFT_MESSAGE: 'Left a message',
  FAILED: 'Call failed', CANCELLED: 'Cancelled', NOT_GIVEN: 'Outcome not given',
};
// where a call's length came from (as in the calling report)
const LENGTH_FROM = `CASE WHEN c.duration_source IN ('DEVICE_LOG', 'RECORDING') OR (c.duration_source IS NULL AND c.provider NOT IN ('manual', 'device')) THEN 'MEASURED'
      WHEN c.duration_source = 'ESTIMATED' THEN 'ESTIMATED' ELSE 'TYPED' END`;

// ---------------------------------------------------------------- the period

const dayMs = (day) => Date.parse(`${day}T00:00:00Z`);
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The filters this report takes; anything else in the request is ignored, never half applied. */
async function callFilters(input = {}) {
  const f = await reportFilters({ from: input.from, to: input.to, currency: input.currency, category: input.category, source_id: input.source_id });
  for (const day of [f.from, f.to]) {
    const ms = dayMs(day);
    if (Number.isNaN(ms) || dayOf(ms) !== day) throw badRequest('That date does not exist');
  }
  if ((dayMs(f.to) - dayMs(f.from)) / DAY_MS > LONGEST_DAYS) throw badRequest('Choose a period of ten years or less');
  const whole = (value, what) => {
    if (value === undefined || value === null || value === '') return null;
    const n = Number(value);
    if (!Number.isInteger(n) || n <= 0) throw badRequest(`Unknown ${what}`);
    return n;
  };
  return { ...f, sourceId: whole(input.source_id, 'source'), callerId: whole(input.caller_id, 'caller') };
}

/** How the period is cut into bars: hours of one day, days up to a month, weeks up to half a year, then months. */
export function bucketsFor(from, to) {
  const days = (dayMs(to) - dayMs(from)) / DAY_MS + 1;
  const out = [];
  if (days === 1) {
    for (let h = 0; h < 24; h += 1) out.push({ key: `h:${h}`, hour: h, from, to });
    return { unit: 'hour', buckets: out };
  }
  const add = (a, b) => out.push({ key: `d:${dayOf(a)}:${dayOf(b)}`, from: dayOf(a), to: dayOf(b) });
  const end = dayMs(to);
  if (days <= 31) {
    for (let t = dayMs(from); t <= end; t += DAY_MS) add(t, t);
    return { unit: 'day', buckets: out };
  }
  if (days <= 182) {
    for (let t = dayMs(from); t <= end; t += 7 * DAY_MS) add(t, Math.min(end, t + 6 * DAY_MS));
    return { unit: 'week', buckets: out };
  }
  for (let t = dayMs(from); t <= end;) {
    const d = new Date(t);
    const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    add(t, Math.min(end, next - DAY_MS));
    t = next;
  }
  return { unit: 'month', buckets: out };
}

// ---------------------------------------------------------------- the set of calls

/**
 * `WITH` clauses naming the calls in the report:
 *   seen    everything in the period the person may see that fits the filters,
 *           including repeats and calls linked to nothing (so both can be stated)
 *   calls   what is counted: no repeats, and linked to a lead or an organization
 */
function callSet(f, scope) {
  const params = [];
  const push = (v) => { params.push(v); return `$${params.length}`; };
  const from = push(f.from); const to = push(f.to); const tz = push(f.tz);
  const at = 'COALESCE(c.started_at, c.created_at)';
  const category = "COALESCE(l.category, a.lead_category, CASE WHEN a.id IS NOT NULL THEN 'B2B_CORPORATE' END)";
  const source = 'COALESCE(l.original_source_id, l.source_id, o.source_id, a.original_source_id)';
  const worked = workedCategories().map((c) => `'${c}'`).join(',');
  const where = [
    `${at} >= (${from}::date)::timestamp AT TIME ZONE ${tz}`, `${at} < (${to}::date + 1)::timestamp AT TIME ZONE ${tz}`,
    callScopeCondition(scope, 'c', push),
    // a lead handed to TeleCRM, waiting to be classified, or merged away is not worked here
    "(l.id IS NULL OR (l.destination = 'TASKFLOW' AND l.merged_into_id IS NULL))",
    `(a.id IS NULL OR a.lead_category IN (${worked}) OR (a.lead_category IS NULL AND COALESCE(a.routing_status, 'LEGACY_UNCONFIRMED') = 'LEGACY_UNCONFIRMED'))`,
  ];
  if (f.callerId) where.push(`c.agent_user_id = ${push(f.callerId)}`);
  if (f.category) where.push(`${category} = ${push(f.category)}`);
  if (f.sourceId) where.push(`${source} = ${push(f.sourceId)}`);
  const sql = `seen AS (
      SELECT c.id, ${at} AS at, (${at} AT TIME ZONE ${tz}) AS local_at, c.agent_user_id AS caller_id, c.voided_at IS NOT NULL AS repeat,
             (${CONVERSATION}) AS connected, ${RESULT} AS result, COALESCE(c.talk_sec, c.duration_sec, 0) AS talk, ${LENGTH_FROM} AS length_from,
             l.id AS lead_id, a.id AS account_id, CASE WHEN l.id IS NOT NULL THEN 'L' || l.id WHEN a.id IS NOT NULL THEN 'A' || a.id END AS about,
             ${category} AS category, ${source} AS source_id
        FROM crm_calls c
        LEFT JOIN opportunities o ON o.id = c.opportunity_id
        LEFT JOIN crm_leads fl ON c.lead_id IS NULL AND fl.id = o.source_lead_id AND fl.destination = 'TASKFLOW' AND fl.merged_into_id IS NULL
        LEFT JOIN crm_leads l ON l.id = COALESCE(c.lead_id, fl.id)
        LEFT JOIN accounts a ON l.id IS NULL AND a.id = COALESCE(c.account_id, o.account_id)
       WHERE ${where.join('\n         AND ')}),
    calls AS (SELECT * FROM seen WHERE NOT repeat AND about IS NOT NULL)`;
  return { sql, params, push };
}

/** The won commercial deals of the period, credited to their owner: what the Sales tile counts. */
function orderSet(f, scope) {
  const b = builder({ ...f, ownerId: f.callerId, departmentId: null, pipeline: null, campaignId: null }, scope, 'deal');
  return {
    ...b,
    from: DEAL_FROM,
    where: `${b.deal} AND o.status = 'WON' AND COALESCE(p.key, 'b2b') <> 'csr' AND ${b.inRange('o.closed_at')}`,
    value: 'CASE WHEN o.is_monetary AND o.currency = $4 THEN o.agreed_value END',
  };
}

// ---------------------------------------------------------------- breaking it down

const DIMENSIONS = {
  status: { value: "CASE WHEN l.id IS NULL THEN 'org' ELSE COALESCE(cs.id::text, 'none') END", label: "CASE WHEN l.id IS NULL THEN 'Organization, no lead' ELSE COALESCE(cs.label, 'No calling status yet') END", color: 'cs.color' },
  // only leads that are lost now
  lost: { value: "CASE WHEN l.status = 'DISQUALIFIED' THEN COALESCE(NULLIF(trim(l.disqualify_reason), ''), '—') END", label: "COALESCE(NULLIF(trim(l.disqualify_reason), ''), 'No reason given')" },
  result: { value: 'k.result', names: RESULT_LABEL },
  caller: { value: "COALESCE(k.caller_id::text, 'none')", label: "COALESCE(cu.full_name, 'Not known')" },
  owner: { value: "COALESCE(ou.id::text, 'none')", label: "COALESCE(ou.full_name, 'No owner')" },
  rating: { value: "COALESCE(l.rating::text, 'none')", names: { 5: '5 stars', 4: '4 stars', 3: '3 stars', 2: '2 stars', 1: '1 star', none: 'Not rated' }, order: 'value' },
  source: { value: "COALESCE(k.source_id::text, 'none')", label: "COALESCE(src.name, 'Not recorded')" },
  category: { value: "COALESCE(k.category, 'UNCLASSIFIED')", names: CATEGORY_LABEL },
  state: { value: "COALESCE(NULLIF(trim(COALESCE(l.state, a.state)), ''), '—')", names: { '—': 'Not recorded' } },
  // the month the lead (or organization) came in
  created: { value: "to_char(COALESCE(l.captured_at, a.created_at) AT TIME ZONE $3, 'YYYY-MM')", order: 'value desc' },
  // how many calls each had in the period
  made: { value: 'LEAST(k.made, 4)::text', names: { 1: '1 call', 2: '2 calls', 3: '3 calls', 4: '4 or more calls' }, order: 'value' },
};
export const BREAK_DOWN_BY = Object.keys(DIMENSIONS);

/** The clause giving each counted call its value for `by`; one lead field may give a call several. */
async function dimension(by, set) {
  if (by.startsWith('cf:')) {
    const key = by.slice(3);
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(key)) throw badRequest('Unknown field');
    const { rows: [field] } = await query(`SELECT key, label, options FROM crm_lead_fields WHERE key = $1 AND type IN ('SELECT', 'MULTI_SELECT')`, [key]);
    if (!field) throw badRequest('Unknown field');
    const p = set.push(key);
    const names = Object.fromEntries((field.options || []).map((o) => [o.value, o.label]));
    return {
      names: { ...names, '—': 'Not asked yet' },
      sql: `dim AS (SELECT k.id, x.v, x.v AS label, NULL::text AS color FROM calls k LEFT JOIN crm_leads l ON l.id = k.lead_id,
        LATERAL (SELECT DISTINCT jsonb_array_elements_text(CASE
          WHEN jsonb_typeof(l.custom_fields->${p}::text) = 'array' AND jsonb_array_length(l.custom_fields->${p}::text) > 0 THEN l.custom_fields->${p}::text
          WHEN jsonb_typeof(l.custom_fields->${p}::text) = 'string' AND l.custom_fields->>${p}::text <> '' THEN jsonb_build_array(l.custom_fields->>${p}::text)
          ELSE '["—"]'::jsonb END) AS v) x)`,
    };
  }
  const d = Object.hasOwn(DIMENSIONS, by) ? DIMENSIONS[by] : null;
  if (!d) throw badRequest('Unknown breakdown');
  return {
    names: d.names, order: d.order,
    sql: `dim AS (SELECT k.id, ${d.value} AS v, ${d.label || d.value} AS label, ${d.color || 'NULL::text'} AS color
        FROM (SELECT *, COUNT(*) OVER (PARTITION BY about) AS made FROM calls) k
        LEFT JOIN crm_leads l ON l.id = k.lead_id LEFT JOIN accounts a ON a.id = k.account_id
        LEFT JOIN crm_call_statuses cs ON cs.id = l.call_status_id
        LEFT JOIN users cu ON cu.id = k.caller_id LEFT JOIN users ou ON ou.id = COALESCE(l.owner_user_id, a.owner_user_id)
        LEFT JOIN crm_sources src ON src.id = k.source_id)`,
  };
}

const SPLITS = {
  // the callers with the most calls in the period; the rest together
  caller: { limit: 3 },
  result: { parts: [['CONNECTED', 'Connected'], ['NOT_CONNECTED', 'Not connected'], ['NOT_GIVEN', 'Outcome not given']] },
};

/** The calls (or the leads behind them) grouped by one thing, optionally split by caller or result. */
export async function callsBreakdown(input, scope) {
  const f = await callFilters(input);
  const by = String(input.by || 'status');
  const split = input.split ? String(input.split) : null;
  if (split && !Object.hasOwn(SPLITS, split)) throw badRequest('Unknown split');
  const set = callSet(f, scope);
  const dim = await dimension(by, set);
  const { rows } = await query(
    `WITH ${set.sql}, ${dim.sql}
     SELECT dim.v AS value, MAX(dim.label) AS label, MAX(dim.color) AS color, COUNT(*)::int AS calls, COUNT(DISTINCT k.about)::int AS leads
       FROM dim JOIN calls k ON k.id = dim.id WHERE dim.v IS NOT NULL GROUP BY dim.v`,
    set.params,
  );
  // the whole, each lead and call once, for the shares
  const { rows: [total] } = await query(
    `WITH ${set.sql}, ${dim.sql}
     SELECT COUNT(DISTINCT k.id)::int AS calls, COUNT(DISTINCT k.about)::int AS leads FROM dim JOIN calls k ON k.id = dim.id WHERE dim.v IS NOT NULL`,
    set.params,
  );
  const named = rows.map((r) => ({ ...r, label: dim.names?.[r.value] ?? r.label }));
  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  if (dim.order === 'value') named.sort((a, b) => compare(a.value, b.value));
  else if (dim.order === 'value desc') named.sort((a, b) => compare(b.value, a.value));
  else named.sort((a, b) => b.leads - a.leads || b.calls - a.calls || compare(a.label, b.label));
  let parts = null;
  if (split) {
    const { rows: pieces } = await query(
      `WITH ${set.sql}, ${dim.sql}
       SELECT dim.v AS value, ${split === 'caller' ? "COALESCE(k.caller_id::text, 'none')" : "CASE WHEN k.connected THEN 'CONNECTED' WHEN k.result = 'NOT_GIVEN' THEN 'NOT_GIVEN' ELSE 'NOT_CONNECTED' END"} AS part,
              COUNT(*)::int AS calls
         FROM dim JOIN calls k ON k.id = dim.id WHERE dim.v IS NOT NULL GROUP BY 1, 2`,
      set.params,
    );
    let group = (part) => part;
    if (split === 'result') parts = SPLITS.result.parts.map(([key, label]) => ({ key, label }));
    else {
      const { rows: top } = await query(
        `WITH ${set.sql}, ${dim.sql} SELECT COALESCE(k.caller_id::text, 'none') AS key, COALESCE(MAX(u.full_name), 'Not known') AS label, COUNT(*)::int AS calls
           FROM calls k LEFT JOIN users u ON u.id = k.caller_id GROUP BY 1 ORDER BY calls DESC, label`, set.params,
      );
      const chosen = top.slice(0, SPLITS.caller.limit).map(({ key, label }) => ({ key, label }));
      const keep = new Set(chosen.map((p) => p.key));
      parts = top.length > chosen.length ? [...chosen, { key: 'other', label: 'Everyone else' }] : chosen;
      group = (part) => (keep.has(part) ? part : 'other');
    }
    const byRow = new Map(named.map((r) => [r.value, {}]));
    for (const p of pieces) { const row = byRow.get(p.value); const key = group(p.part); row[key] = (row[key] || 0) + p.calls; }
    for (const r of named) r.parts = byRow.get(r.value);
  }
  return { by, split, total, parts, rows: named.slice(0, ROWS), more: Math.max(0, named.length - ROWS) };
}

// ---------------------------------------------------------------- totals, bars and people

export async function callsOverview(input, scope) {
  const f = await callFilters(input);
  const set = callSet(f, scope);
  const orders = orderSet(f, scope);
  const { unit, buckets } = bucketsFor(f.from, f.to);
  const slot = (col) => (unit === 'hour' ? `EXTRACT(HOUR FROM ${col})::int::text` : `to_char(${col}, 'YYYY-MM-DD')`);
  const measures = `COUNT(*)::int AS calls, COUNT(*) FILTER (WHERE connected)::int AS connected, COALESCE(SUM(talk), 0)::int AS talk_seconds`;
  const [{ rows: [t] }, { rows: [left] }, { rows: slots }, { rows: callers }, { rows: won }, { rows: sellers }] = await Promise.all([
    query(`WITH ${set.sql} SELECT ${measures}, COUNT(DISTINCT lead_id)::int AS leads, COUNT(DISTINCT account_id)::int AS organizations,
             COALESCE(SUM(talk) FILTER (WHERE length_from = 'MEASURED'), 0)::int AS talk_measured_seconds,
             COALESCE(SUM(talk) FILTER (WHERE length_from = 'TYPED'), 0)::int AS talk_typed_seconds,
             COALESCE(SUM(talk) FILTER (WHERE length_from = 'ESTIMATED'), 0)::int AS talk_estimated_seconds,
             COUNT(*) FILTER (WHERE talk > 0)::int AS timed_calls FROM calls`, set.params),
    query(`WITH ${set.sql} SELECT COUNT(*) FILTER (WHERE repeat)::int AS repeats, COUNT(*) FILTER (WHERE NOT repeat AND about IS NULL)::int AS unlinked FROM seen`, set.params),
    query(`WITH ${set.sql} SELECT ${slot('local_at')} AS slot, ${measures} FROM calls GROUP BY 1`, set.params),
    query(`WITH ${set.sql} SELECT k.caller_id AS id, MAX(u.full_name) AS full_name, MAX(u.avatar_color) AS avatar_color, ${measures}, COUNT(DISTINCT about)::int AS leads
             FROM calls k LEFT JOIN users u ON u.id = k.caller_id GROUP BY k.caller_id`, set.params),
    query(`SELECT ${slot('(o.closed_at AT TIME ZONE $3)')} AS slot, COUNT(*)::int AS orders, SUM(${orders.value}) AS sales,
                  COUNT(*) FILTER (WHERE o.is_monetary AND o.currency <> $4)::int AS other_currency
             FROM ${orders.from} WHERE ${orders.where} GROUP BY 1`, orders.params),
    query(`SELECT o.owner_user_id AS id, MAX(u.full_name) AS full_name, MAX(u.avatar_color) AS avatar_color, COUNT(*)::int AS orders, SUM(${orders.value}) AS sales
             FROM ${orders.from} LEFT JOIN users u ON u.id = o.owner_user_id WHERE ${orders.where} GROUP BY o.owner_user_id`, orders.params),
  ]);

  // days (or hours) are added up into the bars; whole paise, so the bars add up to the total exactly
  const paise = (v) => Math.round(Number(v || 0) * 100);
  const bars = buckets.map((b) => ({ ...b, calls: 0, connected: 0, talk_seconds: 0, orders: 0, sales: 0 }));
  const find = (value) => (unit === 'hour' ? bars[Number(value)] : bars.find((b) => value >= b.from && value <= b.to));
  for (const s of slots) { const b = find(s.slot); b.calls += s.calls; b.connected += s.connected; b.talk_seconds += s.talk_seconds; }
  for (const s of won) { const b = find(s.slot); b.orders += s.orders; b.sales += paise(s.sales); }

  const blank = { calls: 0, connected: 0, talk_seconds: 0, leads: 0, orders: 0, sales: 0 };
  const people = new Map();
  for (const p of callers) people.set(p.id, { ...blank, ...p });
  for (const p of sellers) people.set(p.id, { ...blank, ...p, ...people.get(p.id), orders: p.orders, sales: paise(p.sales) });
  const rupees = (v) => fmt((v / 100).toFixed(2));
  return {
    filters: { from: f.from, to: f.to, today: f.today, tz: f.tz, currency: f.currency, caller_id: f.callerId, category: f.category, source_id: f.sourceId },
    totals: {
      ...t, connect_rate: ratio(t.connected, t.calls),
      orders: won.reduce((n, s) => n + s.orders, 0), sales: rupees(won.reduce((n, s) => n + paise(s.sales), 0)),
      orders_other_currency: won.reduce((n, s) => n + s.other_currency, 0),
    },
    repeats: left.repeats,
    unlinked: left.unlinked,
    unit,
    buckets: bars.map((b) => ({ ...b, sales: rupees(b.sales) })),
    people: [...people.values()]
      .map((p) => ({ ...p, full_name: p.full_name || 'Not known', connect_rate: ratio(p.connected, p.calls), sales: rupees(p.sales) }))
      .sort((a, b) => b.calls - a.calls || b.orders - a.orders || a.full_name.localeCompare(b.full_name)),
  };
}

// ---------------------------------------------------------------- the records behind a number

/** The bar a request names; only a bar of this period, so the list is never wider than the number. */
function bucketOf(f, key) {
  if (!key) return null;
  const { buckets } = bucketsFor(f.from, f.to);
  const b = buckets.find((x) => x.key === key);
  if (!b) throw badRequest('That bar is not in this period');
  return b;
}
const inBucket = (b, col, push) => (b.hour !== undefined ? `EXTRACT(HOUR FROM ${col}) = ${push(b.hour)}::int` : `(${col})::date BETWEEN ${push(b.from)}::date AND ${push(b.to)}::date`);

/** A person's row in the People table: their id, or "none" for calls and orders with nobody on them. */
function personOf(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === 'none') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw badRequest('Unknown person');
  return n;
}

async function leadRows(f, scope, input, { limit, offset, contactDetails = true }) {
  const set = callSet(f, scope);
  const { push } = set;
  const picked = ['TRUE'];
  let dim = null;
  const bucket = bucketOf(f, input.bucket);
  if (bucket) picked.push(inBucket(bucket, 'k.local_at', push));
  if (input.by && input.value !== undefined && input.value !== '') {
    dim = await dimension(String(input.by), set);
    picked.push(`k.id IN (SELECT id FROM dim WHERE v = ${push(String(input.value))})`);
  }
  const person = personOf(input.person_id);
  if (person === null) picked.push('k.caller_id IS NULL');
  else if (person) picked.push(`k.caller_id = ${push(person)}`);
  if (input.connected === '1') picked.push('k.connected');
  const base = `WITH ${set.sql}${dim ? `, ${dim.sql}` : ''}, picked AS (SELECT k.* FROM calls k WHERE ${picked.join(' AND ')})`;
  const { rows: [total] } = await query(
    `${base} SELECT COUNT(*)::int AS calls, COUNT(DISTINCT lead_id)::int AS leads, COUNT(DISTINCT account_id)::int AS organizations FROM picked`, set.params,
  );
  const visibleLead = scopeCondition(scope, 'lead', 'l', push);
  const visibleAccount = scopeCondition(scope, 'account', 'a', push);
  const order = input.sort === 'talk' ? 'g.talk_seconds DESC, g.last_at DESC, g.about' : 'g.last_at DESC, g.about';
  const { rows } = await query(
    `${base}, g AS (SELECT about, MAX(lead_id) AS lead_id, MAX(account_id) AS account_id, COUNT(*)::int AS calls, COUNT(*) FILTER (WHERE connected)::int AS connected,
                           SUM(talk)::int AS talk_seconds, MAX(at) AS last_at,
                           (array_agg(result ORDER BY at DESC, id DESC))[1] AS last_result, (array_agg(caller_id ORDER BY at DESC, id DESC))[1] AS last_caller_id
                      FROM picked GROUP BY about)
     SELECT g.lead_id, g.account_id, g.calls, g.connected, g.talk_seconds, g.last_at, g.last_result, g.last_caller_id, cu.full_name AS last_caller_name,
            COALESCE(l.organization_name, l.contact_name, ${contactDetails ? 'l.phone, l.email, ' : ''}l.ref, a.name) AS name, l.ref, l.contact_name, l.state,
            COALESCE(l.category, a.lead_category) AS category, cs.label AS call_status_label, cs.color AS call_status_color, ou.full_name AS owner_name, src.name AS source_name,
            ${contactDetails ? 'l.phone,' : ''}
            COALESCE(CASE WHEN l.id IS NOT NULL THEN ${visibleLead} ELSE ${visibleAccount} END, FALSE) AS can_open
       FROM g LEFT JOIN crm_leads l ON l.id = g.lead_id LEFT JOIN accounts a ON a.id = g.account_id
       LEFT JOIN crm_call_statuses cs ON cs.id = l.call_status_id LEFT JOIN users cu ON cu.id = g.last_caller_id
       LEFT JOIN users ou ON ou.id = COALESCE(l.owner_user_id, a.owner_user_id)
       LEFT JOIN crm_sources src ON src.id = COALESCE(l.original_source_id, l.source_id, a.original_source_id)
      ORDER BY ${order} LIMIT ${push(limit)}::int OFFSET ${push(offset)}::int`,
    set.params,
  );
  return { total: { ...total, records: total.leads + total.organizations }, rows: rows.map((r) => ({ ...r, last_result_label: RESULT_LABEL[r.last_result] })) };
}

async function orderRows(f, scope, input, { limit, offset }) {
  const set = orderSet(f, scope);
  const { push } = set;
  const where = [set.where];
  const bucket = bucketOf(f, input.bucket);
  if (bucket) where.push(inBucket(bucket, '(o.closed_at AT TIME ZONE $3)', push));
  const person = personOf(input.person_id);
  if (person === null) where.push('o.owner_user_id IS NULL');
  else if (person) where.push(`o.owner_user_id = ${push(person)}`);
  const { rows: [total] } = await query(`SELECT COUNT(*)::int AS records, SUM(${set.value}) AS sales FROM ${set.from} WHERE ${where.join(' AND ')}`, set.params);
  const { rows } = await query(
    `SELECT o.id, o.name, o.account_id, a.name AS account_name, o.agreed_value, o.currency, o.is_monetary, o.closed_at, o.owner_user_id, u.full_name AS owner_name, TRUE AS can_open
       FROM ${set.from} LEFT JOIN users u ON u.id = o.owner_user_id
      WHERE ${where.join(' AND ')} ORDER BY o.closed_at DESC, o.id DESC LIMIT ${push(limit)}::int OFFSET ${push(offset)}::int`,
    set.params,
  );
  return { total: { records: total.records, orders: total.records, sales: fmt(total.sales ?? 0) }, rows };
}

/**
 * The leads behind a number (or, with kind=orders, the won deals), newest call
 * first. A number is named by its bar (`bucket`), its breakdown row (`by` and
 * `value`) or its person (`person_id`, with `connected=1` for their connected calls).
 */
export async function callsBehind(input, scope) {
  const f = await callFilters(input);
  const offset = Math.min(Math.max(Math.trunc(Number(input.offset)) || 0, 0), 100_000);
  const kind = input.kind === 'orders' ? 'orders' : 'leads';
  const r = await (kind === 'orders' ? orderRows : leadRows)(f, scope, input, { limit: PAGE, offset });
  return { kind, currency: f.currency, ...r, offset, page_size: PAGE };
}

/** The same list, whole, as a table; phone numbers only for people who may export them. */
export async function callsExport(input, scope, { sensitive = false } = {}) {
  const f = await callFilters(input);
  const kind = input.kind === 'orders' ? 'orders' : 'leads';
  const r = await (kind === 'orders' ? orderRows : leadRows)(f, scope, input, { limit: EXPORT_LIMIT, offset: 0, contactDetails: sensitive });
  if (r.total.records > EXPORT_LIMIT) throw badRequest('More than 10,000 records match; choose a shorter period and export in parts');
  const local = (v) => (v ? new Intl.DateTimeFormat('en-CA', { timeZone: f.tz, dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' }).format(new Date(v)).replace(',', '') : '');
  const cols = kind === 'orders'
    ? [['Deal', (d) => d.name], ['Organization', (d) => d.account_name], ['Owner', (d) => d.owner_name], ['Agreed value', (d) => (d.agreed_value === null ? '' : Number(d.agreed_value))],
      ['Currency', (d) => d.currency], ['Won on', (d) => local(d.closed_at)]]
    : [['Ref', (l) => l.ref], ['Name', (l) => l.name], ['Contact', (l) => l.contact_name], ...(sensitive ? [['Phone', (l) => (l.can_open ? l.phone : '')]] : []),
      ['Status', (l) => l.call_status_label], ['Category', (l) => CATEGORY_LABEL[l.category] || l.category], ['State', (l) => l.state], ['Owner', (l) => l.owner_name], ['Source', (l) => l.source_name],
      ['Calls', (l) => l.calls], ['Connected calls', (l) => l.connected], ['Talk time (seconds)', (l) => l.talk_seconds],
      ['Last call', (l) => local(l.last_at)], ['Last call result', (l) => l.last_result_label], ['Last called by', (l) => l.last_caller_name]];
  return {
    kind, from: f.from, to: f.to, header: cols.map(([h]) => h), rows: r.rows.map((row) => cols.map(([, get]) => get(row) ?? '')),
    textColumns: cols.map(([h], i) => (h === 'Phone' ? i : -1)).filter((i) => i >= 0),
  };
}
