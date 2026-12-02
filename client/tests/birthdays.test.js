import test from 'node:test';
import assert from 'node:assert/strict';
import { anniversaryOf, birthdayBody, birthdayWords, daysIn, inDaysWords, yearsWords } from '../src/lib/birthdays.js';

test('birthday words never show the year unless asked; real days per month', () => {
  assert.equal(birthdayWords({ month: 8, day: 14, year: 1994 }), '14 August');
  assert.equal(birthdayWords({ month: 8, day: 14, year: 1994 }, { withYear: true }), '14 August 1994');
  assert.equal(birthdayWords({ month: 8 }), '');
  assert.equal(daysIn(2), 29);
  assert.equal(daysIn(4), 30);
  assert.equal(daysIn(''), 31);
  assert.equal(inDaysWords(0), 'Today');
  assert.equal(inDaysWords(1), 'Tomorrow');
  assert.equal(inDaysWords(5), 'in 5 days');
});

test('a form birthday becomes the API body, empty as nulls', () => {
  assert.deepEqual(birthdayBody({ month: '3', day: '4', year: '' }), { month: 3, day: 4, year: null });
  assert.deepEqual(birthdayBody({ month: '', day: '4', year: '1990' }), { month: null, day: null, year: null });
  assert.deepEqual(birthdayBody({ month: '2', day: '29', year: '1996' }), { month: 2, day: 29, year: 1996 });
});

test('a work anniversary from the joining date: the next one and the years then', () => {
  assert.equal(yearsWords(1), '1 year');
  assert.equal(yearsWords(5), '5 years');
  assert.deepEqual(anniversaryOf('2021-09-14', '2026-09-01'), { joined: '14 September 2021', day: '14 September', year: 2026, years: 5 });
  assert.deepEqual(anniversaryOf('2021-09-14', '2026-09-14'), { joined: '14 September 2021', day: '14 September', year: 2026, years: 5 }, 'today counts');
  assert.equal(anniversaryOf('2021-09-14', '2026-09-15').year, 2027, 'after the day: next year');
  assert.equal(anniversaryOf('2026-03-01', '2026-06-01').years, 1);
  assert.equal(anniversaryOf(null, '2026-06-01'), null);
});

