/*
 * TaskFlow for WhatsApp Web 2.0: the adapter between WA-JS and the extension.
 *
 * Runs in WhatsApp Web's own page (the "main world"), after wa-config.js and
 * vendor/wa-js.js, and only when an administrator switched on "Read all
 * chats". It turns WA-JS's message objects into TaskFlow's own small record,
 * so nothing else in the extension depends on WA-JS, and hands the records to
 * the extension's content script with window.postMessage on a channel the
 * content script names (a random id, new on every page load).
 *
 * What it does with WA-JS, all of it in the NEEDS table below: wait until it
 * is ready, listen for new messages, list chats, read a chat's messages, read
 * a contact, and look up the phone number behind a WhatsApp "lid". It never
 * calls anything that sends, opens a chat, marks as read, deletes, archives
 * or blocks. Only one-to-one chats with a phone number are passed on; groups,
 * broadcasts, status updates and channels are skipped here.
 *
 * The record: { v: 1, number, id, fromMe, at (ms), kind, body, fileName,
 * revoked, edited, isNew }, and per chat { saved, name } (used by TaskFlow
 * only to decide whether a new enquiry becomes a lead).
 *
 * Every error inside a WA-JS callback is caught and counted, never thrown
 * into WhatsApp's page.
 */
(function setup(root) {
  const VERSION = 1;
  const READY_WITHIN_MS = 60000;
  const HEARTBEAT_MS = 30000;
  const FLUSH_MS = 400;
  const BUFFER_MAX = 2000; // live records kept until the extension says hello
  const HISTORY_DAYS = 30;
  const PAGE = 50;
  const MAX_PAGES = 40; // at most 2,000 messages a chat in one history run
  const PAGE_PAUSE_MS = 400;
  const CHAT_PAUSE_MS = 700;
  const CHAT_INFO_MS = 10 * 60000;

  // the only WA-JS functions this adapter uses
  const NEEDS = {
    'chat.list': (W) => W.chat?.list,
    'chat.getMessages': (W) => W.chat?.getMessages,
    'contact.get': (W) => W.contact?.get,
    'contact.getPnLidEntry': (W) => W.contact?.getPnLidEntry,
    on: (W) => W.on,
    onReady: (W) => W.loader?.onReady || W.webpack?.onReady,
  };

  const KINDS = {
    chat: 'TEXT', image: 'IMAGE', video: 'VIDEO', ptv: 'VIDEO', gif: 'VIDEO', document: 'DOCUMENT', audio: 'AUDIO', ptt: 'AUDIO',
    sticker: 'STICKER', vcard: 'CONTACT', multi_vcard: 'CONTACT', location: 'LOCATION', revoked: 'TEXT',
  };
  // system notices, reactions and other things that are not a message someone wrote
  const DROP = new Set([
    'reaction', 'e2e_notification', 'notification', 'notification_template', 'gp2', 'broadcast_notification', 'call_log', 'protocol',
    'ciphertext', 'pinned_message', 'keep_in_chat', 'poll_update', 'debug', 'unknown', 'newsletter_notification', 'admin', 'event_response',
  ]);

  const val = (o, k) => (o == null ? undefined : o[k] !== undefined ? o[k] : o.attributes?.[k]);
  const NUMBER = /^\d{8,15}$/;
  const MSG_ID = /^[A-Za-z0-9]{8,64}$/;
  const serialized = (wid) => (typeof wid === 'string' ? wid : wid?._serialized || (wid?.user && wid?.server ? `${wid.user}@${wid.server}` : ''));
  const digits = (s) => String(s || '').split('@')[0].replace(/\D/g, '');

  function createAdapter({ getWPP, post, now = () => Date.now(), setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (h) => clearTimeout(h), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    const lids = new Map(); // lid → number (or '' for none)
    const chatInfo = new Map(); // number → { saved, name, at }
    const counts = { errors: 0, skipped: {} };
    let status = { state: 'starting', reason: null, version: null, missing: [] };
    let W = null;
    let fns = null;
    let hello = false;
    let buffer = [];
    let flushTimer = null;
    let job = null;

    const skip = (reason) => { counts.skipped[reason] = (counts.skipped[reason] || 0) + 1; return { skip: reason }; };
    const fail = (err) => { counts.errors += 1; if (counts.errors < 20) console.warn('TaskFlow adapter:', err?.message || err); };

    function sendStatus() { if (hello) post('status', { status: { ...status }, counts: JSON.parse(JSON.stringify(counts)) }); }

    function setStatus(state, extra = {}) {
      status = { state, reason: null, version: W?.version || null, missing: [], ...extra };
      sendStatus();
    }

    /** Which of the needed functions this WA-JS has. */
    function check(w) {
      const missing = Object.entries(NEEDS).filter(([, get]) => typeof get(w) !== 'function').map(([name]) => name);
      return missing;
    }

    async function numberOf(wid) {
      const s = serialized(wid);
      const server = s.split('@')[1] || '';
      if (server === 'c.us') { const n = digits(s); return NUMBER.test(n) ? n : null; }
      if (server !== 'lid') return null;
      if (lids.has(s)) return lids.get(s) || null;
      let n = '';
      try {
        const entry = await fns['contact.getPnLidEntry'](s);
        const pn = entry?.phoneNumber;
        n = digits(pn?.id || pn?._serialized || pn?.user || pn);
        if (!NUMBER.test(n)) n = '';
      } catch (err) { fail(err); n = ''; }
      lids.set(s, n);
      return n || null;
    }

    async function infoOf(number, wid) {
      const known = chatInfo.get(number);
      if (known && now() - known.at < CHAT_INFO_MS) return known;
      let c = null;
      try { c = await fns['contact.get'](serialized(wid)); } catch (err) { fail(err); }
      const saved = val(c, 'isMyContact') === true;
      const name = String((saved ? val(c, 'name') : null) || val(c, 'pushname') || val(c, 'verifiedName') || '').trim().slice(0, 200);
      const info = { saved, name: name || null, at: now() };
      chatInfo.set(number, info);
      return info;
    }

    /** A WA-JS message → { record, chat: { saved, name } } or { skip }. */
    async function normalize(msg, { isNew = false } = {}) {
      const type = String(val(msg, 'type') || '');
      if (!type || DROP.has(type) || val(msg, 'isNotification') === true) return skip('NOT_A_MESSAGE');
      if (val(msg, 'isGroupMsg') === true || val(msg, 'isStatusV3') === true || val(msg, 'broadcast')) return skip('NOT_ONE_TO_ONE');
      const key = val(msg, 'id');
      const remote = key?.remote ?? (key?.fromMe ? val(msg, 'to') : val(msg, 'from'));
      const server = serialized(remote).split('@')[1] || '';
      if (server !== 'c.us' && server !== 'lid') return skip('NOT_ONE_TO_ONE');
      const number = await numberOf(remote);
      if (!number) return skip('NO_NUMBER');
      const id = String(key?.id || '');
      if (!MSG_ID.test(id)) return skip('UNKNOWN_ID');
      const t = Number(val(msg, 't'));
      if (!Number.isFinite(t) || t <= 0) return skip('NO_TIME');
      const kind = KINDS[type] || 'OTHER';
      const revoked = type === 'revoked';
      // a media message's body is its preview picture, so only its caption is text
      const text = revoked ? null : type === 'chat' ? val(msg, 'body') : val(msg, 'caption');
      const fileName = type === 'document' ? val(msg, 'filename') : null;
      const record = {
        v: VERSION,
        number,
        id,
        fromMe: key?.fromMe === true,
        at: Math.round(t * 1000),
        kind,
        body: typeof text === 'string' && text.trim() ? text.slice(0, 65536) : null,
        fileName: typeof fileName === 'string' && fileName ? fileName.slice(0, 300) : null,
        revoked,
        edited: Boolean(val(msg, 'latestEditMsgKey') || val(msg, 'latestEditSenderTimestampMs')),
        isNew: isNew === true,
      };
      const info = await infoOf(number, remote);
      return { record, chat: { saved: info.saved, name: info.name } };
    }

    function queue(out, source) {
      buffer.push({ ...out, source });
      if (buffer.length > BUFFER_MAX) buffer = buffer.slice(-BUFFER_MAX);
      if (!hello) return;
      if (buffer.length >= 100) flush();
      else if (!flushTimer) flushTimer = setTimer(flush, FLUSH_MS);
    }

    function flush() {
      if (flushTimer) { clearTimer(flushTimer); flushTimer = null; }
      if (!hello || !buffer.length) return;
      const take = buffer;
      buffer = [];
      const bySource = new Map();
      for (const x of take) {
        if (!bySource.has(x.source)) bySource.set(x.source, { records: [], chats: {} });
        const b = bySource.get(x.source);
        b.records.push(x.record);
        b.chats[x.record.number] = x.chat;
      }
      for (const [source, b] of bySource) post('records', { source, records: b.records, chats: b.chats });
    }

    async function onNewMessage(msg) {
      try {
        if (val(msg, 'type') === 'ciphertext') return; // WA-JS hands it over again once it is readable
        const out = await normalize(msg, { isNew: val(msg, 'isNewMsg') === true });
        if (out.record) queue(out, 'live');
      } catch (err) { fail(err); }
    }

    /** One chat's messages from `start` to `end`, page by page, newest first; never opens the chat. */
    async function readChat(chatId, start, end, me) {
      const outs = [];
      let anchor = null;
      for (let p = 0; p < MAX_PAGES && !me.stopped; p += 1) {
        const opts = { count: PAGE, direction: 'before' };
        if (anchor) opts.id = anchor;
        let page;
        try { page = await fns['chat.getMessages'](chatId, opts); } catch (err) { fail(err); break; }
        if (!Array.isArray(page) || !page.length) break;
        const sorted = [...page].sort((a, b) => Number(val(a, 't') || 0) - Number(val(b, 't') || 0));
        for (const m of sorted) {
          const at = Number(val(m, 't') || 0) * 1000;
          if (at < start || at > end) continue;
          try {
            const out = await normalize(m, { isNew: false });
            if (out.record) outs.push(out);
          } catch (err) { fail(err); }
        }
        const oldest = sorted[0];
        const oldestId = serialized(val(oldest, 'id')) || String(val(oldest, 'id')?.toString?.() || '');
        if (!oldestId || oldestId === anchor || Number(val(oldest, 't') || 0) * 1000 < start) break;
        anchor = oldestId;
        await sleep(PAGE_PAUSE_MS);
      }
      return outs;
    }

    /**
     * A whole chat at once, so TaskFlow is asked about it knowing whether the
     * contact ever wrote in the range (`inbound`), in parts of at most 400.
     */
    function postChat(outs, source) {
      if (!hello || !outs.length) return;
      const number = outs[0].record.number;
      const chat = { ...outs[0].chat, inbound: outs.some((o) => !o.record.fromMe) };
      for (let i = 0; i < outs.length; i += 400) {
        post('records', { source, records: outs.slice(i, i + 400).map((o) => o.record), chats: { [number]: chat } });
      }
    }

    /** The one-to-one chat with this number: its id, or why there is none. */
    async function findChat(chats, number) {
      const direct = chats.find((c) => serialized(val(c, 'id')) === `${number}@c.us`);
      if (direct) return { chatId: `${number}@c.us` };
      let unresolved = 0;
      for (const c of chats) {
        const id = serialized(val(c, 'id'));
        if (!id.endsWith('@lid')) continue;
        const n = await numberOf(val(c, 'id'));
        if (n === number) return { chatId: id };
        if (!n) unresolved += 1;
      }
      return { reason: unresolved ? 'NO_NUMBER' : 'NOT_FOUND', unresolved };
    }

    /**
     * Older messages, from `from` to `to` (ms), at most 30 days back: the chats
     * with activity since `from`, one at a time, a page at a time, with pauses.
     * With `number`, only that one chat, whatever its last activity ("Fetch
     * WhatsApp chat" on a lead). It reads messages the way WA-JS loads them,
     * without opening any chat.
     */
    async function history({ from, to, id = 'history', source = 'history', number = null }) {
      if (status.state !== 'ready') { post('progress', { job: id, error: 'NOT_READY', finished: true }); return; }
      if (job) { post('progress', { job: id, error: 'BUSY', finished: true }); return; }
      const end = Math.min(Number(to) || now(), now());
      const start = Math.max(Number(from) || 0, now() - HISTORY_DAYS * 86400000);
      if (!(start < end)) { post('progress', { job: id, error: 'BAD_RANGE', finished: true }); return; }
      if (number !== null && !NUMBER.test(String(number))) { post('progress', { job: id, error: 'BAD_RANGE', finished: true }); return; }
      const me = { id, stopped: false };
      job = me;
      let total = 0;
      let done = 0;
      let records = 0;
      let found = null;
      try {
        const chats = ((await fns['chat.list']({ onlyUsers: true })) || []).filter((c) => {
          const s = serialized(val(c, 'id')).split('@')[1] || '';
          return s === 'c.us' || s === 'lid';
        });
        let todo;
        if (number !== null) {
          const hit = await findChat(chats, String(number));
          found = hit.chatId ? true : hit.reason;
          todo = hit.chatId ? [hit.chatId] : [];
        } else {
          todo = chats.filter((c) => Number(val(c, 't') || 0) * 1000 >= start).map((c) => serialized(val(c, 'id')));
        }
        total = todo.length;
        post('progress', { job: id, total, done, records });
        for (const chatId of todo) {
          if (me.stopped) break;
          const outs = await readChat(chatId, start, end, me);
          records += outs.length;
          postChat(outs, source);
          done += 1;
          post('progress', { job: id, total, done, records });
          if (number === null) await sleep(CHAT_PAUSE_MS);
        }
      } catch (err) {
        fail(err);
        post('progress', { job: id, total, done, records, error: 'FAILED', finished: true });
        job = null;
        return;
      }
      job = null;
      const result = number === null ? {} : { found: found === true, reason: found === true ? null : found };
      post('progress', { job: id, total, done, records, stopped: me.stopped, finished: true, ...result });
    }

    function stop() { if (job) job.stopped = true; }

    /** Waits for WA-JS (at most a minute), checks it has what is needed, and starts listening. */
    function start() {
      const began = now();
      let listening = false;
      const ready = () => {
        if (listening) return;
        const missing = check(W);
        if (missing.length) { setStatus('incompatible', { reason: 'MISSING_FUNCTIONS', missing }); return; }
        const w = W;
        fns = Object.fromEntries(Object.entries(NEEDS).map(([name, get]) => [name, (...args) => get(w).apply(name === 'on' ? w : null, args)]));
        try {
          fns.on('chat.new_message', (msg) => { onNewMessage(msg); });
          listening = true;
          setStatus('ready');
        } catch (err) { fail(err); setStatus('incompatible', { reason: 'LISTEN_FAILED' }); }
      };
      const wait = () => {
        W = getWPP();
        if (W && (W.isReady === true || W.loader?.isReady === true)) { ready(); return; }
        if (W && !wait.hooked && typeof (W.loader?.onReady || W.webpack?.onReady) === 'function') {
          wait.hooked = true;
          try { (W.loader?.onReady || W.webpack?.onReady).call(W.loader || W.webpack, () => ready()); } catch (err) { fail(err); }
        }
        if (now() - began > READY_WITHIN_MS) {
          if (status.state !== 'incompatible') setStatus('incompatible', { reason: W ? 'NOT_READY' : 'NO_WA_JS' });
        }
        setTimer(() => { if (!listening) wait(); }, 1000);
      };
      wait();
      // a heartbeat, so the extension notices if this page stops answering; it also re-checks WA-JS
      const beat = () => {
        if (listening) {
          const missing = check(getWPP() || {});
          if (missing.length && status.state === 'ready') setStatus('incompatible', { reason: 'MISSING_FUNCTIONS', missing });
          else if (!missing.length && status.state !== 'ready') setStatus('ready');
          else sendStatus();
        } else sendStatus();
        setTimer(beat, HEARTBEAT_MS);
      };
      setTimer(beat, HEARTBEAT_MS);
    }

    /** A message from the content script (already checked to be on our channel). */
    function onCommand(d) {
      if (d.t === 'hello') { hello = true; sendStatus(); flush(); return; }
      if (d.t === 'ping') { sendStatus(); return; }
      if (d.t === 'history') {
        history({ from: d.from, to: d.to, id: String(d.job || 'history').slice(0, 40), source: d.source === 'catchup' ? 'catchup' : 'history', number: d.number == null ? null : String(d.number) });
        return;
      }
      if (d.t === 'stop') stop();
    }

    return { start, normalize, history, findChat, stop, onCommand, onNewMessage, flush, get status() { return status; }, counts };
  }

  root.TFWAAdapter = { createAdapter, NEEDS, KINDS };

  // ---------------------------------------------------------------- in WhatsApp Web's page
  if (typeof window === 'undefined' || typeof window.postMessage !== 'function' || root.__TFWA_ADAPTER_TEST__) return;
  if (window.__tfwaAdapter) return;
  let channel = null;
  const post = (t, data) => { if (channel) window.postMessage({ __tfwa: channel, dir: 'up', t, ...data }, window.location.origin); };
  const adapter = createAdapter({ getWPP: () => window.WPP, post });
  Object.defineProperty(window, '__tfwaAdapter', { value: true });
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== window.location.origin) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (typeof d.__tfwaHello === 'string' && /^[a-f0-9]{32}$/.test(d.__tfwaHello)) {
      channel = d.__tfwaHello;
      adapter.onCommand({ t: 'hello' });
      return;
    }
    if (!channel || d.__tfwa !== channel || d.dir !== 'down' || typeof d.t !== 'string') return;
    adapter.onCommand(d);
  });
  adapter.start();
}(globalThis));
