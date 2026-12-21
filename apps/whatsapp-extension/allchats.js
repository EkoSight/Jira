/*
 * TaskFlow for WhatsApp Web 2.0: syncing every chat, from the records the
 * WA-JS adapter (wa-adapter.js) hands over. No DOM and no Chrome APIs (both
 * are handed in), so it can be tested on its own.
 *
 * It keeps the rules of the one-chat engine (sync.js), per chat ("lane"):
 *   - Nothing of a chat is sent before TaskFlow said it is with a lead
 *     (/check) and gave a grant for that one number. A chat that is not a
 *     lead's is dropped from memory; only its number was asked about. That
 *     answer is kept for 30 minutes (then a new message asks again); a
 *     do-not-sync list or the person's own number for as long as the page is
 *     open.
 *   - Every item names its chat's number and is sent as web:<number>:<id>
 *     (the same id 1.1.0 makes from the page, so the two never double up),
 *     with the side from the record and its exact time.
 *   - An id is marked as synced only from the server's `settled` list; an
 *     answer that settles nothing counts as a failure. Failures wait 2 s to
 *     60 s, give or take a fifth, per chat; retryNow() tries at once.
 *   - One chat sends at a time, and fewer than 600 messages a minute leave
 *     (the server's limit), so a long history load paces itself.
 *   - `live` (which may move CRM clocks) only for a new message under 5
 *     minutes old.
 *
 * transport: {
 *   check(number, hints)               → Promise<{ ok, status, body }>   hints: { saved, name, firstInbound } or {}
 *   send({ number, grant, items })     → Promise<{ ok, status, body }>
 * }
 */
(function setup(root) {
  const TFWA = root.TFWA || (root.TFWA = {});

  const BATCH = 200;
  const PER_MINUTE = 500; // under the server's 600
  const BACKOFF_MIN = 2000;
  const BACKOFF_MAX = 60000;
  const NOT_A_LEAD_MS = 30 * 60000;
  const LIVE_MS = 5 * 60000;
  const DEBOUNCE_MS = 800;
  const KINDS = ['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO', 'STICKER', 'MEDIA', 'CONTACT', 'LOCATION', 'OTHER'];
  const NUMBER = /^\d{8,15}$/;
  const MSG_ID = /^[A-Za-z0-9]{8,64}$/;
  const SESSION_NO = ['DO_NOT_SYNC', 'OWN_NUMBER'];

  const isBool = (x) => x === true || x === false;
  const strOrNull = (x, max) => x === null || (typeof x === 'string' && x.length <= max);

  /** A record from the page, checked strictly: anything off and it is refused. */
  function checkRecord(r, { now = Date.now() } = {}) {
    if (!r || typeof r !== 'object' || r.v !== 1) return 'BAD_RECORD';
    if (typeof r.number !== 'string' || !NUMBER.test(r.number)) return 'BAD_RECORD';
    if (typeof r.id !== 'string' || !MSG_ID.test(r.id)) return 'UNKNOWN_ID';
    if (!isBool(r.fromMe) || !isBool(r.revoked) || !isBool(r.edited) || !isBool(r.isNew)) return 'BAD_RECORD';
    if (!Number.isFinite(r.at) || r.at < Date.UTC(2009, 0, 1) || r.at > now + 86400000) return 'NO_TIME';
    if (!KINDS.includes(r.kind)) return 'BAD_RECORD';
    if (!strOrNull(r.body, 65536) || !strOrNull(r.fileName, 300)) return 'BAD_RECORD';
    return null;
  }

  function checkChatInfo(c) {
    if (!c || typeof c !== 'object' || !isBool(c.saved)) return { saved: true, name: null }; // unsure: treated as saved, with no name
    return { saved: c.saved, name: typeof c.name === 'string' && c.name.length <= 200 ? c.name : null, inbound: c.inbound === true };
  }

  /** A checked record → the item /messages takes. */
  function recordToItem(r, { now = Date.now(), live = true } = {}) {
    return {
      providerId: `web:${r.number}:${r.id}`,
      chatNumber: r.number,
      direction: r.fromMe ? 'OUTBOUND' : 'INBOUND',
      kind: r.kind,
      body: r.revoked ? null : r.body,
      fileName: r.fileName ? r.fileName.slice(0, 200) : null,
      sentAt: new Date(r.at).toISOString(),
      live: live === true && r.isNew === true && Math.abs(now - r.at) <= LIVE_MS,
      deleted: r.revoked === true,
      edited: r.edited === true,
    };
  }

  class AllChats {
    constructor({ transport, cache, onState = () => {}, onSkip = () => {}, now = () => Date.now(), setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (h) => clearTimeout(h), random = Math.random, grantMinutes = 30, createLeads = false }) {
      Object.assign(this, { transport, cache, onState, onSkip, now, setTimer, clearTimer, random, grantMinutes, createLeads });
      this.lanes = new Map(); // number → lane
      this.answers = new Map(); // number → { reason, until }
      this.sent = []; // { at, n } in the last minute
      this.timer = null;
      this.busy = false;
      this.stopped = null; // a reason that stops everything (signed out, switched off, too old)
      this.paused = false;
      this.retries = 0;
      this.lastSyncAt = null;
      this.stats = { chats_seen: 0, chats_synced: 0, not_leads: 0, leads_created: 0, messages_synced: 0, refused: 0 };
      this.seen = new Set();
      this.outcomes = new Map(); // number → { copied, settled, reason } for a "Fetch WhatsApp chat" being watched
      this.current = null; // the number being sent now
      this.state = { name: 'SYNCED' };
    }

    setState(name, extra = {}) {
      this.state = { name, ...extra };
      this.onState(this.state);
    }

    pending() { let n = 0; for (const l of this.lanes.values()) n += l.queue.size; return n; }

    lane(number) {
      if (!this.lanes.has(number)) {
        this.lanes.set(number, { number, queue: new Map(), grant: null, grantAt: 0, backoff: 0, tries: 0, nextAt: 0, saved: true, name: null, inbound: false, created: false });
        if (!this.seen.has(number)) { this.seen.add(number); this.stats.chats_seen += 1; }
      }
      return this.lanes.get(number);
    }

    /** What TaskFlow said about a number, if still worth keeping. */
    answer(number) {
      const a = this.answers.get(number);
      if (!a) return null;
      if (a.until !== Infinity && a.until <= this.now()) { this.answers.delete(number); return null; }
      return a;
    }

    /**
     * Records from the adapter: `chats` gives { saved, name } per number.
     * `live` is false for history and catch-up, so no CRM clock moves.
     */
    async addRecords(records, chats = {}, { live = true } = {}) {
      if (this.stopped || !Array.isArray(records)) return;
      for (const r of records) {
        const bad = checkRecord(r, { now: this.now() });
        if (bad) { this.onSkip(bad); continue; }
        if (this.answer(r.number)) continue; // not a lead's (or never to be copied): stays here, unsent
        const item = recordToItem(r, { now: this.now(), live });
        const l = this.lane(r.number);
        const info = checkChatInfo(chats?.[r.number]);
        l.saved = info.saved;
        l.name = info.name;
        if (!r.fromMe || info.inbound) l.inbound = true; // `inbound`: the contact wrote somewhere in this chat (history hands chats over whole)
        if (l.queue.has(item.providerId)) continue;
        if (await this.cache.has(r.number, item.providerId)) continue;
        if (this.stopped) return;
        l.queue.set(item.providerId, item);
      }
      this.schedule(DEBOUNCE_MS);
    }

    schedule(ms) {
      if (this.stopped || this.paused) return;
      if (this.timer) this.clearTimer(this.timer);
      this.timer = this.setTimer(() => { this.timer = null; return this.pump(); }, ms);
    }

    stopAll(name, extra = {}) {
      this.stopped = name;
      if (this.timer) this.clearTimer(this.timer);
      this.timer = null;
      this.lanes.clear();
      this.setState(name, extra);
    }

    pause() { this.paused = true; if (this.timer) this.clearTimer(this.timer); this.timer = null; this.setState('PAUSED'); }

    resume() { this.paused = false; this.schedule(0); }

    /** "Fetch WhatsApp chat": forget what TaskFlow said about a number (never a do-not-sync or own-number answer), and watch it. */
    forget(number) {
      const a = this.answers.get(number);
      if (a && !SESSION_NO.includes(a.reason)) this.answers.delete(number);
      this.outcomes.set(number, { copied: 0, settled: 0, reason: a && SESSION_NO.includes(a.reason) ? a.reason : null });
    }

    /** How a watched number went: done once nothing of it is queued or being sent. */
    outcome(number) {
      const o = this.outcomes.get(number);
      if (!o) return null;
      const l = this.lanes.get(number);
      const done = this.stopped !== null || ((!l || !l.queue.size) && this.current !== number);
      return { ...o, done, waiting: l?.queue.size || 0 };
    }

    note(number, patch) {
      const o = this.outcomes.get(number);
      if (o) Object.assign(o, patch(o));
    }

    /** Messages that left in the last minute; how long to wait before `n` more may. */
    roomFor(n) {
      const t = this.now();
      this.sent = this.sent.filter((x) => t - x.at < 60000);
      const used = this.sent.reduce((a, x) => a + x.n, 0);
      if (used + n <= PER_MINUTE) return 0;
      return Math.max(250, 60000 - (t - this.sent[0].at));
    }

    /** The next chat to send: one with something queued and not waiting on a retry. */
    nextLane() {
      const t = this.now();
      let soonest = null;
      for (const l of this.lanes.values()) {
        if (!l.queue.size) continue;
        if (l.nextAt <= t) return { lane: l };
        if (!soonest || l.nextAt < soonest.nextAt) soonest = l;
      }
      return soonest ? { wait: soonest.nextAt - t } : null;
    }

    async pump() {
      if (this.busy || this.stopped || this.paused) return;
      const next = this.nextLane();
      if (!next) { this.idle(); return; }
      if (!next.lane) { this.schedule(next.wait); return; }
      const l = next.lane;
      const items = [...l.queue.values()].slice(0, BATCH);
      const wait = this.roomFor(items.length);
      if (wait) { this.schedule(wait); return; }
      this.busy = true;
      this.current = l.number;
      try {
        await this.sendLane(l, items);
      } finally {
        this.busy = false;
        this.current = null;
      }
      if (!this.stopped && !this.paused) this.schedule(0);
    }

    idle() {
      if (this.stopped || this.paused) return;
      for (const [n, l] of this.lanes) if (!l.queue.size) this.lanes.delete(n);
      this.setState('SYNCED', { pending: 0 });
    }

    async askGrant(l) {
      // 2.2: any chat may become a lead when allowed (saved or not, whoever wrote); hints only then
      const hints = this.createLeads ? { saved: l.saved === true, name: l.name, firstInbound: l.inbound === true } : {};
      const res = await this.transport.check(l.number, hints);
      if (this.stopped) return false;
      if (!res.ok) { this.failed(l, res, 'check'); return false; }
      if (!res.body?.store) {
        const reason = res.body?.reason || 'NOT_A_LEAD';
        this.answers.set(l.number, { reason, until: SESSION_NO.includes(reason) ? Infinity : this.now() + NOT_A_LEAD_MS });
        this.lanes.delete(l.number);
        this.stats.not_leads += 1;
        this.note(l.number, () => ({ reason }));
        return false;
      }
      if (res.body.reason === 'NEW_LEAD' && !l.created) { l.created = true; this.stats.leads_created += 1; }
      l.grant = res.body.grant;
      l.grantAt = this.now();
      if (res.body.grant_minutes) this.grantMinutes = res.body.grant_minutes;
      return true;
    }

    async sendLane(l, items) {
      this.setState('SYNCING', { pending: this.pending() });
      if (!l.grant || this.now() - l.grantAt > (this.grantMinutes - 2) * 60000) {
        l.grant = null;
        const ok = await this.askGrant(l);
        if (!ok) return;
      }
      let res;
      try {
        res = await this.transport.send({ number: l.number, grant: l.grant, items });
      } catch (err) {
        res = { ok: false, status: 0, body: { error: String(err?.message || err) } };
      }
      if (this.stopped) return;
      this.sent.push({ at: this.now(), n: items.length });
      if (!res.ok) { this.failed(l, res, 'send'); return; }
      const settled = Array.isArray(res.body?.settled) ? res.body.settled.filter((id) => l.queue.has(id)) : [];
      if (!settled.length && res.body?.stop !== 'DO_NOT_SYNC') {
        this.failed(l, { ok: false, status: 0, body: { code: 'NOTHING_SETTLED' } }, 'send');
        return;
      }
      await this.cache.confirm(l.number, settled);
      for (const id of settled) l.queue.delete(id);
      this.note(l.number, (o) => ({ settled: o.settled + settled.length, copied: o.copied + (Number(res.body?.counts?.new) || 0) }));
      if (settled.length) {
        this.stats.messages_synced += settled.length;
        if (!l.synced) { l.synced = true; this.stats.chats_synced += 1; }
      }
      l.backoff = 0;
      l.tries = 0;
      l.nextAt = 0;
      this.lastSyncAt = new Date(this.now()).toISOString();
      if (res.body?.stop === 'DO_NOT_SYNC') {
        this.answers.set(l.number, { reason: 'DO_NOT_SYNC', until: Infinity });
        this.lanes.delete(l.number);
        this.note(l.number, () => ({ reason: 'DO_NOT_SYNC' }));
      }
    }

    failed(l, res, step) {
      const code = res.body?.code || res.body?.details?.code || null;
      if (res.status === 401) { this.stopAll('SIGNED_OUT', { reason: res.body?.details?.reason || code }); return; }
      if (res.status === 426 || code === 'EXTENSION_OUTDATED') { this.stopAll('NEEDS_UPDATE', { reason: 'OUTDATED' }); return; }
      if (code === 'CHAT_SYNC_OFF' || code === 'EXTENSION_OFF') { this.stopAll('SWITCHED_OFF', { reason: code }); return; }
      if (code === 'NOT_A_LEAD') {
        this.note(l.number, () => ({ reason: 'NOT_A_LEAD' }));
        this.answers.set(l.number, { reason: 'NOT_A_LEAD', until: this.now() + NOT_A_LEAD_MS });
        this.lanes.delete(l.number);
        this.stats.not_leads += 1;
        return;
      }
      if (code === 'GRANT_INVALID') { l.grant = null; l.grantAt = 0; if (l.tries < 3) { l.tries += 1; return; } }
      if (code === 'CHAT_MISMATCH' || (res.status >= 400 && res.status < 500 && ![408, 409, 429].includes(res.status))) {
        // the server refused these messages: they are dropped, never retried in a loop
        for (const id of [...l.queue.keys()].slice(0, BATCH)) l.queue.delete(id);
        this.stats.refused += 1;
        this.note(l.number, () => ({ reason: 'FAILED' }));
        this.onSkip(code === 'CHAT_MISMATCH' ? 'CHAT_MISMATCH' : 'REFUSED');
        return;
      }
      // the network, the server, or too many at once: keep the chat's messages and try later
      l.backoff = Math.min(BACKOFF_MAX, l.backoff ? l.backoff * 2 : BACKOFF_MIN);
      l.tries += 1;
      this.retries += 1;
      const wait = Math.round(l.backoff * (0.8 + 0.4 * this.random()));
      l.nextAt = this.now() + wait;
      this.setState('RETRYING', { in_ms: wait, pending: this.pending(), step, tries: l.tries });
    }

    /** The browser is back online (or the person came back): waiting chats try now. */
    retryNow() {
      if (this.stopped || this.paused) return;
      let any = false;
      for (const l of this.lanes.values()) if (l.queue.size && l.nextAt > this.now()) { l.nextAt = 0; any = true; }
      if (any) this.schedule(0);
    }

    snapshot() {
      return { ...this.stats, pending: this.pending(), retries: this.retries, last_sync_at: this.lastSyncAt };
    }
  }

  Object.assign(TFWA, { AllChats, checkRecord, recordToItem, ALL_PER_MINUTE: PER_MINUTE });
}(globalThis));
