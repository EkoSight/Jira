import { useEffect, useMemo, useRef, useState } from 'react';
import { detectLink, isUsableAddress, linkLabel } from '../../../../shared/libraryLinks.js';
import { suggestKind } from '../../../../shared/libraryKinds.js';
import { api } from '../../api/client.js';
import { useAuth, useToast } from '../../state/AppState.jsx';
import { anyoneNote, problemOf, providerName } from '../../lib/library.js';
import { kindFieldParts, kindFieldsBody, kindFieldsProblem, kindValuesFrom, refusalText, suggestedChoice } from '../../lib/libraryDates.js';
import {
  CANVA_EDIT_NOTE, DRIVE_FOLDER_NOTE, EDITED_IN_PLACE, LONG_PRESS_HINT, TITLE_HINT,
  addPayload, addProblem, findChoice, fromClipboard, newVersionQuestion, parsePlaceKey, placeKey, readClipboard,
} from '../../lib/libraryManage.js';
import { Field, Icon, Modal } from '../ui.jsx';
import { AlreadyHere, Callout, ChoiceChips, KindSelect, PlaceSelect, SharingChips, useOpenDocument } from './FormParts.jsx';
import KindFields from './KindFields.jsx';
import TypeTile from './TypeTile.jsx';
import { useLibraryActions } from './LibraryActions.jsx';
import { useItemActions } from './useItemActions.js';
import usePlaces from './usePlaces.js';
import usePlacePeople from './usePlacePeople.js';
import useReturnFocus from './useReturnFocus.js';

const STATUS_OPTIONS = [{ value: 'CURRENT', label: 'Current' }, { value: 'DRAFT', label: 'Draft' }];

/**
 * Add (plan, "Add"): paste a link and its tile and type show at once, from
 * the address alone (TaskFlow never opens it). A title only comes from the
 * clipboard when it carried one. Where offers only places the person may add
 * to, opening on the place they came from. Before saving, the same file
 * already in a place they can see, or a document that looks like an earlier
 * version, is offered instead.
 *
 * Props: { url?, title?, space_id?, folder_id?, onClose, onDone(item) }
 */
export default function AddDialog({ url: givenUrl = '', title: givenTitle = '', space_id: spaceId, folder_id: folderId, onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const { user } = useAuth();
  const lib = useLibraryActions();
  const actions = useItemActions();
  const places = usePlaces();
  const urlBox = useRef(null);
  const titleBox = useRef(null);
  const alreadyBox = useRef(null);

  const [form, setForm] = useState(() => ({
    url: String(givenUrl || '').trim(),
    title: String(givenTitle || '').trim(),
    place: spaceId ? placeKey({ space_id: spaceId, folder_id: folderId || null }) : '',
    kind: null, // null: the suggestion
    status: 'CURRENT',
    version_label: '',
    source_sharing: 'UNKNOWN',
    description: '',
    owner_user_id: user?.id ? String(user.id) : '',
    tags: '',
  }));
  // (1b) the kind's own fields (dates, notice period, other party, reference no.…), kept for every kind so changing it loses nothing
  const [fields, setFields] = useState(() => kindValuesFrom(null));
  // (1b) from the home page, Where follows the title's words until the person picks a place
  const [placeTouched, setPlaceTouched] = useState(Boolean(spaceId));
  const [suggestedKey, setSuggestedKey] = useState(null);
  const [more, setMore] = useState(false);
  const [pasteHint, setPasteHint] = useState('');
  const [check, setCheck] = useState({ status: 'idle', matches: [], same_title: [] });
  const [answer, setAnswer] = useState(null); // null | 'new' (not a new version) | 'anyway' (save the same file again)
  const [versionOf, setVersionOf] = useState(null); // the document to add to as a new version
  const [error, setError] = useState(null); // { field, text }
  const [busy, setBusy] = useState(false);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const place = parsePlaceKey(form.place);
  const choice = findChoice(places.choices, place);
  const loadingFolders = places.status === 'loading' || places.spaces.some((s) => s.folders === null);

  // where they came from is not a place they may add to (or not one at all): choose again
  useEffect(() => {
    if (!form.place || loadingFolders || places.status !== 'ready') return;
    if (!choice) {
      const top = spaceId ? findChoice(places.choices, { space_id: spaceId }) : null;
      set({ place: top ? top.key : '' });
    }
  }, [form.place, loadingFolders, places.status, choice, places.choices, spaceId]);
  // one place in all: that one
  useEffect(() => {
    if (!form.place && !loadingFolders && places.choices.length === 1) set({ place: places.choices[0].key });
  }, [form.place, loadingFolders, places.choices]);

  useEffect(() => {
    requestAnimationFrame(() => (form.url ? titleBox.current : urlBox.current)?.focus());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const link = useMemo(() => detectLink(form.url), [form.url]);
  const folderName = choice?.folder_id ? choice.short.split(' › ').pop() : '';
  const suggested = suggestKind({ link_type: link?.link_type, title: form.title, folderName });
  const kind = form.kind || suggested;
  const parts = kindFieldParts(kind);
  const setField = (key, value) => { setFields((f) => ({ ...f, [key]: value })); if (error && error.field === key) setError(null); };

  // (1b) a place suggested from the title's words, only among the places they may add to
  const suggestion = useMemo(
    () => (placeTouched || versionOf ? null : suggestedChoice(form.title, places.choices, places.spaces)),
    [placeTouched, versionOf, form.title, places.choices, places.spaces],
  );
  useEffect(() => {
    if (!suggestion || suggestion.key === form.place) return;
    setSuggestedKey(suggestion.key);
    set({ place: suggestion.key });
  }, [suggestion]); // eslint-disable-line react-hooks/exhaustive-deps
  const limited = Boolean(choice?.limited);
  const provider = providerName(link?.link_type) || 'Google';
  const driveFolder = link?.link_type === 'DRIVE_FOLDER';

  // "Already in the library?": once there is an address and a place
  const seq = useRef(0);
  const checkedFor = useRef(null);
  useEffect(() => {
    // any change makes an answer still on its way stale, so it is dropped when it comes
    const mine = ++seq.current;
    if (!link || !isUsableAddress(form.url) || !place?.space_id) {
      checkedFor.current = null;
      setCheck({ status: 'idle', matches: [], same_title: [] });
      return undefined;
    }
    // copies of the same file stay shown only while the address and the place are the same;
    // anything else waits for the new answer instead of showing (or blocking on) the old one
    const key = `${form.url.trim()}|${form.place}`;
    const sameFile = checkedFor.current === key;
    checkedFor.current = key;
    setCheck((c) => ({ status: 'checking', matches: sameFile ? c.matches : [], same_title: [] }));
    const timer = setTimeout(async () => {
      try {
        const result = await api.library.checkUrl({
          url: form.url.trim(),
          space_id: place.space_id,
          ...(place.folder_id ? { folder_id: place.folder_id } : {}),
          ...(form.title.trim() ? { title: form.title.trim() } : {}),
          kind,
        });
        if (mine !== seq.current) return;
        setCheck({ status: 'done', matches: result.matches || [], same_title: result.same_title || [] });
      } catch {
        if (mine === seq.current) setCheck({ status: 'failed', matches: [], same_title: [] });
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [form.url, form.title, form.place, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  // a different file or place asks again
  useEffect(() => { setAnswer(null); setVersionOf(null); }, [form.url, form.place]);

  const people = usePlacePeople(choice);

  const onUrlPaste = (e) => {
    const html = e.clipboardData?.getData('text/html') || '';
    const text = e.clipboardData?.getData('text/plain') || '';
    const got = fromClipboard(html, text);
    if (!got) return; // not a link: let it paste as it is
    e.preventDefault();
    takePaste(got);
  };

  const takePaste = (got) => {
    if (got.several) {
      lib.onAddSeveral({ rows: got.rows, space_id: place?.space_id || spaceId, folder_id: place ? place.folder_id : folderId });
      return;
    }
    set({ url: got.url, ...(got.title && !form.title.trim() ? { title: got.title } : {}) });
    setError(null);
    setPasteHint('');
    requestAnimationFrame(() => titleBox.current?.focus());
  };

  // the phone's Paste button: where the browser will not read the clipboard, the box and a hint
  const pasteButton = async () => {
    const clip = await readClipboard();
    const got = clip ? fromClipboard(clip.html, clip.text) : null;
    if (got) { takePaste(got); return; }
    setPasteHint(clip ? 'That is not a link. Copy the link to the document, then paste it here.' : LONG_PRESS_HINT);
    urlBox.current?.focus();
  };

  // only documents they may add a version to are offered (the server says which); an older answer without the field still offers it
  const sameTitle = check.same_title.filter((d) => d.version && d.can_add_version !== false);
  const matches = check.matches;
  const asksVersion = !versionOf && answer !== 'new' && answer !== 'anyway' && sameTitle.length > 0 && !matches.length;
  const waitsOnMatch = !versionOf && answer !== 'anyway' && matches.length > 0;

  const save = async ({ copy = false } = {}) => {
    // a new version needs only its link: it keeps its title and place
    const problem = addProblem(versionOf ? { url: form.url, title: versionOf.title, space_id: versionOf.id } : { ...form, space_id: place?.space_id });
    if (problem) {
      setError(problem);
      (problem.field === 'url' ? urlBox : problem.field === 'title' ? titleBox : { current: document.getElementById('lib-add-place') }).current?.focus();
      return;
    }
    const fieldProblem = versionOf ? null : kindFieldsProblem(kind, fields);
    if (fieldProblem) {
      setError(fieldProblem);
      // a text field sits under More details: open it first
      if (parts.texts.some((f) => f.key === fieldProblem.field)) setMore(true);
      requestAnimationFrame(() => document.getElementById(`lib-add-${fieldProblem.field}`)?.focus());
      return;
    }
    if (waitsOnMatch) {
      setError({ field: 'already', text: 'This file is already in the library. Open it, add it as a new version, or save it anyway.' });
      alreadyBox.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let item;
      if (versionOf) {
        const detail = await api.library.addVersion(versionOf.id, {
          url: form.url.trim(),
          ...(form.version_label.trim() ? { label: form.version_label.trim() } : {}),
          ...(form.source_sharing !== 'UNKNOWN' ? { source_sharing: form.source_sharing } : {}),
        });
        item = detail?.item || { id: versionOf.id, title: versionOf.title };
        toast.success(`New version added to ${versionOf.title}`);
      } else {
        const body = {
          ...addPayload({ ...form, kind, space_id: place.space_id, folder_id: place.folder_id, confirm_duplicate: answer === 'anyway' }, { me: user?.id }),
          ...kindFieldsBody(kind, fields),
        };
        const result = await api.library.createItem(body);
        item = result?.item;
        toast.success(`Added to ${choice?.label || 'the library'}`);
      }
      if (copy && item) await actions.copyLink(item);
      onDone?.(item);
    } catch (err) {
      const p = problemOf(err);
      if (p?.code === 'ALREADY_HERE') {
        setCheck((c) => ({ ...c, matches: p.matches || [] }));
        setAnswer(null);
        setError({ field: 'already', text: err.message || 'This file is already in the library.' });
        requestAnimationFrame(() => alreadyBox.current?.focus());
      } else {
        setError({ field: 'form', text: refusalText(err) });
      }
      setBusy(false);
    }
  };

  const openMatch = useOpenDocument(onClose);

  const sharingNotes = (
    <>
      {limited && form.source_sharing === 'ANYONE_WITH_LINK' && (
        <Callout tone="warning">{anyoneNote({ count: choice?.people_count, provider, driveFolder })}</Callout>
      )}
      {limited && driveFolder && form.source_sharing !== 'ANYONE_WITH_LINK' && <p className="small muted">{DRIVE_FOLDER_NOTE}</p>}
    </>
  );
  const sharingBlock = link?.published ? (
    <p className="small muted"><Icon name="globe" size={12} /> This link is published on the web: anyone can open it.</p>
  ) : (
    <SharingChips name="lib-add-sharing" value={form.source_sharing} onChange={(v) => set({ source_sharing: v })}>
      {sharingNotes}
      <p className="small muted">This records what you see in Google or Canva. TaskFlow never changes sharing there.</p>
    </SharingChips>
  );

  return (
    <Modal
      title={versionOf ? `New version of ${versionOf.title}` : 'Add a link'}
      onClose={onClose}
      size="libpanel"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn" onClick={() => save({ copy: true })} disabled={busy}>Save and copy link</button>
          <button type="submit" form="lib-add" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </>
      )}
    >
      <form id="lib-add" className="stack lib-add lib-dialog" onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
        {error?.field === 'form' && <div className="lib-error" role="alert">{error.text}</div>}

        <div className="field">
          <label htmlFor="lib-add-url">Link</label>
          <div className="lib-url-row">
            {link ? <TypeTile linkType={link.link_type} size={36} /> : <span className="lib-tile lib-tone-none" style={{ width: 36, height: 36 }} aria-hidden="true"><Icon name="link" size={16} /></span>}
            <input
              ref={urlBox}
              id="lib-add-url"
              className="input grow"
              type="url"
              inputMode="url"
              value={form.url}
              onChange={(e) => { set({ url: e.target.value }); if (error?.field === 'url') setError(null); }}
              onPaste={onUrlPaste}
              placeholder="Paste the link to the document"
              autoComplete="off"
              aria-invalid={error?.field === 'url' ? 'true' : undefined}
              aria-describedby="lib-add-url-hint"
            />
            <button type="button" className="btn" onClick={pasteButton}>Paste</button>
          </div>
          {!versionOf && (
            <button type="button" className="btn-link small lib-add-several-link"
              onClick={() => lib.onAddSeveral({ rows: [], space_id: place?.space_id || spaceId, folder_id: place ? place.folder_id : folderId })}>
              Add several links at once…
            </button>
          )}
          <div id="lib-add-url-hint" className={error?.field === 'url' ? 'field-error' : 'field-hint'}>
            {error?.field === 'url' ? error.text : pasteHint || (link ? linkLabel(link.link_type, link.site) : 'A Google, Canva, OneDrive or any web link. TaskFlow does not open it.')}
          </div>
          {link?.canva_edit && <Callout tone="warning">{CANVA_EDIT_NOTE}</Callout>}
        </div>

        {versionOf ? (
          <Callout>
            Adds this link as the newest version of {versionOf.title}. The older ones stay in its history.{' '}
            <button type="button" className="btn-link" onClick={() => { setVersionOf(null); setAnswer('new'); }}>Add as a new document instead</button>
          </Callout>
        ) : (
          <Field label="Title" hint={TITLE_HINT} error={error?.field === 'title' ? error.text : null}>
            <input
              ref={titleBox}
              className="input"
              value={form.title}
              maxLength={200}
              onChange={(e) => { set({ title: e.target.value }); if (error?.field === 'title') setError(null); }}
              placeholder={TITLE_HINT}
              autoComplete="off"
            />
          </Field>
        )}

        {asksVersion && (
          <div className="lib-callout lib-already" role="group" aria-label="A new version?">
            <Icon name="copy" size={15} />
            <div className="stack-sm grow">
              {sameTitle.slice(0, 2).map((d) => (
                <div key={d.id} className="lib-already-row">
                  <span>{newVersionQuestion(d)}</span>
                  <span className="lib-already-actions">
                    <button type="button" className="btn btn-sm" onClick={() => setVersionOf(d)}>Add as a new version</button>
                  </span>
                </div>
              ))}
              <div className="small muted">{EDITED_IN_PLACE}</div>
              <div><button type="button" className="btn btn-sm" onClick={() => setAnswer('new')}>No, it is a new document</button></div>
            </div>
          </div>
        )}

        {!versionOf && answer !== 'anyway' && (
          <AlreadyHere
            boxRef={alreadyBox}
            matches={matches}
            onOpen={openMatch}
            onVersion={(m) => setVersionOf({ id: m.id, title: m.title, place: m.place })}
            onAnyway={() => { setAnswer('anyway'); setError(null); }}
          />
        )}
        {error?.field === 'already' && <div className="field-error" role="alert">{error.text}</div>}
        {answer === 'anyway' && matches.length > 0 && !versionOf && (
          <p className="small muted">Saving it again here. The other copy stays where it is. <button type="button" className="btn-link" onClick={() => setAnswer(null)}>Undo</button></p>
        )}

        {versionOf ? (
          versionOf.place ? <p className="small muted">It stays in {versionOf.place}.</p> : null
        ) : (
          <PlaceSelect
            id="lib-add-place"
            choices={places.choices}
            value={form.place}
            onChange={(key) => { set({ place: key }); setPlaceTouched(true); if (error?.field === 'place') setError(null); }}
            loading={loadingFolders}
          />
        )}
        {!versionOf && !placeTouched && suggestedKey && form.place === suggestedKey && (
          <p className="small muted lib-suggested">Suggested from the title. Choose another place if it belongs elsewhere.</p>
        )}
        {error?.field === 'place' && <div className="field-error" role="alert">{error.text}</div>}
        {places.status === 'error' && (
          <div className="small">Could not load your places. <button type="button" className="btn-link" onClick={places.retry}>Try again</button></div>
        )}

        {!versionOf && (
          <div className="lib-form-row">
            <KindSelect id="lib-add-kind" value={kind} onChange={(k) => set({ kind: k })} />
            <ChoiceChips name="lib-add-status" legend="Status" value={form.status} options={STATUS_OPTIONS} onChange={(v) => set({ status: v })} />
          </div>
        )}
        <Field label="Version label (optional)" hint="Like “v7” or “Signed copy”">
          <input className="input" value={form.version_label} maxLength={80} onChange={(e) => set({ version_label: e.target.value })} autoComplete="off" />
        </Field>

        {/* in a limited place the sharing question is asked up front; in an open space it waits under More details */}
        {(limited || versionOf) && sharingBlock}

        {/* (1b) the dates the kind needs, with the worked-out notice date */}
        {!versionOf && parts.dates.length > 0 && (
          <fieldset className="lib-chips-field lib-kind-dates">
            <legend className="small">Dates</legend>
            <KindFields idPrefix="lib-add" kind={kind} fields={parts.dates} values={fields} onChange={setField} error={error} showNotice />
          </fieldset>
        )}

        {!versionOf && (
          <details className="lib-more" open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
            <summary>More details</summary>
            <div className="stack">
              {!limited && sharingBlock}
              <Field label="Description (optional)">
                <textarea className="input" rows={2} value={form.description} maxLength={1000} onChange={(e) => set({ description: e.target.value })} />
              </Field>
              <Field label="Owner" hint={limited ? 'Only people who can see this place are listed.' : 'The person to ask about it.'}>
                <select className="input" value={form.owner_user_id} onChange={(e) => set({ owner_user_id: e.target.value })}>
                  {user?.id && <option value={String(user.id)}>You ({user.full_name})</option>}
                  {people.list.filter((p) => p.id !== user?.id).map((p) => <option key={p.id} value={String(p.id)}>{p.full_name}</option>)}
                </select>
              </Field>
              <KindFields idPrefix="lib-add" kind={kind} fields={parts.texts} values={fields} onChange={setField} error={error} />
              <Field label="Tags (optional)" hint="Separate them with commas">
                <input className="input" value={form.tags} onChange={(e) => set({ tags: e.target.value })} autoComplete="off" />
              </Field>
            </div>
          </details>
        )}
      </form>
    </Modal>
  );
}
