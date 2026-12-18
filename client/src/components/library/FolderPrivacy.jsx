import { useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { useRefData } from '../../state/AppState.jsx';
import { useLoad } from '../../lib/useLoad.js';
import { peopleMatch } from '../../lib/teamWork.js';
import { problemOf } from '../../lib/library.js';
import { peopleCount } from '../../lib/libraryManage.js';
import {
  PRIVATE_FOLDER_WORDS, effectiveWords, folderChangeWords, folderListBody, folderListFrom, folderPickable, folderSavedWords, sameFolderList,
} from '../../lib/libraryCare.js';
import { Avatar, Icon, Modal, Spinner } from '../ui.jsx';
import { ConfirmDialog } from './FormParts.jsx';
import useReturnFocus from './useReturnFocus.js';

const SHOW_NAMES = 12;

/** Who can see a folder, by name (GET /folders/:id/people): its effective list, the space's managers, the super admins. */
export function EffectiveList({ data, spaceName }) {
  if (!data) return null;
  const words = effectiveWords(data);
  const shown = words.people.slice(0, SHOW_NAMES);
  const more = words.people.length - shown.length;
  const limitedHere = data.is_private || (data.private_above || []).length > 0;
  return (
    <div className="stack-sm lib-effective">
      {limitedHere ? (
        words.people.length ? (
          <p className="small"><span className="muted">Who can see it:</span> {shown.join(', ')}{more > 0 ? ` and ${more} more` : ''}</p>
        ) : (
          <p className="small">Nobody else is on its list.</p>
        )
      ) : (
        <p className="small">Everyone who can see {spaceName || 'the space'} can see this folder ({peopleCount(Number(data.count) || 0)}).</p>
      )}
      {limitedHere && words.managers && <p className="small">{words.managers}</p>}
      {(data.private_above || []).length > 0 && (
        <p className="small muted">
          Inside {(data.private_above || []).map((f) => f.name).join(' › ')}, which {data.private_above.length === 1 ? 'is' : 'are'} more private too: only people on {data.private_above.length === 1 ? 'its list' : 'every list'} can be added here.
        </p>
      )}
      <p className="small muted">{words.superAdmins}</p>
    </div>
  );
}

/**
 * Who can see a folder, for anyone who can see it: the folder page's "Who
 * can see" opens this when the folder, or one above it, is more private.
 */
export function FolderPeopleList({ folder, spaceName, onClose }) {
  useReturnFocus();
  const load = useLoad((signal) => api.library.folderPeople(folder.id, { signal }), [folder.id]);
  return (
    <Modal title={`Who can see ${folder.name}`} onClose={onClose} size="sheet">
      {load.status === 'loading' && <Spinner label="Loading who can see it" />}
      {load.status === 'error' && (
        <div className="stack-sm">
          <p className="small">Could not load the list. {load.error?.message}</p>
          <div><button type="button" className="btn btn-sm" onClick={load.retry}>Try again</button></div>
        </div>
      )}
      {load.data && (
        <div className="stack">
          <p className="small"><Icon name="lock" size={14} /> {load.data.is_private ? 'This folder is more private: only its own list and the space’s managers see it.' : 'This folder sits inside a more private folder.'}</p>
          <EffectiveList data={load.data} spaceName={spaceName} />
        </div>
      )}
    </Modal>
  );
}

/**
 * Make this folder more private (Folder settings; the space's managers):
 * its own list of named people, picked from those who can see the space.
 * Nothing is saved before its preview: a narrower list says who loses
 * access, a wider one asks first with Cancel focused, and the server refuses
 * a widening without that confirmation.
 *
 * Props: { space, folder, onSaved(message, result), disabled }
 */
export default function FolderPrivacy({ space, folder, onSaved, disabled = false }) {
  const { users = [] } = useRefData() || {};
  const load = useLoad((signal) => api.library.folderPeople(folder.id, { signal }), [folder.id]);
  const everyone = space.audience === 'EVERYONE';
  const spacePeople = useLoad((signal) => api.library.spacePeople(space.id, { signal }), [space.id], { enabled: !everyone });
  const [list, setList] = useState(null); // { on, people[{ user_id, full_name, can_see }] }, once loaded
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [ask, setAsk] = useState(null); // { body, words, confirm }

  const saved = useMemo(() => (load.data ? folderListFrom(load.data) : null), [load.data]);
  const editing = list || saved;
  const dirty = Boolean(saved && list && !sameFolderList(list, saved));
  const pickable = useMemo(
    () => folderPickable({ audience: space.audience, spacePeople: spacePeople.data, users, chosen: editing?.people || [] }),
    [space.audience, spacePeople.data, users, editing],
  );
  const found = search.trim() ? peopleMatch(pickable, search, { limit: 6 }) : [];

  const change = (patch) => setList({ ...(list || saved), ...patch });
  const add = (u) => { change({ people: [...editing.people, { user_id: Number(u.id), full_name: u.full_name, can_see: true }] }); setSearch(''); };
  const remove = (id) => change({ people: editing.people.filter((p) => p.user_id !== id) });

  const put = async (body, confirmed) => {
    const result = await api.library.setFolderPeople(folder.id, { ...body, ...(confirmed ? { confirm_widen: true } : {}) });
    onSaved?.(folderSavedWords(body, folder.name), result);
  };

  // preview first; then save, or ask when it widens or narrows
  const save = async () => {
    const body = folderListBody(editing);
    setBusy(true);
    setError(null);
    try {
      const preview = await api.library.previewFolderPeople(folder.id, body);
      const words = folderChangeWords(preview, folder.name);
      if (words.widens || words.narrows) {
        setAsk({ body, words, confirm: words.widens });
        setBusy(false);
        return;
      }
      await put(body, false);
    } catch (err) {
      setError(problemOf(err)?.code === 'NAMED_PEOPLE_ONLY' ? 'A more private folder takes named people only. Name the people.' : err.message);
      setBusy(false);
    }
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await put(ask.body, ask.confirm);
    } catch (err) {
      const p = problemOf(err);
      // who can see it changed since the preview: show the numbers now, and ask again
      if (p?.code === 'WIDENS_ACCESS' && !ask.confirm) {
        setAsk({ body: ask.body, words: folderChangeWords({ adds: p.adds, sample_adds: p.sample, documents: p.documents }, folder.name), confirm: true });
        setBusy(false);
        return;
      }
      setAsk(null);
      setError(p?.code === 'WIDENS_ACCESS' ? 'Who can see it changed since you looked. Save again to see the numbers now.' : err.message);
      setBusy(false);
    }
  };

  return (
    <section className="lib-section stack-sm lib-private" aria-labelledby={`lib-private-${folder.id}`}>
      <h3 id={`lib-private-${folder.id}`} className="lib-subhead"><Icon name="lock" size={13} /> Make this folder more private</h3>
      <p className="small muted">{PRIVATE_FOLDER_WORDS}</p>
      {load.status === 'loading' && <Spinner label="Loading who can see it" />}
      {load.status === 'error' && (
        <p className="small">Could not load who can see it. <button type="button" className="btn-link" onClick={load.retry}>Try again</button></p>
      )}
      {editing && (
        <>
          {error && <div className="lib-error" role="alert">{error}</div>}
          <label className="check lib-private-switch">
            <input type="checkbox" checked={editing.on} disabled={disabled || busy} onChange={(e) => change({ on: e.target.checked })} />
            <span>More private: only the people named here and the space’s managers can see it</span>
          </label>
          {editing.on && (
            <div className="stack-sm">
              {!editing.people.length && <p className="small muted">Nobody named yet: only the space’s managers and the super admins would see it.</p>}
              <ul className="lib-people lib-grant-list" aria-label="On this folder’s list">
                {editing.people.map((p) => (
                  <li key={p.user_id} className="lib-person">
                    <Avatar name={p.full_name} size={24} userId={p.user_id} />
                    <span className="grow lib-grant-name">
                      {p.full_name}
                      {!p.can_see && <span className="small muted">can’t see it now</span>}
                    </span>
                    <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={() => remove(p.user_id)} disabled={disabled || busy}
                      aria-label={`Take ${p.full_name} off the list`}>
                      <Icon name="close" size={14} />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="field lib-person-search">
                <label htmlFor={`lib-private-search-${folder.id}`}>Add a person</label>
                <input id={`lib-private-search-${folder.id}`} className="input" value={search} onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (found.length === 1) add(found[0]); } }}
                  placeholder={`Someone who can see ${space.name}`} autoComplete="off" disabled={disabled || busy} />
                {found.length > 0 && (
                  <ul className="lib-person-results" aria-label="People found">
                    {found.map((u) => (
                      <li key={u.id}>
                        <button type="button" className="lib-person-pick" onClick={() => add(u)}>
                          <Avatar name={u.full_name} size={22} userId={u.id} />
                          <span className="grow truncate">{u.full_name}</span>
                          <span className="small muted truncate">{[u.department_name, u.job_title].filter(Boolean).join(' · ')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {search.trim() && !found.length && (
                  <div className="field-hint">{!everyone && spacePeople.status === 'loading' ? 'Loading the space’s people…' : `Nobody else who can see ${space.name} matches “${search.trim()}”.`}</div>
                )}
              </div>
            </div>
          )}
          <div className="row wrap">
            <button type="button" className="btn btn-sm" onClick={save} disabled={disabled || busy || !dirty}>
              {busy && !ask ? 'Checking…' : 'Save who can see it'}
            </button>
            {dirty && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setList(null); setError(null); }} disabled={busy}>Undo changes</button>}
          </div>
          <EffectiveList data={load.data} spaceName={space.name} />
        </>
      )}

      {ask && (
        <ConfirmDialog
          title={ask.words.widens ? `Let more people see ${folder.name}?` : `Fewer people will see ${folder.name}`}
          confirmLabel="Save"
          busy={busy}
          onCancel={() => setAsk(null)}
          onConfirm={confirm}
        >
          <p>{ask.words.text}</p>
          {ask.words.documents && <p className="small muted">{ask.words.documents}</p>}
        </ConfirmDialog>
      )}
    </section>
  );
}
