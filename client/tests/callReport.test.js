import test from 'node:test';
import assert from 'node:assert/strict';
import {
  baseQuery, bucketName, bucketTick, moneyShort, movePeriod, parseSelection, periodLabel, periodRange, readView, recordsQuery, rowSelection, scaleFor,
  shownBuckets, talkWords, whoSelection, writeView,
} from '../src/lib/callReport.js';

const today = '2026-12-29';
const view = (over = {}) => ({ ...readView(new URLSearchParams(), { today }), ...over });

test('a week is Monday to Sunday, also across New Year', () => {
  for (const day of ['2026-12-28', '2026-12-29', '2027-01-03']) assert.deepEqual(periodRange({ period: 'week', day }), { from: '2026-12-28', to: '2027-01-03' }, day);
  assert.deepEqual(periodRange({ period: 'week', day: '2027-01-04' }), { from: '2027-01-04', to: '2027-01-10' });
});

test('a month ends on its own last day, and a year is the financial year', () => {
  assert.deepEqual(periodRange({ period: 'month', day: '2028-02-10' }), { from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual(periodRange({ period: 'month', day: '2026-12-31' }), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(periodRange({ period: 'year', day: '2027-03-31' }), { from: '2026-04-01', to: '2027-03-31' });
  assert.deepEqual(periodRange({ period: 'year', day: '2027-04-01' }), { from: '2027-04-01', to: '2028-03-31' });
  assert.deepEqual(periodRange({ period: 'year', day: '2026-06-15' }, { fyStartMonth: 1 }), { from: '2026-01-01', to: '2026-12-31' });
});

test('moving back and on goes one period at a time and stops at today', () => {
  const step = (period, day, dir) => periodRange({ period, day: movePeriod({ period, day }, dir, { today }) });
  assert.deepEqual(step('day', today, -1), { from: '2026-12-28', to: '2026-12-28' });
  assert.deepEqual(step('week', today, -1), { from: '2026-12-21', to: '2026-12-27' });
  assert.deepEqual(step('month', '2026-03-31', -1), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(step('year', today, -1), { from: '2025-04-01', to: '2026-03-31' });
  assert.deepEqual(step('month', '2026-11-05', 1), { from: '2026-12-01', to: '2026-12-31' });
  assert.equal(movePeriod({ period: 'week', day: today }, 1, { today }), today);
  assert.equal(movePeriod({ period: 'month', day: '2026-12-01' }, 1, { today }), today);
});

test('periods and bars are named as people say them', () => {
  assert.equal(periodLabel(view({ period: 'day' }), { today }), 'Today, 29 Dec');
  assert.equal(periodLabel(view({ period: 'day', day: '2026-12-28' }), { today }), 'Yesterday, 28 Dec');
  assert.equal(periodLabel(view({ period: 'day', day: '2025-12-29' }), { today }), 'Mon, 29 Dec 2025');
  assert.equal(periodLabel(view(), { today }), '28 Dec – 3 Jan');
  assert.equal(periodLabel(view({ day: '2025-12-30' }), { today }), '29 Dec 2025 – 4 Jan');
  assert.equal(periodLabel(view({ period: 'month' }), { today }), 'Dec 2026');
  assert.equal(periodLabel(view({ period: 'year' }), { today }), 'Apr 2026 – Mar 2027');
  assert.equal(bucketName({ hour: 11 }, 'hour'), '11 am – 12 pm');
  assert.equal(bucketName({ hour: 23 }, 'hour'), '11 pm – 12 am');
  const day = { from: '2026-12-28', to: '2026-12-28' };
  assert.equal(bucketName(day, 'day'), 'Mon 28 Dec');
  assert.equal(bucketTick(day, 'day', 0, 7), 'Mon 28');
  assert.equal(bucketTick(day, 'day', 27, 31), '');
  assert.equal(bucketTick({ from: '2026-12-25' }, 'day', 24, 31), '25');
});

test('a day shows office hours, and any other hour with a call or an order in it', () => {
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, calls: 0, orders: 0 }));
  assert.deepEqual([shownBuckets(hours, 'hour')[0].hour, shownBuckets(hours, 'hour').at(-1).hour], [9, 18]);
  hours[7].calls = 1; hours[21].orders = 1;
  assert.deepEqual([shownBuckets(hours, 'hour')[0].hour, shownBuckets(hours, 'hour').at(-1).hour], [7, 21]);
});

test('the scale starts at nothing, clears the tallest bar and counts in whole steps', () => {
  assert.deepEqual(scaleFor(0, 'calls'), { top: 1, ticks: [0] });
  assert.deepEqual(scaleFor(1, 'calls').ticks, [0, 1]);
  assert.deepEqual(scaleFor(31, 'calls').ticks, [0, 10, 20, 30, 40]);
  assert.deepEqual(scaleFor(3300, 'talk').ticks, [0, 900, 1800, 2700, 3600]);
  for (const measure of ['calls', 'talk', 'sales']) {
    for (const max of [1, 2, 3, 7, 9, 11, 23, 99, 101, 1234, 99999, 32500, 7654321]) {
      const { top, ticks } = scaleFor(max, measure);
      assert.ok(top >= max && ticks.length <= 6 && ticks.length >= 2, `${measure} ${max}: ${ticks}`);
      assert.ok(ticks.every(Number.isInteger) && ticks[0] === 0 && ticks.at(-1) === top, `${measure} ${max}`);
    }
  }
});

test('talk time and money in short', () => {
  assert.deepEqual([0, 45, 60, 3570, 3600, 5100].map(talkWords), ['0m', '45s', '1m', '1h', '1h', '1h 25m']);
  assert.deepEqual([0, 900, 32500, 243000, 12500000].map((n) => moneyShort(n)), ['₹0', '₹900', '₹32.5K', '₹2.43L', '₹1.25Cr']);
  assert.equal(moneyShort(1500, 'USD'), 'USD 1.5K');
});

test('the address brings back the same view, and says only what was changed', () => {
  assert.equal(writeView(new URLSearchParams('tab=reports&report=calls'), view(), { today }).toString(), 'tab=reports&report=calls');
  for (const over of [
    { period: 'month', day: '2026-10-05', measure: 'talk', caller: '4', category: 'FPO', source: '9', by: 'cf:service_needed', count: 'calls', split: 'caller', sel: 'bar:d:2026-10-05:2026-10-05' },
    { period: 'custom', from: '2026-11-01', to: '2026-11-15', sel: rowSelection('lost', 'Price | too: high & more') },
    { sel: whoSelection(null, 'orders') }, { sel: 'all' },
  ]) {
    const address = writeView(new URLSearchParams('tab=reports'), view(over), { today }).toString();
    assert.deepEqual(readView(new URLSearchParams(address), { today }), view(over), address);
  }
});

test('a link to something selected keeps its date, so it opens the same thing next week', () => {
  const address = writeView(new URLSearchParams(), view({ sel: 'bar:d:2026-12-28:2026-12-28' }), { today });
  assert.equal(readView(address, { today: '2027-01-09' }).day, today);
});

test('an address that makes no sense opens the usual view', () => {
  const odd = new URLSearchParams('period=decade&day=2026-02-31&show=x&caller=me&by=nothing&count=x&split=owner&sel=row:nothing|1&category=<b>');
  assert.deepEqual(readView(odd, { today }), view());
  assert.equal(readView(new URLSearchParams('day=2099-01-01'), { today }).day, today, 'nothing past today');
  const swapped = readView(new URLSearchParams('period=custom&from=2026-12-10&to=2026-12-01'), { today });
  assert.deepEqual([swapped.from, swapped.to], ['2026-12-01', '2026-12-10']);
  for (const bad of ['', 'bar:', 'who:x:calls', 'who:3:money', 'row:status|']) assert.equal(parseSelection(bad), null, bad);
});

test('the list asked for is the one behind what was clicked', () => {
  assert.deepEqual(recordsQuery(view()), { kind: 'leads' });
  assert.deepEqual(recordsQuery(view({ measure: 'talk' })), { kind: 'leads', sort: 'talk' });
  assert.deepEqual(recordsQuery(view({ measure: 'sales', sel: 'bar:h:10' })), { kind: 'orders', bucket: 'h:10' });
  // the breakdown is always of calls, and a person's number is what it says, whichever tile is on
  assert.deepEqual(recordsQuery(view({ measure: 'sales', sel: 'row:status|4' })), { kind: 'leads', by: 'status', value: '4' });
  assert.deepEqual(recordsQuery(view({ measure: 'sales', sel: 'who:7:connected' })), { kind: 'leads', person_id: '7', connected: '1' });
  assert.deepEqual(recordsQuery(view({ sel: 'who:7:orders' })), { kind: 'orders', person_id: '7' });
  assert.deepEqual(baseQuery(view({ caller: '7' }), { fyStartMonth: 4, currency: 'INR' }), { from: '2026-12-28', to: '2027-01-03', currency: 'INR', caller_id: '7', category: '', source_id: '' });
});
