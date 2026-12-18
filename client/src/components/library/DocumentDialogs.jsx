import { useEffect, useMemo, useRef, useState } from 'react';
import { detectLink, isUsableAddress, linkLabel } from '../../../../shared/libraryLinks.js';
import { api } from '../../api/client.js';
import { useAuth, useToast } from '../../state/AppState.jsx';
import { problemOf, rowIsLimited, versionWords } from '../../lib/library.js';
import { CANVA_EDIT_NOTE, addProblem, editPayload, ownerPlace, titleWithVersion } from '../../lib/libraryManage.js';
import { droppedDetails, kindFieldParts, kindFieldsBody, kindFieldsProblem, kindValuesFrom, refusalText } from '../../lib/libraryDates.js';
import KindFields from './KindFields.jsx';
import { Field, Icon, Modal } from '../ui.jsx';
import { AlreadyHere, Callout, ChoiceChips, KindSelect, SharingChips, useOpenDocument } from './FormParts.jsx';
import TypeTile from './TypeTile.jsx';
import { isLimitedSpace } from './spaceCache.js';
import usePlacePeople from './usePlacePeople.js';
import useReturnFocus from './useReturnFocus.js';

/**
 * The document editor's dialogs (plan, "What a document is"): Edit, New
 * version…, Fix this link and Withdraw this version. Each saves through its
 * own endpoint and says what it did.
 */

const STATUS_OPTIONS = [{ value: 'CURRENT', label: 'Current' }, { value: 'DRAFT', label: 'Draft' }];

const focusSoon = (ref) => requestAnimationFrame(() => ref.current?.focus());

/** The address box with its tile and type, shared by New version and Fix this link. */
function AddressBox({ inputRef, value, onChange, error, label = 'Link' }) {
  const link = useMemo(() => detectLink(value), [value]);
  return (
    <div className="field">
      <label htmlFor="lib-version-url">{label}</label>
      <div className="lib-url-row">
        {link ? <TypeTile linkType={link.link_type} size={32} /> : <span className="lib-tile lib-tone-none" style={{ width: 32, height: 32 }} aria-hidden="true"><Icon name="link" size={14} /></span>}
        <input
          ref={inputRef}
          id="lib-version-url"
          className="input grow"
          type="url"
          inputMode="url"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Paste the link"
          autoComplete="off"
          aria-invalid={error ? 'true' : undefined}
          aria-describedby="lib-version-url-hint"
        />
      </div>
      <div id="lib-version-url-hint" className={error ? 'field-error' : 'field-hint'}>
        {error || (link ? linkLabel(link.link_type, link.site) : 'TaskFlow does not open it.')}
      </div>
      {link?.canva_edit && <Callout tone="warning">{CANVA_EDIT_NOTE}</Callout>}
    </div>
  );
}

const urlProblem = (url) => {
  const p = addProblem({ url, title: 'x', space_id: 1 });
  return p?.field === 'url' ? p.text : null;
};

// ---------------------------------------------------------------- Edit

/** Edit: the document's own fields (PATCH /items/:id). Its place changes with Move, its link with New version or Fix this link. */
export function EditDialog({ item, onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const { user } = useAuth();
  const titleBox = useRef(null);
  const [form, setForm] = useState(() => ({
    title: item.title || '',
    kind: item.kind || 'OTHER',
    status: item.status === 'DRAFT' ? 'DRAFT' : 'CURRENT',
    owner_user_id: item.owner?.id ? String(item.owner.id) : '',
    description: item.description || '',
    tags: (item.tags || []).join(', '),
  }));
  // (1b) the kind's own fields; every kind's are kept in the form, only the chosen kind's are sent
  const [fields, setFields] = useState(() => kindValuesFrom(item));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  // who can own it is who can see where it sits: the server's limited-place test, and whether it is a more private place
  const place = ownerPlace(item, { spaceLimited: () => isLimitedSpace(item.space?.id) });
  const people = usePlacePeople(item.space?.id ? { space_id: item.space.id, folder_id: item.folder?.id ?? null, ...place } : null);
  useEffect(() => { focusSoon(titleBox); }, []);

  const save = async (e) => {
    e?.preventDefault();
    if (!form.title.trim()) { setError({ field: 'title', text: 'Give it a title a colleague would search for' }); focusSoon(titleBox); return; }
    const problem = kindFieldsProblem(form.kind, fields);
    if (problem) {
      setError(problem);
      requestAnimationFrame(() => document.getElementById(`lib-edit-${problem.field}`)?.focus());
      return;
    }
    const body = { ...editPayload(item, form), ...kindFieldsBody(form.kind, fields, item) };
    if (!Object.keys(body).length) { onClose?.(); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await api.library.updateItem(item.id, body);
      toast.success('Saved');
      onDone?.(result?.item);
    } catch (err) {
      setError({ field: 'form', text: refusalText(err) });
      setBusy(false);
    }
  };
  const parts = kindFieldParts(form.kind);
  const setField = (key, value) => { setFields((f) => ({ ...f, [key]: value })); if (error?.field === key) setError(null); };
  const dropping = droppedDetails(item, form.kind, kindFieldsBody(form.kind, fields, item));
  const shownKeys = new Set([...parts.dates, ...parts.texts].map((f) => f.key));
  const hiddenKept = Object.entries(kindValuesFrom(item)).some(([k, v]) => v && !shownKeys.has(k) && !dropping.length);

  const owners = people.list.filter((p) => p.id !== user?.id);
  const ownerKnown = !form.owner_user_id || String(user?.id) === form.owner_user_id || owners.some((p) => String(p.id) === form.owner_user_id);
  return (
    <Modal
      title={`Edit “${item.title}”`}
      onClose={onClose}
      size="libpanel"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="lib-edit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </>
      )}
    >
      <form id="lib-edit" className="stack lib-dialog" onSubmit={save} noValidate>
        {error?.field === 'form' && <div className="lib-error" role="alert">{error.text}</div>}
        <Field label="Title" error={error?.field === 'title' ? error.text : null}>
          <input ref={titleBox} className="input" value={form.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} autoComplete="off" />
        </Field>
        <div className="lib-form-row">
          <KindSelect id="lib-edit-kind" value={form.kind} onChange={(k) => set({ kind: k })} />
          <ChoiceChips name="lib-edit-status" legend="Status" value={form.status} options={STATUS_OPTIONS} onChange={(v) => set({ status: v })} />
        </div>
        {/* (1b) the fields this kind shows, under its own labels; the notice date is worked out, never typed */}
        {parts.dates.length > 0 && (
          <fieldset className="lib-chips-field lib-kind-dates">
            <legend className="small">Dates</legend>
            <KindFields idPrefix="lib-edit" kind={form.kind} fields={parts.dates} values={fields} onChange={setField} error={error} showNotice />
          </fieldset>
        )}
        <KindFields idPrefix="lib-edit" kind={form.kind} fields={parts.texts} values={fields} onChange={setField} error={error} />
        {dropping.length > 0 && (
          <p className="small muted">{dropping.join(' and ')} {dropping.length === 1 ? 'is' : 'are'} kept only for another kind, so saving takes {dropping.length === 1 ? 'it' : 'them'} away.</p>
        )}
        {item.kind !== form.kind && hiddenKept && (
          <p className="small muted">Details the new kind does not show stay saved, and come back if the kind is changed back.</p>
        )}
        <Field label="Owner" hint="Only people who can see this place can own it.">
          <select className="input" value={form.owner_user_id} onChange={(e) => set({ owner_user_id: e.target.value })}>
            <option value="">No owner</option>
            {user?.id && <option value={String(user.id)}>You ({user.full_name})</option>}
            {!ownerKnown && item.owner && <option value={String(item.owner.id)}>{item.owner.full_name}</option>}
            {owners.map((p) => <option key={p.id} value={String(p.id)}>{p.full_name}</option>)}
          </select>
        </Field>
        <Field label="Description (optional)">
          <textarea className="input" rows={3} value={form.description} maxLength={1000} onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <Field label="Tags (optional)" hint="Separate them with commas">
          <input className="input" value={form.tags} onChange={(e) => set({ tags: e.target.value })} autoComplete="off" />
        </Field>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- New version

/**
 * New version…: a new link, which becomes current; the one before is marked
 * superseded and stays listed. The document keeps its address, stars and place.
 */
export function NewVersionDialog({ item, onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const openDoc = useOpenDocument(onClose);
  const urlBox = useRef(null);
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [sharing, setSharing] = useState('UNKNOWN');
  const [matches, setMatches] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // the document's own limited-place answer, else what is known of its space
  const limited = rowIsLimited(item, () => isLimitedSpace(item.space?.id));
  useEffect(() => { focusSoon(urlBox); }, []);

  // the same file elsewhere: said, not stopped (a new version is often the file another document holds)
  useEffect(() => {
    if (!isUsableAddress(url)) { setMatches([]); return undefined; }
    let live = true;
    const timer = setTimeout(() => {
      api.library.checkUrl({ url: url.trim() })
        .then((r) => { if (live) setMatches((r.matches || []).filter((m) => Number(m.id) !== Number(item.id))); })
        .catch(() => { if (live) setMatches([]); });
    }, 450);
    return () => { live = false; clearTimeout(timer); };
  }, [url, item.id]);

  const save = async (e) => {
    e?.preventDefault();
    const problem = urlProblem(url);
    if (problem) { setError({ field: 'url', text: problem }); focusSoon(urlBox); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await api.library.addVersion(item.id, {
        url: url.trim(),
        ...(label.trim() ? { label: label.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(sharing !== 'UNKNOWN' ? { source_sharing: sharing } : {}),
      });
      toast.success(`New version added to ${item.title}`);
      onDone?.(result?.item);
    } catch (err) {
      setError({ field: 'form', text: err.message });
      setBusy(false);
    }
  };

  const now = versionWords(item.version);
  return (
    <Modal
      title={`New version of ${item.title}`}
      onClose={onClose}
      size="libpanel"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="lib-new-version" className="btn btn-primary" disabled={busy}>{busy ? 'Adding…' : 'Add version'}</button>
        </>
      )}
    >
      <form id="lib-new-version" className="stack lib-dialog" onSubmit={save} noValidate>
        {error?.field === 'form' && <div className="lib-error" role="alert">{error.text}</div>}
        <p className="small muted">
          The new link becomes current{now ? `; ${now} is kept as superseded` : ''}. The document keeps its address, its stars and its place.
          {' '}A Google file edited in place keeps its link and needs no new version.
        </p>
        <AddressBox inputRef={urlBox} value={url} onChange={(v) => { setUrl(v); if (error?.field === 'url') setError(null); }} error={error?.field === 'url' ? error.text : null} />
        <AlreadyHere matches={matches} onOpen={openDoc} />
        <Field label="Label (optional)" hint="Like “v8” or “Signed copy”">
          <input className="input" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Note (optional)" hint="What changed">
          <input className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
        </Field>
        {limited && <SharingChips name="lib-version-sharing" value={sharing} onChange={setSharing} />}
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- Fix this link

/**
 * Fix this link: corrects a mistyped or wrong address on a version, without a
 * false "v2". The wrong address is not kept, not even in the history.
 */
export function FixLinkDialog({ item, version, onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const openDoc = useOpenDocument(onClose);
  const urlBox = useRef(null);
  const v = version || item.version || {};
  const [url, setUrl] = useState(v.url || '');
  const [label, setLabel] = useState(v.label || '');
  const [note, setNote] = useState(v.note || '');
  const [matches, setMatches] = useState([]);
  const [anyway, setAnyway] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { focusSoon(urlBox); urlBox.current?.select?.(); }, []);

  const save = async (e) => {
    e?.preventDefault();
    const body = {};
    if (url.trim() !== String(v.url || '').trim()) {
      const problem = urlProblem(url);
      if (problem) { setError({ field: 'url', text: problem }); focusSoon(urlBox); return; }
      body.url = url.trim();
    }
    if (label.trim() !== String(v.label || '').trim()) body.label = label.trim();
    if (note.trim() !== String(v.note || '').trim()) body.note = note.trim();
    if (!Object.keys(body).length) { onClose?.(); return; }
    if (anyway) body.confirm_duplicate = true;
    setBusy(true);
    setError(null);
    try {
      const result = await api.library.fixVersion(item.id, v.id, body);
      toast.success(body.url ? 'Link fixed. The wrong address is not kept.' : 'Saved');
      onDone?.(result?.item);
    } catch (err) {
      const p = problemOf(err);
      if (p?.code === 'ALREADY_HERE') {
        setMatches(p.matches || []);
        setError({ field: 'already', text: err.message });
      } else {
        setError({ field: 'form', text: err.message });
      }
      setBusy(false);
    }
  };

  const which = titleWithVersion(item.title, v);
  return (
    <Modal
      title="Fix this link"
      onClose={onClose}
      size="libpanel"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="lib-fix-link" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </>
      )}
    >
      <form id="lib-fix-link" className="stack lib-dialog" onSubmit={save} noValidate>
        {error?.field === 'form' && <div className="lib-error" role="alert">{error.text}</div>}
        <p className="small muted">
          For a mistyped or wrong address on {which}. It stays the same version; the wrong address is not kept. For a newer file, use New version… instead.
        </p>
        <AddressBox inputRef={urlBox} value={url} onChange={(x) => { setUrl(x); setAnyway(false); setMatches([]); if (error?.field === 'url') setError(null); }} error={error?.field === 'url' ? error.text : null} />
        {!anyway && (
          <AlreadyHere
            matches={matches}
            onOpen={openDoc}
            onAnyway={() => { setAnyway(true); setError(null); }}
          />
        )}
        {error?.field === 'already' && !anyway && <div className="field-error" role="alert">{error.text}</div>}
        {anyway && <p className="small muted">Saving it even though the same file is in the library elsewhere.</p>}
        <Field label="Label (optional)">
          <input className="input" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Note (optional)">
          <input className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
        </Field>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- Withdraw

/**
 * Withdraw this version (the space's managers): hides the version and its
 * address from everyone else, with a reason. Cancel has the focus.
 */
export function WithdrawDialog({ item, version, onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const cancel = useRef(null);
  const v = version || item.version || {};
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { focusSoon(cancel); }, []);
  const isCurrent = !v.superseded_at;

  const withdraw = async () => {
    if (!reason.trim()) { setError('Say why, like “wrong file”'); document.getElementById('lib-withdraw-reason')?.focus(); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await api.library.withdrawVersion(item.id, v.id, reason.trim());
      toast.success('Version withdrawn. Only the managers of this space can still see it.');
      onDone?.(result?.item);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Withdraw ${titleWithVersion(item.title, v)}?`}
      onClose={onClose}
      size="sheet"
      footer={(
        <>
          <button ref={cancel} type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={withdraw} disabled={busy}>{busy ? 'Withdrawing…' : 'Withdraw this version'}</button>
        </>
      )}
    >
      <div className="stack lib-dialog">
        <p>
          This hides the version and its address from everyone except the managers of this space and the super admins.
          {isCurrent ? ' The latest earlier version that is not withdrawn becomes current again; if there is none, the document shows “No link” until one is added.' : ''}
        </p>
        <p className="small muted">Withdrawing does not change sharing in Google or Canva. Anyone who already has the link can still open it there.</p>
        <Field label="Why" error={error}>
          <input id="lib-withdraw-reason" className="input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Like “wrong file”" autoComplete="off" />
        </Field>
      </div>
    </Modal>
  );
}
