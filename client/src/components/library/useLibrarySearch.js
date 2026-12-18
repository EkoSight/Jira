import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { createSequencer } from '../../lib/useLoad.js';
import { searchWords } from '../../../../shared/librarySearch.js';

/** Results appear from two characters. */
export const MIN_CHARS = 2;
const WAIT_MS = 200;

const clean = (filters) => Object.fromEntries(Object.entries(filters || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined && v !== false));

/**
 * The library's one search box (GET /search), shared by the home page and the
 * Ctrl K finder. It waits for a pause in typing, drops an answer that arrives
 * after a newer question, and keeps the last results on screen while the next
 * ones load, so the list never flickers empty.
 *
 * Returns { searching, words, status: 'idle'|'loading'|'ready'|'error', data, error, refreshing, answeredKey, loadMore, loadingMore, retry }
 * (answeredKey: the search the shown answer is for; "Show more" keeps it)."
 */
export function useLibrarySearch({ q, filters = {}, archived = false, limit = 30, changes = 0 }) {
  const query = String(q || '').trim();
  const params = clean(filters);
  const searching = query.length >= MIN_CHARS || Object.keys(params).length > 0;
  const key = JSON.stringify({ q: searching ? query : '', params, archived, limit });

  const [state, setState] = useState({ status: 'idle', data: null, error: null, refreshing: false });
  const [loadingMore, setLoadingMore] = useState(false);
  const [again, setAgain] = useState(0);
  const sequencer = useRef(createSequencer());
  const latestKey = useRef(key);
  latestKey.current = key;

  useEffect(() => {
    if (!searching) {
      sequencer.current.cancel();
      setState({ status: 'idle', data: null, error: null, refreshing: false });
      return undefined;
    }
    const isLatest = sequencer.current.next();
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    setState((s) => (s.data ? { ...s, refreshing: true } : { status: 'loading', data: null, error: null, refreshing: false }));
    const timer = setTimeout(() => {
      api.library.search({ ...(query.length >= MIN_CHARS ? { q: query } : {}), ...params, archived: archived ? 1 : 0, limit }, { signal: controller?.signal })
        .then((data) => { if (isLatest()) setState({ status: 'ready', data, error: null, refreshing: false, answeredKey: key }); })
        .catch((error) => { if (isLatest()) setState({ status: 'error', data: null, error, refreshing: false }); });
    }, WAIT_MS);
    return () => {
      clearTimeout(timer);
      controller?.abort();
    };
  }, [key, searching, again, changes]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => sequencer.current.cancel(), []);

  const loadMore = useCallback(() => {
    const cursor = state.data?.next_cursor;
    if (!cursor || loadingMore) return;
    const asked = key;
    setLoadingMore(true);
    api.library.search({ ...(query.length >= MIN_CHARS ? { q: query } : {}), ...params, archived: archived ? 1 : 0, limit, cursor })
      .then((more) => {
        if (latestKey.current !== asked) return;
        setState((s) => (s.data ? {
          ...s,
          data: { ...s.data, items: [...(s.data.items || []), ...(more.items || [])], next_cursor: more.next_cursor || null },
        } : s));
      })
      .catch(() => {})
      .finally(() => setLoadingMore(false));
  }, [state.data, loadingMore, key]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    ...state,
    searching,
    words: query ? searchWords(query) : [],
    loadMore,
    loadingMore,
    retry: () => setAgain((n) => n + 1),
  };
}
