import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { Badge, ConfirmButton, EmptyState, Field, Modal, Spinner } from '../ui.jsx';
import { localDay, when } from '../../lib/sales.js';
import {
  DISCONNECT_REASON, HISTORY_STATE, NUMBER_KIND, NUMBER_STATE, ROUTE, historyOffer, waChat,
} from '../../lib/waChat.js';

/**
 * Settings → WhatsApp chat sync (docs/WHATSAPP_CHAT_SYNC.md): the switch and
 * its policy, salespeople's WhatsApp numbers, and the company do-not-sync
 * list. Chat sync is off until an administrator switches it on here, and
 * then nothing is copied from a number until its holder reads the staff
 * policy and switches the number on in My WhatsApp.
 */

const LANGS = [['en', 'English'], ['hi', 'हिंदी']];
const sentence = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
const activePeople = (meta) => (meta?.users || []).filter((u) => u.is_active);

// ---------------------------------------------------------------- the switch and its policy

function ChatSyncSettings({ meta, onSaved, goTo, data, reload }) {
  const toast = useToast();
  const s = data.settings;
  const [f, setF] = useState(() => ({
    enabled: s.enabled, keepMonths: s.keepMonths ?? '', allowPersonal: s.allowPersonal, waitingHours: s.waitingHours ?? 24,
    extensionAllowed: s.extensionAllowed === true,
    extensionAllChats: s.extensionAllChats === true, extensionCreateLeads: s.extensionCreateLeads === true,
    en: s.staffPolicy.en, hi: s.staffPolicy.hi,
  }));
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(null);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const keep = Number(f.keepMonths);
  const keepOk = f.keepMonths === '' || (Number.isInteger(keep) && keep >= 1 && keep <= 120);
  const hoursOk = Number(f.waitingHours) >= 1 && Number(f.waitingHours) <= 720;
  const policyChanged = f.en !== s.staffPolicy.en || f.hi !== s.staffPolicy.hi;
  const notice = data.notice;
  const paragraph = notice.published_paragraph ? 'published' : String(notice.draft_paragraph?.en || '').trim() ? 'saved' : 'none';

  const submit = async () => {
    setBusy(true);
    setBlocked(null);
    try {
      await api.sales.put('/settings', {
        whatsapp: {
          chatSync: {
            enabled: f.enabled === true, keepMonths: f.keepMonths === '' ? null : keep, allowPersonal: f.allowPersonal === true,
            waitingHours: Number(f.waitingHours), staffPolicy: { en: f.en, hi: f.hi }, extensionAllowed: f.extensionAllowed === true,
            extensionAllChats: f.extensionAllowed === true && f.extensionAllChats === true,
            extensionCreateLeads: f.extensionAllowed === true && f.extensionAllChats === true && f.extensionCreateLeads === true,
          },
        },
      });
      toast.success(f.enabled ? 'Saved. WhatsApp chat sync is on.' : 'Saved');
      onSaved?.();
      reload();
    } catch (err) {
      if (err.details?.code === 'CHAT_SYNC_BLOCKED') setBlocked(err.details.blockers || []);
      else toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  const blockers = blocked || (f.enabled && !s.enabled ? data.blockers : []);
  return (
    <section className="card card-pad stack" aria-labelledby="wa-sync-title">
      <div className="row-between wrap" style={{ gap: 8 }}>
        <h3 id="wa-sync-title">WhatsApp chat sync</h3>
        <Badge tone={s.enabled ? 'good' : 'neutral'}>{s.enabled ? 'On' : 'Off'}</Badge>
      </div>
      <p className="small muted">
        Copies one-to-one WhatsApp chats between salespeople and leads or customers into TaskFlow, onto the lead they are with. A chat comes in
        when the salesperson brings it in with WhatsApp’s “Export chat”, or by itself on a number connected through the WhatsApp Business Platform.
        Group chats, status updates, calls and media are never copied; chats with anyone who is not a lead or customer are only counted.
        It is off until you switch it on, and nothing is copied from a number until its holder reads the staff policy and switches it on in My WhatsApp.
      </p>
      <label className="row small" style={{ gap: 6 }}>
        <input type="checkbox" checked={f.enabled} onChange={(e) => set('enabled', e.target.checked)} />
        <strong>WhatsApp chat sync is on</strong>
      </label>
      {s.enabled && !f.enabled && <div className="mkt-callout is-warning small">Switching it off stops all copying at once. Chats already copied stay with their leads until they reach the keep-for limit.</div>}
      {blockers?.length > 0 && (
        <div className="mkt-callout is-warning small" role="alert">
          It can be switched on once these are done:
          <ul>{blockers.map((b) => <li key={b}>{sentence(b)}</li>)}</ul>
        </div>
      )}

      <fieldset className="two-langs stack-xs">
        <legend className="small"><strong>The staff WhatsApp policy (version {s.staffPolicy.version})</strong></legend>
        <div className="field-hint">
          Each salesperson reads this and ticks “I have read this” before their number is switched on. Changing the words makes a new version, and
          everyone must tick it again before anything more is copied from their number. {'{chat_keep_months}'} is filled in with the keep-for months.
          The suggested text is a starting point, not legal advice.
        </div>
        <div><button type="button" className="btn btn-sm" onClick={() => setF((x) => ({ ...x, en: data.suggested.staff_policy.en, hi: data.suggested.staff_policy.hi }))}>Use the suggested text</button></div>
        <div className="grid-2">
          {LANGS.map(([k, l]) => (
            <Field key={k} label={l}>
              <textarea className="textarea" rows={8} lang={k} value={f[k]} onChange={(e) => set(k, e.target.value)} />
            </Field>
          ))}
        </div>
        {policyChanged && s.staffPolicy.en && <div className="small warning-text">Saving these words makes version {s.staffPolicy.version + 1}: every salesperson is asked to read and tick it again.</div>}
      </fieldset>

      <div className="grid-2">
        <Field label="Keep chats for (months)" hint={`Chats older than this are removed every night. ${data.suggested.keep_months} months is suggested; at most 120.`} error={keepOk ? null : 'Enter whole months from 1 to 120'}>
          <div className="row" style={{ gap: 6 }}>
            <input className="input" type="number" min={1} max={120} step={1} aria-label="Keep chats for (months)" value={f.keepMonths} onChange={(e) => set('keepMonths', e.target.value)} />
            {f.keepMonths === '' && <button type="button" className="btn btn-sm" onClick={() => set('keepMonths', data.suggested.keep_months)}>Use {data.suggested.keep_months}</button>}
          </div>
        </Field>
        <Field label="A lead counts as waiting for a reply after (hours)" hint="Used by the chat report: the lead wrote last and nobody replied within this time." error={hoursOk ? null : 'Enter 1 to 720 hours'}>
          <input className="input" type="number" min={1} max={720} value={f.waitingHours} onChange={(e) => set('waitingHours', e.target.value)} />
        </Field>
      </div>
      <label className="row small" style={{ gap: 6, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={f.allowPersonal} onChange={(e) => set('allowPersonal', e.target.checked)} />
        <span>
          Allow personal numbers
          <span className="field-hint" style={{ display: 'block' }}>A salesperson’s own number, used for work. Others see it only as its last four digits; it is never handed over or connected automatically.</span>
        </span>
      </label>

      <label className="row small" style={{ gap: 6, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={f.extensionAllowed} onChange={(e) => set('extensionAllowed', e.target.checked)} />
        <span>
          Allow the WhatsApp Web extension
          <span className="field-hint" style={{ display: 'block' }}>
            A Chrome extension that copies a chat while the salesperson has it open in WhatsApp Web on a computer. It only reads what is on the
            screen: it never sends, clicks or scrolls, and a chat leaves the browser only after TaskFlow confirms it is with a lead or customer.
            Each salesperson pairs it with a one-time code from My WhatsApp.
          </span>
        </span>
      </label>
      {f.extensionAllowed && (
        <div className="mkt-callout is-warning small">
          WhatsApp’s terms do not allow automated collection from WhatsApp Web. The extension is built to keep the risk low (read-only, one open chat at a
          time, nothing from people who are not leads), but WhatsApp could still restrict a number that uses it. Use it on company numbers, and try it on
          one first. Switching this off signs every extension out at once.
        </div>
      )}
      {f.extensionAllowed && (
        <label className="row small" style={{ gap: 6, alignItems: 'flex-start', marginLeft: 22 }}>
          <input type="checkbox" checked={f.extensionAllChats} onChange={(e) => set('extensionAllChats', e.target.checked)} />
          <span>
            Read all chats, TeleCRM-style (extension 2.0)
            <span className="field-hint" style={{ display: 'block' }}>
              The extension reads WhatsApp Web’s own in-page data (through the open-source WA-JS library), so new messages in every chat with a
              lead are copied without opening the chat, and older messages can be loaded for up to 30 days. It still never sends, opens or marks
              anything as read, and chats with people who are not leads never leave the browser. If WhatsApp Web changes and WA-JS stops working,
              the extension goes back to copying the open chat only.
            </span>
          </span>
        </label>
      )}
      {f.extensionAllowed && f.extensionAllChats && (
        <div className="mkt-callout is-warning small" style={{ marginLeft: 22 }}>
          This reads WhatsApp Web’s internal code, which WhatsApp’s terms forbid: the chance of a number being restricted is higher than for
          the read-only mode, and it can stop working whenever WhatsApp updates WhatsApp Web. It reads every chat inside the browser, though only
          leads’ chats are sent. Try it on one company number first.
        </div>
      )}
      {f.extensionAllowed && f.extensionAllChats && (
        <label className="row small" style={{ gap: 6, alignItems: 'flex-start', marginLeft: 22 }}>
          <input type="checkbox" checked={f.extensionCreateLeads} onChange={(e) => set('extensionCreateLeads', e.target.checked)} />
          <span>
            Create a lead for every WhatsApp chat
            <span className="field-hint" style={{ display: 'block' }}>
              Any one-to-one chat on the number, saved in the phone’s contacts or not and whoever wrote first, whose number no lead or customer
              anywhere in TaskFlow has, becomes a new unclassified lead owned by the salesperson, and the chat is copied onto it. That includes
              chats read by “Load older messages” on the extension’s page, so turning both on can add many leads at once. Do-not-sync numbers and
              the salesperson’s own number never become leads; to keep a personal chat out, add it to the do-not-sync list in My WhatsApp.
              Needs the permission to add leads.
            </span>
          </span>
        </label>
      )}

      <div className="stack-xs">
        <strong className="small">The WhatsApp paragraph for customers</strong>
        <div className="small">
          {paragraph === 'published' && <Badge tone="good">Published with the privacy notice</Badge>}
          {paragraph === 'saved' && <Badge tone="warning">Saved, not yet published</Badge>}
          {paragraph === 'none' && <Badge tone="warning">Not written yet</Badge>}
        </div>
        <p className="small muted">
          Leads are told in the privacy notice that their WhatsApp chats with salespeople may be kept. The paragraph shows on the public notice only
          while chat sync is on. It is written and published with the rest of the notice.
        </p>
        {notice.missing?.length > 0 && <div className="small warning-text">The privacy notice still needs: {notice.missing.join(', ')}.</div>}
        <div><button type="button" className="btn btn-sm btn-wrap" onClick={() => goTo?.('phones', 'words')}>Edit it in Calls from company phones → Words &amp; privacy notice</button></div>
      </div>

      <div><button type="button" className="btn btn-primary" disabled={busy || !keepOk || !hoursOk} onClick={submit}>{busy ? 'Saving…' : 'Save chat sync settings'}</button></div>
    </section>
  );
}

// ---------------------------------------------------------------- numbers

function AddNumberDialog({ meta, allowPersonal, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ user_id: '', number: '', label: '', kind: 'COMPANY', business_app: false, from_date: localDay() });
  const [suggestions, setSuggestions] = useState([]);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  useEffect(() => {
    setSuggestions([]);
    if (!f.user_id) return;
    waChat.suggestions(Number(f.user_id)).then((r) => setSuggestions(r.suggestions || [])).catch(() => setSuggestions([]));
  }, [f.user_id]);
  const valid = f.user_id && f.number.replace(/\D/g, '').length >= 6 && f.from_date && f.from_date <= localDay();
  const submit = async () => {
    setBusy(true);
    try {
      await waChat.addNumber({
        user_id: Number(f.user_id), number: f.number.trim(), label: f.label.trim() || null, kind: f.kind, business_app: f.business_app, from_date: f.from_date,
      });
      toast.success('Added. Nothing is copied until the person reads the policy and switches it on in My WhatsApp.');
      onSaved();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Add a WhatsApp number" onClose={onClose} footer={(
      <>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={!valid || busy} onClick={submit}>{busy ? 'Adding…' : 'Add number'}</button>
      </>
    )}>
      <div className="stack-sm">
        <Field label="Who uses it">
          <select className="select" value={f.user_id} onChange={(e) => set('user_id', e.target.value)}>
            <option value="">Choose a person…</option>
            {activePeople(meta).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          </select>
        </Field>
        <Field label="WhatsApp number" hint="With the country code, for example +91 98000 12345.">
          <input className="input" inputMode="tel" value={f.number} onChange={(e) => set('number', e.target.value)} />
        </Field>
        {suggestions.length > 0 && (
          <div className="row wrap small" style={{ gap: 4 }}>
            <span className="muted">From their profile and phones:</span>
            {suggestions.map((s) => <button key={s} type="button" className={`kind-chip${f.number === s ? ' is-active' : ''}`} aria-pressed={f.number === s} onClick={() => set('number', s)}>{s}</button>)}
          </div>
        )}
        <Field label="Label (optional)" hint="How people find it in filters, for example “North sales phone”.">
          <input className="input" maxLength={80} value={f.label} onChange={(e) => set('label', e.target.value)} />
        </Field>
        <Field label="Whose number is it">
          <select className="select" value={f.kind} onChange={(e) => set('kind', e.target.value)}>
            <option value="COMPANY">{NUMBER_KIND.COMPANY}: the company pays for it, it can be handed over</option>
            <option value="PERSONAL" disabled={!allowPersonal}>{NUMBER_KIND.PERSONAL}{allowPersonal ? '' : ' (switch on “Allow personal numbers” first)'}</option>
          </select>
        </Field>
        <label className="row small" style={{ gap: 6 }}>
          <input type="checkbox" checked={f.business_app} onChange={(e) => set('business_app', e.target.checked)} />
          It is on the WhatsApp Business app
        </label>
        <Field label="They began using it on" hint="Chats from before this day are attributed to “an earlier holder”, not to them.">
          <input className="input" type="date" max={localDay()} value={f.from_date} onChange={(e) => set('from_date', e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function EditNumberDialog({ number, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ label: number.label || '', business_app: number.business_app === true });
  const submit = () => waChat.editNumber(number.id, { label: f.label.trim() || null, business_app: f.business_app })
    .then(() => { toast.success('Saved'); onSaved(); }).catch(toast.error);
  return (
    <Modal title={`Edit ${number.number}`} onClose={onClose} footer={(
      <><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" onClick={submit}>Save</button></>
    )}>
      <div className="stack-sm">
        <Field label="Label"><input className="input" maxLength={80} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f.business_app} onChange={(e) => setF({ ...f, business_app: e.target.checked })} /> It is on the WhatsApp Business app</label>
        <p className="small muted">To change the number itself, remove it and add the new one.</p>
      </div>
    </Modal>
  );
}

function HandOverDialog({ meta, number, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ user_id: '', from_date: localDay() });
  const people = activePeople(meta).filter((u) => u.id !== number.holder?.id);
  const valid = f.user_id && f.from_date && f.from_date <= localDay() && (!number.holder?.from || f.from_date > number.holder.from);
  const submit = () => waChat.handOver(number.id, { user_id: Number(f.user_id), from_date: f.from_date })
    .then(() => { toast.success('Handed over. Nothing more is copied until the new person switches it on in My WhatsApp.'); onSaved(); }).catch(toast.error);
  return (
    <Modal title={`Hand over ${number.number}`} onClose={onClose} footer={(
      <><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!valid} onClick={submit}>Hand over</button></>
    )}>
      <div className="stack-sm">
        <p className="small muted">
          {number.holder ? `${number.holder.name} has used it since ${number.holder.from}. ` : ''}
          Chats before the hand-over day stay attributed to them; from that day they are the new person’s, once that person reads the policy and switches the number on.
        </p>
        <Field label="Hand it to">
          <select className="select" value={f.user_id} onChange={(e) => setF({ ...f, user_id: e.target.value })}>
            <option value="">Choose a person…</option>
            {people.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          </select>
        </Field>
        <Field label="From" hint={number.holder?.from ? `After ${number.holder.from}, and not in the future.` : 'Not in the future.'}>
          <input className="input" type="date" min={number.holder?.from || undefined} max={localDay()} value={f.from_date} onChange={(e) => setF({ ...f, from_date: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

const toLocalInput = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function OfficialRouteDialog({ number, onClose, onSaved }) {
  const toast = useToast();
  const o = number.official || {};
  const [f, setF] = useState({
    phone_number_id: o.phone_number_id || '', waba_id: o.waba_id || '', token_env: o.token_env || '',
    connected_at: toLocalInput(o.connected_at), history_by_partner: o.history_by_partner === true,
  });
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const tokenOk = !f.token_env || /^WHATSAPP_[A-Z0-9_]*TOKEN$/.test(f.token_env);
  const valid = /^\d{5,30}$/.test(f.phone_number_id.trim()) && /^\d{5,30}$/.test(f.waba_id.trim()) && f.connected_at && tokenOk;
  const submit = () => waChat.official(number.id, {
    phone_number_id: f.phone_number_id.trim(), waba_id: f.waba_id.trim(), token_env: f.token_env.trim() || null,
    connected_at: new Date(f.connected_at).toISOString(), history_by_partner: f.history_by_partner,
  }).then(() => { toast.success('Saved. Messages for this number now come here, once its holder has switched it on.'); onSaved(); }).catch(toast.error);
  return (
    <Modal title={`Automatic sync for ${number.number}`} onClose={onClose} footer={(
      <><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!valid} onClick={submit}>Save</button></>
    )}>
      <div className="stack-sm">
        <p className="small muted">
          For a company number connected to the WhatsApp Business Platform while it stays on the WhatsApp Business app on the phone (Meta calls this
          “coexistence”), by Meta or a partner. Copy the ids from WhatsApp Manager or the partner. Connecting sends every one-to-one chat on the number
          to Meta and the partner; TaskFlow keeps only chats with leads and customers.
        </p>
        <Field label="Phone number id"><input className="input" inputMode="numeric" value={f.phone_number_id} onChange={(e) => set('phone_number_id', e.target.value.trim())} /></Field>
        <Field label="WhatsApp Business Account id"><input className="input" inputMode="numeric" value={f.waba_id} onChange={(e) => set('waba_id', e.target.value.trim())} /></Field>
        <Field label="Name of the server setting that holds its token (optional)"
          hint="For example WHATSAPP_STAFF_TOKEN. Only the name goes here, never the token itself; the token is set on the server. Leave it empty when a partner holds the token."
          error={tokenOk ? null : 'Starts with WHATSAPP_ and ends with TOKEN'}>
          <input className="input" value={f.token_env} onChange={(e) => set('token_env', e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))} />
        </Field>
        <Field label="Connected at" hint="As Meta or the partner shows it, in this device’s time. History can be imported only within 24 hours of this, counted from the time as entered.">
          <input className="input" type="datetime-local" value={f.connected_at} onChange={(e) => set('connected_at', e.target.value)} />
        </Field>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f.history_by_partner} onChange={(e) => set('history_by_partner', e.target.checked)} /> The partner imports the chat history itself</label>
      </div>
    </Modal>
  );
}

function NumberCard({ number, meta, onChanged }) {
  const toast = useToast();
  const [dialog, setDialog] = useState(null);
  const [asking, setAsking] = useState(false);
  const st = NUMBER_STATE[number.state] || NUMBER_STATE.WAITING;
  const removed = number.state === 'REMOVED';
  const offer = historyOffer(number.official);
  const done = () => { setDialog(null); onChanged(); };
  const askHistory = async () => {
    setAsking(true);
    try {
      await waChat.history(number.id);
      toast.success('Asked. The holder confirms it on the phone; the history then arrives here over the next hours.');
      onChanged();
    } catch (err) {
      toast.error(err);
    } finally {
      setAsking(false);
    }
  };
  const meta2 = number.meta_disconnected;
  return (
    <li className="card card-pad stack-sm">
      <div className="row-between wrap" style={{ gap: 8 }}>
        <div className="stack-xs" style={{ minWidth: 0 }}>
          <strong>{number.label ? `${number.label} · ${number.number}` : number.number}</strong>
          <span className="small muted">
            {number.holder ? `${number.holder.name}${number.holder.active === false ? ' (no longer active)' : ''}, since ${number.holder.from}` : 'Nobody holds it'}
            {' · '}{NUMBER_KIND[number.kind] || number.kind}{number.business_app ? ' · WhatsApp Business app' : ''}
          </span>
        </div>
        <Badge tone={number.state === 'ON' && number.state_label !== 'on' ? 'warning' : st.tone}>{sentence(number.state_label) || st.label}</Badge>
      </div>
      <div className="small muted">
        {ROUTE[number.route] || number.route}
        {' · '}{number.last_message_at ? `last message ${when(number.last_message_at)}` : 'no messages yet'}
        {number.not_kept_today !== undefined && ` · ${number.not_kept_today} not kept today (not leads or customers)`}
      </div>
      {meta2 && (
        <div className="mkt-callout is-critical small">
          Meta disconnected this number{meta2.at ? ` on ${when(meta2.at)}` : ''}: {DISCONNECT_REASON[meta2.reason] || meta2.reason || 'no reason given'}.
          Nothing arrives until it is connected again at Meta or the partner.
        </div>
      )}
      {number.still_connected && (
        <div className="mkt-callout is-warning small">Still connected at Meta or the partner: remove it there too. Until then its chats still go to Meta and the partner, though TaskFlow keeps none of them.</div>
      )}
      {number.official && !removed && (
        <div className="stack-xs small">
          <div className="muted">
            Phone number id {number.official.phone_number_id} · account {number.official.waba_id}
            {number.official.token_env ? ` · token in ${number.official.token_env}` : ' · token held by the partner'}
            {number.official.connected_at ? ` · connected ${when(number.official.connected_at)} (as entered)` : ''}
          </div>
          <div>
            History: {HISTORY_STATE[number.official.history_state] || number.official.history_state}
            {number.official.history_state === 'RECEIVING' && number.official.history_progress != null ? ` (${number.official.history_progress}%)` : ''}
            {number.official.history_error ? ` — ${number.official.history_error}` : ''}
          </div>
          <div className="muted">The holder must open WhatsApp Business on the phone at least every 13 days, or Meta disconnects the number.</div>
          {number.official.history_state === 'NOT_ASKED' && !number.official.history_by_partner && (
            <div className="row wrap" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm" disabled={!offer.can || asking || number.state !== 'ON'} onClick={askHistory}>{asking ? 'Asking…' : 'Import history'}</button>
              <span className="muted">{number.state !== 'ON' && offer.can ? 'The holder must switch the number on first. ' : ''}{offer.text} Up to 6 months, once only; the holder confirms it on the phone.</span>
            </div>
          )}
        </div>
      )}
      {!removed && (
        <div className="row wrap" style={{ gap: 6 }}>
          <button type="button" className="btn btn-sm" onClick={() => setDialog('edit')}>Edit</button>
          {number.kind === 'COMPANY' && <button type="button" className="btn btn-sm" onClick={() => setDialog('handover')}>Hand over</button>}
          {number.kind === 'COMPANY' && <button type="button" className="btn btn-sm" onClick={() => setDialog('official')}>{number.official ? 'Automatic sync ids' : 'Set up automatic sync'}</button>}
          {['ON', 'WAITING'].includes(number.state) && (
            <button type="button" className="btn btn-sm" title="The holder switches it on again in My WhatsApp"
              onClick={() => waChat.pauseNumber(number.id).then(() => { toast.success('Paused. Nothing is copied until the holder switches it on again.'); onChanged(); }).catch(toast.error)}>Pause</button>
          )}
          <ConfirmButton label="Remove" confirmLabel="Remove from chat sync?" onConfirm={() => waChat.removeNumber(number.id)
            .then((r) => { toast.success(r.still_connected ? 'Removed. It is still connected at Meta or the partner: remove it there too.' : 'Removed. Chats already copied stay with their leads.'); onChanged(); })
            .catch(toast.error)} />
        </div>
      )}
      {dialog === 'edit' && <EditNumberDialog number={number} onClose={() => setDialog(null)} onSaved={done} />}
      {dialog === 'handover' && <HandOverDialog meta={meta} number={number} onClose={() => setDialog(null)} onSaved={done} />}
      {dialog === 'official' && <OfficialRouteDialog number={number} onClose={() => setDialog(null)} onSaved={done} />}
    </li>
  );
}

function ChatSyncNumbers({ meta, allowPersonal }) {
  const [showRemoved, setShowRemoved] = useState(false);
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => waChat.numbers(showRemoved).then(setData).catch((err) => setData({ error: err.message })), [showRemoved]);
  useEffect(() => { load(); }, [load]);
  return (
    <section className="card card-pad stack" aria-labelledby="wa-numbers-title">
      <div className="row-between wrap" style={{ gap: 8 }}>
        <h3 id="wa-numbers-title">Salespeople’s WhatsApp numbers</h3>
        <button type="button" className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>Add a number</button>
      </div>
      <p className="small muted">
        Each number belongs to one person at a time. Adding it copies nothing: its holder reads the staff policy and switches it on in My WhatsApp.
        A company number can be handed over; chats keep the person who held it on the day.
      </p>
      {!data && <Spinner />}
      {data?.error && <div className="small critical-text">{data.error}</div>}
      {data?.unknown_business_numbers?.length > 0 && (
        <div className="mkt-callout is-warning small">
          WhatsApp sent messages for numbers that are not set up here. Nothing from them was kept.
          <ul>{data.unknown_business_numbers.map((u) => <li key={u.phone_number_id}>Phone number id {u.phone_number_id}: {u.deliveries} deliver{u.deliveries === 1 ? 'y' : 'ies'}, last {when(u.last_at)}</li>)}</ul>
          If one is a salesperson’s company number, add it and give it its ids under “Set up automatic sync”.
        </div>
      )}
      {data?.numbers && (data.numbers.length === 0
        ? <EmptyState title="No WhatsApp numbers yet">Add a salesperson’s work number to start.</EmptyState>
        : <ul className="stack-sm" style={{ listStyle: 'none', margin: 0, padding: 0 }}>{data.numbers.map((n) => <NumberCard key={n.id} number={n} meta={meta} onChanged={load} />)}</ul>)}
      <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} /> Show removed numbers</label>
      {adding && <AddNumberDialog meta={meta} allowPersonal={allowPersonal} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
    </section>
  );
}

// ---------------------------------------------------------------- the company do-not-sync list

function CompanyDoNotSync() {
  const toast = useToast();
  const [entries, setEntries] = useState(null);
  const [f, setF] = useState({ number: '', note: '', remove_existing: false, reason: '' });
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => waChat.companyDns().then((r) => setEntries(r.entries)).catch((err) => setEntries({ error: err.message })), []);
  useEffect(() => { load(); }, [load]);
  const valid = f.number.replace(/\D/g, '').length >= 6 && (!f.remove_existing || f.reason.trim().length >= 3);
  const add = async () => {
    setBusy(true);
    try {
      const r = await waChat.addCompanyDns({ number: f.number.trim(), note: f.note.trim() || null, remove_existing: f.remove_existing, reason: f.remove_existing ? f.reason.trim() : null });
      toast.success(f.remove_existing ? `Added; ${r.removed} copied message${r.removed === 1 ? '' : 's'} removed` : 'Added. Its chats are never copied again.');
      setF({ number: '', note: '', remove_existing: false, reason: '' });
      load();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card card-pad stack" aria-labelledby="wa-dns-title">
      <h3 id="wa-dns-title">Numbers never to copy</h3>
      <p className="small muted">
        Chats with these numbers are never copied, on any salesperson’s number, by file or automatically. Use it when someone asks not to have their
        chats kept. Each salesperson also has their own list in My WhatsApp. Taking a number off the list brings nothing back.
      </p>
      <div className="grid-2">
        <Field label="Number"><input className="input" inputMode="tel" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>
        <Field label="Note (optional)" hint="Seen by people with the CRM settings permission."><input className="input" maxLength={200} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
      <label className="row small" style={{ gap: 6, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={f.remove_existing} onChange={(e) => setF({ ...f, remove_existing: e.target.checked })} />
        <span>Also remove chats with this number that were already copied<span className="field-hint" style={{ display: 'block' }}>Needs the admin role and a reason; it is recorded as an erasure.</span></span>
      </label>
      {f.remove_existing && <Field label="Reason"><input className="input" maxLength={300} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>}
      <div><button type="button" className="btn btn-sm" disabled={!valid || busy} onClick={add}>{busy ? 'Adding…' : 'Add to the list'}</button></div>
      {!entries && <Spinner />}
      {entries?.error && <div className="small critical-text">{entries.error}</div>}
      {Array.isArray(entries) && (entries.length === 0 ? <div className="small muted">No numbers on the list.</div> : (
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th>Number</th><th>Note</th><th>Added</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td>{e.number}</td><td>{e.note || '—'}</td><td className="small">{when(e.created_at)}{e.added_by ? ` · ${e.added_by}` : ''}</td>
                  <td><ConfirmButton label="Take off" confirmLabel="Take it off?" onConfirm={() => waChat.removeCompanyDns(e.id).then(() => { toast.success('Taken off. Chats from now on may be copied again.'); load(); }).catch(toast.error)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}

// ---------------------------------------------------------------- WhatsApp Web extension sign-ins

function ExtensionSessions() {
  const toast = useToast();
  const [sessions, setSessions] = useState(null);
  const load = useCallback(() => waChat.extensionSessions().then((r) => setSessions(r.sessions)).catch((err) => setSessions({ error: err.message })), []);
  useEffect(() => { load(); }, [load]);
  return (
    <section className="card card-pad stack" aria-labelledby="wa-ext-title">
      <h3 id="wa-ext-title">WhatsApp Web extension sign-ins</h3>
      <p className="small muted">
        Browsers where a salesperson paired the extension. A sign-in lasts 30 days (7 unused), and ends at once when its number is paused, handed over
        or removed, or its holder is deactivated. End one here to sign that browser out now.
      </p>
      {!sessions && <Spinner />}
      {sessions?.error && <div className="small critical-text">{sessions.error}</div>}
      {Array.isArray(sessions) && (sessions.length === 0 ? <div className="small muted">No browser is signed in.</div> : (
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th>Person</th><th>Number</th><th>Browser</th><th>Last used</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td>{s.user.name}</td>
                  <td>{s.number.label ? `${s.number.label} · ` : ''}{s.number.last4}</td>
                  <td className="small">{s.browser_label || '—'}{s.extension_version ? ` · v${s.extension_version}` : ''}</td>
                  <td className="small">{when(s.last_used_at)}</td>
                  <td><ConfirmButton label="End" confirmLabel="Sign it out?" onConfirm={() => waChat.endExtensionSession(s.id).then(() => { toast.success('Signed out'); load(); }).catch(toast.error)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}

// ---------------------------------------------------------------- the section

export default function WaChatAdmin({ meta, onSaved, goTo }) {
  const [data, setData] = useState(null);
  const load = useCallback(() => waChat.settings().then(setData).catch((err) => setData({ error: err.message })), []);
  useEffect(() => { load(); }, [load]);
  if (!data) return <Spinner label="Opening WhatsApp chat sync" />;
  if (data.error) return <EmptyState title="WhatsApp chat sync could not load">{data.error}</EmptyState>;
  return (
    <div className="stack">
      <ChatSyncSettings key={JSON.stringify(data.settings)} meta={meta} onSaved={onSaved} goTo={goTo} data={data} reload={load} />
      <ChatSyncNumbers meta={meta} allowPersonal={data.settings.allowPersonal} />
      <CompanyDoNotSync />
      {data.settings.extensionAllowed && <ExtensionSessions />}
    </div>
  );
}
