import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useAuth, useRefData, useToast } from '../../state/AppState.jsx';
import { useLoad } from '../../lib/useLoad.js';
import { refreshLibraryAccess, useLibraryAccess } from '../../lib/useLibraryAccess.js';
import { HIDDEN_PLACE, isNotFound, problemOf } from '../../lib/library.js';
import {
  NAMED_ONLY_WORDS, convertOffer, departmentNote, folderPaths, folderTreeOrder, foldersForWords, grantsBody, grantsFrom, historyRows,
  narrowSpaceWords, resetNote, restoreWords, sameGrants, spaceEntryWords, widenSpaceWords,
} from '../../lib/libraryManage.js';
import { Badge, EmptyState, Field, Icon, Spinner } from '../../components/ui.jsx';
import FolderSettingsDialog from '../../components/library/FolderSettingsDialog.jsx';
import { ConfirmDialog } from '../../components/library/FormParts.jsx';
import GrantsEditor from '../../components/library/GrantsEditor.jsx';
import { useLibraryActions } from '../../components/library/LibraryActions.jsx';
import { AudienceChips, ColorPicker, ExpectedSharing, IconPicker } from '../../components/library/SpaceFields.jsx';
import { rememberSpaces } from '../../components/library/spaceCache.js';
import DriveFolderField from '../../components/library/DriveFolderField.jsx';
import { driveFolderChange, driveFolderProblem } from '../../lib/libraryDates.js';
import { formatDate } from '../../lib/format.js';

const RESETTABLE = new Set(['manager', 'member', 'viewer']);

/** Loads again in place whenever a library change is announced. */
function useReloadOnChange(load, changes) {
  const seen = useRef(changes);
  useEffect(() => {
    if (seen.current === changes) return;
    seen.current = changes;
    load.reload();
  }, [changes]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Space settings (/library/s/:spaceId/manage; the space's managers, and super
 * admins for every space): its name and look, who can see it, what it
 * expects at Google, its folders, archive or restore, and its history.
 * Every change to who can see it is previewed first; a wider one is
 * confirmed with Cancel focused, and the server refuses it without that.
 */
export default function SpaceSettings() {
  const { spaceId } = useParams();
  const lib = useLibraryActions();
  const spaceLoad = useLoad((signal) => api.library.space(spaceId, { signal }), [spaceId]);
  useReloadOnChange(spaceLoad, lib.changes);
  const heading = useRef(null);

  const data = spaceLoad.data;
  useEffect(() => {
    if (data?.space) rememberSpaces([data.space]);
    if (spaceLoad.status === 'ready') requestAnimationFrame(() => heading.current?.focus());
  }, [spaceLoad.status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (spaceLoad.status === 'loading') return <Spinner label="Opening the space settings" />;
  if (spaceLoad.status === 'error') {
    if (isNotFound(spaceLoad.error)) {
      return <EmptyState title="Not available" action={<Link className="btn btn-sm" to="/library">Back to the Library</Link>}>{HIDDEN_PLACE}</EmptyState>;
    }
    return (
      <EmptyState title="Could not open the settings" action={<button type="button" className="btn btn-sm" onClick={spaceLoad.retry}>Try again</button>}>
        {spaceLoad.error?.message}
      </EmptyState>
    );
  }
  if (!data?.can?.manage) {
    return (
      <EmptyState title="Only its managers change this space" action={<Link className="btn btn-sm" to={`/library/s/${spaceId}`}>Back to the space</Link>}>
        Ask one of its managers or a super admin.
      </EmptyState>
    );
  }
  const { space } = data;
  return (
    <div className={`lib-page lib-settings lib-color-${space.color || 'slate'}`}>
      <nav className="lib-crumbs small" aria-label="Breadcrumb">
        <Link to="/library" className="crumb-link">Library</Link>
        <span aria-hidden="true"> › </span>
        <Link to={`/library/s/${space.id}`} className="crumb-link">{space.name}</Link>
        <span aria-hidden="true"> › </span>
        <span aria-current="page">Manage</span>
      </nav>
      <header className="lib-space-head">
        <span className="lib-space-icon" aria-hidden="true"><Icon name={space.icon || 'folder'} size={20} /></span>
        <div className="grow">
          <h1 ref={heading} tabIndex={-1} className="lib-space-title">Manage {space.name} {space.archived && <Badge>Archived</Badge>}</h1>
          <p className="small muted">Changes to who can see it are shown to you before they are saved.</p>
        </div>
        <div className="lib-space-tools">
          <button type="button" className="btn btn-sm" onClick={() => lib.onNeedsLook(space)}>
            Needs a look{Number(data.needs_look) > 0 ? ` (${data.needs_look})` : ''}
          </button>
        </div>
      </header>

      <AboutSection key={`about-${space.id}`} data={data} onSaved={spaceLoad.reload} />
      <PeopleSection key={`people-${space.id}`} data={data} onSaved={spaceLoad.reload} />
      <FoldersSection data={data} />
      <StartersSection />
      <ArchiveSection data={data} onSaved={spaceLoad.reload} />
      <HistorySection spaceId={space.id} />
    </div>
  );
}

// ---------------------------------------------------------------- name, look, expected sharing

const sameForm = (a, b) => Object.keys(b).every((k) => a[k] === b[k]);

function AboutSection({ data, onSaved }) {
  const toast = useToast();
  const lib = useLibraryActions();
  const { space } = data;
  const start = useMemo(() => ({
    name: space.name || '', description: space.description || '', icon: space.icon || 'folder', color: space.color || 'slate',
    position: Number.isInteger(space.position) ? String(space.position) : '', expected_sharing: space.expected_sharing || 'DOMAIN',
    source_url: space.source_url || '',
  }), [space]);
  const [form, setForm] = useState(start);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [convert, setConvert] = useState(null); // the 409 NAMED_PEOPLE_ONLY departments
  // A fresh copy of the space (another tab saved, the page reloaded) replaces
  // the form only when nothing has been typed into it, or when it is another
  // space. Half-typed changes are never wiped by a reload.
  const shownFor = useRef({ id: space.id, start });
  const justSaved = useRef(false);
  useEffect(() => {
    const was = shownFor.current;
    shownFor.current = { id: space.id, start };
    if (was.start === start) return;
    const takeNew = justSaved.current || was.id !== space.id;
    justSaved.current = false;
    setForm((f) => (takeNew || sameForm(f, was.start) ? start : f));
  }, [space.id, start]);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const body = () => {
    const out = {};
    const name = form.name.replace(/\s+/g, ' ').trim();
    if (name !== space.name) out.name = name;
    if (form.description.trim() !== String(space.description || '').trim()) out.description = form.description.trim() || null;
    if (form.icon !== (space.icon || 'folder')) out.icon = form.icon;
    if (form.color !== (space.color || 'slate')) out.color = form.color;
    if (form.position !== '' && Number(form.position) !== space.position) out.position = Math.max(0, Math.min(10000, Math.round(Number(form.position)) || 0));
    if (form.expected_sharing !== space.expected_sharing) out.expected_sharing = form.expected_sharing;
    const drive = driveFolderChange(space.source_url, form.source_url);
    if (drive !== undefined) out.source_url = drive;
    return out;
  };

  const save = async (e, extra = {}) => {
    e?.preventDefault();
    if (!form.name.trim()) { setError('Give the space a name'); return; }
    const driveProblem = driveFolderProblem(form.source_url);
    if (driveProblem) { setError(driveProblem); document.getElementById('lib-space-drive')?.focus(); return; }
    const changes = { ...body(), ...extra };
    if (!Object.keys(changes).length) { toast.info('Nothing changed'); return; }
    setBusy(true);
    setError(null);
    try {
      await api.library.updateSpace(space.id, changes);
      justSaved.current = true;
      setConvert(null);
      toast.success(extra.convert_departments ? 'Saved. Its departments’ people are now named instead.' : 'Saved');
      lib.changed();
      onSaved?.();
    } catch (err) {
      const p = problemOf(err);
      if (p?.code === 'NAMED_PEOPLE_ONLY' && Array.isArray(p.departments)) setConvert(p.departments);
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="lib-section lib-settings-card" aria-labelledby="lib-about-head">
      <h2 id="lib-about-head" className="lib-subhead">About this space</h2>
      <form className="stack" onSubmit={save} noValidate>
        {error && <div className="lib-error" role="alert">{error}</div>}
        <Field label="Name">
          <input className="input" value={form.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} autoComplete="off" />
        </Field>
        <Field label="Description (optional)">
          <textarea className="input" rows={2} value={form.description} maxLength={1000} onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <Field label="Order" hint="Spaces with a lower number come first on the Library home.">
          <input className="input lib-narrow" type="number" min={0} max={10000} value={form.position} onChange={(e) => set({ position: e.target.value })} />
        </Field>
        <ExpectedSharing name="lib-space-expected" value={form.expected_sharing} onChange={(v) => set({ expected_sharing: v })} />
        {form.expected_sharing === 'RESTRICTED' && space.expected_sharing !== 'RESTRICTED' && <p className="small muted">{NAMED_ONLY_WORDS}</p>}
        <DriveFolderField id="lib-space-drive" value={form.source_url} onChange={(v) => set({ source_url: v })} />
        <IconPicker name="lib-space-icon" value={form.icon} onChange={(v) => set({ icon: v })} />
        <ColorPicker name="lib-space-color" value={form.color} onChange={(v) => set({ color: v })} />
        <div><button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
      {convert && (
        <ConfirmDialog
          title="Name the people instead?"
          confirmLabel={convertOffer(convert)}
          busy={busy}
          onCancel={() => setConvert(null)}
          onConfirm={() => save(null, { convert_departments: true })}
        >
          <p>{NAMED_ONLY_WORDS} {convertOffer(convert)}?</p>
          <p className="small muted">Nobody gains or loses access: the same people are named one by one.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- who can see it

function PeopleSection({ data, onSaved }) {
  const toast = useToast();
  const lib = useLibraryActions();
  const { user } = useAuth();
  const { users, departments, userById } = useRefData();
  const { space } = data;
  const isSuper = user?.role === 'super_admin';
  const peopleLoad = useLoad((signal) => api.library.spacePeople(space.id, { signal }), [space.id]);
  useReloadOnChange(peopleLoad, lib.changes);
  const original = useMemo(() => (peopleLoad.data ? grantsFrom(peopleLoad.data) : null), [peopleLoad.data]);
  const [grants, setGrants] = useState(null);
  const [audience, setAudience] = useState(space.audience);
  const [everyoneCanAdd, setEveryoneCanAdd] = useState(Boolean(space.everyone_can_add));
  const [ask, setAsk] = useState(null); // { preview, note? }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => { if (original) setGrants(original); }, [original]);
  useEffect(() => { setAudience(space.audience); setEveryoneCanAdd(Boolean(space.everyone_can_add)); }, [space.audience, space.everyone_can_add]);

  // The error comes first: a failed first load leaves grants empty, and the
  // spinner would otherwise spin for good with no way to try again.
  if (peopleLoad.status === 'error') {
    return (
      <section className="lib-section lib-settings-card">
        <h2 className="lib-subhead">Who can see it</h2>
        <p className="small">Could not load its people. <button type="button" className="btn-link" onClick={peopleLoad.retry}>Try again</button></p>
      </section>
    );
  }
  if (peopleLoad.status === 'loading' || !grants) {
    return <section className="lib-section lib-settings-card"><h2 className="lib-subhead">Who can see it</h2><Spinner label="Loading its people" /></section>;
  }

  const restricted = space.expected_sharing === 'RESTRICTED';
  const audienceChanged = audience !== space.audience;
  const ecaChanged = audience === 'EVERYONE' && everyoneCanAdd !== Boolean(space.everyone_can_add);
  const grantsChanged = !sameGrants(grants, original);
  const dirty = audienceChanged || ecaChanged || grantsChanged;

  const previewBody = () => ({ ...grantsBody(grants), audience, ...(audience === 'EVERYONE' ? { everyone_can_add: everyoneCanAdd } : {}) });

  const check = async (note = null) => {
    setBusy(true);
    setError(null);
    try {
      const preview = await api.library.previewSpacePeople(space.id, previewBody());
      const added = (preview.folders_for || []).map((f) => f.full_name);
      const resettable = (preview.folders_for || []).filter((f) => RESETTABLE.has(userById?.[f.user_id]?.role)).map((f) => f.full_name);
      const newDepartments = grants.departments.filter((d) => !original.departments.some((o) => o.department_id === d.department_id)).map((d) => d.name);
      const needsWords = preview.adds > 0 || preview.removes > 0 || added.length > 0 || newDepartments.length > 0;
      if (!needsWords && !note) { await apply(false); return; }
      setAsk({ preview, note, resettable, newDepartments });
    } catch (err) {
      setError(problemOf(err)?.code === 'NAMED_PEOPLE_ONLY' ? `${NAMED_ONLY_WORDS} Name the people instead.` : err.message);
    } finally {
      setBusy(false);
    }
  };

  // the order keeps every step from widening more than was shown: names first when it closes, the audience first when it opens
  const apply = async (confirmed) => {
    setBusy(true);
    setError(null);
    const widen = confirmed ? { confirm_widen: true } : {};
    try {
      if (audienceChanged && audience === 'LIMITED') {
        if (grantsChanged) await api.library.setSpacePeople(space.id, { ...grantsBody(grants), ...widen });
        await api.library.updateSpace(space.id, { audience: 'LIMITED', ...widen });
      } else if (audienceChanged && audience === 'EVERYONE') {
        await api.library.updateSpace(space.id, { audience: 'EVERYONE', everyone_can_add: everyoneCanAdd, ...widen });
        if (grantsChanged) await api.library.setSpacePeople(space.id, { ...grantsBody(grants), ...widen });
      } else {
        if (ecaChanged) await api.library.updateSpace(space.id, { everyone_can_add: everyoneCanAdd, ...widen });
        if (grantsChanged) await api.library.setSpacePeople(space.id, { ...grantsBody(grants), ...widen });
      }
      setAsk(null);
      toast.success('Saved who can see it');
      refreshLibraryAccess();
      lib.changed();
      onSaved?.();
      peopleLoad.reload();
    } catch (err) {
      const p = problemOf(err);
      if (p?.code === 'WIDENS_ACCESS') {
        // someone else changed it meanwhile: the numbers again, before anything more is saved
        setAsk(null);
        setBusy(false);
        await check('Who can see it changed since you looked. These are the numbers now.');
        return;
      }
      setAsk(null);
      setError(err.message);
      onSaved?.();
      peopleLoad.reload();
    } finally {
      setBusy(false);
    }
  };

  const p = ask?.preview;
  return (
    <section className="lib-section lib-settings-card" aria-labelledby="lib-people-head">
      <h2 id="lib-people-head" className="lib-subhead">Who can see it</h2>
      <div className="stack">
        {error && <div className="lib-error" role="alert">{error}</div>}
        <AudienceChips name="lib-space-audience" value={audience} onChange={setAudience} disabled={busy} legendHidden />
        <p className="small muted">
          {audience === 'EVERYONE'
            ? 'Everyone who can use the Library can see it.'
            : `Only the people and departments below${Number(peopleLoad.data?.super_admins) > 0 ? ', and the super admins,' : ''} can see it.`}
        </p>
        {audience === 'EVERYONE' && (
          <label className="check">
            <input type="checkbox" checked={everyoneCanAdd} onChange={(e) => setEveryoneCanAdd(e.target.checked)} disabled={busy} />
            <span>Everyone can add</span>
          </label>
        )}
        <GrantsEditor
          audience={audience}
          grants={grants}
          onChange={setGrants}
          users={users}
          departments={departments}
          restricted={restricted}
          me={user?.id}
          isSuper={isSuper}
          disabled={busy}
        />
        <div className="row">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => check()} disabled={busy || !dirty}>{busy ? 'Checking…' : 'Save'}</button>
          {dirty && (
            <button type="button" className="btn btn-sm" onClick={() => { setGrants(original); setAudience(space.audience); setEveryoneCanAdd(Boolean(space.everyone_can_add)); }} disabled={busy}>
              Undo changes
            </button>
          )}
        </div>
      </div>

      {ask && (
        <ConfirmDialog
          title={`Save who can see ${space.name}?`}
          confirmLabel="Save"
          busy={busy}
          onCancel={() => setAsk(null)}
          onConfirm={() => apply(true)}
        >
          {ask.note && <p className="small"><strong>{ask.note}</strong></p>}
          {p.adds > 0 && <p>{widenSpaceWords({ adds: p.adds, sample: p.sample_adds }, space.name)}</p>}
          {p.removes > 0 && <p>{narrowSpaceWords(p, space.name)}</p>}
          {!p.adds && !p.removes && <p>Nobody gains or loses access. Save?</p>}
          {(p.folders_for || []).slice(0, 5).map((f) => <p key={f.user_id} className="small">{foldersForWords(f, space.name)}</p>)}
          {(p.folders_for || []).length > 5 && <p className="small muted">And {(p.folders_for || []).length - 5} more people.</p>}
          {audience === 'LIMITED' && Number(p.can_be_reset_by) > 0 && ask.resettable.length > 0 && (
            <p className="small muted">{resetNote(ask.resettable)}</p>
          )}
          {ask.newDepartments.length > 0 && (
            <p className="small muted">{departmentNote({ movers: Number(p.can_move_people_in) || null, departments: ask.newDepartments })}</p>
          )}
        </ConfirmDialog>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- folders

function FoldersSection({ data }) {
  const lib = useLibraryActions();
  const [open, setOpen] = useState(null);
  const folders = data.folders || [];
  const paths = folderPaths(folders);
  // as a tree reads: each folder under its own parent (the server sends the top ones first)
  const inOrder = folderTreeOrder(folders);
  return (
    <section className="lib-section lib-settings-card" aria-labelledby="lib-folders-head">
      <h2 id="lib-folders-head" className="lib-subhead">Folders</h2>
      {!folders.length ? (
        <p className="small muted">No folders yet. Make one from the space’s page with New folder.</p>
      ) : (
        <ul className="lib-rows lib-folder-settings">
          {inOrder.map((f) => {
            const line = paths.get(Number(f.id));
            return (
              <li key={f.id} className="lib-folder-line" style={{ '--lib-depth': (line?.depth || 1) - 1 }}>
                <Icon name="folder" size={15} />
                <span className="grow truncate">{f.name}</span>
                {Number(f.item_count) > 0 && <span className="small muted">{f.item_count}<span className="lib-sr-only"> documents</span></span>}
                {f.archived && <Badge>Archived</Badge>}
                {(f.can?.rename || f.can?.manage) && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(f)} aria-label={`Settings for ${f.name}`}>Settings</button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {open && (
        <FolderSettingsDialog
          space={data.space}
          folder={open}
          folders={folders}
          onClose={() => setOpen(null)}
          onDone={() => { setOpen(null); lib.changed(); }}
        />
      )}
    </section>
  );
}

// ---------------------------------------------------------------- the starters left (super admins)

function StartersSection() {
  const access = useLibraryAccess();
  if (!access.can_set_up && !(access.starters_left || []).length) return null;
  const left = access.starters_left || [];
  if (!left.length) return null;
  return (
    <section className="lib-section lib-settings-card" aria-labelledby="lib-starters-head">
      <h2 id="lib-starters-head" className="lib-subhead">Starter spaces</h2>
      <p className="small">{left.length === 1 ? '1 starter space is' : `${left.length} starter spaces are`} not made yet: {left.map((s) => s.name).join(', ')}.</p>
      <div><Link className="btn btn-sm" to="/library/setup">Add starter spaces</Link></div>
    </section>
  );
}

// ---------------------------------------------------------------- archive and restore

function ArchiveSection({ data, onSaved }) {
  const toast = useToast();
  const lib = useLibraryActions();
  const navigate = useNavigate();
  const { space } = data;
  const [ask, setAsk] = useState(null); // { kind: 'archive' } | { kind: 'restore', change }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const archive = async () => {
    setBusy(true);
    try {
      await api.library.archiveSpace(space.id);
      setAsk(null);
      toast.success(`${space.name} archived. Only its managers and the super admins see it now.`);
      refreshLibraryAccess();
      lib.changed();
      onSaved?.();
    } catch (err) {
      setError(err.message);
      setAsk(null);
    } finally {
      setBusy(false);
    }
  };

  const restore = async (confirmed) => {
    setBusy(true);
    setError(null);
    try {
      await api.library.restoreSpace(space.id, confirmed ? { confirm_widen: true } : {});
      setAsk(null);
      toast.success(`${space.name} restored`);
      refreshLibraryAccess();
      lib.changed();
      onSaved?.();
    } catch (err) {
      const p = problemOf(err);
      if (p?.code === 'WIDENS_ACCESS' && !confirmed) setAsk({ kind: 'restore', change: p });
      else { setError(err.message); setAsk(null); }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="lib-section lib-settings-card" aria-labelledby="lib-archive-head">
      <h2 id="lib-archive-head" className="lib-subhead">{space.archived ? 'Restore' : 'Archive'}</h2>
      {error && <div className="lib-error" role="alert">{error}</div>}
      {space.archived ? (
        <>
          <p className="small">Archived{space.archived_at ? ` on ${formatDate(space.archived_at)}` : ''}. Only its managers and the super admins see it.</p>
          <div><button type="button" className="btn btn-sm" onClick={() => restore(false)} disabled={busy}>Restore space</button></div>
        </>
      ) : (
        <>
          <p className="small muted">Archiving a space makes it disappear for everyone except its managers and the super admins. Nothing in it is deleted.</p>
          <div><button type="button" className="btn btn-sm btn-danger" onClick={() => setAsk({ kind: 'archive' })} disabled={busy}>Archive space</button></div>
        </>
      )}
      {ask?.kind === 'archive' && (
        <ConfirmDialog title={`Archive ${space.name}?`} confirmLabel="Archive space" tone="danger" busy={busy} onCancel={() => setAsk(null)} onConfirm={archive}>
          <p>It disappears for everyone except its managers and the super admins. Its documents and folders are kept, and Restore brings it back.</p>
        </ConfirmDialog>
      )}
      {ask?.kind === 'restore' && (
        <ConfirmDialog title={`Restore ${space.name}?`} confirmLabel="Restore" busy={busy} onCancel={() => setAsk(null)} onConfirm={() => restore(true)}>
          <p>{restoreWords(ask.change, space.name)}</p>
        </ConfirmDialog>
      )}
      <p className="small"><button type="button" className="btn-link" onClick={() => navigate(`/library/s/${space.id}`)}>Back to {space.name}</button></p>
    </section>
  );
}

// ---------------------------------------------------------------- history

function HistorySection({ spaceId }) {
  const [open, setOpen] = useState(false);
  const { userById } = useRefData();
  const [pages, setPages] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [more, setMore] = useState({ busy: false, error: null });
  const load = useLoad((signal) => api.library.spaceActivity(spaceId), [spaceId, open], { enabled: open });
  useEffect(() => {
    if (load.status === 'ready') { setPages([historyRows(load.data)]); setCursor(load.data?.next_cursor || null); }
  }, [load.status, load.data]);

  const older = async () => {
    setMore({ busy: true, error: null });
    try {
      const next = await api.library.spaceActivity(spaceId, { cursor });
      setPages((p) => [...p, historyRows(next)]);
      setCursor(next?.next_cursor || null);
      setMore({ busy: false, error: null });
    } catch (err) {
      setMore({ busy: false, error: err });
    }
  };

  const nameOf = (id) => userById?.[id]?.full_name || null;
  const rows = pages.flat();
  return (
    <details className="lib-section lib-settings-card" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><h2 className="lib-subhead">History</h2></summary>
      {open && load.status === 'loading' && <Spinner label="Loading the history" />}
      {open && load.status === 'error' && <p className="small">Could not load the history. <button type="button" className="btn-link" onClick={load.retry}>Try again</button></p>}
      {open && load.status === 'ready' && !rows.length && <p className="small muted">Nothing recorded yet.</p>}
      {rows.length > 0 && (
        <ol className="lib-history">
          {rows.map((r) => (
            <li key={r.id}>
              <span>{spaceEntryWords(r, { nameOf })}</span>
              <span className="small muted">{r.actor?.full_name ? ` · ${r.actor.full_name}` : ''} · {formatDate(r.at, { withTime: true })}</span>
            </li>
          ))}
        </ol>
      )}
      {cursor && (
        <div>
          <button type="button" className="btn btn-sm" onClick={older} disabled={more.busy}>{more.busy ? 'Loading…' : 'Show older'}</button>
          {more.error && <span className="small"> Could not load more. {more.error.message}</span>}
        </div>
      )}
    </details>
  );
}
