import test from 'node:test';
import assert from 'node:assert/strict';
import { accessChanged, accessKey } from '../src/lib/access.js';

test('a new role or permission counts as a change of access; the order of permissions does not', () => {
  const member = { id: 7, role: 'member', permissions: ['task.create', 'user.view'], department_id: 2, is_active: true, full_name: 'Sample Person' };
  assert.equal(accessChanged(member, { ...member, permissions: ['user.view', 'task.create'] }), false);
  assert.equal(accessChanged(member, { ...member, full_name: 'Sample Person Renamed' }), false, 'a name is not access');
  assert.equal(accessChanged(member, { ...member, role: 'manager' }), true);
  assert.equal(accessChanged(member, { ...member, permissions: [...member.permissions, 'task.assign'] }), true);
  assert.equal(accessChanged(member, { ...member, department_id: 3 }), true);
  assert.equal(accessKey(null), accessKey(undefined));
});
