/**
 * Reports → Calls: the small decisions the screen makes, kept apart from it so
 * they can be tested: which days a period covers, moving to the one before or
 * after, what a bar is called, the scale of the chart, and the address that
 * brings a person back to the same view.
 *
 * Days are plain "2026-12-28" strings in the CRM's own calendar, never a Date
 * in the browser's timezone, so the week on screen is the week the server counts.
 */

const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ms = (day) => Date.parse(`${day}T00:00:00Z`);
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const date = (y, m, d) => iso(Date.UTC(y, m, d));
const parts = (day) => day.split('-').map(Number);
export const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(ms(v)) && iso(ms(v)) === v;

export const PERIODS = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['custom', 'Custom']];
export const MEASURES = ['calls', 'talk', 'sales'];
export const BREAK_DOWN = [
  ['status', 'Lead status'], ['lost', 'Lost reason'], ['result', 'Call result'], ['caller', 'Caller'], ['owner', 'Lead owner'], ['rating', 'Rating'],
  ['source', 'Source'], ['category', 'Category'], ['state', 'State'], ['created', 'Month the lead came in'], ['made', 'Number of calls made'],
];

/** The first and last day a period covers. A week is Monday to Sunday; a year is the financial year. */
export function periodRange({ period, day, from, to }, { fyStartMonth = 4 } = {}) {
  const [y, m] = parts(day);
  if (period === 'custom') return { from, to };
  if (period === 'day') return { from: day, to: day };
  if (period === 'month') return { from: date(y, m - 1, 1), to: date(y, m, 0) };
  if (period === 'year') {
    const start = m >= fyStartMonth ? y : y - 1;
    return { from: date(start, fyStartMonth - 1, 1), to: date(start + 1, fyStartMonth - 1, 0) };
  }
  const monday = ms(day) - ((new Date(ms(day)).getUTCDay() + 6) % 7) * DAY_MS;
  return { from: iso(monday), to: iso(monday + 6 * DAY_MS) };
}

/** The day to stand on after moving one period back (-1) or on (+1); never past today. */
export function movePeriod(state, direction, { fyStartMonth = 4, today }) {
  const { from, to } = periodRange(state, { fyStartMonth });
  const next = direction < 0 ? iso(ms(from) - DAY_MS) : iso(ms(to) + DAY_MS);
  return next > today ? today : next;
}

const dayMonth = (day) => { const [, m, d] = parts(day); return `${d} ${MONTHS[m - 1]}`; };
const weekday = (day) => WEEKDAYS[new Date(ms(day)).getUTCDay()];
const withYear = (day, today) => (day.slice(0, 4) === today.slice(0, 4) ? dayMonth(day) : `${dayMonth(day)} ${day.slice(0, 4)}`);

/** "Today, 29 Dec", "28 Dec – 3 Jan", "December 2026", "Apr 2026 – Mar 2027". */
export function periodLabel(state, { fyStartMonth = 4, today }) {
  const { from, to } = periodRange(state, { fyStartMonth });
  const monthYear = (day) => { const [y, m] = parts(day); return `${MONTHS[m - 1]} ${y}`; };
  if (state.period === 'day') return `${from === today ? 'Today' : from === iso(ms(today) - DAY_MS) ? 'Yesterday' : weekday(from)}, ${withYear(from, today)}`;
  if (state.period === 'month') return monthYear(from);
  if (state.period === 'year') return `${monthYear(from)} – ${monthYear(to)}`;
  // the years are said once either end is not in this one, except for the week New Year falls in
  const near = Math.abs(ms(today) - ms(from)) < 8 * DAY_MS;
  return near ? `${dayMonth(from)} – ${dayMonth(to)}` : `${withYear(from, today)} – ${withYear(to, today)}`;
}

const hourName = (h) => `${((h + 11) % 12) + 1} ${h < 12 ? 'am' : 'pm'}`;
export const UNIT_NAME = { hour: 'hour', day: 'day', week: 'week', month: 'month' };

/** A bar's name in full ("Mon 28 Dec", "10–11 am"), as the tooltip and the list say it. */
export function bucketName(b, unit) {
  if (unit === 'hour') return `${hourName(b.hour)} – ${hourName((b.hour + 1) % 24)}`;
  if (unit === 'day') return `${weekday(b.from)} ${dayMonth(b.from)}`;
  if (unit === 'month') { const [y, m] = parts(b.from); return `${MONTHS[m - 1]} ${y}`; }
  return `${dayMonth(b.from)} – ${dayMonth(b.to)}`;
}

/** The short name under a bar; blank where the names would run into each other. */
export function bucketTick(b, unit, index, count) {
  if (unit === 'hour') return count <= 14 || index % 3 === 0 ? hourName(b.hour) : '';
  if (unit === 'month') return count <= 12 || index % Math.ceil(count / 12) === 0 ? MONTHS[parts(b.from)[1] - 1] : '';
  if (unit === 'week') return count <= 9 || index % 3 === 0 ? dayMonth(b.from) : '';
  const d = parts(b.from)[2];
  if (count <= 7) return `${weekday(b.from)} ${d}`;
  return index === 0 || d % 5 === 0 ? String(d) : '';
}

/** A day's bars: office hours, stretched to take in any hour with something in it. */
export function shownBuckets(buckets, unit) {
  if (unit !== 'hour') return buckets;
  const busy = buckets.filter((b) => b.calls || b.orders).map((b) => b.hour);
  const first = Math.min(9, ...busy);
  const last = Math.max(18, ...busy);
  return buckets.filter((b) => b.hour >= first && b.hour <= last);
}

/** The chart's grid lines: from nothing to just above the tallest bar, in steps people count in. */
export function scaleFor(max, measure) {
  if (!(max > 0)) return { top: 1, ticks: [0] };
  let step;
  if (measure === 'talk') {
    // seconds: 1, 2, 5, 10, 15, 30 minutes, then hours
    step = [60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 18000, 36000, 72000, 180000, 360000].find((s) => s * 4 >= max) || Math.ceil(max / 4 / 360000) * 360000;
  } else {
    const rough = Math.max(max / 4, 1);
    const power = 10 ** Math.floor(Math.log10(rough));
    step = [1, 2, 2.5, 5, 10].map((k) => k * power).find((s) => s >= rough && Number.isInteger(s));
  }
  const top = step * Math.ceil(max / step);
  return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) };
}

/** "1h 25m", "43m", "50s": a total, to the minute. */
export function talkWords(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s > 0 && s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}m` : ''}` : `${m}m`;
}

/** "₹32.5K", "₹2.43L": money where there is no room for all of it. */
export function moneyShort(value, currency = 'INR') {
  const n = Number(value) || 0;
  const cut = (v, unit) => `${Number(v.toFixed(v < 100 ? 2 : 0))}${unit}`;
  const text = currency === 'INR'
    ? (n >= 1e7 ? cut(n / 1e7, 'Cr') : n >= 1e5 ? cut(n / 1e5, 'L') : n >= 1e3 ? cut(n / 1e3, 'K') : String(Math.round(n)))
    : (n >= 1e6 ? cut(n / 1e6, 'M') : n >= 1e3 ? cut(n / 1e3, 'K') : String(Math.round(n)));
  return currency === 'INR' ? `₹${text}` : `${currency} ${text}`;
}

export const count = (n, word) => `${Number(n).toLocaleString('en-IN')} ${word}${Number(n) === 1 ? '' : 's'}`;
export const share = (n, total) => (total ? `${Math.round((n / total) * 100)}%` : '—');

// ---------------------------------------------------------------- the address

/*
 * What is chosen, as it is written in the address. A choice left as it was is
 * not written, so a plain link stays short.
 *   sel   all                       everything in the period (a phone's "See all")
 *         bar:<bar>                 one bar of the chart
 *         row:<break down by>|<v>   one row of the breakdown
 *         who:<person>:<number>     one number of the People table
 */
const NUMBERS = ['calls', 'connected', 'orders'];
const validBy = (v) => BREAK_DOWN.some(([k]) => k === v) || /^cf:[a-z][a-z0-9_]{1,40}$/.test(v || '');

export function parseSelection(text) {
  if (text === 'all') return { type: 'all' };
  const [, type, rest] = /^(bar|row|who):(.+)$/s.exec(text || '') || [];
  if (type === 'bar') return { type, bucket: rest };
  if (type === 'row') {
    const cut = rest.indexOf('|');
    const by = rest.slice(0, cut);
    return cut > 0 && validBy(by) && rest.length > cut + 1 ? { type, by, value: rest.slice(cut + 1) } : null;
  }
  if (type === 'who') {
    const [person, number] = rest.split(':');
    return /^(\d+|none)$/.test(person) && NUMBERS.includes(number) ? { type, person, number } : null;
  }
  return null;
}
export const barSelection = (key) => `bar:${key}`;
export const rowSelection = (by, value) => `row:${by}|${value}`;
export const whoSelection = (person, number) => `who:${person ?? 'none'}:${number}`;

/** The view the address asks for; anything it gets wrong falls back to the usual. */
export function readView(params, { today }) {
  const get = (k) => params.get(k) || '';
  const one = (v, list, usual) => (list.includes(v) ? v : usual);
  const period = one(get('period'), PERIODS.map(([k]) => k), 'week');
  const day = isDay(get('day')) && get('day') <= today ? get('day') : today;
  let from = isDay(get('from')) ? get('from') : `${today.slice(0, 8)}01`;
  let to = isDay(get('to')) ? get('to') : today;
  if (from > to) [from, to] = [to, from];
  const digits = (v) => (/^\d+$/.test(v) ? v : '');
  return {
    period, day, from, to,
    measure: one(get('show'), MEASURES, 'calls'),
    caller: digits(get('caller')), category: /^[A-Z0-9_]+$/.test(get('category')) ? get('category') : '', source: digits(get('source')),
    by: validBy(get('by')) ? get('by') : 'status', count: one(get('count'), ['leads', 'calls'], 'leads'), split: one(get('split'), ['caller', 'result'], ''),
    sel: parseSelection(get('sel')) ? get('sel') : '',
  };
}

const KEYS = ['period', 'day', 'from', 'to', 'show', 'caller', 'category', 'source', 'by', 'count', 'split', 'sel'];

/** The address for a view, keeping whatever else is in it (the tab). */
export function writeView(params, view, { today }) {
  const next = new URLSearchParams(params);
  for (const k of KEYS) next.delete(k);
  const set = (k, v, usual) => { if (v && v !== usual) next.set(k, v); };
  set('period', view.period, 'week');
  if (view.period === 'custom') { next.set('from', view.from); next.set('to', view.to); } else set('day', view.day, view.sel ? '' : today); // a link to one bar still finds it next week
  set('show', view.measure, 'calls');
  set('caller', view.caller); set('category', view.category); set('source', view.source);
  set('by', view.by, 'status'); set('count', view.count, 'leads'); set('split', view.split);
  set('sel', view.sel);
  return next;
}

/** What the server is asked for: the period and filters every part of the page shares. */
export function baseQuery(view, options) {
  const { from, to } = periodRange(view, options);
  return { from, to, currency: options.currency, caller_id: view.caller, category: view.category, source_id: view.source };
}

/** And the list: which records are behind what is selected. */
export function recordsQuery(view) {
  const sel = parseSelection(view.sel);
  const orders = sel?.type === 'who' ? sel.number === 'orders' : sel?.type !== 'row' && view.measure === 'sales';
  const plain = !sel || sel.type === 'all';
  return {
    kind: orders ? 'orders' : 'leads',
    ...(plain && view.measure === 'talk' ? { sort: 'talk' } : {}),
    ...(sel?.type === 'bar' ? { bucket: sel.bucket } : {}),
    ...(sel?.type === 'row' ? { by: sel.by, value: sel.value } : {}),
    ...(sel?.type === 'who' ? { person_id: sel.person, ...(sel.number === 'connected' ? { connected: '1' } : {}) } : {}),
  };
}
