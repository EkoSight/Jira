/**
 * The answer to GET /library/access, kept once per sign-in (useLibraryAccess.js
 * reads it). Its own file, with no imports, so signing out (state/AppState.jsx)
 * can clear it without a loop between the two modules.
 */

/** What the screens get while nothing is known, or when the Library is off. */
export const LIBRARY_OFF = Object.freeze({
  on: false, has_spaces: false, can_make_space: false, can_set_up: false, starters_left: [], shows: false,
});

let entry = null; // { key, data, promise } (while asking again: { key: null, last, lastKey })
const listeners = new Set();

const notify = () => { for (const fn of [...listeners]) fn(); };

export const libraryAccessCache = {
  get: () => entry,
  set: (next) => { entry = next; },
  notify,
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/**
 * Forgets the answer, so every screen asks again: on sign-out and when the
 * Library switch changes.
 */
export function clearLibraryAccess() {
  entry = null;
  notify();
}

/**
 * Asks again but keeps the last answer on screen meanwhile: after spaces are
 * made or someone's part changes, and to retry a question that could not be
 * asked. Nothing is unmounted, so a page being edited keeps its place and its
 * unsaved words. (Every request is still checked on the server; this only
 * decides whether the Library's menu shows.)
 */
export function refreshLibraryAccess() {
  if (entry) entry = { key: null, data: null, promise: null, last: entry.data ?? entry.last ?? null, lastKey: entry.key ?? entry.lastKey ?? null };
  notify();
}

/**
 * What the screens get from a cache entry for `key`: its answer; while it is
 * asked again, the last answer for the same key (so nothing unmounts and no
 * unsaved words are lost); else loading. Off when there is no key.
 */
export function accessAnswer(current, key) {
  if (!key) return { ...LIBRARY_OFF, loading: false };
  if (current && current.key === key && current.data) return { ...current.data, loading: false };
  if (current && current.lastKey === key && current.last && (!current.key || current.key === key)) return { ...current.last, loading: false, refreshing: true };
  return { ...LIBRARY_OFF, loading: true };
}
