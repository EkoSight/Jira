import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { EXPECTED_SHARING_LABELS } from '../../../../shared/libraryStarter.js';
import { api } from '../../api/client.js';
import { useAuth, useToast } from '../../state/AppState.jsx';
import { refreshLibraryAccess, useLibraryAccess } from '../../lib/useLibraryAccess.js';
import { SETUP_KEPT_OUT, SETUP_PEOPLE_NOTE, starterChecklist, starterMadeWords, starterPayload } from '../../lib/libraryManage.js';
import { EmptyState, Icon } from '../../components/ui.jsx';
import { useLibraryActions } from '../../components/library/LibraryActions.jsx';

/**
 * Set up the library (/library/setup; super admins): the starter spaces not
 * made yet, as a checklist with their suggested access and folders. They can
 * be unticked and renamed. There are no people pickers here, and nothing is
 * made until Create these spaces.
 */
export default function SetUp() {
  const { user } = useAuth();
  const access = useLibraryAccess();
  const lib = useLibraryActions();
  const toast = useToast();
  const navigate = useNavigate();
  const heading = useRef(null);
  const isSuper = user?.role === 'super_admin';
  const [list, setList] = useState(() => starterChecklist(access.starters_left));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { requestAnimationFrame(() => heading.current?.focus()); }, []);
  // the list of what is left can arrive after the page opens
  const leftKey = (access.starters_left || []).map((s) => s.key).join(',');
  useEffect(() => { setList(starterChecklist(access.starters_left)); }, [leftKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isSuper) {
    // the first spaces are made already: this page has nothing for them
    if (access.has_spaces) return <Navigate to="/library" replace />;
    return (
      <EmptyState
        title="A super admin sets up the first spaces"
        action={access.can_make_space ? <button type="button" className="btn btn-sm" onClick={lib.onNewSpace}>New space</button> : <Link className="btn btn-sm" to="/library">Back to the Library</Link>}
      >
        {access.can_make_space ? 'You can make a plain space of your own meanwhile.' : 'Until then the Library shows only to people who can make spaces.'}
      </EmptyState>
    );
  }
  if (!list.length) {
    return (
      <EmptyState title="Every starter space is made" action={<Link className="btn btn-sm" to="/library">Back to the Library</Link>}>
        Make more with New space on the Library home.
      </EmptyState>
    );
  }

  const ticked = list.filter((r) => r.ticked);
  const change = (key, patch) => setList((l) => l.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const first = !access.has_spaces;

  const create = async () => {
    if (!ticked.length) { setError('Tick at least one space'); return; }
    if (ticked.some((r) => !String(r.name || '').trim())) { setError('Give each ticked space a name'); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await api.library.createStarterSpaces(starterPayload(list).spaces);
      // the answer lists only what was made: another super admin may have made them first
      refreshLibraryAccess();
      lib.changed();
      toast.success(starterMadeWords(result));
      navigate('/library');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="lib-page lib-setup">
      <nav className="lib-crumbs small" aria-label="Breadcrumb">
        <Link to="/library" className="crumb-link">Library</Link>
        <span aria-hidden="true"> › </span>
        <span aria-current="page">{first ? 'Set up' : 'Starter spaces'}</span>
      </nav>
      <header className="lib-space-head">
        <span className="lib-space-icon" aria-hidden="true"><Icon name="sparkle" size={20} /></span>
        <div className="grow">
          <h1 ref={heading} tabIndex={-1} className="lib-space-title">{first ? 'Set up your library' : 'Add starter spaces'}</h1>
          <p className="small muted">Untick what you do not need, and rename any. Nothing is made until you press Create these spaces.</p>
        </div>
      </header>

      <div className="lib-callout" role="note"><Icon name="lock" size={15} /><span>{SETUP_PEOPLE_NOTE}</span></div>

      <ul className="lib-starters">
        {list.map((r) => {
          const s = r.starter;
          return (
            <li key={r.key} className={`lib-starter lib-color-${s.color} ${r.ticked ? '' : 'is-off'}`}>
              <label className="check lib-starter-tick">
                <input type="checkbox" checked={r.ticked} onChange={(e) => change(r.key, { ticked: e.target.checked })} aria-label={`Make ${r.name || s.name}`} />
              </label>
              <span className="lib-space-icon" aria-hidden="true"><Icon name={s.icon || 'folder'} size={18} /></span>
              <div className="grow stack-sm">
                <label className="lib-sr-only" htmlFor={`lib-starter-${r.key}`}>Name of the {s.name} space</label>
                <input
                  id={`lib-starter-${r.key}`}
                  className="input lib-starter-name"
                  value={r.name}
                  maxLength={80}
                  disabled={!r.ticked}
                  onChange={(e) => change(r.key, { name: e.target.value })}
                />
                <p className="small muted">{s.description}</p>
                <p className="small">
                  <Icon name={s.audience === 'EVERYONE' ? 'globe' : 'lock'} size={12} /> {s.access_hint || (s.audience === 'EVERYONE' ? 'Everyone' : 'Limited')}
                  {s.audience === 'EVERYONE' && s.everyone_can_add ? ' · Everyone can add' : ''}
                  {' · '}Expected at Google: {EXPECTED_SHARING_LABELS[s.expected_sharing]}
                </p>
                {s.departments_hint && <p className="small muted">{s.departments_hint}</p>}
                {s.folders.length > 0 && (
                  <p className="small">
                    <span className="muted">Folders: </span>
                    {s.folders.map((f) => `${f.name}${f.private_hint ? ' (to make more private later)' : ''}`).join(', ')}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <p className="small muted lib-kept-out">{SETUP_KEPT_OUT}</p>
      {error && <div className="lib-error" role="alert">{error}</div>}
      <div className="row lib-setup-actions">
        <button type="button" className="btn btn-primary" onClick={create} disabled={busy || !ticked.length}>
          {busy ? 'Making…' : ticked.length === 1 ? 'Create this space' : ticked.length === list.length ? 'Create these spaces' : `Create these ${ticked.length} spaces`}
        </button>
        <Link className="btn" to="/library">Not now</Link>
      </div>
    </div>
  );
}
