/**
 * 2.0, all chats: the WA-JS adapter's normalizing against made-up WA-JS
 * objects, and the all-chats engine's rules (a grant per chat, not-a-lead
 * answers kept, one chat at a time, pacing, failures and retries). No browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import '../cache.js';
import '../allchats.js';

globalThis.__TFWA_ADAPTER_TEST__ = true;
await import('../wa-adapter.js');

const T = globalThis.TFWA;
const { createAdapter } = globalThis.TFWAAdapter;
const A = '919800000001';
const B = '919800000002';
const C = '919800000003';
const LID = '123456789012345@lid';
const NOW = Date.UTC(2026, 11, 19, 10, 0);

// ---------------------------------------------------------------- a stand-in for WA-JS

const wid = (s) => ({ _serialized: s, user: s.split('@')[0], server: s.split('@')[1] });
let seq = 0;
function msg({ chat = `${A}@c.us`, fromMe = false, type = 'chat', body = 'hello', caption, t = NOW / 1000 - 60, id, isNewMsg = true, filename, extra = {} } = {}) {
  seq += 1;
  const key = { fromMe, remote: wid(chat), id: id || `3EB0${String(seq).padStart(16, '0')}` };
  key._serialized = `${fromMe}_${chat}_${key.id}`;
  return { id: key, type, body, caption, t, isNewMsg, filename, isGroupMsg: chat.endsWith('@g.us'), ...extra };
}

function fakeWPP({ chats = [], messages = {}, contacts = {}, lids = {} } = {}) {
  const listeners = {};
  const calls = [];
  const W = {
    version: '4.8.6',
    isReady: true,
    loader: { onReady: (fn) => fn() },
    on: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
    emit: (ev, x) => (listeners[ev] || []).forEach((fn) => fn(x)),
    chat: {
      list: async (opts) => { calls.push(['chat.list', opts]); return chats; },
      getMessages: async (id, opts) => {
        calls.push(['chat.getMessages', id, opts]);
        const all = [...(messages[id] || [])].sort((a, b) => a.t - b.t);
        let end = all.length;
        if (opts.id) end = all.findIndex((m) => m.id._serialized === opts.id);
        return all.slice(Math.max(0, end - opts.count), end);
      },
      // never to be called by the adapter
      sendTextMessage: () => { throw new Error('sent!'); },
      markIsRead: () => { throw new Error('read!'); },
      openChatBottom: () => { throw new Error('opened!'); },
    },
    contact: {
      get: async (id) => contacts[id] || undefined,
      getPnLidEntry: async (id) => (lids[id] ? { lid: wid(id), phoneNumber: wid(`${lids[id]}@c.us`) } : {}),
    },
  };
  return { W, calls };
}

function adapterWith(W, { now = () => NOW } = {}) {
  const posts = [];
  const timers = [];
  const a = createAdapter({
    getWPP: () => W, post: (t, d) => posts.push({ t, ...d }), now, setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimer: () => {}, sleep: async () => {},
  });
  return { a, posts, timers };
}

test('adapter: a one-to-one text, a lid resolved to its number, media captions, documents', async () => {
  const { W } = fakeWPP({ contacts: { [`${A}@c.us`]: { isMyContact: true, name: 'Asha Farm', pushname: 'asha' } }, lids: { [LID]: B } });
  const { a } = adapterWith(W);
  a.start();
  assert.equal(a.status.state, 'ready');
  const r1 = await a.normalize(msg({ body: 'Is the kit in stock?' }), { isNew: true });
  assert.deepEqual(r1.chat, { saved: true, name: 'Asha Farm' });
  assert.equal(r1.record.number, A);
  assert.equal(r1.record.fromMe, false);
  assert.equal(r1.record.kind, 'TEXT');
  assert.equal(r1.record.body, 'Is the kit in stock?');
  assert.equal(r1.record.at, NOW - 60000);
  assert.equal(r1.record.isNew, true);
  const r2 = await a.normalize(msg({ chat: LID, fromMe: true, type: 'image', body: '/9j/4AAQSkZJRgABAQ…', caption: 'the label' }));
  assert.equal(r2.record.number, B);
  assert.equal(r2.record.fromMe, true);
  assert.equal(r2.record.kind, 'IMAGE');
  assert.equal(r2.record.body, 'the label', 'a media body is its preview picture: only the caption is text');
  assert.deepEqual(r2.chat, { saved: false, name: null });
  const r3 = await a.normalize(msg({ type: 'document', body: 'xx', filename: 'quote.pdf' }));
  assert.equal(r3.record.kind, 'DOCUMENT');
  assert.equal(r3.record.fileName, 'quote.pdf');
  assert.equal(r3.record.body, null);
  const r4 = await a.normalize(msg({ type: 'ptt' }));
  assert.equal(r4.record.kind, 'AUDIO');
  const r5 = await a.normalize(msg({ type: 'revoked', body: 'was here' }));
  assert.equal(r5.record.revoked, true);
  assert.equal(r5.record.body, null);
  const r6 = await a.normalize(msg({ extra: { latestEditMsgKey: { id: 'x' } } }));
  assert.equal(r6.record.edited, true);
  const r7 = await a.normalize(msg({ type: 'poll_creation' }));
  assert.equal(r7.record.kind, 'OTHER');
  for (const r of [r1, r2, r3, r4, r5, r6, r7]) assert.equal(T.checkRecord(r.record, { now: NOW }), null);
});

test('adapter: groups, broadcasts, status, channels, notices, reactions and unknown lids are skipped', async () => {
  const { W } = fakeWPP();
  const { a } = adapterWith(W);
  a.start();
  const skips = [
    await a.normalize(msg({ chat: '120363000000000000@g.us' })),
    await a.normalize(msg({ chat: 'status@broadcast', extra: { isStatusV3: true } })),
    await a.normalize(msg({ chat: '120363000000000001@newsletter' })),
    await a.normalize(msg({ chat: '919800000009@broadcast' })),
    await a.normalize(msg({ type: 'reaction' })),
    await a.normalize(msg({ type: 'e2e_notification' })),
    await a.normalize(msg({ type: 'gp2' })),
    await a.normalize(msg({ extra: { isNotification: true } })),
    await a.normalize(msg({ chat: '999999999999999@lid' })),
    await a.normalize(msg({ id: 'short' })),
    await a.normalize(msg({ t: 0 })),
  ].map((r) => r.skip);
  assert.deepEqual(skips, ['NOT_ONE_TO_ONE', 'NOT_ONE_TO_ONE', 'NOT_ONE_TO_ONE', 'NOT_ONE_TO_ONE', 'NOT_A_MESSAGE', 'NOT_A_MESSAGE', 'NOT_A_MESSAGE', 'NOT_A_MESSAGE', 'NO_NUMBER', 'UNKNOWN_ID', 'NO_TIME']);
});

test('adapter: incompatible when a needed function is missing or WA-JS never becomes ready', async () => {
  const { W } = fakeWPP();
  delete W.contact.getPnLidEntry;
  const { a } = adapterWith(W);
  a.start();
  assert.equal(a.status.state, 'incompatible');
  assert.equal(a.status.reason, 'MISSING_FUNCTIONS');
  assert.deepEqual(a.status.missing, ['contact.getPnLidEntry']);

  let t = NOW;
  const { a: b, timers } = adapterWith(null, { now: () => t });
  b.start();
  assert.equal(b.status.state, 'starting');
  t += 61000;
  timers.find((x) => x.ms === 1000).fn();
  assert.equal(b.status.state, 'incompatible');
  assert.equal(b.status.reason, 'NO_WA_JS');
});

test('adapter: live messages are held until the extension says hello, then posted with their chat', async () => {
  const { W } = fakeWPP({ contacts: { [`${A}@c.us`]: { isMyContact: false, pushname: 'New Farmer' } } });
  const { a, posts } = adapterWith(W);
  a.start();
  W.emit('chat.new_message', msg({ body: 'hi' }));
  W.emit('chat.new_message', msg({ type: 'ciphertext' })); // not readable yet: WA-JS hands it over again
  await new Promise((r) => setImmediate(r));
  assert.equal(posts.filter((p) => p.t === 'records').length, 0);
  a.onCommand({ t: 'hello' });
  const rec = posts.filter((p) => p.t === 'records');
  assert.equal(rec.length, 1);
  assert.equal(rec[0].source, 'live');
  assert.equal(rec[0].records.length, 1);
  assert.deepEqual(rec[0].chats[A], { saved: false, name: 'New Farmer' });
  assert.ok(posts.some((p) => p.t === 'status' && p.status.state === 'ready'));
});

test('adapter: history reads only chats active in the range, only messages in it, page by page, never opening a chat', async () => {
  const day = 86400000;
  const old = (d, extra = {}) => msg({ chat: `${A}@c.us`, t: (NOW - d * day) / 1000, isNewMsg: false, ...extra });
  const aMsgs = [];
  for (let i = 0; i < 120; i += 1) aMsgs.push(old(i / 10)); // 12 days, 120 messages
  const { W, calls } = fakeWPP({
    chats: [
      { id: wid(`${A}@c.us`), t: NOW / 1000 },
      { id: wid(`${B}@c.us`), t: (NOW - 20 * day) / 1000 }, // nothing since before the range
      { id: wid('120363000000000000@g.us'), t: NOW / 1000 }, // a group
    ],
    messages: { [`${A}@c.us`]: aMsgs },
  });
  const { a, posts } = adapterWith(W);
  a.start();
  a.onCommand({ t: 'hello' });
  await a.history({ from: NOW - 5 * day, to: NOW - 1 * day, id: 'h1' });
  const records = posts.filter((p) => p.t === 'records').flatMap((p) => p.records);
  assert.ok(records.length >= 39 && records.length <= 41, `${records.length}`);
  assert.ok(records.every((r) => r.at >= NOW - 5 * day && r.at <= NOW - 1 * day && r.isNew === false));
  assert.ok(posts.filter((p) => p.t === 'records').every((p) => p.source === 'history'));
  const reads = calls.filter((c) => c[0] === 'chat.getMessages');
  assert.ok(reads.every((c) => c[1] === `${A}@c.us`), 'only the active one-to-one chat');
  assert.ok(reads.length <= 2, 'stops paging once older than the range');
  const last = posts.filter((p) => p.t === 'progress').at(-1);
  assert.deepEqual([last.total, last.done, last.finished], [1, 1, true]);

  // more than 30 days back is cut to 30; an empty range is refused
  await a.history({ from: NOW - 90 * day, to: NOW, id: 'h2' });
  assert.ok(posts.filter((p) => p.t === 'records').flatMap((p) => p.records).every((r) => r.at >= NOW - 30 * day));
  await a.history({ from: NOW, to: NOW - day, id: 'h3' });
  assert.equal(posts.at(-1).error, 'BAD_RANGE');
  assert.ok(!calls.some((c) => /send|mark|open/i.test(c[0])));
});

test('adapter (2.1): history for one number finds its chat by number or lid, reads it whatever its last activity, and says why when it cannot', async () => {
  const day = 86400000;
  const LID2 = '999999999999999@lid';
  const { W, calls } = fakeWPP({
    chats: [
      { id: wid(`${A}@c.us`), t: (NOW - 40 * day) / 1000 }, // last activity before the 30 days
      { id: wid(LID), t: NOW / 1000 },
      { id: wid(LID2), t: NOW / 1000 }, // its number cannot be resolved
    ],
    messages: {
      [`${A}@c.us`]: [msg({ chat: `${A}@c.us`, fromMe: true, t: (NOW - 2 * day) / 1000, isNewMsg: false }), msg({ chat: `${A}@c.us`, t: (NOW - day) / 1000, isNewMsg: false })],
      [LID]: [msg({ chat: LID, t: (NOW - day) / 1000, isNewMsg: false }), msg({ chat: LID, fromMe: true, t: (NOW - 1000) / 1000, isNewMsg: false })],
    },
    lids: { [LID]: B },
  });
  const { a, posts } = adapterWith(W);
  a.start();
  a.onCommand({ t: 'hello' });
  const last = () => posts.filter((p) => p.t === 'progress').at(-1);
  const recordsOf = (n) => posts.filter((p) => p.t === 'records' && p.chats?.[n]);

  await a.history({ from: NOW - 30 * day, to: NOW, id: 'fetch-1', source: 'fetch', number: A });
  assert.deepEqual([last().job, last().finished, last().found, last().reason, last().records], ['fetch-1', true, true, null, 2]);
  assert.equal(recordsOf(A).length, 1, 'the whole chat in one post');
  assert.equal(recordsOf(A)[0].source, 'fetch');
  assert.equal(recordsOf(A)[0].chats[A].inbound, true, 'the contact wrote in it');
  assert.ok(calls.filter((c) => c[0] === 'chat.getMessages').every((c) => c[1] === `${A}@c.us`), 'only that chat is read');

  // a lid chat, by the number it resolves to
  await a.history({ from: NOW - 30 * day, to: NOW, id: 'fetch-2', number: B });
  assert.equal(last().found, true);
  assert.deepEqual(recordsOf(B)[0].records.map((r) => r.number), [B, B]);

  // no chat: not found, unless some chat hides its number
  await a.history({ from: NOW - 30 * day, to: NOW, id: 'fetch-3', number: C });
  assert.deepEqual([last().found, last().reason], [false, 'NO_NUMBER']);
  const plain = fakeWPP({ chats: [{ id: wid(`${A}@c.us`), t: NOW / 1000 }] });
  const p2 = adapterWith(plain.W);
  p2.a.start();
  p2.a.onCommand({ t: 'hello' });
  await p2.a.history({ from: NOW - day, to: NOW, id: 'fetch-4', number: C });
  const l4 = p2.posts.filter((p) => p.t === 'progress').at(-1);
  assert.deepEqual([l4.found, l4.reason, l4.total], [false, 'NOT_FOUND', 0]);
  assert.ok(!plain.calls.some((c) => c[0] === 'chat.getMessages'));
  // not a number: refused
  await p2.a.history({ from: NOW - day, to: NOW, id: 'fetch-5', number: 'abc' });
  assert.equal(p2.posts.at(-1).error, 'BAD_RANGE');
  assert.ok(!calls.some((c) => /send|mark|open/i.test(c[0])));
});

// ---------------------------------------------------------------- records → items

test('records: checked strictly; items are web: ids with the side and exact time, live only when new and recent', () => {
  const r = { v: 1, number: A, id: '3EB0AAAABBBBCCCC', fromMe: true, at: NOW - 60000, kind: 'TEXT', body: 'ok', fileName: null, revoked: false, edited: false, isNew: true };
  assert.equal(T.checkRecord(r, { now: NOW }), null);
  const item = T.recordToItem(r, { now: NOW });
  assert.deepEqual(item, {
    providerId: `web:${A}:3EB0AAAABBBBCCCC`, chatNumber: A, direction: 'OUTBOUND', kind: 'TEXT', body: 'ok', fileName: null,
    sentAt: new Date(NOW - 60000).toISOString(), live: true, deleted: false, edited: false,
  });
  assert.equal(T.recordToItem({ ...r, at: NOW - 10 * 60000 }, { now: NOW }).live, false);
  assert.equal(T.recordToItem({ ...r, isNew: false }, { now: NOW }).live, false);
  assert.equal(T.recordToItem(r, { now: NOW, live: false }).live, false);
  for (const [bad, why] of [
    [{ ...r, v: 2 }, 'BAD_RECORD'], [{ ...r, number: '12' }, 'BAD_RECORD'], [{ ...r, number: `${A}@c.us` }, 'BAD_RECORD'],
    [{ ...r, id: 'a:b' }, 'UNKNOWN_ID'], [{ ...r, fromMe: 'yes' }, 'BAD_RECORD'], [{ ...r, at: NOW + 2 * 86400000 }, 'NO_TIME'],
    [{ ...r, kind: 'SCRIPT' }, 'BAD_RECORD'], [{ ...r, body: 5 }, 'BAD_RECORD'], [null, 'BAD_RECORD'],
  ]) assert.equal(T.checkRecord(bad, { now: NOW }), why);
});

// ---------------------------------------------------------------- the all-chats engine

const mapStore = () => { const m = new Map(); return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); }, m }; };
const rec = (number, i, extra = {}) => ({ v: 1, number, id: `3EB0${String(i).padStart(12, '0')}`, fromMe: false, at: NOW - 60000, kind: 'TEXT', body: `m${i}`, fileName: null, revoked: false, edited: false, isNew: true, ...extra });

function allChats({ leads = [A], answers = {}, createLeads = false, sendFails = 0, now: nowFn } = {}) {
  let t = NOW;
  const timers = [];
  const log = [];
  let fails = sendFails;
  const transport = {
    check: async (number, hints) => {
      log.push(['check', number, hints]);
      if (answers[number]) return answers[number];
      return leads.includes(number) ? { ok: true, status: 200, body: { store: true, reason: 'LEAD', grant: `g-${number}`, grant_minutes: 30 } } : { ok: true, status: 200, body: { store: false, reason: 'NOT_A_LEAD' } };
    },
    send: async ({ number, grant, items }) => {
      log.push(['send', number, grant, items.map((x) => x.providerId)]);
      if (fails > 0) { fails -= 1; return { ok: false, status: 0, body: { error: 'offline' } }; }
      return { ok: true, status: 200, body: { settled: items.map((x) => x.providerId), counts: {} } };
    },
  };
  const states = [];
  const skips = [];
  const e = new T.AllChats({
    transport, cache: new T.SyncedCache(mapStore(), { now: () => t }), onState: (s) => states.push(s), onSkip: (r) => skips.push(r),
    now: nowFn || (() => t), setTimer: (fn, ms) => { timers.push({ fn, ms, at: t + ms }); return timers.length; }, clearTimer: (h) => { if (timers[h - 1]) timers[h - 1].fn = null; },
    random: () => 0.5, createLeads,
  });
  const run = async (maxSteps = 50) => {
    for (let i = 0; i < maxSteps; i += 1) {
      const live = timers.filter((x) => x.fn);
      if (!live.length) return;
      live.sort((x, y) => x.at - y.at);
      const next = live[0];
      t = Math.max(t, next.at);
      const fn = next.fn;
      next.fn = null;
      await fn();
    }
  };
  return { e, log, states, skips, run, advance: (ms) => { t += ms; }, time: () => t };
}

test('engine: a lead chat is checked once and sent with its own grant; a non-lead is never sent', async () => {
  const { e, log, run } = allChats({ leads: [A] });
  await e.addRecords([rec(A, 1), rec(B, 2), rec(A, 3)], { [A]: { saved: true, name: 'x' }, [B]: { saved: false, name: 'y' } });
  await run();
  const sends = log.filter((x) => x[0] === 'send');
  assert.equal(sends.length, 1);
  assert.equal(sends[0][1], A);
  assert.equal(sends[0][2], `g-${A}`);
  assert.deepEqual(sends[0][3], [`web:${A}:3EB0000000000001`, `web:${A}:3EB0000000000003`]);
  assert.deepEqual(log.filter((x) => x[0] === 'check').map((x) => x[1]).sort(), [A, B]);
  // no name or saved flag goes with /check unless new leads may be made
  assert.ok(log.filter((x) => x[0] === 'check').every((x) => Object.keys(x[2]).length === 0));
  assert.equal(e.stats.not_leads, 1);
  assert.equal(e.stats.messages_synced, 2);

  // B's answer is kept for 30 minutes: more messages from B are not asked about again
  await e.addRecords([rec(B, 4)], {});
  await run();
  assert.equal(log.filter((x) => x[0] === 'check' && x[1] === B).length, 1);
  // what is confirmed is not sent again
  await e.addRecords([rec(A, 1), rec(A, 3)], {});
  await run();
  assert.equal(log.filter((x) => x[0] === 'send').length, 1);
});

test('engine: a not-a-lead answer expires after 30 minutes; do-not-sync and own number stay for the session', async () => {
  const { e, log, run, advance } = allChats({ leads: [], answers: { [C]: { ok: true, status: 200, body: { store: false, reason: 'DO_NOT_SYNC' } } } });
  await e.addRecords([rec(B, 1), rec(C, 2)], {});
  await run();
  advance(31 * 60000);
  await e.addRecords([rec(B, 3), rec(C, 4)], {});
  await run();
  assert.equal(log.filter((x) => x[0] === 'check' && x[1] === B).length, 2);
  assert.equal(log.filter((x) => x[0] === 'check' && x[1] === C).length, 1);
  assert.equal(log.filter((x) => x[0] === 'send').length, 0);
});

test('engine (2.1): forget clears a not-a-lead answer, never do-not-sync; the outcome counts what was settled and why', async () => {
  const leads = [];
  const { e, log, run } = allChats({ leads, answers: { [C]: { ok: true, status: 200, body: { store: false, reason: 'DO_NOT_SYNC' } } } });
  await e.addRecords([rec(A, 1), rec(C, 2)], {});
  await run();
  assert.equal(log.filter((x) => x[0] === 'check' && x[1] === A).length, 1);
  // A became a lead in TaskFlow: "Fetch WhatsApp chat" asks again at once
  leads.push(A);
  assert.equal(e.outcome(A), null, 'not watched before forget');
  e.forget(A);
  e.forget(C);
  assert.deepEqual(e.outcome(C).reason, 'DO_NOT_SYNC', 'a do-not-sync answer stays');
  await e.addRecords([rec(A, 1), rec(A, 3), rec(C, 4)], {});
  await run();
  assert.equal(log.filter((x) => x[0] === 'check' && x[1] === A).length, 2);
  assert.equal(log.filter((x) => x[0] === 'check' && x[1] === C).length, 1);
  const o = e.outcome(A);
  assert.equal(o.done, true);
  assert.equal(o.settled, 2);
  assert.equal(o.reason, null);
  // a number that is still no lead says so
  e.forget(B);
  await e.addRecords([rec(B, 5)], {});
  await run();
  assert.deepEqual([e.outcome(B).reason, e.outcome(B).settled, e.outcome(B).done], ['NOT_A_LEAD', 0, true]);
});

test('engine (2.2): hints for a lead go with every chat when allowed (saved or not, whoever wrote), and never when not', async () => {
  const { e, log, run } = allChats({ leads: [], createLeads: true, answers: { [A]: { ok: true, status: 200, body: { store: true, reason: 'NEW_LEAD', grant: 'g', grant_minutes: 30 } } } });
  await e.addRecords([rec(A, 1)], { [A]: { saved: false, name: 'New Farmer' } });
  await e.addRecords([rec(B, 2)], { [B]: { saved: true, name: 'Cousin' } });
  await e.addRecords([rec(C, 3, { fromMe: true })], { [C]: { saved: false, name: 'Someone' } });
  await run();
  const checks = Object.fromEntries(log.filter((x) => x[0] === 'check').map((x) => [x[1], x[2]]));
  assert.deepEqual(checks[A], { saved: false, name: 'New Farmer', firstInbound: true });
  assert.deepEqual(checks[B], { saved: true, name: 'Cousin', firstInbound: true }, 'a saved contact too');
  assert.deepEqual(checks[C], { saved: false, name: 'Someone', firstInbound: false }, 'a chat only we wrote in too');
  assert.equal(e.stats.leads_created, 1);
  assert.equal(log.filter((x) => x[0] === 'send').length, 1);
  // a chat with no readable info: still asked about, as saved, with no name
  const second = allChats({ leads: [], createLeads: true });
  await second.e.addRecords([rec(A, 9)], {});
  await second.run();
  assert.deepEqual(second.log.find((x) => x[0] === 'check')[2], { saved: true, name: null, firstInbound: true });
  // not allowed: no hints at all
  const off = allChats({ leads: [], createLeads: false });
  await off.e.addRecords([rec(B, 10)], { [B]: { saved: false, name: 'x' } });
  await off.run();
  assert.deepEqual(off.log.find((x) => x[0] === 'check')[2], {});
});

test('engine: failures wait with backoff per chat and keep everything queued; retryNow goes at once', async () => {
  const { e, log, run, states } = allChats({ leads: [A], sendFails: 2 });
  await e.addRecords([rec(A, 1)], {});
  await run(2);
  assert.equal(states.at(-1).name, 'RETRYING');
  assert.equal(states.at(-1).in_ms, 2000);
  assert.equal(e.pending(), 1);
  e.retryNow();
  await run();
  assert.equal(log.filter((x) => x[0] === 'send').length, 3);
  assert.equal(e.pending(), 0);
  assert.equal(states.at(-1).name, 'SYNCED');
  assert.equal(e.retries, 2);
});

test('engine: an answer that settles nothing is a failure; 401 stops everything; refused batches are dropped', async () => {
  const a = allChats({ leads: [A] });
  a.e.transport.send = async () => ({ ok: true, status: 200, body: { settled: [] } });
  await a.e.addRecords([rec(A, 1)], {});
  await a.run(3);
  assert.equal(a.states.at(-1).name, 'RETRYING');
  assert.equal(a.e.pending(), 1);

  const b = allChats({ leads: [A] });
  b.e.transport.send = async () => ({ ok: false, status: 401, body: { details: { reason: 'EXPIRED' } } });
  await b.e.addRecords([rec(A, 1)], {});
  await b.run();
  assert.equal(b.states.at(-1).name, 'SIGNED_OUT');
  await b.e.addRecords([rec(A, 2)], {});
  assert.equal(b.e.pending(), 0);

  const c = allChats({ leads: [A] });
  c.e.transport.send = async () => ({ ok: false, status: 409, body: { code: 'CHAT_MISMATCH' } });
  await c.e.addRecords([rec(A, 1)], {});
  await c.run();
  assert.equal(c.e.pending(), 0);
  assert.deepEqual(c.skips, ['CHAT_MISMATCH']);
});

test('engine: one chat at a time, at most 500 messages a minute', async () => {
  const { e, log, run, time } = allChats({ leads: [A, B, C] });
  const many = (n, base) => Array.from({ length: 250 }, (_, i) => rec(n, base + i));
  await e.addRecords([...many(A, 1000), ...many(B, 2000), ...many(C, 3000)], {});
  const start = time();
  await run(200);
  const sends = log.filter((x) => x[0] === 'send');
  assert.equal(sends.reduce((a, x) => a + x[3].length, 0), 750);
  assert.ok(sends.every((x) => x[3].length <= 200));
  assert.ok(time() - start >= 60000, 'the third batch waited for the minute to pass');
});

test('engine: paused sends nothing; bad records are counted, not sent', async () => {
  const { e, log, run, skips } = allChats({ leads: [A] });
  e.pause();
  await e.addRecords([rec(A, 1), { ...rec(A, 2), number: 'x' }], {});
  await run();
  assert.equal(log.length, 0);
  assert.deepEqual(skips, ['BAD_RECORD']);
  e.resume();
  await run();
  assert.equal(log.filter((x) => x[0] === 'send').length, 1);
});
