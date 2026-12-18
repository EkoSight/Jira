/**
 * The permissions grouped by area for the Team page: grouping only, so every
 * permission is in exactly one group and no role changes. Also pins down why
 * a promoted person can still lack a permission: what was taken away from them
 * stays taken away when their role changes (the Team page now says so).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSION_GROUPS, PERMISSION_KEYS, ROLE_PERMISSIONS, effectivePermissions } from '../src/lib/permissions.js';

test('every permission is in exactly one group, and the groups name no unknown permission', () => {
  const seen = new Map();
  for (const g of PERMISSION_GROUPS) {
    assert.ok(g.key && g.label && g.hint, `group ${g.key} has a key, a label and a hint`);
    for (const p of g.permissions) {
      assert.ok(PERMISSION_KEYS.includes(p), `${p} (in ${g.key}) is a real permission`);
      assert.ok(!seen.has(p), `${p} is in ${seen.get(p)} and ${g.key}`);
      seen.set(p, g.key);
    }
  }
  assert.deepEqual([...seen.keys()].sort(), [...PERMISSION_KEYS].sort(), 'no permission is left out');
  assert.equal(new Set(PERMISSION_GROUPS.map((g) => g.key)).size, PERMISSION_GROUPS.length, 'group keys are unique');
});

test('managers and members can see the team and give tasks to others; a viewer cannot create tasks', () => {
  for (const role of ['manager', 'member']) {
    for (const p of ['user.view', 'task.create', 'task.assign']) assert.ok(ROLE_PERMISSIONS[role].includes(p), `${role} has ${p}`);
  }
  assert.ok(!ROLE_PERMISSIONS.viewer.includes('task.create'));
});

test('a permission taken away stays taken away when the role changes', () => {
  // promoted from member to manager, with "Assign / reassign" taken away earlier
  const promoted = { role: 'manager', extra_permissions: [], revoked_permissions: ['task.assign'] };
  assert.equal(effectivePermissions(promoted).includes('task.assign'), false);
  assert.equal(effectivePermissions({ ...promoted, revoked_permissions: [] }).includes('task.assign'), true, 'the role\'s defaults bring it back');
});

test('the company library adds two keys: library.view for every role, library.manage for super admins and admins', async () => {
  const { PERMISSIONS, SUPER_ADMIN_ONLY } = await import('../src/lib/permissions.js');
  assert.ok(PERMISSIONS['library.view'] && PERMISSIONS['library.manage']);
  assert.equal(PERMISSIONS['library.share.outside'], undefined, 'outside links wait for phase 2');
  assert.deepEqual(PERMISSION_GROUPS.find((g) => g.key === 'library').permissions, ['library.view', 'library.manage']);
  for (const role of ['super_admin', 'admin', 'manager', 'member', 'viewer']) assert.ok(ROLE_PERMISSIONS[role].includes('library.view'), `${role} has library.view`);
  assert.ok(ROLE_PERMISSIONS.super_admin.includes('library.manage') && ROLE_PERMISSIONS.admin.includes('library.manage'));
  for (const role of ['manager', 'member', 'viewer']) assert.ok(!ROLE_PERMISSIONS[role].includes('library.manage'), `${role} lacks library.manage`);
  assert.ok(!SUPER_ADMIN_ONLY.some((p) => p.startsWith('library.')));
});
