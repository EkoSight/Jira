import { useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { SHARING_CHOICES } from '../../lib/library.js';
import { Icon } from '../ui.jsx';
import PeopleList from './PeopleList.jsx';
import { wordsFor } from './useItemActions.js';

/**
 * The Google lock on a row in a limited place: "Restricted (recorded)",
 * "Anyone with link ⚠", "Not checked". The longer words are its tooltip.
 */
export function LockBadge({ item }) {
  const words = wordsFor(item);
  return (
    <span className={`lib-lock-badge ${words.warn ? 'is-warning' : ''}`} title={`At Google or Canva: ${words.long}`}>
      {/* not checked: a neutral mark, not a lock that suggests it is closed */}
      <Icon name={words.value === 'UNKNOWN' ? 'help' : words.warn ? 'globe' : 'lock'} size={12} />
      <span className="lib-sr-only">At Google or Canva: </span>
      {/* on a narrow phone only the lock shows; the words stay for screen readers */}
      <span className="lib-lock-word">{words.short}</span>
    </span>
  );
}

/** "Wider at Google than in TaskFlow" (amber) and "Narrower at Google…" (grey). */
export function SharingFlags({ item }) {
  const words = wordsFor(item);
  if (!words.wider && !words.narrower) return null;
  return (
    <div className="lib-flags">
      {words.wider && <span className="badge badge-warning"><Icon name="alert" size={12} /> {words.wider}</span>}
      {words.narrower && <span className="small muted">{words.narrower}</span>}
    </div>
  );
}

/**
 * The two locks, side by side: who can find it in TaskFlow (enforced; tap for
 * the list) and how it is shared at Google or Canva (as someone recorded it;
 * TaskFlow did not check). People who may edit can change the second.
 */
export default function Locks({ item, peopleSummary, canChange, onChanged }) {
  const toast = useToast();
  const [showPeople, setShowPeople] = useState(false);
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState(item.sharing?.value || 'UNKNOWN');
  const [saving, setSaving] = useState(false);
  // the server's limited-place test for where it sits (a more private or archived folder, an archived space), not the space's audience alone
  const limited = peopleSummary
    ? (typeof peopleSummary.limited === 'boolean' ? peopleSummary.limited : peopleSummary.audience !== 'EVERYONE')
    : undefined;
  const count = Number.isInteger(peopleSummary?.count) ? peopleSummary.count : null;
  const words = wordsFor(item, { limited, count });
  const choiceWords = wordsFor({ ...item, sharing: { value: choice } }, { limited, count });
  const fromAddress = item.sharing?.how === 'ADDRESS' && item.sharing?.value === 'PUBLIC';
  const spaceName = item.space?.name || 'This space';

  const save = async () => {
    setSaving(true);
    try {
      const result = await api.library.setSharing(item.id, choice);
      setEditing(false);
      toast.success('Recorded. TaskFlow has not changed who can open it at Google or Canva.');
      onChanged?.(result?.item);
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="lib-locks" aria-label="Who can open it">
      <div className="lib-lock">
        <div className="lib-lock-head">In TaskFlow</div>
        <button type="button" className="lib-lock-value btn-link" onClick={() => setShowPeople(true)} aria-haspopup="dialog">
          <Icon name={limited === false ? 'globe' : 'lock'} size={14} />
          {limited === false ? `${spaceName}: everyone` : count !== null ? `${spaceName}: ${count} ${count === 1 ? 'person' : 'people'}` : spaceName}
        </button>
        <div className="small muted">Enforced by TaskFlow. See who can open it.</div>
      </div>

      <div className="lib-lock">
        <div className="lib-lock-head">At Google or Canva</div>
        {!editing ? (
          <>
            <div className={`lib-lock-value ${words.warn ? 'is-warning' : ''}`}>
              <Icon name={words.warn ? 'alert' : words.value === 'UNKNOWN' ? 'help' : 'lock'} size={14} />
              <span>{words.long}{words.warn ? ' ⚠' : ''}</span>
            </div>
            {words.note && <div className="small muted">{words.note}</div>}
            {canChange && !fromAddress && (
              <button type="button" className="btn btn-sm lib-lock-change" onClick={() => { setChoice(item.sharing?.value || 'UNKNOWN'); setEditing(true); }}>
                Change
              </button>
            )}
          </>
        ) : (
          <fieldset className="lib-chips-field">
            <legend className="small">How is this shared in Google or Canva?</legend>
            <div className="lib-choice-chips">
              {SHARING_CHOICES.map((c) => (
                <label key={c.value} className={`kind-chip ${choice === c.value ? 'is-active' : ''}`}>
                  <input type="radio" name={`lib-sharing-${item.id}`} value={c.value} checked={choice === c.value} onChange={() => setChoice(c.value)} className="lib-sr-only" />
                  {c.label}
                </label>
              ))}
            </div>
            <p className="small muted">Canva’s “Team” and OneDrive’s “People in your organization” count as Anyone at the company; “Specific people” counts as Restricted.</p>
            {choice === 'ANYONE_WITH_LINK' && choiceWords.anyoneNote && (
              <div className="lib-callout is-warning" role="note"><Icon name="alert" size={15} /><span>{choiceWords.anyoneNote}</span></div>
            )}
            <div className="row">
              <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
              <button type="button" className="btn btn-sm" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
            </div>
            <p className="small muted">This records what you see in Google or Canva. TaskFlow never changes sharing there.</p>
          </fieldset>
        )}
      </div>

      {showPeople && item.space?.id && <PeopleList space={item.space} onClose={() => setShowPeople(false)} />}
    </section>
  );
}
