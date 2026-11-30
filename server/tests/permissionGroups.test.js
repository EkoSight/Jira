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
