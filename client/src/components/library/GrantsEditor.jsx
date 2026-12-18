import { useMemo, useState } from 'react';
import { peopleMatch } from '../../lib/teamWork.js';
import { NAMED_ONLY_WORDS, ROLE_WORDS, departmentNote, roleChoices } from '../../lib/libraryManage.js';
import { Avatar, Icon } from '../ui.jsx';

/**
 * Who can see a space, as a list to edit (plan, "Space settings"): named
 * people, each Can view, Can add or Manages; departments, each Can view or
 * Can add (never Manages), and none at all in a space that expects
 * Restricted. Nothing is saved here: the page previews the change first.
 *
 * grants: { people: [{ user_id, role, full_name }], departments: [{ department_id, role, name, people }] }
 */
export default function GrantsEditor({ audience, grants, onChange, users = [], departments = [], restricted = false, me, isSuper = false, disabled = false }) {
  const [search, setSearch] = useState('');
  const [dept, setDept] = useState('');
  const everyone = audience === 'EVERYONE';
  const named = new Set(grants.people.map((p) => Number(p.user_id)));
  // super admins already see every space, so they are not listed to add
  const pickable = useMemo(() => (users || []).filter((u) => u.role !== 'super_admin'), [users]);
  const found = search.trim() ? peopleMatch(pickable, search, { excludeIds: [...named], limit: 6 }) : [];
  const deptChoices = (departments || []).filter((d) => d.is_active !== false && !grants.departments.some((g) => Number(g.department_id) === Number(d.id)));

  const setPeople = (people) => onChange({ ...grants, people });
  const setDepartments = (list) => onChange({ ...grants, departments: list });
  const addPerson = (u) => {
    setPeople([...grants.people, { user_id: Number(u.id), role: everyone ? 'ADD' : 'VIEW', full_name: u.full_name, uses_library: true }]);
    setSearch('');
  };
  const addDept = () => {
    const d = departments.find((x) => String(x.id) === dept);
    if (!d) return;
    setDepartments([...grants.departments, { department_id: Number(d.id), role: 'VIEW', name: d.name, people: [] }]);
    setDept('');
  };
  const personRoles = roleChoices({ kind: 'person' }).filter((r) => !everyone || r !== 'VIEW');
  const deptRoles = roleChoices({ kind: 'department' }).filter((r) => !everyone || r !== 'VIEW');

  return (
    <div className="lib-grants stack">
      <div>
        <h3 className="lib-grants-head">People</h3>
        {everyone && <p className="small muted">Everyone can already see it. Name people here to let them add or manage.</p>}
        {!grants.people.length && <p className="small muted">Nobody named yet.</p>}
        <ul className="lib-people lib-grant-list">
          {grants.people.map((p) => {
            const mine = Number(p.user_id) === Number(me);
            const roles = everyone && p.role === 'VIEW' ? ['VIEW', ...personRoles] : personRoles;
            return (
              <li key={p.user_id} className="lib-person">
                <Avatar name={p.full_name} size={24} userId={p.user_id} />
                {/* the name wraps and what is said about it sits under it, never cut */}
                <span className="grow lib-grant-name">
                  {p.full_name}{mine ? ' (you)' : ''}
                  {p.uses_library === false && <span className="small muted">switched off</span>}
                </span>
                <label className="lib-sr-only" htmlFor={`lib-grant-${p.user_id}`}>Part for {p.full_name}</label>
                <select
                  id={`lib-grant-${p.user_id}`}
                  className="input lib-role-select"
                  value={p.role}
                  disabled={disabled || (mine && !isSuper)}
                  onChange={(e) => setPeople(grants.people.map((x) => (x.user_id === p.user_id ? { ...x, role: e.target.value } : x)))}
                >
                  {roles.map((r) => <option key={r} value={r}>{ROLE_WORDS[r]}</option>)}
                </select>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  onClick={() => setPeople(grants.people.filter((x) => x.user_id !== p.user_id))}
                  disabled={disabled || (mine && !isSuper)}
                  aria-label={`Take ${p.full_name} off the list`}
                  title={mine && !isSuper ? 'Ask another manager or a super admin to change your own part' : undefined}
                >
                  <Icon name="close" size={14} />
                </button>
              </li>
            );
          })}
        </ul>
        <div className="field lib-person-search">
          <label htmlFor="lib-grant-search">Add a person</label>
          <input
            id="lib-grant-search"
            className="input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, department or job title"
            autoComplete="off"
            disabled={disabled}
          />
          {found.length > 0 && (
            <ul className="lib-person-results" aria-label="People found">
              {found.map((u) => (
                <li key={u.id}>
                  <button type="button" className="lib-person-pick" onClick={() => addPerson(u)}>
                    <Avatar name={u.full_name} size={22} userId={u.id} />
                    <span className="grow truncate">{u.full_name}</span>
                    <span className="small muted truncate">{[u.department_name, u.job_title].filter(Boolean).join(' · ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {search.trim() && !found.length && <div className="field-hint">Nobody else matches “{search.trim()}”.</div>}
        </div>
      </div>

      <div>
        <h3 className="lib-grants-head">Departments</h3>
        {restricted ? (
          <p className="small muted">{NAMED_ONLY_WORDS} Name the people instead.</p>
        ) : (
          <>
            {!grants.departments.length && <p className="small muted">No departments.</p>}
            <ul className="lib-people lib-grant-list">
              {grants.departments.map((d) => (
                <li key={d.department_id} className="lib-person">
                  <span className="lib-dept-mark" aria-hidden="true"><Icon name="team" size={14} /></span>
                  <span className="grow lib-grant-name">
                    {d.name}
                    {d.people?.length ? <span className="small muted">{d.people.length} {d.people.length === 1 ? 'person' : 'people'}</span> : null}
                    {d.switched_off && <span className="small muted">switched off</span>}
                  </span>
                  <label className="lib-sr-only" htmlFor={`lib-dgrant-${d.department_id}`}>Part for the {d.name} department</label>
                  <select
                    id={`lib-dgrant-${d.department_id}`}
                    className="input lib-role-select"
                    value={d.role}
                    disabled={disabled}
                    onChange={(e) => setDepartments(grants.departments.map((x) => (x.department_id === d.department_id ? { ...x, role: e.target.value } : x)))}
                  >
                    {(everyone && d.role === 'VIEW' ? ['VIEW', ...deptRoles] : deptRoles).map((r) => <option key={r} value={r}>{ROLE_WORDS[r]}</option>)}
                  </select>
                  <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={() => setDepartments(grants.departments.filter((x) => x.department_id !== d.department_id))} disabled={disabled} aria-label={`Take the ${d.name} department off the list`}>
                    <Icon name="close" size={14} />
                  </button>
                </li>
              ))}
            </ul>
            {deptChoices.length > 0 && (
              <div className="row lib-dept-add">
                <label className="lib-sr-only" htmlFor="lib-grant-dept">Add a department</label>
                <select id="lib-grant-dept" className="input" value={dept} onChange={(e) => setDept(e.target.value)} disabled={disabled}>
                  <option value="">Add a department…</option>
                  {deptChoices.map((d) => <option key={d.id} value={String(d.id)}>{d.name}</option>)}
                </select>
                <button type="button" className="btn btn-sm" onClick={addDept} disabled={disabled || !dept}>Add</button>
              </div>
            )}
            {grants.departments.length > 0 && (
              <p className="small muted">{departmentNote({ departments: grants.departments.map((d) => d.name) })}</p>
            )}
            <p className="small muted">A department can view or add, never manage. Name the people who manage it.</p>
          </>
        )}
      </div>
    </div>
  );
}
