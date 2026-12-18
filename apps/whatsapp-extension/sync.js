/*
 * TaskFlow for WhatsApp Web: syncing the one open chat, with no DOM and no
 * Chrome APIs (both are handed in), so it can be tested on its own.
 *
 * The rules it keeps:
 *   - One chat at a time. Opening another chat, pausing, or any doubt about
 *     which chat is open starts a new generation: the old chat's queue is
 *     dropped, its requests are cancelled, its grant is forgotten. An answer
 *     that comes back for an old generation is ignored.
 *   - Nothing is sent before TaskFlow said the chat is with a lead (/check)
 *     and gave a grant for that one number.
 *   - Every row must name the open chat's number; one that names another
 *     number stops the chat.
 *   - An id is marked as synced only from the server's `settled` list.
 *     Failures stay queued and are retried with backoff (2 s to 60 s, give
 *     or take a fifth, so many tabs do not retry at once); retryNow() (the
 *     browser is back online) tries at once. An answer that settles nothing
 *     counts as a failure, so a lost acknowledgement is sent again later and
 *     the server, which knows the id, only confirms it.
 *   - The chat's number comes from the caller (read off the page, see
 *     names.js), or else from the rows' ids; rows with bare ids are sent as
 *     web:<number>:<id>.
 *
 * transport: {
 *   chatChanged(gen)                       → cancels requests of older generations
 *   check(number, gen)                     → Promise<{ ok, status, body }>
 *   send({ number, grant, items }, gen)    → Promise<{ ok, status, body }>
 * }
 */
(function setup(root) {
  const TFWA = root.TFWA || (root.TFWA = {});

  const BATCH = 200;
  const DEBOUNCE_MS = 800;
  const BACKOFF_MIN = 2000;
  const BACKOFF_MAX = 60000;

  class ChatSync {
    constructor({ transport, cache, onState = () => {}, onSkip = () => {}, order = null, now = () => new Date(), setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (h) => clearTimeout(h), random = Math.random, grantMinutes = 30 }) {
      Object.assign(this, { transport, cache, onState, onSkip, order, now, setTimer, clearTimer, random, grantMinutes });
      this.gen = 0;
      this.retries = 0; // since the extension started, for the health report
      this.lastSyncAt = null;
      this.paused = false;
      this.reset();
      this.state = { name: 'IDLE' };
    }

    reset() {
      this.chat = null;
      this.grant = null;
      this.grantAt = 0;
      this.queue = new Map();
      this.firstRows = null;
      this.skipped = 0;
      this.sending = false;
      this.backoff = 0;
      this.batchTries = 0;
      if (this.timer) this.clearTimer(this.timer);
      this.timer = null;
    }

    setState(name, extra = {}) {
      this.state = { name, ...extra };
      this.onState(this.state);
    }

    /** A new generation: whatever the previous chat had going is dropped and cancelled. */
    newGeneration() {
      this.gen += 1;
      this.reset();
      this.transport.chatChanged(this.gen);
      return this.gen;
    }

    /** Stops syncing the open chat at once, with a reason the badge shows. */
    stop(name, extra = {}) {
      this.newGeneration();
      this.setState(name, extra);
    }

    pause() { this.paused = true; this.stop('PAUSED'); }

    async resume(descs, ident = null) { this.paused = false; return this.openChat(descs, ident); }

    /** Nothing readable is open (no chat, or the page could not be read). */
    closeChat(name = 'IDLE', extra = {}) { this.stop(name, extra); }

    /**
     * A chat was opened (or the open one changed): identify it (`ident` from
     * the page, else from the rows' ids), ask TaskFlow, then send what is on screen.
     */
    async openChat(descs, ident = null) {
      const gen = this.newGeneration();
      if (this.paused) { this.setState('PAUSED'); return; }
      ident = ident || TFWA.identifyChat(descs);
      if (!ident.number) { this.setState('NOT_IDENTIFIED', { reason: ident.reason }); return; }
      this.chat = ident.number;
      this.firstRows = descs;
      this.setState('CHECKING');
      const ok = await this.askGrant(gen);
      if (!ok || gen !== this.gen) return;
      await this.takeFirstRows(gen);
    }

    /** What was on screen when the chat opened, once there is a grant (live: false, so it moves no clocks). */
    async takeFirstRows(gen) {
      const rows = this.firstRows;
      this.firstRows = null;
      if (rows) await this.addRows(rows, { live: false, gen });
    }

    async askGrant(gen) {
      const res = await this.transport.check(this.chat, gen);
      if (gen !== this.gen) return false;
      if (!res.ok) { this.failed(res, gen, 'check'); return false; }
      if (!res.body?.store) {
        this.chat = null;
        this.queue.clear();
        this.setState('NOT_A_LEAD', { reason: res.body?.reason || 'NOT_A_LEAD' });
        return false;
      }
      this.grant = res.body.grant;
      this.grantAt = Date.now();
      if (res.body.grant_minutes) this.grantMinutes = res.body.grant_minutes;
      return true;
    }

    /** Rows that appeared in the open chat. Any row from another number stops the chat. */
    async addRows(descs, { live = true, gen = this.gen } = {}) {
      if (gen !== this.gen || !this.chat || !this.grant) return;
      const ident = TFWA.identifyChat(descs);
      if (ident.reason === 'NOT_ONE_TO_ONE' || ident.reason === 'MIXED_NUMBERS' || (ident.number && ident.number !== this.chat)) {
        this.stop('NOT_IDENTIFIED', { reason: 'MIXED_NUMBERS' });
        return;
      }
      let skipped = 0;
      for (const d of descs) {
        const r = TFWA.readRow(d, { chat: this.chat, order: this.order, now: this.now(), live });
        if (r.skip === 'OTHER_CHAT') { this.stop('NOT_IDENTIFIED', { reason: 'MIXED_NUMBERS' }); return; }
        if (!r.item) { skipped += 1; this.onSkip(r.skip); continue; }
        if (this.queue.has(r.item.providerId)) continue;
        if (await this.cache.has(this.chat, r.item.providerId)) continue;
        if (gen !== this.gen) return;
        this.queue.set(r.item.providerId, r.item);
      }
      this.skipped = (this.skipped || 0) + skipped;
      if (this.queue.size) this.schedule(DEBOUNCE_MS);
      else if (!this.sending) this.setState('SYNCED', { skipped: this.skipped });
    }

    schedule(ms) {
      if (this.timer) this.clearTimer(this.timer);
      const gen = this.gen;
      this.timer = this.setTimer(() => { this.timer = null; if (gen === this.gen) this.flush(); }, ms);
    }

    /** Sends the next batch of the queue. Ids leave the queue only when the server lists them as settled. */
    async flush() {
      if (this.sending || !this.chat || !this.grant || !this.queue.size) return;
      const gen = this.gen;
      if (Date.now() - this.grantAt > (this.grantMinutes - 2) * 60000) {
        const ok = await this.askGrant(gen);
        if (!ok || gen !== this.gen) return;
      }
      const number = this.chat;
      const items = [...this.queue.values()].slice(0, BATCH);
      if (items.some((it) => it.chatNumber !== number)) { this.stop('NOT_IDENTIFIED', { reason: 'MIXED_NUMBERS' }); return; }
      this.sending = true;
      this.setState('SYNCING', { pending: this.queue.size });
      let res;
      try {
        res = await this.transport.send({ number, grant: this.grant, items }, gen);
      } catch (err) {
        res = { ok: false, status: 0, body: { error: String(err?.message || err) } };
      }
      if (gen !== this.gen) return; // a newer chat; this answer is not ours any more
      this.sending = false;
      if (!res.ok) { this.failed(res, gen, 'send'); return; }
      const settled = Array.isArray(res.body?.settled) ? res.body.settled.filter((id) => this.queue.has(id)) : [];
      if (!settled.length && res.body?.stop !== 'DO_NOT_SYNC') {
        // an answer that settles nothing: try again later rather than at once
        this.failed({ ok: false, status: 0, body: { code: 'NOTHING_SETTLED' } }, gen, 'send');
        return;
      }
      await this.cache.confirm(number, settled);
      if (gen !== this.gen) return;
      for (const id of settled) this.queue.delete(id);
      this.backoff = 0;
      this.batchTries = 0;
      this.lastSyncAt = this.now().toISOString();
      if (res.body?.stop === 'DO_NOT_SYNC') { this.stop('NOT_A_LEAD', { reason: 'DO_NOT_SYNC' }); return; }
      if (this.queue.size) this.schedule(0);
      else this.setState('SYNCED', { last: res.body?.counts || null, skipped: this.skipped || 0 });
    }

    failed(res, gen, step) {
      const code = res.body?.code || res.body?.details?.code || null;
      if (res.status === 401) { this.stop('SIGNED_OUT', { reason: res.body?.details?.reason || code }); return; }
      if (res.status === 426 || code === 'EXTENSION_OUTDATED') { this.stop('NEEDS_UPDATE', { reason: 'OUTDATED' }); return; }
      if (code === 'CHAT_MISMATCH') { this.stop('NOT_IDENTIFIED', { reason: 'MIXED_NUMBERS' }); return; }
      if (code === 'NOT_A_LEAD') { this.stop('NOT_A_LEAD', { reason: 'NOT_A_LEAD' }); return; }
      if (code === 'CHAT_SYNC_OFF' || code === 'EXTENSION_OFF') { this.stop('SWITCHED_OFF', { reason: code }); return; }
      if (code === 'GRANT_INVALID') { this.grant = null; this.grantAt = 0; this.retryGrant(gen); return; }
      if (res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 408) {
        this.stop('ERROR', { reason: code || `HTTP_${res.status}` });
        return;
      }
      // the network, the server, or too many at once: keep everything queued and try again later
      this.backoff = Math.min(BACKOFF_MAX, this.backoff ? this.backoff * 2 : BACKOFF_MIN);
      this.retries += 1;
      this.batchTries += 1;
      const wait = Math.round(this.backoff * (0.8 + 0.4 * this.random()));
      this.setState('RETRYING', { in_ms: wait, pending: this.queue.size, step, tries: this.batchTries });
      if (step === 'check') {
        this.retryGrant(gen, wait);
      } else this.schedule(wait);
    }

    /** The browser is back online (or the person came back): a waiting retry goes now. */
    retryNow() {
      if (this.state.name !== 'RETRYING' || this.sending || !this.chat) return;
      const gen = this.gen;
      if (this.grant) this.schedule(0);
      else this.retryGrant(gen, 0);
    }

    retryGrant(gen, ms = 0) {
      if (this.timer) this.clearTimer(this.timer);
      this.timer = this.setTimer(async () => {
        this.timer = null;
        if (gen !== this.gen || !this.chat) return;
        const ok = await this.askGrant(gen);
        if (ok && gen === this.gen) {
          await this.takeFirstRows(gen);
          if (gen !== this.gen) return;
          if (this.queue.size) this.flush();
          else this.setState('SYNCED', { skipped: this.skipped || 0 });
        }
      }, ms);
    }
  }

  Object.assign(TFWA, { ChatSync, SYNC_BATCH: BATCH });
}(globalThis));
