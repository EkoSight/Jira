/**
 * Birthdays (docs/EMPLOYEE_DETAILS.md): the fields for a birthday, My account
 * → My birthday, the home page's celebrations card with wishes, and Settings →
 * Celebrations for administrators.
 */
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth, useToast } from '../state/AppState.jsx';
import { Badge, Field, Modal, Who } from './ui.jsx';
import { MONTHS, birthdayBody, birthdayWords, daysIn, inDaysWords } from '../lib/birthdays.js';
import { formatDate } from '../lib/format.js';

/** Day and month (and an optional year), as one group of fields. */
export function BirthdayFields({ value, onChange, idPrefix = 'bd', showYear = true, disabled = false }) {
  const v = value || {};
  const set = (k) => (e) => {
    const next = { ...v, [k]: e.target.value };
    if (k === 'month' && next.day && Number(next.day) > daysIn(next.month)) next.day = '';
    onChange(next);
  };
  return (
    <div className="row wrap birthday-fields" style={{ gap: 6 }} role="group" aria-label="Birthday">
      <select className="select" aria-label="Day" id={`${idPrefix}-day`} value={v.day || ''} onChange={set('day')} disabled={disabled} style={{ width: 84 }}>
        <option value="">Day</option>
        {Array.from({ length: daysIn(v.month) }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
      </select>
      <select className="select" aria-label="Month" value={v.month || ''} onChange={set('month')} disabled={disabled} style={{ width: 140 }}>
        <option value="">Month</option>
        {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
      </select>
      {showYear && (
        <input className="input" type="number" inputMode="numeric" aria-label="Year (optional)" placeholder="Year (optional)" min={1900} max={new Date().getFullYear()}
          value={v.year || ''} onChange={set('year')} disabled={disabled} style={{ width: 140 }} />
      )}
    </div>
  );
}

/** My account → My birthday: the date, and how it is celebrated. */
export function MyBirthday() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.get('/celebrations/me').then((d) => {
    setData(d);
    setForm({ birthday: { month: d.birthday?.month || '', day: d.birthday?.day || '', year: d.birthday?.year || '' }, visibility: d.visibility });
  }).catch(() => {});
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (data && window.location.hash === '#my-birthday') document.getElementById('my-birthday')?.scrollIntoView({ block: 'start' });
  }, [Boolean(data)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data || !form) return null;
  const save = async () => {
    if (Boolean(form.birthday.month) !== Boolean(form.birthday.day)) return toast.error('Choose both the day and the month');
    setBusy(true);
    try { await api.put('/celebrations/me', { birthday: birthdayBody(form.birthday), visibility: form.visibility }); toast.success('Saved'); await load(); } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  return (
    <section className="card" id="my-birthday" aria-labelledby="my-birthday-title">
      <div className="card-head"><h2 id="my-birthday-title">My birthday</h2></div>
      <div className="card-pad stack-sm">
        <BirthdayFields value={form.birthday} onChange={(b) => setForm({ ...form, birthday: b })} idPrefix="my-bd" />
        <div className="small muted">The year is optional. It is never shown to colleagues or put in a greeting.</div>
        <fieldset className="stack-xs plain-fieldset">
          <legend className="field-label">How it is celebrated</legend>
          {data.choices.map((c) => (
            <label key={c.value} className="row small" style={{ gap: 6 }}>
              <input type="radio" name="birthday-visibility" checked={form.visibility === c.value} onChange={() => setForm({ ...form, visibility: c.value })} />
              {c.label}
            </label>
          ))}
        </fieldset>
        <div><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save}>Save my birthday</button></div>
      </div>
    </section>
  );
}

function WishDialog({ person, onClose, onSent }) {
  const toast = useToast();
  const [message, setMessage] = useState(`Happy birthday, ${person.full_name.split(' ')[0]}! 🎉`);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try { await api.post(`/celebrations/${person.id}/wish`, { message }); toast.success(`Your wishes went to ${person.full_name}`); onSent(); } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Wish ${person.full_name} a happy birthday`} onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy || !message.trim()} onClick={send}>Send wishes</button></>}>
      <Field label="Your message" hint={`${280 - message.length} characters left. They see it in TaskFlow today.`}>
        <textarea className="input" rows={3} maxLength={280} value={message} onChange={(e) => setMessage(e.target.value)} />
      </Field>
    </Modal>
  );
}

/** The home page: today's birthdays (with wishes) and the next week's. Hidden when there are none. */
export function CelebrationsCard() {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [wishing, setWishing] = useState(null);
  const load = () => api.get('/celebrations').then(setData).catch(() => {});
  useEffect(() => { load(); }, [user.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data || (!data.birthdays_today.length && !data.upcoming.length)) return null;
  const others = data.birthdays_today.filter((p) => !p.mine);
  return (
    <section className="card celebrations-card" aria-labelledby="celebrations-title">
      <div className="card-pad stack-sm">
        <h2 id="celebrations-title" className="celebrations-title"><span aria-hidden="true">🎂</span> Celebrations</h2>
        {data.is_my_birthday && (
          <div className="celebration-me">
            <strong>Happy birthday, {user.full_name.split(' ')[0]}! 🎉</strong>
            {data.my_wishes.length > 0 ? (
              <ul className="plain-list small">
                {data.my_wishes.map((w) => (
                  <li key={w.from_id}><Who id={w.from_id} name={w.from_name} size={18} />: <span>{w.message}</span></li>
                ))}
              </ul>
            ) : <span className="small muted">Wishes from colleagues will appear here today.</span>}
          </div>
        )}
        {others.length > 0 && (
          <ul className="plain-list">
            {others.map((p) => (
              <li key={p.id} className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
                <span className="grow"><strong><Who id={p.id} name={p.full_name} size={22} /></strong> <span className="small muted">· birthday today{p.department_name ? ` · ${p.department_name}` : ''}</span></span>
                {p.can_wish && <button type="button" className="btn btn-sm" onClick={() => setWishing(p)}>{p.wished ? 'Change your wishes' : 'Send wishes'}</button>}
              </li>
            ))}
          </ul>
        )}
        {data.upcoming.length > 0 && (
          <div className="small">
            <span className="muted">Coming up: </span>
            {data.upcoming.map((p, i) => (
              <span key={p.id}>{i ? ' · ' : ''}{p.full_name} <span className="muted">({p.words}, {inDaysWords(p.in_days)})</span></span>
            ))}
          </div>
        )}
      </div>
      {wishing && <WishDialog person={wishing} onClose={() => setWishing(null)} onSent={() => { setWishing(null); load(); }} />}
    </section>
  );
}

const CHANNEL = { BELL: 'TaskFlow bell', EMAIL: 'Email', CHAT: 'Google Chat', SPACE: 'Team space' };

/** Settings → Celebrations (administrators): switched on or off, when, where, and what went out. */
export function CelebrationSettings() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [log, setLog] = useState([]);
  const [busy, setBusy] = useState(false);
  const load = () => Promise.all([api.get('/celebrations/settings'), api.get('/celebrations/log')])
    .then(([d, l]) => { setData(d); setForm(d.celebrations); setLog(l.log); }).catch((err) => toast.error(err));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data || !form) return null;
  const save = async (patch = {}) => {
    setBusy(true);
    try {
      const body = { enabled: form.enabled, time: form.time, until: form.until, email: form.email, chat: form.chat, announce: form.announce, message: form.message, ...patch };
      const r = await api.put('/celebrations/settings', body);
      setForm(r.celebrations);
      toast.success('Saved');
      load();
    } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  const test = async () => {
    setBusy(true);
    try {
      const r = await api.post('/celebrations/test');
      toast.success(`Test sent to you: the bell${r.email ? ', email' : ''}${r.chat ? ', Google Chat' : ''}${r.skipped.length ? ` (not sent: ${r.skipped.join('; ')})` : ''}`);
      load();
    } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  const toggle = (on) => {
    if (on && !window.confirm('Switch birthday greetings on? From the set time each day, everyone whose birthday it is gets a greeting (unless they chose not to).')) return;
    save({ enabled: on });
  };
  return (
    <div className="stack">
      <div className="card">
        <div className="card-head"><h2>Birthday greetings</h2><Badge tone={form.enabled ? 'good' : 'neutral'}>{form.enabled ? 'on' : 'off'}</Badge></div>
        <div className="card-pad stack">
          <div className="small muted">On someone&apos;s birthday, TaskFlow greets them in the bell, by email and in Google Chat, and colleagues see it on their home page and can send wishes. Each person chooses in My account whether their birthday is celebrated with colleagues, greeted privately, or not at all. The year of birth is never shown or sent.</div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className={`btn ${form.enabled ? '' : 'btn-primary'}`} disabled={busy} onClick={() => toggle(!form.enabled)}>{form.enabled ? 'Switch greetings off' : 'Switch greetings on'}</button>
            <button type="button" className="btn" disabled={busy} onClick={test}>Send a test to me</button>
          </div>
          <div className="grid-2">
            <Field label="Greeting time (India time)" hint="On the day">
              <input type="time" className="input" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
            </Field>
            <Field label="A late greeting still goes until" hint="If the server could not send it at the greeting time">
              <input type="time" className="input" value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value })} />
            </Field>
            <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={form.email} onChange={(e) => setForm({ ...form, email: e.target.checked })} /> By email{!data.email_ready ? ` (not set up: ${data.email_reason})` : ''}</label>
            <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={form.chat} onChange={(e) => setForm({ ...form, chat: e.target.checked })} /> In Google Chat{!data.chat_enabled ? ' (Chat is not switched on)' : ''}</label>
            <label className="row small grid-span-2" style={{ gap: 6 }}><input type="checkbox" checked={form.announce} onChange={(e) => setForm({ ...form, announce: e.target.checked })} /> Also post it in the person&apos;s team space in Google Chat (only for people who let everyone celebrate)</label>
            <div className="grid-span-2">
              <Field label="A line to add to every greeting (optional)" hint="For example: Cake at 4 pm in the meeting room.">
                <input className="input" maxLength={300} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
              </Field>
            </div>
          </div>
          <div><button type="button" className="btn btn-primary" disabled={busy} onClick={() => save()}>Save</button></div>
        </div>
      </div>
      <div className="card">
        <div className="card-head"><h2>What went out</h2></div>
        <div className="card-pad">
          {!log.length ? <div className="small muted">Nothing yet.</div> : (
            <div className="table-wrap">
              <table className="data small">
                <thead><tr><th>When</th><th>Who</th><th>Channel</th><th>What happened</th></tr></thead>
                <tbody>
                  {log.map((l) => (
                    <tr key={`${l.log_key}`}>
                      <td className="tnum">{formatDate(l.created_at, { withTime: true })}</td>
                      <td>{l.full_name || '—'}{l.test ? ' (test)' : ''}</td>
                      <td>{CHANNEL[l.channel]}{l.space ? ` (${l.space})` : ''}</td>
                      <td><Badge tone={l.status === 'SKIPPED' || l.delivered === 'FAILED' ? 'warning' : 'good'}>{(l.delivered || l.status).toLowerCase()}</Badge>{l.reason || l.error ? <span className="muted"> {l.reason || l.error}</span> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export { birthdayWords };
