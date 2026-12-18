import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { canAddToSpace, placeChoices, runLimited } from '../../lib/libraryManage.js';

/**
 * The places the person may add to, for Add, Add several and Move: the
 * spaces from GET /home they may add to, then each one's folders from GET
 * /spaces/:id (four at a time). A space shows at once; its folders follow.
 * Only places the server already shows the person are ever listed.
 *
 * → { status: 'loading' | 'ready' | 'error', choices[], spaces[], error, retry, folderNameOf(place) }
 */
export default function usePlaces() {
  const [state, setState] = useState({ status: 'loading', spaces: [], error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // this attempt's own flag, so a slow answer from an earlier attempt is dropped
    const live = { current: true };
    setState({ status: 'loading', spaces: [], error: null });
    (async () => {
      let home;
      try {
        home = await api.library.home();
      } catch (error) {
        if (live.current) setState({ status: 'error', spaces: [], error });
        return;
      }
      const spaces = (home.spaces || []).filter(canAddToSpace).map((s) => ({ ...s, folders: null }));
      if (!live.current) return;
      setState({ status: 'ready', spaces, error: null });
      await runLimited(spaces.map((s) => async () => {
        const detail = await api.library.space(s.id);
        if (!live.current) return;
        setState((now) => ({
          ...now,
          spaces: now.spaces.map((x) => (x.id === s.id ? { ...x, ...detail.space, my_role: detail.my_role || x.my_role, folders: detail.folders || [] } : x)),
        }));
      }), 4);
      // a space whose folders could not be loaded offers its top only, rather than waiting for ever
      if (live.current) setState((now) => ({ ...now, spaces: now.spaces.map((x) => (x.folders === null ? { ...x, folders: [] } : x)) }));
    })();
    return () => { live.current = false; };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // the same list until a space or its folders arrive, so screens can depend on it
  const choices = useMemo(() => placeChoices(state.spaces), [state.spaces]);
  const folderNameOf = useCallback((place) => {
    if (!place?.folder_id) return '';
    const space = state.spaces.find((s) => Number(s.id) === Number(place.space_id));
    return space?.folders?.find((f) => Number(f.id) === Number(place.folder_id))?.name || '';
  }, [state.spaces]);
  const spaceOf = useCallback((place) => state.spaces.find((s) => Number(s.id) === Number(place?.space_id)) || null, [state.spaces]);
  return { ...state, choices, retry, folderNameOf, spaceOf };
}
