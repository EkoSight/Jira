import test from 'node:test';
import assert from 'node:assert/strict';
import { isGranted, matching, overridesOf, permissionGroups, setPermissions } from '../src/lib/permissionGroups.js';

const catalogue = {
  permissions: { 'task.create': 'Create task cards', 'task.assign': 'Assign / reassign task cards', 'user.view': 'View team members', 'crm.export': 'Export CRM lists', 'payroll.approve': 'Approve and lock payroll months' },
  groups: [
    { key: 'tasks', label: 'Tasks and projects', hint: '', permissions: ['task.create', 'task.assign'] },
    { key: 'people', label: 'Team and access (HR)', hint: '', permissions: ['user.view'] },
  ],
};
const manager = ['task.create', 'task.assign', 'user.view'];

test('the groups come from the server, and anything not in a group still shows', () => {
  const groups = permissionGroups(catalogue);
  assert.deepEqual(groups.map((g) => g.key), ['tasks', 'people', 'other']);
  assert.deepEqual(groups[2].permissions, ['crm.export', 'payroll.approve']);
  assert.deepEqual(permissionGroups({ permissions: catalogue.permissions }).map((g) => g.label), ['All permissions']);
});

test('what was taken away from a role stays visible after a promotion, and "use the defaults" clears it', () => {
  const promoted = { roleDefaults: manager, extra: [], revoked: ['task.assign'] };
  assert.equal(isGranted('task.assign', promoted), false);
  assert.deepEqual(overridesOf(promoted), { added: [], removed: ['task.assign'] });
  // an entry that no longer means anything under the new role is not shown as a change
  assert.deepEqual(overridesOf({ roleDefaults: manager, extra: ['task.create'], revoked: ['crm.export'] }), { added: [], removed: [] });
});

test('switching a whole area on or off keeps only what differs from the role, and never adds what may not be given', () => {
  const start = { roleDefaults: manager, extra: [], revoked: ['task.assign'] };
  assert.deepEqual(setPermissions(start, ['task.create', 'task.assign'], true), { extra: [], revoked: [] });
  const off = setPermissions(start, ['task.create', 'task.assign'], false);
  assert.deepEqual({ extra: off.extra, revoked: [...off.revoked].sort() }, { extra: [], revoked: ['task.assign', 'task.create'] });
  const grantable = new Set(['crm.export']);
  assert.deepEqual(setPermissions({ roleDefaults: manager, extra: [], revoked: [] }, ['crm.export', 'payroll.approve'], true, { grantable }), { extra: ['crm.export'], revoked: [] });
});

test('finding a permission by its words, its key or its area', () => {
  const [tasks, people] = permissionGroups(catalogue);
  assert.deepEqual(matching(tasks, catalogue.permissions, 'assign'), ['task.assign']);
  assert.deepEqual(matching(people, catalogue.permissions, 'team'), ['user.view']);
  assert.deepEqual(matching(tasks, catalogue.permissions, 'projects'), ['task.create', 'task.assign']);
  assert.deepEqual(matching(tasks, catalogue.permissions, ''), ['task.create', 'task.assign']);
  // words in a permission win over the area's name
  assert.deepEqual(matching(tasks, catalogue.permissions, 'task'), ['task.create', 'task.assign']);
  assert.deepEqual(matching({ ...tasks, label: 'Tasks and assignments' }, catalogue.permissions, 'assign'), ['task.assign']);
});
