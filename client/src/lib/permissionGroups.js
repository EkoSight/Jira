/**
 * The Team page's permission picker, as plain functions: the groups to show,
 * what differs from the role's defaults, and the overrides after a change.
 *
 * A person's access is their role's defaults, plus permissions added to them,
 * minus permissions taken away (extra_permissions / revoked_permissions). The
 * lists are kept when the role changes, so what was taken away from someone
 * before stays taken away: the picker says so.
 */

/** The groups from the server, or one group of everything from an older server. */
export function permissionGroups(catalogue) {
  const all = Object.keys(catalogue?.permissions || {});
  const groups = (catalogue?.groups || []).map((g) => ({ ...g, permissions: g.permissions.filter((p) => all.includes(p)) }));
  const placed = new Set(groups.flatMap((g) => g.permissions));
  const rest = all.filter((p) => !placed.has(p));
  if (rest.length) groups.push({ key: 'other', label: groups.length ? 'Other' : 'All permissions', hint: '', permissions: rest });
  return groups.filter((g) => g.permissions.length);
}

/** Whether a permission is on, given the role's defaults and the person's overrides. */
export function isGranted(key, { roleDefaults, extra, revoked }) {
  return roleDefaults.includes(key) ? !revoked.includes(key) : extra.includes(key);
}

/** What differs from the role: permissions added to it, and permissions taken away from it. */
export function overridesOf({ roleDefaults, extra, revoked }) {
  return {
    added: extra.filter((p) => !roleDefaults.includes(p)),
    removed: revoked.filter((p) => roleDefaults.includes(p)),
  };
}

/**
 * The overrides after switching some permissions on or off. Only what differs
 * from the role is kept; a permission the person may not grant is never added.
 */
export function setPermissions({ roleDefaults, extra, revoked }, keys, on, { grantable = null } = {}) {
  const add = new Set(extra);
  const take = new Set(revoked);
  for (const key of keys) {
    const inherited = roleDefaults.includes(key);
    add.delete(key);
    take.delete(key);
    if (on && !inherited && (!grantable || grantable.has(key))) add.add(key);
    if (!on && inherited) take.add(key);
  }
  return { extra: [...add], revoked: [...take] };
}

/**
 * Permissions in a group that match a search, by their words or key. When none
 * does but the area's name matches (say "payroll"), the whole area.
 */
export function matching(group, descriptions, search) {
  const q = String(search || '').trim().toLowerCase();
  if (!q) return group.permissions;
  const hits = group.permissions.filter((p) => p.toLowerCase().includes(q) || String(descriptions[p] || '').toLowerCase().includes(q));
  if (hits.length) return hits;
  return group.label.toLowerCase().includes(q) ? group.permissions : [];
}
