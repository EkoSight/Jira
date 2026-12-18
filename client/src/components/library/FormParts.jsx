import { useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { KIND_GROUPS, kindLabel } from '../../../../shared/libraryKinds.js';
import { SHARING_CHOICES, audienceWords } from '../../lib/library.js';
import { alreadyHereText } from '../../lib/libraryManage.js';
import { Icon, Modal } from '../ui.jsx';
import { usePanelLink } from './DocRow.jsx';
import useReturnFocus from './useReturnFocus.js';

/** Opens a document's panel over the page behind (the one "Open it" leaves), after closing the dialog. */
export function useOpenDocument(onClose) {
  const navigate = useNavigate();
  const panelLink = usePanelLink();
  return useCallback((doc) => {
    const { to, state } = panelLink(doc.id);
    onClose?.();
    navigate(to, { state });
  }, [navigate, panelLink, onClose]);
}

/**
 * The small parts the adding and managing screens share: the Where picker,
 * the kind picker, the sharing chips, the "Already here" box and a
 * confirmation with Cancel focused.
 */

/**
 * Where it goes: only places the person may add to (usePlaces().choices),
 * each space with its folders under it. Under the box, who can see the
 * chosen place.
 */
export function PlaceSelect({ id, choices, value, onChange, loading = false, disabled = false, label = 'Where' }) {
  const chosen = choices.find((c) => c.key === value) || null;
  const groups = [];
  for (const c of choices) {
    let g = groups.find((x) => x.space_id === c.space_id);
    if (!g) { g = { space_id: c.space_id, name: c.space_name, list: [] }; groups.push(g); }
    g.list.push(c);
  }
  const waiting = Boolean(value) && !chosen && loading;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="input" value={value || ''} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
        {!chosen && <option value={waiting ? value : ''}>{waiting ? 'Loading…' : 'Choose a place'}</option>}
        {groups.map((g) => (
          <optgroup key={g.space_id} label={g.name}>
            {g.list.map((c) => (
              <option key={c.key} value={c.key}>
                {c.depth ? `${'\u00a0\u00a0\u00a0'.repeat(c.depth - 1)}${c.short.split(' › ').pop()}` : `${c.space_name} (top)`}{c.private ? ' · more private' : ''}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {chosen ? (
        <div className="field-hint lib-place-hint">
          <Icon name={chosen.limited ? 'lock' : 'globe'} size={12} />
          {' '}{chosen.label}: {chosen.private ? 'a more private folder' : chosen.limited ? audienceWords({ audience: 'LIMITED', count: chosen.people_count }) : 'everyone at the company'}
        </div>
      ) : !choices.length && !loading ? (
        <div className="field-hint">There is no place you can add to yet. Ask a space’s manager to make you Can add.</div>
      ) : null}
    </div>
  );
}

/** Kind, grouped the way the plan groups them. */
export function KindSelect({ id, value, onChange, label = 'Kind' }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="input" value={value || 'OTHER'} onChange={(e) => onChange(e.target.value)}>
        {KIND_GROUPS.map((g) => (
          <optgroup key={g.code} label={g.label}>
            {g.kinds.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

/** "How is it shared in Google / Canva?", with Not checked chosen until someone answers. */
export function SharingChips({ name, value, onChange, legend = 'How is it shared in Google / Canva?', children }) {
  return (
    <fieldset className="lib-chips-field">
      <legend className="small">{legend}</legend>
      <div className="lib-choice-chips" role="radiogroup">
        {SHARING_CHOICES.map((c) => (
          <label key={c.value} className={`kind-chip ${value === c.value ? 'is-active' : ''}`}>
            <input type="radio" name={name} value={c.value} checked={value === c.value} onChange={() => onChange(c.value)} className="lib-sr-only" />
            {c.label}
          </label>
        ))}
      </div>
      {children}
    </fieldset>
  );
}

/** Two or three chips that work as one choice (Current / Draft, Everyone / Limited). */
export function ChoiceChips({ name, legend, value, options, onChange, disabled = false, legendHidden = false }) {
  return (
    <fieldset className="lib-chips-field" disabled={disabled}>
      {/* legendHidden: a heading above already says it; screen readers still hear it */}
      {legend && <legend className={legendHidden ? 'lib-sr-only' : 'small'}>{legend}</legend>}
      <div className="lib-choice-chips" role="radiogroup">
        {options.map((o) => (
          <label key={o.value} className={`kind-chip ${value === o.value ? 'is-active' : ''}`}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="lib-sr-only" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A plain amber or grey note, read out once it shows. */
export function Callout({ tone = 'neutral', children, icon }) {
  return (
    <div className={`lib-callout ${tone === 'warning' ? 'is-warning' : ''}`} role="note">
      <Icon name={icon || (tone === 'warning' ? 'alert' : 'lock')} size={15} />
      <span>{children}</span>
    </div>
  );
}

/**
 * "Already here: Investor deck (v7) in Investors › Pitch decks", with Open
 * it / Add as a new version / Save anyway. Only documents the person can see
 * are ever listed (the server's own check).
 */
export function AlreadyHere({ matches, onOpen, onVersion, onAnyway, anywayLabel = 'Save anyway', boxRef }) {
  if (!matches?.length) return null;
  return (
    <div ref={boxRef} className="lib-callout is-warning lib-already" role="group" aria-label="Already in the library" tabIndex={-1}>
      <Icon name="alert" size={15} />
      <div className="stack-sm grow">
        {matches.slice(0, 3).map((m) => (
          <div key={`${m.id}-${m.version_id || ''}`} className="lib-already-row">
            <span>{alreadyHereText(m)}</span>
            <span className="lib-already-actions">
              {onOpen && <button type="button" className="btn btn-sm" onClick={() => onOpen(m)}>Open it</button>}
              {/* only on a document they may change (its owner, who added it, the space's managers) */}
              {onVersion && !m.archived && m.can_add_version !== false && <button type="button" className="btn btn-sm" onClick={() => onVersion(m)}>Add as a new version</button>}
            </span>
          </div>
        ))}
        {matches.length > 3 && <div className="small">And {matches.length - 3} more.</div>}
        {onAnyway && (
          <div>
            <button type="button" className="btn btn-sm" onClick={onAnyway}>{anywayLabel}</button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A confirmation with Cancel focused, so Enter never widens or narrows by
 * accident. `tone` 'danger' or 'primary' for the second button.
 */
export function ConfirmDialog({ title, children, confirmLabel = 'Save', tone = 'primary', busy = false, onConfirm, onCancel }) {
  useReturnFocus();
  const cancel = useRef(null);
  useEffect(() => { requestAnimationFrame(() => cancel.current?.focus()); }, []);
  return (
    <Modal
      title={title}
      onClose={busy ? () => {} : onCancel}
      size="sheet"
      footer={(
        <>
          <button ref={cancel} type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      )}
    >
      <div className="stack-sm lib-dialog">{children}</div>
    </Modal>
  );
}
