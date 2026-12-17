/*
 * TaskFlow for WhatsApp Web: the ids TaskFlow has confirmed, per chat.
 *
 * An id is added only from a server answer's `settled` list, after the
 * server committed it. Ids that were sent but not confirmed are never here,
 * so a failed or cancelled upload is collected and sent again. At most 5,000
 * ids per chat, for 60 days; the least recently seen go first.
 *
 * `store` is { get(key) → Promise<value|undefined>, set(key, value) → Promise }
 * (chrome.storage.local in the extension, a Map in the tests).
 */
(function setup(root) {
  const TFWA = root.TFWA || (root.TFWA = {});
  const MAX_PER_CHAT = 5000;
  const KEEP_MS = 60 * 86400000;

  class SyncedCache {
    constructor(store, { now = () => Date.now() } = {}) {
      this.store = store;
      this.now = now;
      this.chats = new Map();
    }

    key(number) { return `synced:${number}`; }

    async load(number) {
      if (this.chats.has(number)) return this.chats.get(number);
      const saved = (await this.store.get(this.key(number))) || {};
      const cutoff = this.now() - KEEP_MS;
      const ids = new Map(Object.entries(saved).filter(([, at]) => at > cutoff));
      this.chats.set(number, ids);
      return ids;
    }

    async has(number, id) {
      return (await this.load(number)).has(id);
    }

    /** Marks ids as confirmed by the server. Call only with a server answer's `settled`. */
    async confirm(number, ids) {
      if (!ids?.length) return;
      const map = await this.load(number);
      const at = this.now();
      for (const id of ids) { map.delete(id); map.set(id, at); }
      while (map.size > MAX_PER_CHAT) map.delete(map.keys().next().value);
      await this.store.set(this.key(number), Object.fromEntries(map));
    }

    async size(number) { return (await this.load(number)).size; }
  }

  Object.assign(TFWA, { SyncedCache, CACHE_MAX_PER_CHAT: MAX_PER_CHAT });
}(globalThis));
