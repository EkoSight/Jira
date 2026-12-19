/*
 * TaskFlow for WhatsApp Web: how syncing is going, for the extension's page.
 *
 * Counts and times only: never message text, names, numbers or ids. Written
 * to chrome.storage.local (`health`) at most every few seconds, and shown on
 * the extension's page under "How syncing is going".
 *
 * A plain script (content scripts cannot be modules); it puts its class on
 * globalThis.TFWA.
 */
(function setup(root) {
  const TFWA = root.TFWA || (root.TFWA = {});
  const WRITE_EVERY_MS = 5000;

  class Health {
    constructor(store, { version = null, now = () => new Date(), setTimer = (fn, ms) => setTimeout(fn, ms) } = {}) {
      Object.assign(this, { store, now, setTimer });
      this.timer = null;
      this.data = {
        extension_version: version,
        selectors_version: TFWA.SELECTORS_VERSION ?? null,
        started_at: now().toISOString(),
        state: 'IDLE',
        reason: null,
        last_sync_at: null,
        pending: 0,
        retries: 0,
        retrying_in_ms: null,
        skipped: {}, // NO_TIME, NO_DIRECTION, UNKNOWN_ID, ...
        not_identified: {}, // NO_NUMBER_SHOWN, AMBIGUOUS_NAME, ...
        selector_failures: 0,
        // 2.0, all chats: which mode runs, what the WA-JS adapter says, and counts of chats (never which ones)
        mode: 'DOM',
        wa_js: null, // { state, reason, version, quiet }
        all: null, // { chats_seen, chats_synced, not_leads, leads_created, messages_synced, refused, pending, retries, last_sync_at }
        catch_up: null, // { total, done, records, finished }
        updated_at: null,
      };
    }

    /** A new state of the sync engine (`engine` for its counters). */
    onState(state, engine = null) {
      const d = this.data;
      const name = state?.name || 'IDLE';
      const reason = state?.reason || null;
      const changed = name !== d.state || reason !== d.reason;
      if (changed && name === 'NOT_IDENTIFIED') d.not_identified[reason || 'UNKNOWN'] = (d.not_identified[reason || 'UNKNOWN'] || 0) + 1;
      if (changed && name === 'NEEDS_UPDATE' && reason === 'SELECTORS') d.selector_failures += 1;
      d.state = name;
      d.reason = reason;
      d.retrying_in_ms = name === 'RETRYING' ? (state.in_ms ?? null) : null;
      if (engine) {
        d.pending = engine.queue?.size || 0;
        d.retries = engine.retries || 0;
        d.last_sync_at = engine.lastSyncAt || d.last_sync_at;
      }
      this.later();
    }

    /** Which mode runs ('ALL' or 'DOM'), and the adapter's last word. */
    onMode(mode, adapter, fresh) {
      const d = this.data;
      const wa = adapter ? { state: adapter.state, reason: adapter.reason || null, version: adapter.version || null, quiet: !fresh } : null;
      if (d.mode === mode && JSON.stringify(d.wa_js) === JSON.stringify(wa)) return;
      d.mode = mode;
      d.wa_js = wa;
      this.later();
    }

    /** A new state of the all-chats engine. */
    onAll(state, engine) {
      const d = this.data;
      d.state = state?.name || 'IDLE';
      d.reason = state?.reason || null;
      d.retrying_in_ms = d.state === 'RETRYING' ? (state.in_ms ?? null) : null;
      if (engine) {
        d.all = engine.snapshot();
        d.pending = d.all.pending;
        d.retries = d.all.retries;
        d.last_sync_at = d.all.last_sync_at || d.last_sync_at;
      }
      this.later();
    }

    onCatchUp(p) {
      this.data.catch_up = { total: p.total, done: p.done, records: p.records, finished: p.finished === true };
      this.later();
    }

    /** A row that was not sent, and why (a reason code, nothing about the row). */
    onSkip(reason) {
      const k = String(reason || 'UNKNOWN').replace(/[^A-Z_]/g, '').slice(0, 40) || 'UNKNOWN';
      this.data.skipped[k] = (this.data.skipped[k] || 0) + 1;
      this.later();
    }

    snapshot() { return JSON.parse(JSON.stringify(this.data)); }

    later() {
      if (this.timer) return;
      this.timer = this.setTimer(() => { this.timer = null; this.write(); }, WRITE_EVERY_MS);
    }

    write() {
      this.data.updated_at = this.now().toISOString();
      return Promise.resolve(this.store.set('health', this.snapshot())).catch(() => {});
    }
  }

  Object.assign(TFWA, { Health });
}(globalThis));
