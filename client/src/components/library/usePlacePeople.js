import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { useRefData } from '../../state/AppState.jsx';

/**
 * The people who can see a place, for the Owner list: everyone active in a
 * space open to everyone; in a limited space its named people and the people
 * of its departments (GET /spaces/:id/people); in a more private folder the
 * folder's effective list (GET /folders/:id/people: its own list and the
 * space's managers), or the space's managers only when the folder is not
 * known. The server checks the owner again on save.
 *
 * choice: a usePlaces() choice, or null → { list: [{ id, full_name }], status }
 */
export default function usePlacePeople(choice) {
  const { users } = useRefData();
  const [state, setState] = useState({ spaceId: null, data: null, status: 'idle' });
  const spaceId = choice?.space_id || null;
  const limited = Boolean(choice?.limited);
  // a more private folder answers for itself
  const folderId = choice?.private && choice?.folder_id ? Number(choice.folder_id) : null;
  const key = folderId ? `f${folderId}` : spaceId;

  useEffect(() => {
    if (!spaceId || !limited) return undefined;
    let live = true;
    setState({ spaceId: key, data: null, status: 'loading' });
    const ask = folderId ? api.library.folderPeople(folderId) : api.library.spacePeople(spaceId);
    ask
      .then((data) => { if (live) setState({ spaceId: key, data, status: 'ready' }); })
      .catch(() => { if (live) setState({ spaceId: key, data: null, status: 'error' }); });
    return () => { live = false; };
  }, [spaceId, limited, key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!choice) return { list: [], status: 'idle' };
  if (!limited) {
    const list = (users || []).filter((u) => u.is_active !== false).map((u) => ({ id: u.id, full_name: u.full_name }));
    return { list: byName(list), status: 'ready' };
  }
  if (state.spaceId !== key || !state.data) return { list: [], status: state.status };
  if (folderId) {
    const list = (state.data.effective || []).map((p) => ({ id: p.id, full_name: p.full_name }));
    return { list: byName(list), status: 'ready' };
  }
  const seen = new Map();
  for (const p of state.data.people || []) {
    if (choice.private && p.role !== 'MANAGE') continue;
    if (p.uses_library !== false) seen.set(p.id, { id: p.id, full_name: p.full_name });
  }
  if (!choice.private) {
    for (const d of state.data.departments || []) {
      if (d.switched_off) continue;
      for (const p of d.people || []) if (p.uses_library !== false && !seen.has(p.id)) seen.set(p.id, { id: p.id, full_name: p.full_name });
    }
  }
  return { list: byName([...seen.values()]), status: 'ready' };
}

const byName = (list) => list.sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)));
