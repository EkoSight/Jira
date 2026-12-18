import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { problemOf } from '../../lib/library.js';
import { FOLDER_ARCHIVE_WORDS, MAX_FOLDER_DEPTH as MAX_DEPTH, folderPaths, restoreWords, widenSpaceWords } from '../../lib/libraryManage.js';
import { Field, Modal } from '../ui.jsx';
import { ConfirmDialog } from './FormParts.jsx';
import FolderPrivacy from './FolderPrivacy.jsx';
import useReturnFocus from './useReturnFocus.js';
import DriveFolderField from './DriveFolderField.jsx';
import { driveFolderChange, driveFolderProblem } from '../../lib/libraryDates.js';

/**
 * Folder settings (plan, "Folder settings"). Rename: the space's managers and
 * the folder's maker. Move, archive and restore: the space's managers only.
 * Archiving a folder that still holds current documents asks to move them
 * first; restoring, or moving it somewhere more people can see, is a widening
 * and asks before it happens. Making it more private (its own list of named
 * people) is the managers' too, with its own preview and Save.
 *
 * Props: { space, folder, folders (the space's), onClose, onDone }
 */
export default function FolderSettingsDialog({ space, folder, folders = [], onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const navigate = useNavigate();
  const nameBox = useRef(null);
  const canRename = Boolean(folder.can?.rename);
  const canManage = Boolean(folder.can?.manage);
  const [name, setName] = useState(folder.name || '');
  const [description, setDescription] = useState(folder.description || '');
  const [parent, setParent] = useState(folder.parent_id ? String(folder.parent_id) : '');
  // (1b) the folder's own Drive folder: set by the space's managers only
  const [driveUrl, setDriveUrl] = useState(folder.source_url || '');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(null); // { kind: 'widen' | 'restore' | 'documents', text, run }
  useEffect(() => { requestAnimationFrame(() => (canRename ? nameBox.current : null)?.focus()); }, [canRename]);

  // where it may go: the top, or a folder that is not itself or inside it, keeping three levels at most
  const parents = useMemo(() => {
    const paths = folderPaths(folders);
    const inside = new Set([Number(folder.id)]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const f of folders) if (f.parent_id && inside.has(Number(f.parent_id)) && !inside.has(Number(f.id))) { inside.add(Number(f.id)); grew = true; }
    }
    const height = (id) => 1 + Math.max(0, ...folders.filter((f) => Number(f.parent_id) === Number(id)).map((f) => height(f.id)));
    const own = height(folder.id);
    return folders
      .filter((f) => !inside.has(Number(f.id)) && !paths.get(Number(f.id))?.archived)
      .filter((f) => (paths.get(Number(f.id))?.depth || 1) + own <= MAX_DEPTH)
      .map((f) => ({ id: Number(f.id), label: paths.get(Number(f.id))?.names.join(' › ') || f.name }));
  }, [folders, folder.id]);

  const finish = (message, result) => {
    toast.success(message);
    onDone?.(result);
  };
  const fail = (err) => { setError(err.message); setBusy(false); setAsk(null); };

  const save = async (e) => {
    e?.preventDefault();
    const body = {};
    if (canRename) {
      const clean = name.replace(/\s+/g, ' ').trim();
      if (!clean) { setError('Give the folder a name'); nameBox.current?.focus(); return; }
      if (clean !== folder.name) body.name = clean;
      if (description.trim() !== String(folder.description || '').trim()) body.description = description.trim();
    }
    if (canManage) {
      const problem = driveFolderProblem(driveUrl);
      if (problem) { setError(problem); document.getElementById('lib-folder-drive')?.focus(); return; }
      const drive = driveFolderChange(folder.source_url, driveUrl);
      if (drive !== undefined) body.source_url = drive;
    }
    const nextParent = parent ? Number(parent) : null;
    const moving = canManage && nextParent !== (folder.parent_id ? Number(folder.parent_id) : null);
    if (!Object.keys(body).length && !moving) { onClose?.(); return; }
    setBusy(true);
    setError(null);
    try {
      let result = null;
      if (Object.keys(body).length) result = await api.library.updateFolder(folder.id, body);
      if (moving) result = await moveTo(nextParent, false);
      if (result) finish('Folder saved', result);
    } catch (err) {
      fail(err);
    }
  };

  // a move somewhere more people can see asks first (409 WIDENS_ACCESS)
  const moveTo = async (parentId, confirmed) => {
    try {
      return await api.library.updateFolder(folder.id, { parent_id: parentId, ...(confirmed ? { confirm_widen: true } : {}) });
    } catch (err) {
      const p = problemOf(err);
      if (p?.code !== 'WIDENS_ACCESS' || confirmed) throw err;
      setBusy(false);
      setAsk({
        kind: 'widen',
        title: `Move ${folder.name}?`,
        text: widenSpaceWords(p, folder.name, { verb: 'Move' }),
        label: 'Move',
        run: async () => {
          const result = await moveTo(parentId, true);
          finish('Folder moved', result);
        },
      });
      return null;
    }
  };

  const archive = async (withDocuments = false) => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.library.archiveFolder(folder.id, withDocuments ? { with_documents: true } : {});
      finish('Folder archived. The same people can still see what is in it.', result);
    } catch (err) {
      const p = problemOf(err);
      if (p?.code === 'FOLDER_HAS_DOCUMENTS' && !withDocuments) {
        setBusy(false);
        setAsk({
          kind: 'documents',
          title: `Archive ${folder.name}?`,
          text: err.message,
          label: 'Archive it with them inside',
          run: () => archive(true),
        });
        return;
      }
      fail(err);
    }
  };

  const restore = async (confirmed = false) => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.library.restoreFolder(folder.id, confirmed ? { confirm_widen: true } : {});
      finish('Folder restored', result);
    } catch (err) {
      const p = problemOf(err);
      if (p?.code === 'WIDENS_ACCESS' && !confirmed) {
        setBusy(false);
        setAsk({ kind: 'restore', title: `Restore ${folder.name}?`, text: restoreWords(p, folder.name), label: 'Restore', run: () => restore(true) });
        return;
      }
      fail(err);
    }
  };

  return (
    <>
      <Modal
        title={`Folder settings: ${folder.name}`}
        onClose={onClose}
        size="sheet"
        footer={(
          <>
            <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
            {(canRename || canManage) && !folder.archived && (
              <button type="submit" form="lib-folder-settings" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
            )}
          </>
        )}
      >
        <form id="lib-folder-settings" className="stack lib-dialog" onSubmit={save} noValidate>
          {error && <div className="lib-error" role="alert">{error}</div>}
          {canRename && !folder.archived && (
            <>
              <Field label="Name">
                <input ref={nameBox} className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoComplete="off" />
              </Field>
              <Field label="Description (optional)">
                <input className="input" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} autoComplete="off" />
              </Field>
            </>
          )}
          {canManage && !folder.archived && (
            <Field label="Inside" hint="A folder can be three levels deep at most.">
              <select className="input" value={parent} onChange={(e) => setParent(e.target.value)}>
                <option value="">The top of {space.name}</option>
                {parents.map((p) => <option key={p.id} value={String(p.id)}>{p.label}</option>)}
              </select>
            </Field>
          )}
          {canManage && !folder.archived && (
            <DriveFolderField id="lib-folder-drive" value={driveUrl} onChange={setDriveUrl} />
          )}
        </form>
        {/* outside the form above: Enter in its people search never saves the folder's name */}
        <div className="stack lib-dialog lib-dialog-after">
          {canManage && !folder.archived && (
            <FolderPrivacy space={space} folder={folder} disabled={busy} onSaved={(message, result) => finish(message, result)} />
          )}
          {canManage && (
            <section className="lib-section stack-sm" aria-label="Archive">
              {folder.archived ? (
                <>
                  <p className="small">This folder is archived. Restoring it shows it in lists again.</p>
                  <div><button type="button" className="btn btn-sm" onClick={() => restore(false)} disabled={busy}>Restore folder</button></div>
                </>
              ) : (
                <>
                  <p className="small muted">{FOLDER_ARCHIVE_WORDS}</p>
                  <div><button type="button" className="btn btn-sm btn-danger" onClick={() => archive(false)} disabled={busy}>Archive folder</button></div>
                </>
              )}
            </section>
          )}
          {!canRename && !canManage && <p className="small muted">Only the managers of {space.name} can change this folder.</p>}
        </div>
      </Modal>
      {ask && (
        <ConfirmDialog
          title={ask.title}
          confirmLabel={ask.label}
          tone={ask.kind === 'documents' ? 'danger' : 'primary'}
          busy={busy}
          onCancel={() => setAsk(null)}
          onConfirm={async () => {
            setBusy(true);
            try { await ask.run(); } catch (err) { fail(err); }
          }}
        >
          <p>{ask.text}</p>
          {ask.kind === 'documents' && (
            <p className="small">
              <button type="button" className="btn-link" onClick={() => { onClose?.(); navigate(`/library/s/${space.id}/f/${folder.id}`); }}>
                Open the folder to move them
              </button>
            </p>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
