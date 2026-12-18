import { useEffect, useState } from 'react';
import { api, tokenStore } from '../api/client.js';
import { useAuth, useRefData } from '../state/AppState.jsx';
import {
  LIBRARY_OFF, accessAnswer, clearLibraryAccess, libraryAccessCache, refreshLibraryAccess,
} from './libraryAccessCache.js';

export { LIBRARY_OFF, clearLibraryAccess, refreshLibraryAccess };

// a question that could not be asked is asked again after this long, at most
const RETRY_MS = 30000;


const shape = (data) => {
  const out = {
    on: true,
    has_spaces: Boolean(data?.has_spaces),
    can_make_space: Boolean(data?.can_make_space),
    can_set_up: Boolean(data?.can_set_up),
    starters_left: Array.isArray(data?.starters_left) ? data.starters_left : [],
  };
  // the menu item, the top-bar button and Ctrl K: only for people who can see
  // a space or make one, so switching it on never shows everyone an empty page
  out.shows = out.has_spaces || out.can_make_space;
  return out;
};

/**
 * Whether the Library shows for the signed-in person, from GET /library/access.
 * One answer per sign-in and switch position, shared by every screen (the
 * menu, the top bar, the finder, the library pages). A 404 (switched off) or
 * 403 (no library.view) reads as off. Any other failure (offline, a restart)
 * keeps the last answer for this sign-in, or off.
 *
 * Returns { on, has_spaces, can_make_space, can_set_up, starters_left[], shows, loading, failed? }
 * (failed: the question could not be asked, so it reads as off until asked again).
 */
export function useLibraryAccess() {
  const { user, can } = useAuth() || {};
  const { settings } = useRefData() || {};
  // the switch known to be off: nothing is asked
  const switchOff = settings?.library?.enabled === false;
  const allowed = Boolean(user) && Boolean(can?.('library.view')) && !switchOff;
  // a new sign-in has a new token; turning the switch or a key change gives a new key
  const key = allowed ? `${user.id}|${tokenStore.get() || ''}|${String(settings?.library?.enabled)}|${can('library.manage')}` : null;

  const [, rerender] = useState(0);
  useEffect(() => libraryAccessCache.subscribe(() => rerender((n) => n + 1)), []);

  const entry = libraryAccessCache.get();
  const entryKey = entry?.key ?? null;

  useEffect(() => {
    if (!key) return;
    const current = libraryAccessCache.get();
    if (current && current.key === key) return; // asked already: waiting or answered
    const lastKey = current?.key ?? current?.lastKey ?? null;
    const last = lastKey?.split('|')[0] === key.split('|')[0] ? (current?.data ?? current?.last ?? null) : null;
    const promise = api.library.access()
      .then(shape)
      .catch((err) => (err?.status === 404 || err?.status === 403 ? LIBRARY_OFF : (last || { ...LIBRARY_OFF, failed: true })));
    // while asking again for the same key, the last answer stays on screen
    const kept = lastKey === key ? (current?.data ?? current?.last ?? null) : null;
    libraryAccessCache.set({ key, data: null, promise, last: kept, lastKey: kept ? key : null });
    promise.then((result) => {
      const now = libraryAccessCache.get();
      if (now && now.promise === promise) {
        libraryAccessCache.set({ ...now, data: result });
        libraryAccessCache.notify();
      }
    });
  }, [key, entryKey]);

  // a question that could not be asked (offline, a restart) is asked again
  // when the connection or the window comes back, and after a while
  const failed = Boolean(entry && entry.key === key && entry.data?.failed);
  useEffect(() => {
    if (!failed || typeof window === 'undefined') return undefined;
    const again = () => { if (libraryAccessCache.get()?.data?.failed) refreshLibraryAccess(); };
    window.addEventListener('online', again);
    window.addEventListener('focus', again);
    const timer = setTimeout(again, RETRY_MS);
    return () => {
      window.removeEventListener('online', again);
      window.removeEventListener('focus', again);
      clearTimeout(timer);
    };
  }, [failed]);

  return accessAnswer(entry, key);
}
