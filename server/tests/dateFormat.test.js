import test from 'node:test';
import assert from 'node:assert/strict';
import { dateFormat, dateTimeFormat } from '../../shared/dateFormat.js';
import { clock, healthLabel } from '../../shared/deadlineHealth.js';
import { zonedInstant } from '../src/services/sales/core.js';
import { dateIn, secondsInto } from '../src/services/attendance.js';

test('one formatter is kept per locale and options', () => {
  const options = { timeZone: 'Asia/Kolkata', day: 'numeric' };
  assert.equal(dateFormat('en-GB', options), dateFormat('en-GB', { ...options }));
  assert.notEqual(dateFormat('en-GB', options), dateFormat('en-IN', options));
  assert.notEqual(dateFormat('en-GB', options), dateFormat('en-GB', { ...options, timeZone: 'UTC' }));
  assert.throws(() => dateFormat('en-GB', { timeZone: 'Not/AZone' }), RangeError);
});

test('dateTimeFormat writes what toLocaleString does', () => {
  const at = new Date('2026-12-28T20:15:09Z');
  for (const locale of ['en-US', 'en-IN', 'sv-SE']) {
    for (const timeZone of ['Asia/Kolkata', 'UTC', 'America/New_York']) {
      assert.equal(dateTimeFormat(locale, timeZone).format(at), at.toLocaleString(locale, { timeZone }));
    }
  }
});

test('zonedInstant: local wall-clock times, daylight saving, and a date that is not one', () => {
  assert.equal(zonedInstant('2026-12-28', '09:30', 'Asia/Kolkata').toISOString(), '2026-12-28T04:00:00.000Z');
  assert.equal(zonedInstant('2026-07-01', '09:30', 'America/New_York').toISOString(), '2026-07-01T13:30:00.000Z');
  assert.ok(Number.isNaN(zonedInstant('nonsense', '09:30').getTime()));
});

test('working through many rows does not build a formatter for each', (t) => {
  const Original = Intl.DateTimeFormat;
  let built = 0;
  Intl.DateTimeFormat = new Proxy(Original, { construct(target, args) { built += 1; return new target(...args); } });
  t.after(() => { Intl.DateTimeFormat = Original; });

  const now = new Date('2026-12-28T06:00:00Z');
  const c = clock(now);
  for (let i = 0; i < 500; i += 1) {
    const due = new Date(now.getTime() + (i - 100) * 3_600_000);
    healthLabel({ stage: 'todo', due_date: due }, c);
    zonedInstant(dateIn('Asia/Kolkata', due), '09:30');
    secondsInto('2026-12-28', due, 'Asia/Kolkata');
  }
  assert.ok(built < 20, `${built} formatters built for 500 rows`);
});
