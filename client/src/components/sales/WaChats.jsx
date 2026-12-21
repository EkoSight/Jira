import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, downloadFile } from '../../api/client.js';
import { useAuth, useToast } from '../../state/AppState.jsx';
import { Badge, ConfirmButton, EmptyState, Field, Icon, Modal, Spinner } from '../ui.jsx';
import { ChatChips, ChatGroups, chatTime } from './WaChatThread.jsx';
import { DISCONNECT_REASON, KIND_LABEL, NUMBER_KIND, NUMBER_STATE, ROUTE, fetchWords, importParams, mergePages, waChat } from '../../lib/waChat.js';
import { readChatFile } from '../../lib/waChatZip.js';

/**
 * WhatsApp chat sync on the lead and for the salesperson
 * (docs/WHATSAPP_CHAT_SYNC.md): the lead's synced chats, "Add a WhatsApp
 * chat" from an exported chat file, and "My WhatsApp". Message words are
 * shown as typed, never as HTML.
 */

export const isAdminRole = (user) => user?.role === 'admin' || user?.role === 'super_admin';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- the lead's synced chats

/**
 * "Synced WhatsApp chats" on the lead's WhatsApp tab. It sits outside the
 * company WhatsApp panel, so it shows even when the company number is not
 * connected. With chat sync off it shows nothing.
 */
export function SyncedChats({ lead, canWork }) {
  const { user, can } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [messages, setMessages] = useState([]);
  const [more, setMore] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [dialog, setDialog] = useState(null);
  const load = useCallback(() => waChat.leadChats(lead.id)
    .then((r) => { setData(r); setMessages(r.messages || []); setMore(r.next_before || null); })
    .catch((err) => setData({ error: err.message })), [lead.id]);
  useEffect(() => { load(); }, [load]);
  // "Fetch WhatsApp chat": the extension answers within about a minute; look again every 5 s for 3 minutes
  const [fetchSessions, setFetchSessions] = useState(null);
  const [fetchPoll, setFetchPoll] = useState(0);
  const fetchState = data?.fetch?.state;
  useEffect(() => {
    if (!fetchPoll || !['WAITING', 'TAKEN'].includes(fetchState)) return undefined;
    if (Date.now() - fetchPoll > 180000) return undefined;
    const t = setTimeout(load, 5000);
    return () => clearTimeout(t);
  }, [fetchPoll, fetchState, data, load]);

  if (!data) return <div className="card card-pad"><Spinner label="Opening synced WhatsApp chats" /></div>;
  if (data.error) return <div className="card card-pad small muted">Synced WhatsApp chats could not load: {data.error}</div>;
  if (!data.enabled) return null;

  const showEarlier = async () => {
    if (!more || loadingMore) return;
    setLoadingMore(true);
    try {
      const r = await waChat.leadChats(lead.id, more);
      setMessages((shown) => mergePages(shown, r.messages || []));
      setMore(r.next_before || null);
    } catch (err) { toast.error(err); } finally { setLoadingMore(false); }
  };
  const stopOptOut = async () => {
    const address = lead.whatsapp_phone || lead.phone;
    if (!address) return;
    try {
      await api.sales.post('/optouts', { channel: 'WHATSAPP', address, reason: 'They asked to stop in a synced WhatsApp chat' });
      toast.success('Marked: no WhatsApp messages to this number');
      load();
    } catch (err) { toast.error(err); }
  };
  const canAdd = canWork && can('crm.activity.log');
  const fetchChat = async () => {
    try {
      const r = await waChat.fetchChat(lead.id);
      setFetchSessions(r.sessions || null);
      setFetchPoll(Date.now());
      load();
    } catch (err) {
      if (err.details?.code === 'NO_EXTENSION') toast.error('Your WhatsApp Web extension is not signed in. Pair it in Sales → My WhatsApp.');
      else toast.error(err);
    }
  };
  const fetchLine = fetchWords(data.fetch, { sessions: fetchSessions });
  return (
    <section className="card card-pad stack-sm" aria-labelledby="wa-synced-title">
      <div className="row-between wrap" style={{ gap: 8 }}>
        <h3 id="wa-synced-title" style={{ margin: 0 }}>Synced WhatsApp chats</h3>
        <ChatChips chips={data.chips} timeZone={data.time_zone} />
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Chats between salespeople’s work WhatsApp and this lead, brought in by chat file or synced automatically. Times are {data.time_zone} time.
      </p>
      <div className="row wrap" style={{ gap: 6 }}>
        {data.whatsapp_opted_out ? <Badge tone="critical">Asked not to be messaged on WhatsApp</Badge>
          : data.whatsapp_link && can('crm.activity.log') && (
            <a className="btn btn-sm" href={data.whatsapp_link} target="_blank" rel="noreferrer noopener" onClick={() => { waChat.opened(lead.id).catch(() => {}); }}>
              <Icon name="send" size={13} /> Message on WhatsApp
            </a>
          )}
        {data.extension_all_chats && can('crm.activity.log') && (
          <button type="button" className="btn btn-sm" disabled={fetchLine?.busy} onClick={fetchChat}
            title="Asks WhatsApp Web, open on your computer with the TaskFlow extension, to copy this lead's chat from the last 30 days now">
            <Icon name="download" size={13} /> {fetchLine?.busy ? 'Fetching…' : 'Fetch WhatsApp chat'}
          </button>
        )}
        {canAdd && data.my_numbers?.length > 0 && <button type="button" className="btn btn-sm" onClick={() => setDialog('add')}><Icon name="upload" size={13} /> Add a WhatsApp chat</button>}
        {isAdminRole(user) && messages.length > 0 && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDialog('erase')}>Erase synced chats…</button>}
      </div>
      {fetchLine && <div className={`small ${fetchLine.tone === 'warning' ? 'mkt-callout is-warning' : 'muted'}`} role="status" aria-live="polite">{fetchLine.text}</div>}
      {canAdd && !data.my_numbers?.length && (
        <div className="small muted">To add a chat file you need a WhatsApp number of yours switched on: open Sales → My WhatsApp.</div>
      )}
      <div className="small muted">
        {data.privacy_notice_sent_at ? `Privacy notice sent ${chatTime(data.privacy_notice_sent_at, data.time_zone)}.` : 'No record yet of the privacy notice being sent to this lead.'}
      </div>
      {data.stop_prompt && (
        <div className="mkt-callout small stack-xs" role="status">
          <span>They wrote STOP in a synced chat. Mark them as not to be messaged on WhatsApp?</span>
          {can('crm.activity.log') && <div><button type="button" className="btn btn-sm btn-primary" onClick={stopOptOut}>Mark as not to be messaged</button></div>}
        </div>
      )}
      {data.elsewhere?.length > 0 && <div className="small muted">Chats with this lead’s number are also on {data.elsewhere.join(', ')}.</div>}
      {messages.length === 0 ? <div className="small muted">No synced chats with this lead yet.</div> : (
        <ChatGroups messages={messages} numbers={data.numbers} timeZone={data.time_zone} />
      )}
      {more && <div><button type="button" className="btn btn-sm btn-ghost" disabled={loadingMore} onClick={showEarlier}>{loadingMore ? 'Loading…' : 'Show earlier'}</button></div>}
      {dialog === 'add' && (
        <AddChatDialog lead={{ id: lead.id, name: lead.display_name || lead.contact_name || lead.ref }} myNumbers={data.my_numbers}
          onClose={() => setDialog(null)} onSaved={() => { setDialog(null); load(); }} />
      )}
      {dialog === 'erase' && <EraseDialog title={`Erase synced chats on ${lead.ref}`} onErase={(body) => waChat.erase(lead.id, body)} onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />}
    </section>
  );
}

/** The admin role erases a lead's or a contact's synced chats, with a reason; optionally never copied again. */
export function EraseDialog({ title, onErase, onClose, onDone }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [never, setNever] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await onErase({ reason: reason.trim(), never_again: never });
      toast.success(`Erased ${plural(r.removed || 0, 'message')}${r.never_again ? '; these numbers are never copied again' : ''}`);
      onDone();
    } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-danger" disabled={busy || reason.trim().length < 3} onClick={go}>{busy ? 'Erasing…' : 'Erase'}</button></>}>
      <div className="stack-sm">
        <p className="small" style={{ margin: 0 }}>Every synced WhatsApp message here is removed, whoever it is attributed to. The erasure is recorded with your reason; the words are not.</p>
        <Field label="Why"><input className="input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="For example: they asked us to delete their chats" /></Field>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} /> Never copy chats with these numbers again (adds them to the company do-not-sync list)</label>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- "Add a WhatsApp chat"

const SAMPLE_TEXT = (s) => (s.deleted ? 'This message was deleted.' : s.kind && s.kind !== 'TEXT' ? `${KIND_LABEL[s.kind] || 'Message'}${s.file_name ? ` · ${s.file_name}` : ''}${s.body ? `: ${s.body}` : ''}` : s.body || '');

function Samples({ title, items, timeZone }) {
  if (!items?.length) return null;
  return (
    <div className="stack-xs">
      <div className="small"><strong>{title}</strong></div>
      <div className="wa-thread">
        {items.map((s, i) => (
          <div key={i} className={`wa-msg ${s.direction === 'INBOUND' ? 'is-in' : 'is-out'}`}>
            <div className="small wa-text">{SAMPLE_TEXT(s)}</div>
            <div className="small muted">{chatTime(s.sent_at, timeZone)} · {s.direction === 'INBOUND' ? 'They wrote' : 'You wrote'}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * A chat exported from WhatsApp ("Export chat"), brought onto a lead. The
 * file is read here: a .zip is opened in the browser and only the chat text
 * is sent, first for a preview, then to save. `held` is a file already read
 * (a chat shared to TaskFlow from the phone).
 */
export function AddChatDialog({ lead, myNumbers = [], held = null, onClose, onSaved }) {
  const toast = useToast();
  const [chat, setChat] = useState(held);
  const [problem, setProblem] = useState(null);
  const [reading, setReading] = useState(false);
  const [numberId, setNumberId] = useState(myNumbers[0]?.id || null);
  const [ownName, setOwnName] = useState(null);
  const [numberChoice, setNumberChoice] = useState(null);
  const [nameTicked, setNameTicked] = useState(false);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  const params = () => importParams({ numberId, ownName, numberChoice, nameTicked, fileName: chat?.fileName });
  const pick = async (file) => {
    setProblem(null);
    setPreview(null);
    setOwnName(null);
    setNumberChoice(null);
    setNameTicked(false);
    if (!file) { setChat(null); return; }
    setReading(true);
    try { setChat(await readChatFile(file)); } catch (err) { setChat(null); setProblem(err.message); } finally { setReading(false); }
  };
  const check = async () => {
    if (!chat || !numberId || busy) return;
    setBusy(true);
    setProblem(null);
    try { setPreview(await waChat.preview(lead.id, chat.text, params())); } catch (err) { setPreview(null); setProblem(err.message); } finally { setBusy(false); }
  };
  const save = async () => {
    if (!preview || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const r = await waChat.import(lead.id, chat.text, params());
      const c = r.counts || {};
      toast.success(c.new ? `Added ${plural(c.new, 'new message')} to ${lead.name}` : 'Nothing new: every message was already here');
      onSaved(r);
    } catch (err) { setProblem(err.message); } finally { setBusy(false); }
  };
  const needs = preview?.needs || {};
  const open = Object.keys(needs).length > 0;
  const answered = (!needs.own_name || ownName !== null) && (!needs.number_choice || numberChoice) && (!needs.name_tick || nameTicked);
  const leadNumber = preview ? (numberChoice === 'whatsapp' ? preview.lead.whatsapp : preview.lead.phone || preview.lead.whatsapp) : null;
  const c = preview?.counts || {};
  const notStored = preview?.not_stored || {};
  const skipped = Object.entries(notStored).filter(([, n]) => n > 0);
  const chosen = myNumbers.find((n) => n.id === numberId);

  return (
    <Modal title={`Add a WhatsApp chat to ${lead.name}`} size="lg" onClose={onClose}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        {preview && !open
          ? <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save the chat'}</button>
          : <button type="button" className="btn btn-primary" disabled={busy || reading || !chat || !numberId || (open && !answered)} onClick={check}>{busy ? 'Checking…' : open ? 'Continue' : 'Preview'}</button>}
      </>}>
      <div className="stack-sm">
        <p className="small muted" style={{ margin: 0 }}>
          In WhatsApp, open the chat with this lead, tap ⋮ → More → Export chat (without media is enough), and choose the file here. A .zip is opened on this device and only the chat text is sent. Nothing is saved until you press Save.
        </p>
        {!held && (
          <Field label="The exported chat file" hint=".txt, or the .zip WhatsApp makes when media is included; at most 5 MB of chat text">
            <input className="input" type="file" accept=".txt,.zip,text/plain,application/zip" onChange={(e) => pick(e.target.files?.[0] || null)} />
          </Field>
        )}
        {held && <div className="small"><Icon name="paperclip" size={13} /> {held.fileName || 'Shared chat'}</div>}
        {reading && <Spinner label="Reading the file" />}
        {myNumbers.length > 1 ? (
          <Field label="Your WhatsApp number this chat is on">
            <select className="select" value={numberId || ''} onChange={(e) => { setNumberId(Number(e.target.value) || null); setPreview(null); }}>
              {myNumbers.map((n) => <option key={n.id} value={n.id}>{n.label ? `${n.label} (${n.number})` : n.number}</option>)}
            </select>
          </Field>
        ) : chosen && <div className="small">On your number <strong>{chosen.label ? `${chosen.label} (${chosen.number})` : chosen.number}</strong></div>}
        {problem && <div className="field-error" role="alert">{problem}</div>}
        {preview && (
          <div className="stack-sm" aria-live="polite">
            {needs.own_name && (
              <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="field-label">Which name in the file is you?</legend>
                {preview.senders.map((s) => (
                  <label key={s} className="row small" style={{ gap: 6 }}><input type="radio" name="wa-own" checked={ownName === s} onChange={() => setOwnName(s)} /> {s}</label>
                ))}
                <label className="row small" style={{ gap: 6 }}><input type="radio" name="wa-own" checked={ownName === ''} onChange={() => setOwnName('')} /> None of these is me (only the lead wrote)</label>
              </fieldset>
            )}
            {needs.number_choice && (
              <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="field-label">Which of the lead’s numbers is this chat on?</legend>
                <label className="row small" style={{ gap: 6 }}><input type="radio" name="wa-num" checked={numberChoice === 'phone'} onChange={() => setNumberChoice('phone')} /> Phone {preview.lead.phone}</label>
                <label className="row small" style={{ gap: 6 }}><input type="radio" name="wa-num" checked={numberChoice === 'whatsapp'} onChange={() => setNumberChoice('whatsapp')} /> WhatsApp number {preview.lead.whatsapp}</label>
              </fieldset>
            )}
            {needs.name_tick && preview.other?.name && (
              <label className="row small" style={{ gap: 6, alignItems: 'flex-start' }}>
                <input type="checkbox" checked={nameTicked} onChange={(e) => setNameTicked(e.target.checked)} />
                <span>The file says this chat is with {preview.other.name}. This lead is {preview.lead.name}, {leadNumber}. Is this the same person?</span>
              </label>
            )}
            {!open && (
              <>
                <div className="small">
                  <strong>{plural(c.messages || 0, 'message')}</strong>
                  {preview.first_at && ` from ${chatTime(preview.first_at, preview.time_zone)} to ${chatTime(preview.last_at, preview.time_zone)}`}
                  {preview.other?.number && `, with ${preview.other.number}`}
                  {preview.other?.name && `, with ${preview.other.name}`}
                </div>
                <ul className="small plain-list">
                  {c.new !== undefined && <li>{plural(c.new, 'new message')} will be added</li>}
                  {c.already > 0 && <li>{plural(c.already, 'message')} already here</li>}
                  {c.removed_before > 0 && <li>{plural(c.removed_before, 'message')} removed earlier, not added again</li>}
                  {c.too_old > 0 && <li>{plural(c.too_old, 'message')} older than chats are kept for, not added</li>}
                  {c.blocked > 0 && <li>{plural(c.blocked, 'message')} not added (paused, or before the number was yours)</li>}
                  {skipped.length > 0 && <li>Not kept: {skipped.map(([k, n]) => `${n} ${k === 'call' ? 'call line' : k === 'system' ? 'WhatsApp notice' : 'other line'}${n === 1 ? '' : 's'}`).join(', ')}</li>}
                </ul>
                {(preview.warnings || []).map((w) => <div key={w} className="small muted">{w}</div>)}
                <Samples title="First messages" items={preview.first} timeZone={preview.time_zone} />
                <Samples title="Last messages" items={preview.last} timeZone={preview.time_zone} />
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- choosing a lead

/** Searches the leads the person may see, by name, number or ref. */
export function LeadSearch({ onPick, label = 'Find the lead', autoFocus = false }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState(null);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setRows(null); return undefined; }
    let gone = false;
    const t = setTimeout(() => {
      api.sales.get('/leads', { view: 'all', q: term, page_size: 10 })
        .then((r) => { if (!gone) setRows(r.leads || []); })
        .catch(() => { if (!gone) setRows([]); });
    }, 250);
    return () => { gone = true; clearTimeout(t); };
  }, [q]);
  return (
    <div className="stack-xs">
      <Field label={label} hint="Name, organization, phone or lead number">
        {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
        <input className="input" type="search" value={q} autoFocus={autoFocus} onChange={(e) => setQ(e.target.value)} placeholder="For example: Sample Farms" />
      </Field>
      {rows && rows.length === 0 && <div className="small muted">No lead matches.</div>}
      {rows && rows.length > 0 && (
        <ul className="wa-lead-results">
          {rows.map((l) => (
            <li key={l.id}>
              <button type="button" className="wa-lead-result" onClick={() => onPick(l)}>
                <strong>{l.display_name}</strong>
                <span className="small muted">{[l.ref, l.contact_name !== l.display_name ? l.contact_name : null, l.phone ? `…${String(l.phone).replace(/\D/g, '').slice(-4)}` : null].filter(Boolean).join(' · ')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- My WhatsApp

function NumberCard({ n, policy, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [choice, setChoice] = useState('KEEP');
  const act = async (fn, done) => {
    setBusy(true);
    try { await fn(); toast.success(done); setWithdrawing(false); onDone(); } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  const st = NUMBER_STATE[n.state] || { label: n.state, tone: 'neutral' };
  const needsTick = n.state === 'WAITING' || n.state === 'PAUSED' || (n.state === 'ON' && !policy.acknowledged);
  return (
    <li className="wa-number">
      <div className="row-between wrap" style={{ gap: 8 }}>
        <div className="stack-xs">
          <strong>{n.label ? `${n.label} · ${n.number}` : n.number}</strong>
          <span className="small muted">{NUMBER_KIND[n.kind]} · {ROUTE[n.route]}{n.business_app ? ' · WhatsApp Business app' : ''}</span>
        </div>
        <Badge tone={st.tone}>{n.state === 'ON' && !policy.acknowledged ? 'Waiting for you (new policy)' : n.state === 'WAITING' ? 'Waiting for you' : st.label}</Badge>
      </div>
      {n.meta_disconnected && <div className="small" style={{ color: 'var(--critical-text)' }}>Disconnected by WhatsApp: {DISCONNECT_REASON[n.meta_disconnected.reason] || n.meta_disconnected.reason || 'no reason given'}.</div>}
      {n.route === 'AUTOMATIC' && n.state === 'ON' && <div className="small muted">Open WhatsApp Business on this phone at least every 13 days, or WhatsApp disconnects the number.</div>}
      {n.not_kept_today > 0 && <div className="small muted">Today {plural(n.not_kept_today, 'chat message')} with people who are not leads or customers {n.not_kept_today === 1 ? 'was' : 'were'} not kept (only counted).</div>}
      <div className="row wrap" style={{ gap: 6 }}>
        {needsTick && n.state !== 'DISCONNECTED' && (
          <button type="button" className="btn btn-sm btn-primary" disabled={busy || !policy.ticked} title={policy.ticked ? undefined : 'Read the policy above and tick it first'}
            onClick={() => act(() => waChat.switchOn(n.id, policy.version), 'Switched on')}>Switch on</button>
        )}
        {n.state === 'ON' && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act(() => waChat.pauseMine(n.id), 'Paused: nothing from this number is kept')}>Pause</button>}
        {n.kind === 'PERSONAL' && n.state !== 'DISCONNECTED' && <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setWithdrawing(true)}>Take back my agreement…</button>}
      </div>
      {withdrawing && (
        <Modal title="Take back your agreement" onClose={() => setWithdrawing(false)}
          footer={<><button type="button" className="btn" onClick={() => setWithdrawing(false)}>Cancel</button><button type="button" className="btn btn-danger" disabled={busy} onClick={() => act(() => waChat.withdraw(n.id, choice), choice === 'REMOVE' ? 'Agreement taken back; your chats from this number are removed' : 'Agreement taken back; nothing more is copied')}>Take it back</button></>}>
          <div className="stack-sm">
            <p className="small" style={{ margin: 0 }}>Nothing more is copied from {n.number}. What about the chats already copied?</p>
            <label className="row small" style={{ gap: 6 }}><input type="radio" name="wa-withdraw" checked={choice === 'KEEP'} onChange={() => setChoice('KEEP')} /> Keep them on the leads</label>
            <label className="row small" style={{ gap: 6 }}><input type="radio" name="wa-withdraw" checked={choice === 'REMOVE'} onChange={() => setChoice('REMOVE')} /> Remove them</label>
          </div>
        </Modal>
      )}
    </li>
  );
}

function DoNotSync({ entries, onDone }) {
  const toast = useToast();
  const [number, setNumber] = useState('');
  const [note, setNote] = useState('');
  const [removeExisting, setRemoveExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      const r = await waChat.addMyDns({ number: number.trim(), note: note.trim() || null, remove_existing: removeExisting });
      toast.success(r?.removed ? `Added; ${plural(r.removed, 'message')} already copied removed` : 'Added: chats with this number are never copied');
      setNumber(''); setNote(''); setRemoveExisting(false);
      onDone();
    } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  return (
    <section className="card card-pad stack-sm" aria-labelledby="wa-dns-title">
      <h3 id="wa-dns-title" style={{ margin: 0 }}>My do-not-sync list</h3>
      <p className="small muted" style={{ margin: 0 }}>Chats with these numbers are never copied from your numbers, by any route. Only you and the admin role see this list.</p>
      {entries.length === 0 ? <div className="small muted">No numbers yet.</div> : (
        <ul className="plain-list stack-xs">
          {entries.map((d) => (
            <li key={d.id} className="row-between wrap small" style={{ gap: 6 }}>
              <span><strong className="tnum">{d.number}</strong>{d.note ? ` · ${d.note}` : ''}</span>
              <ConfirmButton label="Remove" confirmLabel="Remove it?" className="btn btn-sm btn-ghost" onConfirm={() => waChat.removeMyDns(d.id).then(() => { toast.success('Removed from the list'); onDone(); }).catch(toast.error)} />
            </li>
          ))}
        </ul>
      )}
      <div className="grid-2">
        <Field label="Number"><input className="input" inputMode="tel" value={number} maxLength={40} onChange={(e) => setNumber(e.target.value)} placeholder="For example: 98000 00000" /></Field>
        <Field label="Note (optional)"><input className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="For example: family" /></Field>
      </div>
      <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={removeExisting} onChange={(e) => setRemoveExisting(e.target.checked)} /> Also remove chats with this number already copied</label>
      <div><button type="button" className="btn btn-sm" disabled={busy || number.replace(/\D/g, '').length < 6} onClick={add}>Add to my list</button></div>
    </section>
  );
}

function ChatsToLink({ links, onDone }) {
  const toast = useToast();
  const [linking, setLinking] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn, done) => {
    setBusy(true);
    try { await fn(); toast.success(done); setLinking(null); onDone(); } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  const open = links.filter((k) => k.state === 'OPEN');
  const dismissed = links.filter((k) => k.state === 'NOT_A_LEAD');
  return (
    <section className="card card-pad stack-sm" aria-labelledby="wa-link-title">
      <h3 id="wa-link-title" style={{ margin: 0 }}>Chats to link</h3>
      <p className="small muted" style={{ margin: 0 }}>
        WhatsApp sent these chats without a phone number (the person uses a WhatsApp username). Nothing they wrote is kept until you say which lead they are. Unlinked chats are removed after 30 days.
      </p>
      {open.length === 0 ? <div className="small muted">No chats waiting.</div> : (
        <ul className="plain-list stack-xs">
          {open.map((k) => (
            <li key={k.id} className="row-between wrap small" style={{ gap: 6 }}>
              <span><strong>{k.display_name || 'No name given'}</strong>{k.last_at ? ` · last ${chatTime(k.last_at)}` : ''}</span>
              <span className="row wrap" style={{ gap: 4 }}>
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setLinking(k)}>Link to a lead…</button>
                <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => run(() => waChat.notALead(k.id), 'Not a lead: its name and time are removed')}>Not a lead</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {dismissed.length > 0 && (
        <details className="small">
          <summary>{plural(dismissed.length, 'chat')} marked not a lead</summary>
          <ul className="plain-list stack-xs">
            {dismissed.map((k) => (
              <li key={k.id} className="row-between wrap" style={{ gap: 6 }}>
                <span className="muted">A chat marked not a lead</span>
                <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => run(() => waChat.undoNotALead(k.id), 'Offered again')}>Undo</button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {linking && (
        <Modal title={`Which lead is ${linking.display_name || 'this chat'}?`} onClose={() => setLinking(null)}
          footer={<button type="button" className="btn" onClick={() => setLinking(null)}>Cancel</button>}>
          <div className="stack-sm">
            <p className="small" style={{ margin: 0 }}>You decide this, not TaskFlow: link it only if you know this WhatsApp user is the lead.</p>
            <LeadSearch autoFocus onPick={(lead) => run(() => waChat.link(linking.id, { lead_id: lead.id }), `Linked to ${lead.display_name}`)} />
          </div>
        </Modal>
      )}
    </section>
  );
}

function Attributed({ rows, onDone }) {
  const toast = useToast();
  return (
    <section className="card card-pad stack-sm" aria-labelledby="wa-mine-title">
      <h3 id="wa-mine-title" style={{ margin: 0 }}>Chats attributed to you</h3>
      <p className="small muted" style={{ margin: 0 }}>You can remove these at any time, also on leads you can no longer open.</p>
      {rows.length === 0 ? <div className="small muted">None yet.</div> : (
        <ul className="plain-list stack-xs">
          {rows.map((r) => (
            <li key={`${r.lead_id || 0}-${r.contact_id || 0}`} className="row-between wrap small" style={{ gap: 6 }}>
              <span>
                {r.lead_id ? <Link to={`/sales/leads/${r.lead_id}`}>{r.lead_name || r.ref}</Link> : <span>{r.contact_name || 'A contact'}</span>}
                <span className="muted"> · {plural(r.messages, 'message')} · last {chatTime(r.last_at)}</span>
              </span>
              <ConfirmButton label="Remove my chats" confirmLabel="Remove them?" className="btn btn-sm btn-ghost"
                onConfirm={() => waChat.removeMine(r.lead_id ? { lead_id: r.lead_id } : { contact_id: r.contact_id }).then((x) => { toast.success(`Removed ${plural(x?.removed || 0, 'message')}`); onDone(); }).catch(toast.error)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The WhatsApp Web extension (Part D): download it, pair it with a one-time
 * code, and see or end this person's sign-ins.
 */
function ExtensionCard({ numbers, acknowledged }) {
  const toast = useToast();
  const [sessions, setSessions] = useState(null);
  const [code, setCode] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => waChat.myExtensionSessions().then((r) => setSessions(r.sessions)).catch(() => setSessions([])), []);
  useEffect(() => { load(); }, [load]);
  const eligible = numbers.filter((n) => n.state === 'ON' && acknowledged && n.route === 'CHAT_FILE');
  const makeCode = async (n) => {
    setBusy(true);
    try { setCode({ ...(await waChat.extensionCode(n.id)), number: n }); } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  const copy = () => navigator.clipboard?.writeText(code.code).then(() => toast.success('Code copied')).catch(() => {});
  return (
    <section className="card card-pad stack-sm" aria-labelledby="wa-ext-title">
      <h3 id="wa-ext-title" style={{ margin: 0 }}>WhatsApp Web extension</h3>
      <p className="small muted" style={{ margin: 0 }}>
        Copies your chats with leads and customers while you have them open in WhatsApp Web on a computer, so you need not export them. It only reads
        the chat on your screen: it never sends, clicks or scrolls, and chats with anyone who is not a lead stay in your browser. Messages you only see
        on your phone, photos and voice notes without a caption, and chats with people who show no phone number are not copied.
      </p>
      <ol className="small stack-xs" style={{ margin: 0, paddingLeft: 18 }}>
        <li>
          <button type="button" className="btn btn-sm" onClick={() => downloadFile(waChat.extensionZipUrl(), 'taskflow-whatsapp-web.zip').catch(toast.error)}>
            <Icon name="download" size={13} /> Download the extension
          </button>{' '}
          and unzip it.
        </li>
        <li>In Chrome, open <code>chrome://extensions</code>, switch on <strong>Developer mode</strong>, press <strong>Load unpacked</strong> and choose the unzipped folder.</li>
        <li>Make a code below and type it into the extension (its icon in Chrome’s toolbar). The code works once, for 10 minutes.</li>
      </ol>
      {eligible.length === 0 ? <div className="small muted">Switch a number on above first. A number that already syncs automatically does not need the extension.</div> : (
        <div className="row wrap" style={{ gap: 6 }}>
          {eligible.map((n) => (
            <button key={n.id} type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => makeCode(n)}>
              Connect WhatsApp Web extension{eligible.length > 1 ? ` for ${n.label || n.number}` : ''}
            </button>
          ))}
        </div>
      )}
      {code && (
        <div className="mkt-callout small stack-xs" role="status">
          <div>Your code for {code.number.label || code.number.number}:</div>
          <div className="row" style={{ gap: 8 }}>
            <strong style={{ fontSize: '1.3em', letterSpacing: '0.08em', fontFamily: 'monospace' }}>{code.code}</strong>
            <button type="button" className="btn btn-sm" onClick={copy}>Copy</button>
          </div>
          <div className="muted">It stops working at {new Date(code.expires_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}, after one use, or when you make a new one.</div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setCode(null); load(); }}>Done</button>
        </div>
      )}
      {sessions?.length > 0 && (
        <div className="stack-xs">
          <strong className="small">Signed in</strong>
          <ul className="plain-list stack-xs">
            {sessions.map((x) => (
              <li key={x.id} className="row-between wrap small" style={{ gap: 6 }}>
                <span>{x.browser_label || 'A browser'} · number {x.number.label ? `${x.number.label} ` : ''}{x.number.last4} · last used {new Date(x.last_used_at).toLocaleString()}</span>
                <ConfirmButton label="Sign out" confirmLabel="Sign this browser out?" onConfirm={() => waChat.endMyExtensionSession(x.id).then(() => { toast.success('Signed out'); load(); }).catch(toast.error)} />
              </li>
            ))}
          </ul>
          <div className="small muted">Pausing your number, or handing it over, signs every browser out at once.</div>
        </div>
      )}
    </section>
  );
}

/**
 * "My WhatsApp": the salesperson's own numbers, the staff policy they tick
 * before a number is switched on, pausing, their do-not-sync list, chats to
 * link and the chats attributed to them.
 */
export function MyWhatsApp() {
  const [data, setData] = useState(null);
  const [lang, setLang] = useState('en');
  const [ticked, setTicked] = useState(false);
  const load = useCallback(() => waChat.mine().then(setData).catch((err) => setData({ error: err })), []);
  useEffect(() => { load(); }, [load]);
  if (!data) return <Spinner label="Opening My WhatsApp" />;
  if (data.error) return <EmptyState title="My WhatsApp could not load">{data.error.message}</EmptyState>;
  if (!data.enabled) return <EmptyState title="WhatsApp chat sync is switched off">An administrator switches it on in Settings → Sales CRM.</EmptyState>;
  const { policy } = data;
  const words = (lang === 'hi' && policy.hi ? policy.hi : policy.en) || '';
  const agreed = policy.acknowledged || ticked;
  return (
    <div className="stack">
      <section className="card card-pad stack-sm" aria-labelledby="wa-numbers-title">
        <h3 id="wa-numbers-title" style={{ margin: 0 }}>My WhatsApp numbers</h3>
        {data.numbers.length === 0 ? <div className="small muted">No WhatsApp number is set up for you. An administrator adds it in Settings → Sales CRM → WhatsApp chat sync.</div> : (
          <ul className="plain-list stack-sm">{data.numbers.map((n) => <NumberCard key={n.id} n={n} policy={{ ...policy, ticked: agreed }} onDone={load} />)}</ul>
        )}
      </section>
      {data.numbers.length > 0 && (
        <section className="card card-pad stack-sm" aria-labelledby="wa-policy-title">
          <div className="row-between wrap" style={{ gap: 8 }}>
            <h3 id="wa-policy-title" style={{ margin: 0 }}>The staff WhatsApp policy <span className="small muted">(version {policy.version})</span></h3>
            {policy.hi && (
              <div className="tabs" role="tablist" aria-label="Language">
                {[['en', 'English'], ['hi', 'हिन्दी']].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={lang === k} className={`tab${lang === k ? ' active' : ''}`} onClick={() => setLang(k)}>{l}</button>)}
              </div>
            )}
          </div>
          <div className="wa-policy small" lang={lang} tabIndex={0} role="region" aria-label="The staff WhatsApp policy">{words}</div>
          {policy.acknowledged ? <div className="small"><Badge tone="good">You agreed to this version</Badge></div>
            : <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} /> I have read this policy, and agree to chats on my number being copied as it says. Then press Switch on.</label>}
        </section>
      )}
      {data.extension_allowed && data.numbers.length > 0 && <ExtensionCard numbers={data.numbers} acknowledged={policy.acknowledged} />}
      <ChatsToLink links={data.chats_to_link || []} onDone={load} />
      <Attributed rows={data.attributed || []} onDone={load} />
      <DoNotSync entries={data.do_not_sync || []} onDone={load} />
    </div>
  );
}

/** Whether chat sync is on for this person (a quiet check for the Sales tabs). */
export function useChatSyncOn() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let gone = false;
    waChat.mine().then((r) => { if (!gone) setOn(Boolean(r?.enabled)); }).catch(() => {});
    return () => { gone = true; };
  }, []);
  return on;
}
