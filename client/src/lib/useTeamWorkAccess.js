import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth, useRefData } from '../state/AppState.jsx';
import { accessCacheKey, accessFailure } from './teamWork.js';

/**
 * What this person may use of Team tasks and Managers (GET /team-work/access),
 * asked once and shared by every screen and link that needs it. The copy is
 * kept for this sign-in and this access only: signing out, or a change of
 * role, permissions, department or the Projects and Goals switches, drops it.
 */
let cache = null; // { key, value?, promise? }

/** Forget the cached answer (signing out does this by itself). */
export function clearTeamWorkAccess() {
  cache = null;
}

function fetchAccess(key) {
  if (cache?.key === key && cache.value) return Promise.resolve(cache.value);
  if (cache?.key === key && cache.promise) return cache.promise;
  const promise = api.teamWorkAccess().then(
    (value) => {
      if (cache?.key === key) cache = { key, value };
      return value;
    },
    (error) => {
      if (cache?.key === key) cache = null;
      throw error;
    },
  );
  cache = { key, promise };
  return promise;
}

// "Try again" on one screen asks again for every screen showing the answer (the tabs too)
const retryListeners = new Set();
function retryAll() {
  for (const listener of [...retryListeners]) listener();
}

/**
 * { status, access, error, retry }. `status` is:
 * - 'loading' while asking;
 * - 'ready' with the answer in `access`;
 * - 'denied' when there is nothing to open: no user.view, or the server said no (403);
 * - 'error' when the question could not be answered (no connection, a server
 *   fault): screens show the error with `retry` ("Try again").
 * Screens treat anything but a ready answer as "no access", so a failure
 * never opens more. The returned object also works as a `load` for LoadState.
 */
export function useTeamWorkAccess() {
  const { user, can } = useAuth();
  const { settings } = useRefData();
  // every /team-work endpoint needs user.view, so without it nobody asks: the answer is "no"
  const allowed = Boolean(user) && can('user.view');
  const key = allowed ? accessCacheKey(user, settings) : null;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(() => (
    key && cache?.key === key && cache.value
      ? { key, status: 'ready', access: cache.value, error: null }
      : { key, status: 'loading', access: null, error: null }
  ));

  useEffect(() => {
    const listener = () => setAttempt((n) => n + 1);
    retryListeners.add(listener);
    return () => { retryListeners.delete(listener); };
  }, []);

  useEffect(() => {
    if (!key) {
      if (!user) cache = null; // signed out
      setState({ key, status: 'denied', access: null, error: null });
      return undefined;
    }
    if (cache?.key === key && cache.value) {
      setState({ key, status: 'ready', access: cache.value, error: null });
      return undefined;
    }
    let live = true;
    setState({ key, status: 'loading', access: null, error: null });
    fetchAccess(key).then(
      (access) => live && setState({ key, status: 'ready', access, error: null }),
      (error) => live && setState({ key, status: accessFailure(error), access: null, error }),
    );
    return () => { live = false; };
  }, [key, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const retry = useCallback(() => retryAll(), []);

  // an answer kept from before an access change is never shown
  if (state.key !== key) return { status: 'loading', access: null, error: null, retry };
  return { status: state.status, access: state.access, error: state.error, retry };
}
