/*
 * TaskFlow for WhatsApp Web: which number a saved contact's chat is, and
 * remembering it.
 *
 * WhatsApp Web (December 2026) shows a saved contact's number only in the
 * contact info panel, which the person opens by clicking the name at the top
 * (the extension never clicks). When the panel shows exactly one number next
 * to the header's name, the name → number pair is remembered, so the chat is
 * known the next time it is opened with the panel closed.
 *
 * A name is never trusted when it could be two people:
 *   - the panel once showed another number for it, or
 *   - the chat list shows that exact name more than once.
 * Such a name is marked AMBIGUOUS for good: its chats are known only while
 * the panel is open. Whenever the panel is open its number wins, and a
 * mismatch with what was remembered marks the name AMBIGUOUS.
 *
 * Kept per paired number in chrome.storage.local (`names:<number id>`), and
 * removed when the extension signs out. Names and numbers stay in this
 * browser: never logged, never in the health report, never sent (TaskFlow
 * only ever gets the number, through /check).
 *
 * A plain script (content scripts cannot be modules); it puts its parts on
 * globalThis.TFWA.
 */
(function setup(root) {
  const TFWA = root.TFWA || (root.TFWA = {});
  const MAX_NAMES = 2000;
  const AMBIGUOUS = '';

  class NameBook {
    constructor(store, { now = () => Date.now() } = {}) {
      this.store = store;
      this.now = now;
      this.key = null;
      this.names = new Map(); // name → { n: number or '' (ambiguous), at }
      this.loading = null;
    }

    /** Switches to one paired number's names (null: none, e.g. signed out). */
    async use(numberId) {
      const key = numberId ? `names:${numberId}` : null;
      if (key === this.key) return this.loading;
      this.key = key;
      this.names = new Map();
      if (!key) return null;
      this.loading = (async () => {
        const saved = (await this.store.get(key)) || {};
        if (this.key !== key) return;
        for (const [name, v] of Object.entries(saved)) if (v && typeof v.n === 'string') this.names.set(name, v);
      })();
      return this.loading;
    }

    /** { number } when remembered, { ambiguous: true }, or null. */
    lookup(name) {
      const v = name ? this.names.get(name) : null;
      if (!v) return null;
      return v.n === AMBIGUOUS ? { ambiguous: true } : { number: v.n };
    }

    /**
     * The panel showed `number` next to `name`: LEARNED (new), SAME (as
     * remembered), AMBIGUOUS (it was remembered with another number, or is
     * already ambiguous).
     */
    learn(name, number) {
      if (!name || !number || !this.key) return 'IGNORED';
      const v = this.names.get(name);
      if (v && v.n === AMBIGUOUS) return 'AMBIGUOUS';
      if (v && v.n !== number) { this.markAmbiguous(name); return 'AMBIGUOUS'; }
      this.set(name, number);
      return v ? 'SAME' : 'LEARNED';
    }

    markAmbiguous(name) {
      if (!name || !this.key) return;
      const v = this.names.get(name);
      if (v && v.n === AMBIGUOUS) return;
      this.set(name, AMBIGUOUS);
    }

    set(name, n) {
      this.names.delete(name);
      this.names.set(name, { n, at: this.now() });
      while (this.names.size > MAX_NAMES) this.names.delete(this.names.keys().next().value);
      this.save();
    }

    save() {
      if (!this.key) return;
      this.store.set(this.key, Object.fromEntries(this.names)).catch?.(() => {});
    }
  }

  /**
   * Which chat is open, from what the page shows. In order:
   *   1. the numbers in the rows' ids (WhatsApp Web before December 2026);
   *   2. the header, when it is a number (a contact not saved on the phone);
   *   3. the contact info panel, when it is open (and the name is learned);
   *   4. the name, when remembered and not ambiguous.
   * → { number, source: IDS | HEADER | INFO_PANEL | REMEMBERED, reason: null }
   *   or { number: null, reason }, reason one of NOT_ONE_TO_ONE, MIXED_NUMBERS,
   *   NO_HEADER, PANEL_SEVERAL, HEADER_PANEL_DIFFER, AMBIGUOUS_NAME, NO_NUMBER_SHOWN.
   *
   * `name` is the header's title; `sameNameInList` how often the chat list
   * shows exactly that name.
   */
  function chatIdentity({ descs, visible, name, sameNameInList = 0, book = null }) {
    const fromIds = TFWA.identifyChat(descs);
    if (fromIds.reason === 'NOT_ONE_TO_ONE' || fromIds.reason === 'MIXED_NUMBERS') return { number: null, reason: fromIds.reason };
    if (fromIds.number) {
      if (visible?.number && visible.number !== fromIds.number) return { number: null, reason: 'MIXED_NUMBERS' };
      return { number: fromIds.number, source: 'IDS', reason: null };
    }
    if (!visible || visible.reason === 'NO_HEADER') return { number: null, reason: 'NO_HEADER' };
    const saved = name && !visible.headerIsNumber;
    if (saved && book && sameNameInList > 1) book.markAmbiguous(name);
    if (visible.number) {
      if (visible.source === 'INFO_PANEL' && saved && book) book.learn(name, visible.number);
      return { number: visible.number, source: visible.source, reason: null };
    }
    if (visible.reason !== 'NO_NUMBER_SHOWN') return { number: null, reason: visible.reason };
    const known = saved && book ? book.lookup(name) : null;
    if (known?.ambiguous) return { number: null, reason: 'AMBIGUOUS_NAME' };
    if (known?.number) return { number: known.number, source: 'REMEMBERED', reason: null };
    return { number: null, reason: 'NO_NUMBER_SHOWN' };
  }

  Object.assign(TFWA, { NameBook, chatIdentity, NAMES_MAX: MAX_NAMES });
}(globalThis));
