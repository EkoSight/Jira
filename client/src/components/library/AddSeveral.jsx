import { useEffect, useMemo, useRef, useState } from 'react';
import { suggestKind } from '../../../../shared/libraryKinds.js';
import { linkLabel } from '../../../../shared/libraryLinks.js';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { anyoneNote, parsePastedLinks, problemOf } from '../../lib/library.js';
import {
  LONG_PRESS_HINT, alreadyHereText, bulkRequests, bulkRows, findChoice, parsePlaceKey, placeKey, readClipboard, rowAction, rowChoices, rowProblem,
  rowWaits, runLimited, saveCount,
} from '../../lib/libraryManage.js';
import { Icon, Modal } from '../ui.jsx';
import { Callout, KindSelect, PlaceSelect, SharingChips } from './FormParts.jsx';
import { useLibraryActions } from './LibraryActions.jsx';
import TypeTile from './TypeTile.jsx';
import usePlaces from './usePlaces.js';
import useReturnFocus from './useReturnFocus.js';

/**
 * Add several (plan, "Add several"): the links pasted at once, in a review
 * table. Each row has its tile, a title to edit (a row with none is marked
 * and cannot be saved until named), its place (one for all, changeable per
 * row), its kind, and "Already here" when the same file is in a place the
 * person can see, with Skip / Add as a new version / Save anyway. One sharing
 * answer covers them all. Rows the server refuses come back with the reason;
 * the rest are saved.
 *
 * Opened with no rows (+ Add → Add several links at once…), it starts with a
 * box to paste them into, one per line.
 *
 * Props: { rows: [{ title, url }], space_id?, folder_id?, onClose, onDone }
 */
export default function AddSeveral({ rows: pasted = [], space_id: spaceId, folder_id: folderId, onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const lib = useLibraryActions();
  const places = usePlaces();
  const [rows, setRows] = useState(() => bulkRows(pasted));
  const [placeKeyAll, setPlaceKeyAll] = useState(spaceId ? placeKey({ space_id: spaceId, folder_id: folderId || null }) : '');
  const [sharing, setSharing] = useState('UNKNOWN');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(0);
  const [pasteText, setPasteText] = useState('');
  const [pasteHint, setPasteHint] = useState('');
  const head = useRef(null);
  const pasteBox = useRef(null);
  const live = useRef(true);
  // set again on mount: StrictMode mounts twice, and the first unmount must not leave it false
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const loadingFolders = places.status === 'loading' || places.spaces.some((s) => s.folders === null);
  const defaultPlace = parsePlaceKey(placeKeyAll);
  const defaultChoice = findChoice(places.choices, defaultPlace);

  // where they came from is not a place they may add to: choose again
  useEffect(() => {
    if (!placeKeyAll || loadingFolders || places.status !== 'ready' || defaultChoice) return;
    const top = spaceId ? findChoice(places.choices, { space_id: spaceId }) : null;
    setPlaceKeyAll(top ? top.key : '');
  }, [placeKeyAll, loadingFolders, places.status, defaultChoice, places.choices, spaceId]);

  // the kind follows the folder's name for rows nobody changed
  const folderOf = (place) => {
    const c = findChoice(places.choices, place);
    return c?.folder_id ? c.short.split(' › ').pop() : '';
  };
  const choiceKeys = places.choices.map((c) => c.key).join(',');
  useEffect(() => {
    setRows((list) => {
      let changed = false;
      const next = list.map((r) => {
        if (r.kindTouched) return r;
        const kind = suggestKind({ link_type: r.link_type, title: r.title, folderName: folderOf(r.place || defaultPlace) });
        if (kind === r.kind) return r;
        changed = true;
        return { ...r, kind };
      });
      return changed ? next : list;
    });
  }, [placeKeyAll, choiceKeys]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Already here": each address checked once, four at a time; a match is skipped unless the person says otherwise
  const checkAll = (list) => {
    const urls = [...new Set(list.filter((r) => !rowProblem({ ...r, title: r.title || 'x' })).map((r) => r.url))];
    setRows((now) => now.map((r) => (urls.includes(r.url) ? { ...r, check: { status: 'checking', matches: [] } } : r)));
    runLimited(urls.map((url) => async () => {
      const result = await api.library.checkUrl({ url });
      if (!live.current) return;
      const matches = result.matches || [];
      setRows((now) => now.map((r) => (r.url === url ? { ...r, check: { status: 'done', matches }, choice: matches.length && !r.choice ? 'skip' : r.choice } : r)));
    }), 4).then((outcomes) => {
      if (!live.current) return;
      const failed = new Set(urls.filter((_, i) => outcomes[i]?.error));
      if (failed.size) setRows((now) => now.map((r) => (failed.has(r.url) ? { ...r, check: { status: 'failed', matches: [] } } : r)));
    });
  };
  useEffect(() => { if (rows.length) checkAll(rows); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { requestAnimationFrame(() => (rows.length ? head.current : pasteBox.current)?.focus()); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // opened with nothing pasted yet: the links go in here, one per line
  const takeLinks = (html, text) => {
    const parsed = parsePastedLinks(html, text);
    if (!parsed.length) {
      setPasteHint('No links found. Paste the links, one per line.');
      return false;
    }
    const next = bulkRows(parsed);
    setRows(next);
    setPasteText('');
    setPasteHint('');
    checkAll(next);
    requestAnimationFrame(() => head.current?.focus());
    return true;
  };
  const onBoxPaste = (e) => {
    const html = e.clipboardData?.getData('text/html') || '';
    const text = e.clipboardData?.getData('text/plain') || '';
    if (parsePastedLinks(html, text).length) {
      e.preventDefault();
      takeLinks(html, text);
    }
  };
  const pasteButton = async () => {
    const clip = await readClipboard();
    if (clip && takeLinks(clip.html, clip.text)) return;
    if (!clip) setPasteHint(LONG_PRESS_HINT);
    pasteBox.current?.focus();
  };

  const change = (key, patch) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch, refused: patch.refused ?? null } : r)));
  const count = saveCount(rows, defaultPlace);
  const untitled = rows.filter((r) => r.choice !== 'skip' && !String(r.title || '').trim()).length;
  const waiting = rows.filter((r) => rowWaits(r)).length;
  const anyLimited = useMemo(() => rows.some((r) => findChoice(places.choices, r.place || defaultPlace)?.limited), [rows, places.choices, defaultPlace]);

  const save = async () => {
    if (!count) {
      setError(untitled ? 'Give each row a title first' : !defaultPlace ? 'Choose where they go' : 'There is nothing to save');
      return;
    }
    setBusy(true);
    setError('');
    const { bulk, versions } = bulkRequests(rows, { defaultPlace, sharing });
    const done = new Set();
    const refused = new Map(); // key → { text, matches? }
    for (const req of bulk) {
      try {
        const result = await api.library.bulkItems(req.body);
        for (const s of result.saved || []) done.add(req.keys[s.row]);
        for (const r of result.refused || []) refused.set(req.keys[r.row], { text: r.error, code: r.code, matches: r.matches });
      } catch (err) {
        for (const key of req.keys) refused.set(key, { text: err.message });
      }
    }
    const outcomes = await runLimited(versions.map((v) => () => api.library.addVersion(v.item_id, v.body)), 4);
    versions.forEach((v, i) => {
      if (outcomes[i].error) refused.set(v.key, { text: outcomes[i].error.message, code: problemOf(outcomes[i].error)?.code });
      else done.add(v.key);
    });

    const left = rows.filter((r) => !done.has(r.key) && r.choice !== 'skip').map((r) => {
      const no = refused.get(r.key);
      if (!no) return r;
      if (no.code === 'ALREADY_HERE') return { ...r, check: { status: 'done', matches: no.matches || [] }, choice: null, refused: no.text };
      return { ...r, refused: no.text };
    });
    const n = done.size;
    setSaved((s) => s + n);
    setBusy(false);
    if (!left.length) {
      toast.success(n === 1 ? 'Saved 1 link' : `Saved ${n} links`);
      onDone?.();
      return;
    }
    setRows(left);
    if (n) {
      lib.changed();
      toast.success(`Saved ${n}. ${left.length} still ${left.length === 1 ? 'needs' : 'need'} a look.`);
    } else {
      setError(refused.size ? 'Nothing was saved. The reasons are beside each row.' : 'Nothing was saved.');
    }
  };

  const closeNow = () => { if (saved) onDone?.(); else onClose?.(); };

  return (
    <Modal
      title={<h2 ref={head} tabIndex={-1}>{rows.length ? `Add ${rows.length} ${rows.length === 1 ? 'link' : 'links'}` : 'Add several links'}</h2>}
      label="Add several links"
      onClose={closeNow}
      size="lg"
      footer={(
        <>
          <span className="small muted grow lib-foot-note">
            {untitled ? `${untitled} without a title. ` : ''}{waiting ? `${waiting} already here: choose what to do. ` : ''}
          </span>
          <button type="button" className="btn" onClick={closeNow} disabled={busy}>{saved ? 'Close' : 'Cancel'}</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !count}>{busy ? 'Saving…' : `Save ${count}`}</button>
        </>
      )}
    >
      <div className="stack lib-several lib-dialog">
        {error && <div className="lib-error" role="alert">{error}</div>}
        <div className="lib-form-row">
          <PlaceSelect id="lib-several-place" label="Where (for all)" choices={places.choices} value={placeKeyAll} onChange={setPlaceKeyAll} loading={loadingFolders} />
        </div>
        {!rows.length && (
          <div className="field">
            <label htmlFor="lib-several-paste">Paste the links, one per line</label>
            <textarea
              ref={pasteBox}
              id="lib-several-paste"
              className="input"
              rows={5}
              value={pasteText}
              onChange={(e) => { setPasteText(e.target.value); setPasteHint(''); }}
              onPaste={onBoxPaste}
              placeholder={'Sample Investor Deck - https://…\nhttps://…'}
              aria-describedby="lib-several-paste-hint"
            />
            <div id="lib-several-paste-hint" className="field-hint">
              {pasteHint || 'A title before a link (Title - link) is kept. TaskFlow does not open the links.'}
            </div>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={pasteButton}>Paste</button>
              <button type="button" className="btn btn-sm" onClick={() => takeLinks('', pasteText)} disabled={!pasteText.trim()}>Review these links</button>
            </div>
          </div>
        )}
        <SharingChips name="lib-several-sharing" legend="How are they shared in Google / Canva? (one answer for all)" value={sharing} onChange={setSharing}>
          {sharing === 'ANYONE_WITH_LINK' && anyLimited && <Callout tone="warning">{anyoneNote({ count: defaultChoice?.limited ? defaultChoice.people_count : null })}</Callout>}
        </SharingChips>

        <ol className="lib-review" aria-label="Links to add">
          {rows.map((r, i) => {
            const action = rowAction(r, defaultPlace);
            const problem = r.choice === 'skip' ? null : rowProblem(r);
            const noTitle = !String(r.title || '').trim();
            return (
              <li key={r.key} className={`lib-review-row ${action === 'skip' ? 'is-skipped' : ''} ${action === 'blocked' ? 'is-blocked' : ''}`}>
                <TypeTile linkType={r.link_type} size={32} />
                <div className="lib-review-main">
                  <label className="lib-sr-only" htmlFor={`lib-row-title-${r.key}`}>Title of link {i + 1}</label>
                  <input
                    id={`lib-row-title-${r.key}`}
                    className={`input ${noTitle && r.choice !== 'skip' ? 'is-invalid' : ''}`}
                    value={r.title}
                    placeholder="No title: give it one"
                    maxLength={200}
                    onChange={(e) => change(r.key, { title: e.target.value })}
                    aria-invalid={noTitle && r.choice !== 'skip' ? 'true' : undefined}
                  />
                  <div className="small muted truncate" title={r.url}>{r.link_type ? linkLabel(r.link_type) : 'Web link'} · {r.url}</div>
                  {problem && !noTitle && <div className="field-error">{problem}</div>}
                  {r.refused && <div className="field-error" role="alert">{r.refused}</div>}
                  {r.check.matches.length > 0 && (
                    <div className="lib-review-flag">
                      <span className="badge badge-warning"><Icon name="alert" size={12} /> {alreadyHereText(r.check.matches[0])}</span>
                      <div className="lib-choice-chips" role="radiogroup" aria-label={`What to do with link ${i + 1}`}>
                        {rowChoices(r.check.matches[0]).map(([value, label]) => (
                          <label key={value} className={`kind-chip ${r.choice === value ? 'is-active' : ''}`}>
                            <input
                              type="radio"
                              className="lib-sr-only"
                              name={`lib-row-choice-${r.key}`}
                              checked={r.choice === value}
                              onChange={() => change(r.key, { choice: value, versionOf: value === 'version' ? r.check.matches[0].id : null })}
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                <div className="lib-review-side">
                  <label className="lib-sr-only" htmlFor={`lib-row-place-${r.key}`}>Where link {i + 1} goes</label>
                  <select
                    id={`lib-row-place-${r.key}`}
                    className="input"
                    value={r.place ? placeKey(r.place) : ''}
                    onChange={(e) => change(r.key, { place: e.target.value ? parsePlaceKey(e.target.value) : null })}
                    disabled={r.choice === 'skip' || r.choice === 'version'}
                  >
                    <option value="">Same as above</option>
                    {places.choices.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                  </select>
                  <KindSelect id={`lib-row-kind-${r.key}`} label={<span className="lib-sr-only">Kind of link {i + 1}</span>} value={r.kind} onChange={(k) => change(r.key, { kind: k, kindTouched: true })} />
                  {r.check.status === 'checking' && <span className="small muted">Checking…</span>}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </Modal>
  );
}
