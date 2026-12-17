import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { useRefData, useToast } from '../../state/AppState.jsx';
import { Avatar, Icon, Modal } from '../ui.jsx';
import { AwayBadge } from '../Availability.jsx';
import { describeConflict } from '../../lib/availability.js';
import {
  firstName, followerNote, handOverPlan, handOverWords, memberQuestion, peopleMatch, shouldCheckMembership,
} from '../../lib/teamWork.js';

/**
 * A person's first name, or their full name when the other person in the same
 * words has the same first name: "From Sam Lee to Sam Roy", never "From Sam to Sam".
 */
export function nameBeside(name, other) {
  const first = firstName(name);
  if (!name || !other) return first;
  return first.toLowerCase() === firstName(other).toLowerCase() ? String(name).trim() : first;
}

/** handOverWords, with full names when both people have the same first name. */
function routeWords(fromName, toName) {
  const from = nameBeside(fromName, toName);
  const to = nameBeside(toName, fromName);
  if (!fromName || to === firstName(toName)) return handOverWords({ fromName, toName });
  return { route: `From ${from} to ${to}`, notice: `${to} gets a notice; ${from} is not told.` };
}

/**
 * Handing a card to someone else: the same dialog for a drop and for the
 * card's "Hand over…" button. It names both people, says who is told, shows
 * the leave warning, and asks about the project only when the server says to
 * ask (the box starts unticked). Cancel has the focus, and Enter never
 * confirms: only the "Hand over" button does. Cancel, Escape and the close
 * button put the focus back where it was when the dialog opened (the card's
 * "Hand over…" button), when that is still on screen.
 *
 * It sends PATCH /tasks/:id with exactly { assignee_id }, plus
 * add_assignee_to_project: true when that box was ticked, plus
 * follower_id: null when the new owner was the card's follower.
 */
export default function HandOverDialog({ task, to: preset = null, access, onClose, onDone }) {
  const { users } = useRefData();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [toId, setToId] = useState(preset?.id ?? null);
  const [member, setMember] = useState({ status: 'idle', answer: null });
  const [addToProject, setAddToProject] = useState(false);
  const [conflict, setConflict] = useState(null);
  const [saving, setSaving] = useState(false);
  const cancelRef = useRef(null);
  const openerRef = useRef(null);
  const listRef = useRef(null);
  const presetShown = useRef(false);

  useEffect(() => {
    // the Modal sets no focus, so this is still whatever opened the dialog (kept
    // from the first run only: a second run would find Cancel already focused)
    if (!openerRef.current) openerRef.current = document.activeElement;
    cancelRef.current?.focus();
  }, []);

  // opened by a drop: the person it was dropped on is scrolled into view in the
  // list, once, without taking the focus from Cancel
  useEffect(() => {
    if (!preset || presetShown.current || !listRef.current) return;
    const radio = [...listRef.current.querySelectorAll('input[type="radio"]')].find((el) => el.value === String(preset.id));
    if (!radio) return;
    presetShown.current = true;
    radio.closest('li')?.scrollIntoView?.({ block: 'nearest' });
  });

  const cancel = useCallback(() => {
    const opener = openerRef.current;
    onClose();
    // after the event: a backdrop click's own mousedown would otherwise clear the focus again
    setTimeout(() => {
      if (opener && opener !== document.body && opener.isConnected && typeof opener.focus === 'function') opener.focus();
    }, 0);
  }, [onClose]);

  const askMembership = shouldCheckMembership(task, access);

  // the project question, asked fresh for each person picked; the box starts unticked
  useEffect(() => {
    setAddToProject(false);
    if (!toId || !askMembership) { setMember({ status: 'idle', answer: null }); return undefined; }
    let live = true;
    setMember({ status: 'checking', answer: null });
    api.get(`/projects/${task.project_id}/member-check`, { user_id: toId })
      .then((answer) => live && setMember({ status: 'done', answer }))
      .catch(() => live && setMember({ status: 'done', answer: null }));
    return () => { live = false; };
  }, [toId, askMembership, task.project_id]);

  // the leave warning, only when the card has a date
  useEffect(() => {
    setConflict(null);
    if (!toId || !task.due_date) return undefined;
    let live = true;
    api.checkAvailability(toId, task.due_date)
      .then((r) => live && setConflict(r.conflict || null))
      .catch(() => live && setConflict(null));
    return () => { live = false; };
  }, [toId, task.due_date]);

  const target = users.find((u) => String(u.id) === String(toId))
    || (preset && String(preset.id) === String(toId) ? preset : null);
  const options = peopleMatch(users, search, { excludeIds: [task.assignee_id] });
  // the person a card was dropped on is always in the list while they match the search, even past its length limit
  if (preset && !options.some((u) => String(u.id) === String(preset.id))) {
    const presetUser = users.find((u) => String(u.id) === String(preset.id)) || preset;
    options.push(...peopleMatch([presetUser], search, { excludeIds: [task.assignee_id] }));
  }
  const plan = toId ? handOverPlan({ task, toId, memberAsk: member.answer, addToProject }) : null;
  const words = target ? routeWords(task.assignee_name, target.full_name) : null;
  const warning = describeConflict(conflict);
  const ready = Boolean(plan && target) && !saving && (!askMembership || member.status === 'done');

  const confirm = async () => {
    if (!ready) return;
    setSaving(true);
    try {
      const result = await api.updateTask(task.id, plan.body);
      toast.success(`${task.ref} handed over to ${target.full_name}`);
      onDone({ task: result.task, previous: task, plan, to: target });
    } catch (err) {
      toast.error(err);
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Hand over a card"
      onClose={cancel}
      size="sheet"
      footer={(
        <>
          <button type="button" ref={cancelRef} className="btn" onClick={cancel}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!ready} onClick={confirm}>
            {saving ? 'Handing over…' : target ? `Hand over to ${nameBeside(target.full_name, task.assignee_name)}` : 'Hand over'}
          </button>
        </>
      )}
    >
      <div className="stack">
        <div className="tw-handover-card">
          <span className="task-ref">{task.ref}</span>
          <span className="tw-wrap" style={{ fontWeight: 600 }}>{task.title}</span>
        </div>

        <div aria-live="polite" className="stack-sm">
          {words ? (
            <>
              <div className="tw-route">{words.route}</div>
              <div className="small">{words.notice}</div>
            </>
          ) : (
            <div className="small muted">Pick who should own it.</div>
          )}
          {plan?.followerStops && <div className="small">{followerNote(target.full_name)}</div>}
        </div>

        {warning && (
          <div className={`ask-banner ${warning.severity === 'warning' ? 'ask-warning' : 'ask-info'}`} role="status">
            <Icon name="clock" size={15} />
            <div className="grow">
              <strong>{warning.headline}</strong>
              {warning.detail && <div className="small">{warning.detail}</div>}
              <div className="small muted">You can still hand it over.</div>
            </div>
          </div>
        )}

        {member.answer?.ask && target && (
          <label className="check tw-check">
            <input type="checkbox" checked={addToProject} onChange={(e) => setAddToProject(e.target.checked)} />
            <span>
              {memberQuestion(target.full_name, task.project_name)}
              <span className="small muted" style={{ display: 'block' }}>Undo hands the card back but does not take them off the project.</span>
            </span>
          </label>
        )}

        <fieldset className="tw-picker">
          <legend>New owner</legend>
          <input
            type="search"
            className="input"
            aria-label="Search people by name or department"
            placeholder="Search by name or department"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
          />
          {options.length === 0 ? (
            <div className="small muted" style={{ padding: '8px 2px' }}>Nobody matches “{search}”.</div>
          ) : (
            <ul className="tw-pick-list" ref={listRef}>
              {options.map((u) => {
                const on = String(toId) === String(u.id);
                return (
                  <li key={u.id}>
                    <label className={`tw-pick${on ? ' is-on' : ''}`}>
                      <input type="radio" name={`hand-over-${task.id}`} value={u.id} checked={on} onChange={() => setToId(u.id)} />
                      <Avatar userId={u.id} name={u.full_name} color={u.avatar_color} size={24} />
                      <span className="grow tw-pick-text">
                        <span className="tw-pick-name">{u.full_name}</span>
                        <span className="small muted">{[u.job_title, u.department_name].filter(Boolean).join(' · ')}</span>
                      </span>
                      {u.away_today && <AwayBadge entry={u.away_today} compact />}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>
      </div>
    </Modal>
  );
}
