import test from 'node:test';
import assert from 'node:assert/strict';
import { matchWords } from '../src/lib/sales.js';

const say = (o) => { const w = matchWords({ tab: 'All', narrowed: true, of: 240, ...o }); return [w.main, w.rest].filter(Boolean).join(' '); };

test('the line above the lead list says how many leads match', () => {
  assert.equal(say({ total: 12 }), '12 leads match of 240 in All');
  assert.equal(say({ total: 1 }), '1 lead matches of 240 in All');
  assert.equal(say({ total: 0 }), 'No leads match of 240 in All');
  assert.equal(say({ total: 0, of: 0, tab: 'Won' }), 'No leads match of 0 in Won');
});

test('without a search or filter it is just the number; a view with no number of its own says only what matches', () => {
  assert.equal(say({ total: 240, narrowed: false }), '240 leads');
  assert.equal(say({ total: 1, narrowed: false }), '1 lead');
  assert.equal(say({ total: 0, narrowed: false }), 'No leads');
  assert.equal(say({ total: 3, of: undefined, tab: 'Nurture' }), '3 leads match');
});
