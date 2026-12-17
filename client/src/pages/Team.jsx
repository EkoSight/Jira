import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth, useRefData, useToast } from '../state/AppState.jsx';
import { Avatar, Badge, ConfirmButton, EmptyState, Field, Icon, Modal, Spinner } from '../components/ui.jsx';
import ProfilePhoto, { PhotoAdminActions } from '../components/ProfilePhoto.jsx';
import { LoadMeter } from '../components/charts.jsx';
import { WORKLOAD_STATUS, loadSummary, relativeTime } from '../lib/format.js';
import { AwayBadge, TeamCalendar } from '../components/Availability.jsx';
import { EmailTick, ResetPasswordDialog, SignInPanel, SignInResult, useEmailReadiness } from '../components/AccountEmails.jsx';
import PermissionPicker from '../components/PermissionPicker.jsx';
import EmployeeDetails from '../components/EmployeeDetails.jsx';
import { BirthdayFields } from '../components/Celebrations.jsx';
import { birthdayBody, birthdayWords } from '../lib/birthdays.js';
import { useTeamWorkAccess } from '../lib/useTeamWorkAccess.js';
import { opensPersonPage } from '../lib/teamWork.js';

const ROLE_NOTE = {
  super_admin: 'The founders: every permission, always. Not part of attendance, check-in, reminders or the standup',
  admin: 'Runs the system, except payroll approval, reopening and salary amounts. Cannot make admins',
  manager: 'Runs a team: assigns work, adds people, waives black marks',
  member: 'Works on cards and creates their own',
  viewer: 'Read only',
};

const AVATAR_COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#4a3aa7', '#e34948'];

const RANK = { super_admin: 4, admin: 3, manager: 2, member: 1, viewer: 0 };
/** Whether the viewer may change this person's role, permissions, password or access. */
export const canManageAccount = (viewer, target) => viewer?.role === 'super_admin' || (RANK[viewer?.role] ?? -1) > (RANK[target?.role] ?? -1);
const isAdmin = (u) => u?.role === 'admin' || u?.role === 'super_admin';
const roleLabel = (role) => ({ super_admin: 'Super admin', admin: 'Admin', manager: 'Manager', member: 'Member', viewer: 'Viewer' }[role] || role);

/** What a new person still needs before their automatic employee ID can be shown: "joining date", "department", or null. */
const idNeedsHere = (fmt, form) => {
  const missing = [fmt?.uses_department && !form.department_id && 'department', fmt?.uses_joining && !form.joining_date && 'joining date'].filter(Boolean);
  return missing.length ? missing.join(' and ') : null;
};

function MemberDialog({ member, onClose, onSaved }) {
  const { can, user } = useAuth();
  const { departments } = useRefData();
  const toast = useToast();

  const isNew = !member;
  const [catalogue, setCatalogue] = useState({ permissions: {}, roles: [] });
  const [saving, setSaving] = useState(false);
  // after adding someone: their sign-in details were emailed, or the password to pass on
  const [created, setCreated] = useState(null);
  const readiness = useEmailReadiness(isNew);
  const [emailIt, setEmailIt] = useState(true);
  const [form, setForm] = useState({
    full_name: member?.full_name || '',
    email: member?.email || '',
    role: member?.role || 'member',
    department_id: member?.department_id || '',
    job_title: member?.job_title || '',
    phone: member?.phone || '',
    avatar_color: member?.avatar_color || AVATAR_COLORS[0],
    weekly_capacity_hours: member?.weekly_capacity_hours ?? 40,
    max_concurrent_tasks: member?.max_concurrent_tasks ?? 8,
    extra_permissions: member?.extra_permissions || [],
    revoked_permissions: member?.revoked_permissions || [],
    external_user_id: member?.external_user_id || '',
    // employee details (Employee details on the Team page has them for everyone)
    employee_code: member?.employee_code || '',
    birthday: { month: '', day: '', year: '' },
    joining_date: '',
  });
  const [details, setDetails] = useState(null);
  const [idFormat, setIdFormat] = useState(null);
  // the ID a new person will get depends on the joining month typed here
  useEffect(() => {
    if (!isNew) return undefined;
    const t = setTimeout(() => {
      api.get('/users/employee-codes/format', { joining: form.joining_date || undefined, department_id: form.department_id || undefined }).then((r) => setIdFormat(r.format)).catch(() => {});
    }, 200);
    return () => clearTimeout(t);
  }, [isNew, form.joining_date, form.department_id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!isNew) api.get('/users/employee-codes/format').then((r) => setIdFormat(r.format)).catch(() => {}); }, [isNew]);
  const canJoining = can('attendance.policy');
  useEffect(() => {
    if (isNew || !(can('user.edit') || canJoining || can('payroll.view') || can('attendance.all'))) return;
    api.get('/users/employee-details', { inactive: 1 }).then((r) => {
      const row = r.people.find((p) => p.id === member.id);
      if (!row) return;
      setDetails(row);
      setForm((c) => ({
        ...c,
        employee_code: row.employee_code || '',
        birthday: { month: row.birth_month || '', day: row.birth_day || '', year: row.birth_year || '' },
        joining_date: row.joining_date ? String(row.joining_date).slice(0, 10) : '',
      }));
    }).catch(() => {});
  }, [isNew, member?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    api.permissionCatalogue().then(setCatalogue).catch(() => {});
  }, []);

  const set = (key) => (event) => {
    const value = event?.target ? event.target.value : event;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const save = async () => {
    setSaving(true);
    try {
      const payload = {
        full_name: form.full_name.trim(),
        email: form.email.trim(),
        role: form.role,
        department_id: form.department_id ? Number(form.department_id) : null,
        job_title: form.job_title || null,
        phone: form.phone || null,
        avatar_color: form.avatar_color,
        weekly_capacity_hours: Number(form.weekly_capacity_hours),
        max_concurrent_tasks: Number(form.max_concurrent_tasks),
        external_user_id: form.external_user_id || null,
      };
      if (can('user.permissions') && accessEditable) {
        payload.extra_permissions = form.extra_permissions;
        payload.revoked_permissions = form.revoked_permissions;
      }
      // the role only when it can and did change: an unchanged form never asks for more
      if (!isNew && (!accessEditable || form.role === member.role)) delete payload.role;

      if (Boolean(form.birthday.month) !== Boolean(form.birthday.day)) throw new Error('Choose both the day and the month of the birthday');
      // the employee id, birthday and joining date, saved beside the profile
      const saveDetails = async (id, before) => {
        const body = {};
        const code = form.employee_code.trim() || null;
        if (detailsEditable && code !== (before.employee_code || null)) body.employee_code = code;
        if (detailsEditable && JSON.stringify(birthdayBody(form.birthday)) !== JSON.stringify(birthdayBody(before.birthday))) body.birthday = birthdayBody(form.birthday);
        if (Object.keys(body).length) await api.put(`/users/${id}/employee-details`, body);
        if (canJoining && form.joining_date !== (before.joining_date || '')) await api.put(`/attendance/profiles/${id}`, { joining_date: form.joining_date || null });
      };
      if (isNew) {
        const result = await api.createUser({ ...payload, employee_code: form.employee_code.trim() || null, email_details: Boolean(readiness?.ready && emailIt) });
        try {
          await saveDetails(result.user.id, { employee_code: form.employee_code.trim() || null, birthday: {}, joining_date: '' });
        } catch (err) {
          toast.error(`Added, but the birthday or joining date was not saved: ${err.message}`);
        }
        // the automatic ID follows the joining date, saved just above
        const code = result.user.employee_code || (await api.get(`/users/${result.user.id}`).then((r) => r.user.employee_code).catch(() => null));
        setCreated(result);
        toast.success(`${result.user.full_name} added${code ? ` · employee ID ${code}` : idFormat?.auto && idFormat.uses_joining ? ' · the employee ID follows once the joining date is set' : ''}`);
      } else {
        await api.updateUser(member.id, payload);
        await saveDetails(member.id, {
          employee_code: details ? details.employee_code : member.employee_code,
          birthday: details ? { month: details.birth_month, day: details.birth_day, year: details.birth_year } : {},
          joining_date: details?.joining_date ? String(details.joining_date).slice(0, 10) : '',
        });
        toast.success('Saved');
        onClose();
      }
      onSaved();
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };

  if (created) {
    return (
      <Modal
        title="Member added"
        onClose={onClose}
        footer={<button type="button" className="btn btn-primary" onClick={onClose}>Done</button>}
      >
        <SignInResult result={created} name={created.user.full_name} />
      </Modal>
    );
  }

  // their own account, or someone at or above the viewer: profile only
  const accessEditable = isNew || (member.id !== user?.id && canManageAccount(user, member));
  // the employee id and birthday: for those who edit people below them
  const detailsEditable = isNew ? can('user.edit') : Boolean(details?.can_edit);
  const superAdmin = form.role === 'super_admin';
  const roles = [...new Set([...(catalogue.assignableRoles || []), form.role])].filter(Boolean);
  const grantable = new Set(catalogue.grantable || Object.keys(catalogue.permissions || {}));

  return (
    <Modal
      title={isNew ? 'Add a team member' : `Edit ${member.full_name}`}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !form.full_name || !form.email}>
            {saving ? 'Saving…' : isNew ? 'Add member' : 'Save'}
          </button>
        </>
      }
    >
      <div className="stack">
        {!isNew && member.id === user?.id && <ProfilePhoto />}
        {!isNew && member.id !== user?.id && isAdmin(user) && <PhotoAdminActions member={member} onChanged={onSaved} />}
        <div className="grid-2">
          <Field label="Full name">
            <input className="input" value={form.full_name} onChange={set('full_name')} autoFocus />
          </Field>
          <Field label="Work email" hint={isNew ? 'They sign in with this' : undefined}>
            <input type="email" className="input" value={form.email} onChange={set('email')} />
          </Field>
          {isNew && (
            <div className="grid-span-2">
              <EmailTick readiness={readiness} checked={emailIt} onChange={setEmailIt} label={`Email their sign-in details to ${form.email.trim() || 'them'}`} />
            </div>
          )}
          <Field label="Department">
            <select className="select" value={form.department_id} onChange={set('department_id')}>
              <option value="">No department</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Job title">
            <input className="input" value={form.job_title} onChange={set('job_title')} placeholder="Agronomist" />
          </Field>
          <Field label="Employee ID" hint={isNew
            ? (idFormat?.auto
              ? (idNeedsHere(idFormat, form)
                ? `Given automatically once the ${idNeedsHere(idFormat, form)} ${idNeedsHere(idFormat, form).includes(' and ') ? 'are' : 'is'} chosen. Or type one.`
                : `Leave it empty and they get ${idFormat.next}, or type one`)
              : 'Optional: the company\'s own id, for example EKO2104001')
            : detailsEditable ? `Unique: no two people share one${idFormat?.auto ? '. Everyone has one while IDs are given automatically' : ''}` : 'Set by someone above them on the Team page'}>
            <input className="input" maxLength={40} value={form.employee_code} onChange={set('employee_code')} disabled={!detailsEditable}
              placeholder={isNew && idFormat?.auto ? (idNeedsHere(idFormat, form) ? `Automatic, once the ${idNeedsHere(idFormat, form)} ${idNeedsHere(idFormat, form).includes(' and ') ? 'are' : 'is'} set` : `Automatic: ${idFormat.next}`) : undefined} />
          </Field>
          {(canJoining || details?.joining_date) && (
            <Field label="Joining date" hint={canJoining ? 'Attendance, leave and payroll use it' : undefined}>
              <input className="input" type="date" value={form.joining_date} onChange={set('joining_date')} disabled={!canJoining} />
            </Field>
          )}
          {(detailsEditable || details?.birth_month) && (
            <div className="grid-span-2">
              <Field label="Birthday" hint="For greetings on the day. The year is optional and never shown to colleagues; the person chooses how it is celebrated in My account.">
                {detailsEditable
                  ? <BirthdayFields value={form.birthday} onChange={(b) => setForm((c) => ({ ...c, birthday: b }))} idPrefix="member-bd" />
                  : <span>{birthdayWords({ month: details?.birth_month, day: details?.birth_day }) || '—'}</span>}
              </Field>
            </div>
          )}
          <Field
            label="Role"
            hint={!accessEditable && !isNew
              ? (member.id === user?.id ? 'You cannot change your own role; ask another administrator' : 'Only someone above this role can change it')
              : ROLE_NOTE[form.role]}
          >
            <select className="select" value={form.role} onChange={set('role')} disabled={!can('user.permissions') || !accessEditable}>
              {roles.map((role) => (
                <option key={role} value={role}>{catalogue.roleLabels?.[role] || roleLabel(role)}</option>
              ))}
            </select>
          </Field>
          <Field label="Phone">
            <input className="input" value={form.phone} onChange={set('phone')} />
          </Field>
          <Field label="Weekly capacity (hours)" hint="Drives the bandwidth meter">
            <input
              type="number"
              min="0"
              max="168"
              className="input"
              value={form.weekly_capacity_hours}
              onChange={set('weekly_capacity_hours')}
            />
          </Field>
          <Field label="Comfortable concurrent tasks" hint="Used when estimates are missing">
            <input
              type="number"
              min="1"
              max="100"
              className="input"
              value={form.max_concurrent_tasks}
              onChange={set('max_concurrent_tasks')}
            />
          </Field>
        </div>

        {!isNew && (
          <SignInPanel member={member} canManage={can('user.edit') && (member.id === user?.id || canManageAccount(user, member))} />
        )}

        <Field label="Avatar colour">
          <div className="row wrap" style={{ gap: 6 }}>
            {AVATAR_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => setForm((c) => ({ ...c, avatar_color: color }))}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  background: color,
                  border: form.avatar_color === color ? '3px solid var(--ink)' : '1px solid var(--border)',
                  cursor: 'pointer',
                }}
                aria-label={`Use ${color}`}
              />
            ))}
          </div>
        </Field>

        <Field
          label="Existing application user id"
          hint="Optional — links this member to their account in the main EkoSight app when the two are integrated"
        >
          <input className="input" value={form.external_user_id} onChange={set('external_user_id')} />
        </Field>

        {can('user.permissions') && accessEditable && superAdmin && (
          <div className="callout is-quiet small">
            <Icon name="alert" />
            <span>A super admin always has every permission; none can be taken away. They are not asked to check in or out.</span>
          </div>
        )}
        {can('user.permissions') && accessEditable && !superAdmin && catalogue.permissions && (
          <PermissionPicker
            catalogue={catalogue}
            role={form.role}
            roleLabel={(r) => catalogue.roleLabels?.[r] || roleLabel(r)}
            previousRole={isNew ? null : member.role}
            extra={form.extra_permissions}
            revoked={form.revoked_permissions}
            grantable={grantable}
            onChange={({ extra, revoked }) => setForm((current) => ({ ...current, extra_permissions: extra, revoked_permissions: revoked }))}
          />
        )}
      </div>
    </Modal>
  );
}

export default function Team() {
  const { can, user } = useAuth();
  const { refresh } = useRefData();
  const toast = useToast();
  const navigate = useNavigate();
  // with Team tasks, a person's cards open on their work page when it opens for you; otherwise on the Board, as before
  const teamWork = useTeamWorkAccess();
  const opensWork = (member) => member.is_active && member.id !== user.id && opensPersonPage(teamWork.access, member.id);

  const [members, setMembers] = useState([]);
  const [workload, setWorkload] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(undefined);
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [params, setParams] = useSearchParams();
  const detailsAllowed = can('user.edit') || can('attendance.policy') || can('attendance.all') || can('payroll.view');
  const view = detailsAllowed && params.get('view') === 'details' ? 'details' : 'people';
  const setView = (v) => setParams(v === 'details' ? { view: 'details' } : {}, { replace: true });

  const load = () => {
    setLoading(true);
    Promise.all([
      api.users({ active: showInactive ? 'all' : undefined }),
      // bandwidth, open, overdue and last active are transparent to everyone
      api.workloadReport(),
    ])
      .then(([usersData, workloadData]) => {
        setMembers(usersData.users);
        setWorkload(workloadData.workload || []);
      })
      .catch((err) => toast.error(err))
      .finally(() => setLoading(false));
  };

  useEffect(load, [showInactive]);

  const workloadFor = (id) => workload.find((w) => w.id === id);

  const [resetting, setResetting] = useState(null);

  const deactivate = async (member) => {
    try {
      await api.deactivateUser(member.id);
      toast.success(`${member.full_name} deactivated`);
      load();
      refresh();
    } catch (err) {
      toast.error(err);
    }
  };

  if (loading && members.length === 0) return <Spinner label="Loading the team" />;

  const filtered = members.filter(
    (m) =>
      !search ||
      m.full_name.toLowerCase().includes(search.toLowerCase()) ||
      m.email.toLowerCase().includes(search.toLowerCase()) ||
      String(m.employee_code || '').toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row-between wrap">
        <div>
          <h1>Team</h1>
          <div className="small muted">{members.length} people · capacity, workload and access in one place</div>
        </div>
        {can('user.create') && (
          <button type="button" className="btn btn-primary" onClick={() => setEditing(null)}>
            <Icon name="plus" /> Add member
          </button>
        )}
      </div>

      {detailsAllowed && (
        <div className="tabs" role="tablist" aria-label="Team views">
          <button type="button" role="tab" aria-selected={view === 'people'} className={`tab ${view === 'people' ? 'active' : ''}`} onClick={() => setView('people')}>People</button>
          <button type="button" role="tab" aria-selected={view === 'details'} className={`tab ${view === 'details' ? 'active' : ''}`} onClick={() => setView('details')}>Employee details</button>
        </div>
      )}

      {view === 'details' ? <EmployeeDetails /> : <>
      <TeamCalendar />

      <div className="filters">
        <input className="input" placeholder="Search people…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="row small dim" style={{ gap: 6 }}>
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          Show deactivated
        </label>
      </div>

      {filtered.length === 0 ? (
        <EmptyState title="No one matches that search" />
      ) : (
        <div className="card table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Member</th>
                <th>Role</th>
                <th>Bandwidth</th>
                <th className="num">Open</th>
                <th className="num">Overdue</th>
                <th>Last active</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((member) => {
                const load = workloadFor(member.id);
                const state = load ? WORKLOAD_STATUS[load.status] : null;
                return (
                  <tr key={member.id}>
                    <td>
                      <div className="row">
                        <Avatar userId={member.id} name={member.full_name} color={member.avatar_color} size={30} />
                        <div>
                          <div className="row wrap" style={{ gap: 6, fontWeight: 600 }}>
                            {member.full_name}
                            {!member.is_active && <Badge tone="critical" >Deactivated</Badge>}
                            <AwayBadge entry={member.away_today} compact />
                          </div>
                          <div className="small muted">
                            {member.employee_code ? `${member.employee_code} · ` : ''}{member.job_title || 'No title'} · {member.department_name || 'No department'}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <Badge tone={['admin', 'super_admin'].includes(member.role) ? 'brand' : 'neutral'}>{roleLabel(member.role)}</Badge>
                      {can('user.permissions') && member.role !== 'super_admin' && (member.revoked_permissions?.length > 0 || member.extra_permissions?.length > 0) && (
                        <> <Badge tone={member.revoked_permissions?.length ? 'warning' : 'brand'} title="Their permissions differ from their role's: see Edit → Permissions">
                          {[member.extra_permissions?.length ? `+${member.extra_permissions.length}` : null, member.revoked_permissions?.length ? `−${member.revoked_permissions.length}` : null].filter(Boolean).join(' ')} access
                        </Badge></>
                      )}
                      <div className="small muted tnum">{member.permissions.length} permissions</div>
                    </td>
                    <td style={{ minWidth: 180 }}>
                      {load ? (
                        <>
                          <LoadMeter percent={load.load_percent} status={load.status} />
                          <div className="row" style={{ gap: 6, marginTop: 2 }}>
                            <Badge tone={state.tone}>{state.label}</Badge>
                            <span className="small muted">{loadSummary(load)}</span>
                          </div>
                        </>
                      ) : (
                        <span className="muted small">—</span>
                      )}
                    </td>
                    <td className="num tnum">{load?.open_tasks ?? '—'}</td>
                    <td className="num tnum">
                      {load?.overdue_tasks > 0 ? (
                        <strong style={{ color: 'var(--critical-text)' }}>{load.overdue_tasks}</strong>
                      ) : (
                        load?.overdue_tasks ?? '—'
                      )}
                    </td>
                    <td className="small muted">{member.last_activity_at ? relativeTime(member.last_activity_at) : 'Never'}</td>
                    <td>
                      <div className="row wrap" style={{ gap: 4, justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => navigate(opensWork(member) ? `/my-tasks/team/${member.id}` : `/board?assignee_id=${member.id}`)}
                          title={opensWork(member) ? 'Open their work' : 'See their cards'}
                        >
                          <Icon name="board" size={14} />
                        </button>
                        {(can('report.view') || member.id === user.id) && (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => navigate(`/performance/${member.id}`)}
                            title="Performance review"
                          >
                            <Icon name="dashboard" size={14} />
                          </button>
                        )}
                        {can('user.edit') && (member.role !== 'super_admin' || user.role === 'super_admin' || member.id === user.id) && (
                          <button type="button" className="btn btn-sm" onClick={() => setEditing(member)}>
                            Edit
                          </button>
                        )}
                        {can('user.edit') && (member.id === user.id || canManageAccount(user, member)) && (
                          <button type="button" className="btn btn-sm" onClick={() => setResetting(member)}>
                            Reset password
                          </button>
                        )}
                        {can('user.delete') && member.is_active && member.id !== user.id && canManageAccount(user, member) && (
                          <ConfirmButton
                            label="Deactivate"
                            confirmLabel="Tap again"
                            onConfirm={() => deactivate(member)}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      </>}

      {resetting && <ResetPasswordDialog member={resetting} onClose={() => { setResetting(null); load(); }} />}

      {editing !== undefined && (
        <MemberDialog
          member={editing}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            load();
            refresh();
          }}
        />
      )}
    </div>
  );
}
