import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { Field, Modal } from '../ui.jsx';
import useReturnFocus from './useReturnFocus.js';

/**
 * New folder (POST /folders): a name, and a short description if wanted.
 * It sits in the place it was made from and has that place's people.
 */
export default function NewFolderDialog({ space, parent = null, onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const input = useRef(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { requestAnimationFrame(() => input.current?.focus()); }, []);

  const save = async (e) => {
    e?.preventDefault();
    const clean = name.trim();
    if (!clean) { setError('Give the folder a name'); input.current?.focus(); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await api.library.createFolder({
        space_id: space.id,
        ...(parent ? { parent_id: parent.id } : {}),
        name: clean,
        ...(description.trim() ? { description: description.trim() } : {}),
      });
      toast.success(`Folder “${clean}” made`);
      onDone?.(result?.folder);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const where = parent ? `${space.name} › ${parent.name}` : space.name;
  return (
    <Modal
      title="New folder"
      onClose={onClose}
      size="sheet"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="lib-new-folder" className="btn btn-primary" disabled={busy}>{busy ? 'Making…' : 'Make folder'}</button>
        </>
      )}
    >
      <form id="lib-new-folder" className="stack" onSubmit={save}>
        <p className="small muted">In {where}. It has the same people as the place it is in.</p>
        <Field label="Name" error={error}>
          <input ref={input} className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Description (optional)">
          <input className="input" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} autoComplete="off" />
        </Field>
      </form>
    </Modal>
  );
}
