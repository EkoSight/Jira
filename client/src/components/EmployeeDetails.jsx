/**
 * Team → Employee details: everyone's employee ID, joining date and birthday
 * in one table, edited in place, and "Fill missing IDs" (previewed first).
 *
 * The joining date is the one attendance, leave and payroll already use, so it
 * is changed only by those with the attendance policy permission, as before.
 */
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth, useToast } from '../state/AppState.jsx';
import { Badge, Field, Modal, Spinner, Who } from './ui.jsx';
import { BirthdayFields } from './Celebrations.jsx';
import { birthdayBody, birthdayWords } from '../lib/birthdays.js';
import { monthWords, patternWords, usesDept, usesJoining } from '../lib/employeeIds.js';

const roleLabel = (role) => ({ super_admin: 'Super admin', admin: 'Admin', manager: 'Manager', member: 'Member', viewer: 'Viewer' }[role] || role);

const VIS = { EVERYONE: 'celebrated', ME_ONLY: 'private greeting', NONE: 'no greetings' };
const formOf = (p) => ({
  employee_code: p.employee_code || '',
  joining_date: p.joining_date ? String(p.joining_date).slice(0, 10) : '',
  birthday: { month: p.birth_month || '', day: p.birth_day || '', year: p.birth_year || '' },
});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function FillIds({ onClose, onDone }) {
  const toast = useToast();
  const [opts, setOpts] = useState({ prefix: 'EMP-', digits: 3, start: 1, order: 'JOINING' });
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async (apply) => {
    setBusy(true);
    try {
      const r = await api.post('/users/employee-codes/fill', { ...opts, digits: Number(opts.digits), start: Number(opts.start), apply });
      if (apply) { toast.success(`${r.applied} employee ID${r.applied === 1 ? '' : 's'} filled in`); onDone(); } else setPreview(r.preview);
    } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  const example = `${opts.prefix}${String(Number(opts.start) || 0).padStart(Number(opts.digits) || 1, '0')}`;
  const ready = preview?.filter((p) => p.code) || [];
  return (
    <Modal title="Fill missing employee IDs" onClose={onClose} size="lg"
      footer={<>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn" disabled={busy} onClick={() => run(false)}>Preview</button>
        <button type="button" className="btn btn-primary" disabled={busy || !ready.length} onClick={() => run(true)}>Fill {ready.length || ''} ID{ready.length === 1 ? '' : 's'}</button>
      </>}>
      <div className="stack-sm">
        <div className="small muted">Only people without an employee ID get one. IDs already in use are skipped, so nobody shares an ID. Nothing changes until you press Fill.</div>
        <div className="grid-2">
          <Field label="Prefix"><input className="input" maxLength={20} value={opts.prefix} onChange={(e) => { setOpts({ ...opts, prefix: e.target.value }); setPreview(null); }} /></Field>
          <Field label="Digits"><input className="input" type="number" min={1} max={8} value={opts.digits} onChange={(e) => { setOpts({ ...opts, digits: e.target.value }); setPreview(null); }} /></Field>
          <Field label="Start at"><input className="input" type="number" min={0} value={opts.start} onChange={(e) => { setOpts({ ...opts, start: e.target.value }); setPreview(null); }} /></Field>
          <Field label="In order of">
            <select className="select" value={opts.order} onChange={(e) => { setOpts({ ...opts, order: e.target.value }); setPreview(null); }}>
              <option value="JOINING">Joining date (earliest first)</option>
              <option value="NAME">Name</option>
            </select>
          </Field>
        </div>
        <div className="small">The first will look like <strong>{example}</strong>.</div>
        {preview && (
          preview.length === 0 ? <div className="small muted">Everyone already has an employee ID.</div> : (
            <div className="table-wrap">
              <table className="data small">
                <thead><tr><th>Person</th><th>Joined</th><th>New employee ID</th></tr></thead>
                <tbody>
                  {preview.map((p) => (
                    <tr key={p.id}><td><Who id={p.id} name={p.full_name} size={18} /></td><td className="tnum">{p.joining_date ? String(p.joining_date).slice(0, 10) : '—'}</td><td>{p.code ? <strong>{p.code}</strong> : <span className="muted">{p.reason}</span>}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
    </Modal>
  );
}

/** How IDs are given: automatically or by hand, and the format. Saving with "automatic" on gives the missing ones at once. */
/** How IDs are given: automatically or by hand, and the pattern. Saving with "automatic" on gives the missing ones at once. */
function IdFormatDialog({ format, onClose, onDone }) {
  const toast = useToast();
  const [auto, setAuto] = useState(format.auto);
  const [template, setTemplate] = useState(format.template);
  const [preview, setPreview] = useState({ next: format.next, error: null });
  const [busy, setBusy] = useState(false);
  const known = format.choices.some((c) => c.template === template);
  useEffect(() => {
    const t = setTimeout(() => {
      api.get('/users/employee-codes/format', { template, joining: format.next_for, department_id: format.next_department?.id })
        .then((r) => setPreview({ next: r.format.next, error: null }))
        .catch((err) => setPreview({ next: null, error: err.message }));
    }, 250);
    return () => clearTimeout(t);
  }, [template]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.put('/users/employee-codes/format', { auto, template });
      toast.success(r.assigned.length ? `Saved. ${r.assigned.length} ${r.assigned.length === 1 ? 'person was' : 'people were'} given an employee ID.` : 'Saved');
      onDone();
    } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  return (
    <Modal title="Employee ID format" onClose={onClose} size="lg"
      footer={<>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || !preview.next} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      <div className="stack-sm">
        <label className="row small"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Give every employee an ID automatically: new people when their joining date is saved, and anyone who has none</label>
        <fieldset className="stack-xs plain-fieldset">
          <legend className="field-label">Pattern</legend>
          {format.choices.map((c) => (
            <label key={c.template} className="row small" style={{ gap: 6 }}>
              <input type="radio" name="id-pattern" checked={template === c.template} onChange={() => setTemplate(c.template)} />
              <span><code>{c.template}</code> · {c.label}</span>
            </label>
          ))}
          <label className="row small" style={{ gap: 6 }}>
            <input type="radio" name="id-pattern" checked={!known} onChange={() => setTemplate(known ? 'EKO{DEPT}{YY}{MM}-{NN}' : template)} />
            <span>Your own pattern</span>
          </label>
        </fieldset>
        {!known && (
          <Field label="Pattern to use" hint="{DEPT} for the department's code, {YYYY} or {YY} for the year of joining, {MM} for the month, {NNN} for the number (one N per digit). Letters, digits and . _ / - around them.">
            <input className="input" maxLength={30} value={template} onChange={(e) => setTemplate(e.target.value)} />
          </Field>
        )}
        <div className="small" aria-live="polite">
          {preview.next
            ? <>{patternWords(template)}. Someone joining {usesDept(template) && format.next_department ? `${format.next_department.name} ` : ''}in {monthWords(format.next_for)} gets <strong>{preview.next}</strong>.</>
            : <span className="field-error">{preview.error || 'That pattern cannot make an ID.'}</span>}
        </div>
        <div className="small muted">
          {usesJoining(template) || usesDept(template) ? `People get their ID once their ${[usesJoining(template) && 'joining date', usesDept(template) && 'department'].filter(Boolean).join(' and ')} ${usesJoining(template) && usesDept(template) ? 'are' : 'is'} saved. Moving department later keeps the ID. ` : ''}
          IDs already given do not change when the pattern does: use <strong>Renumber existing IDs…</strong> on Employee details for that, with a preview first.
        </div>
      </div>
    </Modal>
  );
}

/** Brings existing IDs into the pattern: the changes first (each can be unticked), applied only when confirmed. */
function RenumberDialog({ format, onClose, onDone }) {
  const toast = useToast();
  const [plan, setPlan] = useState(null);
  const [ticked, setTicked] = useState(null);
  const [busy, setBusy] = useState(false);
  // the new numbers are worked out again for the people ticked, so what is shown is what is applied
  useEffect(() => {
    api.post('/users/employee-codes/renumber', ticked ? { ids: [...ticked] } : {})
      .then((r) => { setPlan(r); if (!ticked) setTicked(new Set(r.candidates.map((c) => c.id))); })
      .catch((err) => { toast.error(err); onClose(); });
  }, [ticked]); // eslint-disable-line react-hooks/exhaustive-deps
  const apply = async () => {
    setBusy(true);
    try {
      const r = await api.post('/users/employee-codes/renumber', { apply: true, ids: [...ticked] });
      toast.success(`${r.applied} employee ID${r.applied === 1 ? '' : 's'} renumbered`);
      onDone();
    } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  const toChange = new Map((plan?.changes || []).map((c) => [c.id, c.to]));
  const n = toChange.size;
  const toggle = (id) => setTicked((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  return (
    <Modal title="Renumber existing IDs" onClose={onClose} size="lg"
      footer={<>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || !n} onClick={apply}>{busy ? 'Renumbering…' : `Renumber ${n} ID${n === 1 ? '' : 's'}`}</button>
      </>}>
      {!plan || !ticked ? <Spinner label="Working out the new IDs" /> : (
        <div className="stack-sm">
          <div className="small">
            Brings existing IDs into the pattern <code>{format.template}</code> ({patternWords(format.template)}), in joining-date order.
            {' '}{plan.unchanged} ID{plan.unchanged === 1 ? '' : 's'} already fit and stay as they are. Untick anyone who should keep their ID (for example after moving department).
            {' '}Nothing changes until you press Renumber; every change is kept in the audit trail with the old ID.
          </div>
          {plan.waiting.length > 0 && <div className="callout is-warning small">{plan.waiting.length} {plan.waiting.length === 1 ? 'person needs' : 'people need'} a joining date or a department before an ID in the pattern can be given; until then nothing changes for them: {plan.waiting.map((w) => `${w.full_name} (${w.needs})`).join(', ')}.</div>}
          {plan.candidates.length === 0 ? <div className="small muted">Every ID already fits the pattern.</div> : (
            <div className="table-wrap">
              <table className="data small renumber-table">
                <thead><tr><th scope="col"><span className="sr-only">Change</span></th><th>Person</th><th>Department</th><th>Joined</th><th>Now</th><th>New</th></tr></thead>
                <tbody>
                  {plan.candidates.map((c) => (
                    <tr key={c.id}>
                      <td><input type="checkbox" aria-label={`Renumber ${c.full_name}`} checked={ticked.has(c.id)} onChange={() => toggle(c.id)} /></td>
                      <td><Who id={c.id} name={c.full_name} size={18} /></td>
                      <td>{c.department || '—'}</td>
                      <td className="tnum">{c.joining_date || '—'}</td>
                      <td>{c.from || <span className="muted">none</span>}</td>
                      <td>{toChange.has(c.id) ? <strong>{toChange.get(c.id)}</strong> : <span className="muted">keeps {c.from || 'none'}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

export default function EmployeeDetails() {
  const { can } = useAuth();
  const toast = useToast();
  const [people, setPeople] = useState(null);
  const [forms, setForms] = useState({});
  const [saving, setSaving] = useState(null);
  const [search, setSearch] = useState('');
  const [missing, setMissing] = useState('');
  const [filling, setFilling] = useState(false);
  const [format, setFormat] = useState(null);
  const [formatting, setFormatting] = useState(false);
  const [renumbering, setRenumbering] = useState(false);
  const [giving, setGiving] = useState(false);
  const canJoining = can('attendance.policy');
  const load = () => {
    api.get('/users/employee-codes/format').then((r) => setFormat(r.format)).catch(() => setFormat(null));
    return api.get('/users/employee-details').then((r) => {
      setPeople(r.people);
      setForms(Object.fromEntries(r.people.map((p) => [p.id, formOf(p)])));
    }).catch((err) => { toast.error(err); setPeople([]); });
  };
  const giveNow = async () => {
    setGiving(true);
    try {
      const r = await api.post('/users/employee-codes/assign', {});
      toast.success(r.assigned.length ? `${r.assigned.length} ${r.assigned.length === 1 ? 'person was' : 'people were'} given an employee ID` : r.waiting?.length ? 'Nobody could be given one yet: they need a joining date' : 'Everyone already has an employee ID');
      await load();
    } catch (err) { toast.error(err); } finally { setGiving(false); }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (people || []).filter((p) => {
    const q = search.trim().toLowerCase();
    if (q && !`${p.full_name} ${p.employee_code || ''} ${p.department_name || ''}`.toLowerCase().includes(q)) return false;
    if (missing === 'code' && p.employee_code) return false;
    if (missing === 'birthday' && p.birth_month) return false;
    if (missing === 'joining' && p.joining_date) return false;
    return true;
  }), [people, search, missing]);
  if (!people) return <Spinner label="Loading employee details" />;

  const counts = {
    code: people.filter((p) => !p.employee_code).length,
    birthday: people.filter((p) => !p.birth_month).length,
    joining: people.filter((p) => !p.joining_date).length,
  };
  const save = async (p) => {
    const f = forms[p.id];
    const before = formOf(p);
    if (Boolean(f.birthday.month) !== Boolean(f.birthday.day)) return toast.error('Choose both the day and the month of the birthday');
    setSaving(p.id);
    try {
      const body = {};
      if (f.employee_code !== before.employee_code) body.employee_code = f.employee_code.trim() || null;
      if (!same(birthdayBody(f.birthday), birthdayBody(before.birthday))) body.birthday = birthdayBody(f.birthday);
      if (Object.keys(body).length) await api.put(`/users/${p.id}/employee-details`, body);
      if (canJoining && f.joining_date !== before.joining_date) await api.put(`/attendance/profiles/${p.id}`, { joining_date: f.joining_date || null });
      toast.success(`${p.full_name}: saved`);
      await load();
    } catch (err) { toast.error(err); } finally { setSaving(null); }
  };

  return (
    <div className="stack-sm">
      <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
        <input className="input" type="search" placeholder="Find a person or employee ID" aria-label="Find a person or employee ID" value={search} onChange={(e) => setSearch(e.target.value)} style={{ maxWidth: 260 }} />
        <select className="select" aria-label="Show" value={missing} onChange={(e) => setMissing(e.target.value)} style={{ maxWidth: 230 }}>
          <option value="">Everyone ({people.length})</option>
          <option value="code">Without an employee ID ({counts.code})</option>
          <option value="birthday">Without a birthday ({counts.birthday})</option>
          {canJoining && <option value="joining">Without a joining date ({counts.joining})</option>}
        </select>
        {can('user.edit') && counts.code > 0 && format && !format.auto && <button type="button" className="btn btn-sm" onClick={() => setFilling(true)}>Fill missing IDs…</button>}
      </div>
      {format && (
        <div className="row wrap small id-format" style={{ gap: 8, alignItems: 'center' }}>
          <Badge tone={format.auto ? 'good' : 'neutral'}>{format.auto ? 'Automatic IDs' : 'IDs typed by hand'}</Badge>
          <span>{format.auto
            ? <>Every employee gets an ID automatically: <code>{format.template}</code>, {patternWords(format.template)}. Someone joining {format.uses_department && format.next_department ? `${format.next_department.name} ` : ''}in {monthWords(format.next_for)} gets <strong>{format.next}</strong>.</>
            : <>New people get an ID only when one is typed.</>}</span>
          {can('settings.manage') && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setFormatting(true)}>Change format…</button>}
          {can('settings.manage') && format.not_in_pattern > 0 && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRenumbering(true)}>Renumber existing IDs… ({format.not_in_pattern})</button>}
        </div>
      )}
      {format?.auto && format.missing - format.waiting > 0 && (
        <div className="callout small row wrap" style={{ gap: 8, alignItems: 'center' }}>
          <span>{format.missing - format.waiting} {format.missing - format.waiting === 1 ? 'person has' : 'people have'} no employee ID yet. TaskFlow gives them one within a few minutes, in joining-date order.</span>
          {can('user.edit') && <button type="button" className="btn btn-sm btn-primary" disabled={giving} onClick={giveNow}>{giving ? 'Giving IDs…' : 'Give them IDs now'}</button>}
        </div>
      )}
      {format?.auto && format.waiting_joining > 0 && (
        <div className="callout is-quiet small">
          {format.waiting_joining} {format.waiting_joining === 1 ? 'person is' : 'people are'} waiting for a joining date before getting an ID{canJoining ? ': add it in the Joining date column, and the ID follows at once' : '; whoever sets the attendance policy adds it'}.
          {canJoining && counts.joining > 0 && missing !== 'joining' && <> <button type="button" className="btn btn-sm btn-ghost" onClick={() => setMissing('joining')}>Show them</button></>}
        </div>
      )}
      {format?.auto && format.waiting_department > 0 && (
        <div className="callout is-quiet small">
          {format.waiting_department} {format.waiting_department === 1 ? 'person is' : 'people are'} waiting for a department before getting an ID: choose it with Edit on the People tab, and the ID follows at once.
        </div>
      )}
      <div className="small muted">
        The joining date is the one attendance, leave and payroll use{canJoining ? '' : '; only someone who sets the attendance policy can change it'}.
        Birthdays show the year only to you and the person; colleagues see the day and month, and only if the person lets everyone celebrate.
      </div>
      <div className="table-wrap">
        <table className="data employee-table">
          <thead><tr><th>Person</th><th>Employee ID</th><th>Joining date</th><th>Birthday</th><th aria-label="Save" /></tr></thead>
          <tbody>
            {shown.map((p) => {
              const f = forms[p.id] || formOf(p);
              const dirty = !same(f, formOf(p));
              const set = (patch) => setForms((all) => ({ ...all, [p.id]: { ...f, ...patch } }));
              return (
                <tr key={p.id} className={dirty ? 'is-dirty' : ''}>
                  <td>
                    <Who id={p.id} name={p.full_name} size={22} />
                    <div className="small muted">{[roleLabel(p.role), p.department_name, p.job_title].filter(Boolean).join(' · ')}{!p.is_active ? ' · switched off' : ''}</div>
                  </td>
                  <td>
                    {p.can_edit
                      ? <input className="input" aria-label={`Employee ID for ${p.full_name}`} maxLength={40} value={f.employee_code} onChange={(e) => set({ employee_code: e.target.value })} style={{ width: 130 }} />
                      : <span>{p.employee_code || '—'}</span>}
                  </td>
                  <td>
                    {canJoining
                      ? <input className="input" type="date" aria-label={`Joining date for ${p.full_name}`} value={f.joining_date} onChange={(e) => set({ joining_date: e.target.value })} style={{ width: 160 }} />
                      : <span className="tnum">{p.joining_date ? String(p.joining_date).slice(0, 10) : '—'}</span>}
                  </td>
                  <td>
                    {p.can_edit
                      ? <BirthdayFields value={f.birthday} onChange={(b) => set({ birthday: b })} idPrefix={`bd-${p.id}`} />
                      : <span>{birthdayWords({ month: p.birth_month, day: p.birth_day, year: p.birth_year }, { withYear: true }) || '—'}</span>}
                    {p.birth_month && <div><Badge tone={p.birthday_visibility === 'EVERYONE' ? 'good' : 'neutral'}>{VIS[p.birthday_visibility]}</Badge></div>}
                  </td>
                  <td>
                    {(p.can_edit || canJoining) && (
                      <button type="button" className="btn btn-sm btn-primary" disabled={!dirty || saving === p.id} onClick={() => save(p)}>
                        {saving === p.id ? 'Saving…' : 'Save'}<span className="sr-only"> {p.full_name}</span>
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {filling && <FillIds onClose={() => setFilling(false)} onDone={() => { setFilling(false); load(); }} />}
      {formatting && format && <IdFormatDialog format={format} onClose={() => setFormatting(false)} onDone={() => { setFormatting(false); load(); }} />}
      {renumbering && format && <RenumberDialog format={format} onClose={() => setRenumbering(false)} onDone={() => { setRenumbering(false); load(); }} />}
    </div>
  );
}
