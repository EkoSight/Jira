import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { STARTER_SPACES } from '../../../../shared/libraryStarter.js';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { refreshLibraryAccess } from '../../lib/useLibraryAccess.js';
import { Field, Modal } from '../ui.jsx';
import { AudienceChips, ColorPicker, ExpectedSharing, IconPicker } from './SpaceFields.jsx';
import useReturnFocus from './useReturnFocus.js';

/**
 * New space (POST /spaces), for people with "Make library spaces". The maker
 * manages it. A Limited space starts with only them and the super admins;
 * they add people from its Manage, where the change is previewed first.
 */
export default function NewSpaceDialog({ onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const navigate = useNavigate();
  const nameBox = useRef(null);
  const [form, setForm] = useState({
    name: '', description: '', icon: 'folder', color: 'blue', audience: 'LIMITED', everyone_can_add: false, expected_sharing: 'RESTRICTED', starter: '',
  });
  const [expectedTouched, setExpectedTouched] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  useEffect(() => { requestAnimationFrame(() => nameBox.current?.focus()); }, []);

  const setAudience = (audience) => set({
    audience,
    ...(expectedTouched ? {} : { expected_sharing: audience === 'EVERYONE' ? 'DOMAIN' : 'RESTRICTED' }),
    ...(audience === 'EVERYONE' ? {} : { everyone_can_add: false }),
  });

  const save = async (e) => {
    e?.preventDefault();
    const name = form.name.replace(/\s+/g, ' ').trim();
    if (!name) { setError({ field: 'name', text: 'Give the space a name' }); nameBox.current?.focus(); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await api.library.createSpace({
        name,
        ...(form.description.trim() ? { description: form.description.trim() } : {}),
        icon: form.icon,
        color: form.color,
        audience: form.audience,
        ...(form.audience === 'EVERYONE' ? { everyone_can_add: form.everyone_can_add } : {}),
        expected_sharing: form.expected_sharing,
        ...(form.starter ? { folders_from_starter: form.starter } : {}),
      });
      const id = result?.space?.id;
      refreshLibraryAccess();
      toast.success(form.audience === 'LIMITED' ? `${name} made. Add its people next.` : `${name} made`);
      onDone?.(result);
      if (id) navigate(form.audience === 'LIMITED' ? `/library/s/${id}/manage` : `/library/s/${id}`);
    } catch (err) {
      setError({ field: 'form', text: err.message });
      setBusy(false);
    }
  };

  return (
    <Modal
      title="New space"
      onClose={onClose}
      size="libpanel"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="lib-new-space" className="btn btn-primary" disabled={busy}>{busy ? 'Making…' : 'Make space'}</button>
        </>
      )}
    >
      <form id="lib-new-space" className="stack lib-dialog" onSubmit={save} noValidate>
        {error?.field === 'form' && <div className="lib-error" role="alert">{error.text}</div>}
        <Field label="Name" error={error?.field === 'name' ? error.text : null}>
          <input ref={nameBox} className="input" value={form.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} autoComplete="off" />
        </Field>
        <Field label="Description (optional)">
          <input className="input" value={form.description} maxLength={1000} onChange={(e) => set({ description: e.target.value })} autoComplete="off" />
        </Field>
        <AudienceChips name="lib-new-space-audience" value={form.audience} onChange={setAudience} />
        <p className="small muted">
          {form.audience === 'LIMITED'
            ? 'It starts with only you and the super admins. You add people from its Manage, and see who gains access before you save.'
            : 'Everyone who uses the Library can see it.'}
        </p>
        {form.audience === 'EVERYONE' && (
          <label className="check">
            <input type="checkbox" checked={form.everyone_can_add} onChange={(e) => set({ everyone_can_add: e.target.checked })} />
            <span>Everyone can add</span>
          </label>
        )}
        <ExpectedSharing name="lib-new-space-expected" value={form.expected_sharing} onChange={(v) => { setExpectedTouched(true); set({ expected_sharing: v }); }} />
        <Field label="Folders" hint="Copy the folder list of a starter space, or start with none.">
          <select className="input" value={form.starter} onChange={(e) => set({ starter: e.target.value })}>
            <option value="">No folders</option>
            {STARTER_SPACES.filter((s) => s.folders.length).map((s) => (
              <option key={s.key} value={s.key}>The folders of {s.name} ({s.folders.map((f) => f.name).join(', ')})</option>
            ))}
          </select>
        </Field>
        <IconPicker name="lib-new-space-icon" value={form.icon} onChange={(v) => set({ icon: v })} />
        <ColorPicker name="lib-new-space-color" value={form.color} onChange={(v) => set({ color: v })} />
      </form>
    </Modal>
  );
}
