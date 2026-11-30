/**
 * Team → Edit → Permissions, grouped by area of work so one feature can be
 * given to one person without reading every permission. Shows what differs
 * from the role (added, taken away), with "Use the role's defaults", and warns
 * when those changes would carry over to a new role.
 */
import { useMemo, useState } from 'react';
import { Badge } from './ui.jsx';
import { isGranted, matching, overridesOf, permissionGroups, setPermissions } from '../lib/permissionGroups.js';

export default function PermissionPicker({ catalogue, role, roleLabel, previousRole = null, extra, revoked, grantable, onChange }) {
  const descriptions = catalogue.permissions || {};
  const groups = useMemo(() => permissionGroups(catalogue), [catalogue]);
  const roleDefaults = catalogue.rolePermissions?.[role] || [];
  const state = { roleDefaults, extra, revoked };
  const { added, removed } = overridesOf(state);
  const changedIn = (g) => g.permissions.some((p) => added.includes(p) || removed.includes(p));
  // open at first: tasks, and any area with a change from the role
  const [open, setOpen] = useState(() => new Set(['tasks', ...groups.filter(changedIn).map((g) => g.key)]));
  const [search, setSearch] = useState('');
  const toggleOpen = (key) => setOpen((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const apply = (keys, on) => onChange(setPermissions(state, keys, on, { grantable }));
  const words = (list) => list.map((p) => descriptions[p] || p).join('; ');
  const roleName = roleLabel(role);

  return (
    <div className="card card-pad stack-sm perm-picker">
      <div className="row-between wrap" style={{ gap: 8 }}>
        <h3>Permissions</h3>
        <span className="small muted">Highlighted ones come with the {roleName.toLowerCase()} role</span>
      </div>

      {(added.length > 0 || removed.length > 0) ? (
        <div className={`callout small ${removed.length ? 'is-warning' : 'is-quiet'} perm-summary`} role="status">
          <div className="stack-xs">
            <strong>Different from the {roleName.toLowerCase()} role</strong>
            {removed.length > 0 && <span><span className="perm-tag is-removed">Taken away</span> {words(removed)}</span>}
            {added.length > 0 && <span><span className="perm-tag is-added">Added</span> {words(added)}</span>}
            {previousRole && previousRole !== role && (
              <span>These changes were made under the {roleLabel(previousRole).toLowerCase()} role and carry over to the {roleName.toLowerCase()} role unless you reset them.</span>
            )}
          </div>
          <button type="button" className="btn btn-sm" onClick={() => onChange({ extra: [], revoked: [] })}>Use the {roleName.toLowerCase()} role&apos;s defaults</button>
        </div>
      ) : (
        <div className="small muted">Exactly the {roleName.toLowerCase()} role&apos;s permissions: nothing added or taken away.</div>
      )}

      <input className="input" type="search" placeholder="Find a permission, e.g. assign, leave, export" aria-label="Find a permission"
        value={search} onChange={(e) => setSearch(e.target.value)} />

      <div className="perm-groups">
        {groups.map((g) => {
          const shown = matching(g, descriptions, search);
          if (!shown.length) return null;
          const on = g.permissions.filter((p) => isGranted(p, state)).length;
          const canTurnOn = g.permissions.some((p) => !isGranted(p, state) && (roleDefaults.includes(p) || grantable.has(p)));
          const isOpen = open.has(g.key) || Boolean(search.trim());
          const bodyId = `perm-group-${g.key}`;
          return (
            <section key={g.key} className={`perm-group${changedIn(g) ? ' is-changed' : ''}`}>
              <div className="perm-group-head">
                <button type="button" className="perm-group-toggle" aria-expanded={isOpen} aria-controls={bodyId} onClick={() => toggleOpen(g.key)}>
                  <span className="perm-chevron" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
                  <span className="stack-xs" style={{ textAlign: 'left' }}>
                    <strong>{g.label}</strong>
                    {g.hint && <span className="small muted">{g.hint}</span>}
                  </span>
                </button>
                <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
                  <Badge tone={on === g.permissions.length ? 'good' : on ? 'brand' : 'neutral'}>{on} of {g.permissions.length} on</Badge>
                  {changedIn(g) && <Badge tone={g.permissions.some((p) => removed.includes(p)) ? 'warning' : 'brand'}>changed</Badge>}
                  <button type="button" className="btn btn-sm btn-ghost" disabled={!canTurnOn} onClick={() => apply(g.permissions, true)}>All on<span className="sr-only"> in {g.label}</span></button>
                  <button type="button" className="btn btn-sm btn-ghost" disabled={on === 0} onClick={() => apply(g.permissions, false)}>All off<span className="sr-only"> in {g.label}</span></button>
                </div>
              </div>
              {isOpen && (
                <div className="perm-grid" id={bodyId}>
                  {shown.map((key) => {
                    const inherited = roleDefaults.includes(key);
                    const granted = isGranted(key, state);
                    const tag = added.includes(key) ? 'Added' : removed.includes(key) ? 'Taken away' : null;
                    return (
                      <label key={key} className={`perm-item ${inherited ? 'inherited' : ''}`}>
                        <input type="checkbox" checked={granted} disabled={!inherited && !granted && !grantable.has(key)}
                          onChange={(e) => apply([key], e.target.checked)} />
                        <span>
                          <strong>{descriptions[key]}</strong>
                          {tag && <> <span className={`perm-tag ${tag === 'Added' ? 'is-added' : 'is-removed'}`}>{tag}</span></>}
                          <br />
                          <span className="small muted">{key}{!inherited && !granted && !grantable.has(key) ? ' · only a super admin can give this' : ''}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
