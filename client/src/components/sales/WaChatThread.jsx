import { Badge } from '../ui.jsx';
import { chipText, chipTitle, groupMessages, messageText, numberName, whoseName } from '../../lib/waChat.js';

/**
 * Synced WhatsApp chats as they are shown everywhere (the lead's WhatsApp
 * tab, the deal's WhatsApp dialog, the organization page): grouped by staff
 * number and the other person. The words show only for those the reading
 * rule lets in; everyone else sees who, which number, how many and when.
 * Text is shown as typed, never as HTML.
 */

/** A time in the company calendar's time zone, as the chat was read in. */
export function chatTime(value, timeZone) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return d.toLocaleString('en-IN', { timeZone: timeZone || 'Asia/Kolkata', day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric', hour: 'numeric', minute: '2-digit' });
  } catch {
    return d.toLocaleString('en-IN');
  }
}

/** Who chatted with this lead on which number, with the last time and who wrote last. Never words. */
export function ChatChips({ chips = [], timeZone, max = 4 }) {
  if (!chips.length) return null;
  const shown = chips.slice(0, max);
  const at = (v) => chatTime(v, timeZone);
  return (
    <span className="wa-chips" aria-label="Synced WhatsApp chats">
      {shown.map((c, i) => (
        <span key={`${c.staff_number?.id || 'x'}-${c.user_id || 0}-${i}`} className="wa-chip" title={chipTitle(c, at)}>
          <span aria-hidden="true" className={`wa-chip-dot ${c.last_from === 'them' ? 'is-them' : 'is-us'}`} />
          {chipText(c)}
          <span className="sr-only">{`, ${chipTitle(c, at)}`}</span>
        </span>
      ))}
      {chips.length > max && <span className="wa-chip muted">+{chips.length - max}</span>}
    </span>
  );
}

function Message({ m, timeZone, showContact }) {
  const text = messageText(m);
  return (
    <div className={`wa-msg ${m.direction === 'INBOUND' ? 'is-in' : 'is-out'}${m.readable ? '' : ' is-hidden'}`}>
      {showContact && m.contact_name && <div className="small muted">{m.contact_name}</div>}
      {m.readable
        ? <div className={`small wa-text${m.deleted ? ' muted' : ''}`}>{text}</div>
        : <div className="small muted">{m.direction === 'INBOUND' ? 'They wrote' : 'We wrote'}. The words are shown only to the salesperson, the owner, their managers and people with full CRM access.</div>}
      <div className="row wrap small muted" style={{ gap: 6 }}>
        <span>{chatTime(m.sent_at, timeZone)}</span>
        {m.direction === 'OUTBOUND' && <span>{whoseName(m)}</span>}
        {m.edited && <span>Edited</span>}
        <span>{m.route === 'FILE' ? 'Chat file' : m.route === 'HISTORY' ? 'History' : m.route === 'EXTENSION' ? 'WhatsApp Web' : 'Automatic'}</span>
      </div>
    </div>
  );
}

/**
 * The messages, grouped. `numbers` maps staff number ids to {label, number}.
 * `footer(group)` may add something under a group (a Remove button, say).
 */
export function ChatGroups({ messages = [], numbers = {}, timeZone, showContact = false, footer }) {
  const groups = groupMessages(messages);
  if (!groups.length) return null;
  return (
    <div className="stack-sm">
      {groups.map((g) => {
        const n = numbers[g.staff_number_id] || numbers[String(g.staff_number_id)];
        const hidden = g.messages.filter((m) => !m.readable).length;
        return (
          <section key={g.key} className="wa-group" aria-label={`On ${numberName(n)}, with ${g.other || 'them'}`}>
            <div className="row-between wrap small" style={{ gap: 6 }}>
              <strong>On {numberName(n)}</strong>
              <span className="muted">
                with {g.other || 'them'} · {g.messages.length} message{g.messages.length === 1 ? '' : 's'}
                {hidden > 0 && ` · ${hidden} not readable by you`}
              </span>
            </div>
            {n?.state && n.state !== 'ON' && <div className="small"><Badge tone="neutral">{n.state === 'REMOVED' ? 'Number removed' : n.state === 'PAUSED' ? 'Number paused' : n.state === 'DISCONNECTED' ? 'Number disconnected' : 'Number waiting'}</Badge></div>}
            <div className="wa-thread" tabIndex={0} role="region" aria-label={`Messages on ${numberName(n)}, with ${g.other || 'them'}`}>
              {g.messages.map((m) => <Message key={m.id} m={m} timeZone={timeZone} showContact={showContact} />)}
            </div>
            {footer && footer(g)}
          </section>
        );
      })}
    </div>
  );
}
