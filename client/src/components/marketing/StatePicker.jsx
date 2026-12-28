/**
 * Limits a campaign to people in some states: tick states, each with how many
 * people it adds for the audience, segment and topic chosen, and see at once
 * how many would get it. Nothing ticked means every state.
 */

import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { INDIAN_STATES } from '../../lib/crm.js';
import { stateChoices, stateReach } from '../../lib/marketing.js';

const count = (n) => n.toLocaleString('en-IN');

export default function StatePicker({ audienceId, segmentId, topicId, states, includeNoState, readOnly, onChange }) {
  const [counts, setCounts] = useState(null);
  const [failed, setFailed] = useState(false);
  const [every, setEvery] = useState(false);

  // once sending has started who it went to is fixed, so today's counts would mislead
  useEffect(() => {
    if (readOnly) return undefined;
    let current = true;
    setCounts(null);
    setFailed(false);
    api.mkt.get('/recipient-states', { audience_id: audienceId || undefined, segment_id: segmentId || undefined, topic_id: topicId || undefined })
      .then((r) => { if (current) setCounts(r); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [audienceId, segmentId, topicId, readOnly]);

  if (readOnly) {
    return (
      <div className="mkt-subcard stack-sm">
        <strong>States</strong>
        <div className="small">{states.length ? `${states.join(', ')}${includeNoState ? ', and people with no state recorded' : ''}` : 'Every state'}</div>
      </div>
    );
  }

  const toggle = (state, on) => {
    const next = on ? [...states, state] : states.filter((s) => s !== state);
    onChange('states', next);
    if (!next.length && includeNoState) onChange('include_no_state', false);
  };
  const clear = () => {
    onChange('states', []);
    onChange('include_no_state', false);
  };
  // the ticked states stay on screen, and can be changed, while the counts load
  const known = counts || { total: 0, not_recorded: 0, states: [] };
  const { reached, leftOut } = stateReach(known, states, includeNoState);
  const people = (n) => (n === 1 ? 'person' : 'people');

  const summary = () => {
    if (failed) return <span className="muted">The number of people in each state could not be worked out just now.</span>;
    if (!counts) return <span className="muted">Counting people in each state…</span>;
    if (!states.length) return <span className="muted">No state ticked: it goes to all {count(counts.total)} {people(counts.total)}, wherever they are.</span>;
    return (
      <>
        <strong>{count(reached)} of {count(counts.total)} {people(counts.total)} will get it.</strong>
        {leftOut > 0 && ` ${count(leftOut)} ${leftOut === 1 ? 'has' : 'have'} no state recorded and ${leftOut === 1 ? 'is' : 'are'} left out.`}
      </>
    );
  };

  return (
    <div className="mkt-subcard stack-sm" role="group" aria-label="States">
      <div className="row-between wrap">
        <strong>Only people in these states (optional)</strong>
        {states.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={clear}>Clear</button>}
      </div>
      <div className="row wrap">
        {stateChoices(known, states, every ? INDIAN_STATES : []).map((s) => (
          <label key={s.state} className="row small mkt-chip-check">
            <input type="checkbox" checked={states.includes(s.state)} onChange={(e) => toggle(s.state, e.target.checked)} />
            {s.state}{counts && <span className="muted tnum">{count(s.contacts)}</span>}
          </label>
        ))}
        <button type="button" className="btn btn-ghost btn-sm" aria-expanded={every} onClick={() => setEvery(!every)}>{every ? 'Show fewer' : 'Show every state'}</button>
      </div>
      {(includeNoState || known.not_recorded > 0) && (
        <label className="row small">
          <input type="checkbox" checked={includeNoState} disabled={!states.length} onChange={(e) => onChange('include_no_state', e.target.checked)} />
          Also people with no state recorded {counts && <span className="muted tnum">{count(counts.not_recorded)}</span>}
        </label>
      )}
      <div className="small" aria-live="polite">{summary()}</div>
    </div>
  );
}
