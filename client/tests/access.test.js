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

test('only the server refusing the saved sign-in signs out; no network or a server error keeps it', async () => {
  const { signInRefused } = await import('../src/lib/access.js');
  assert.equal(signInRefused({ status: 401 }), true, 'expired or signed out elsewhere');
  assert.equal(signInRefused({ status: 403 }), true, 'a switched-off account');
  assert.equal(signInRefused({ status: 403, details: { code: 'ATTENDANCE_REQUIRED' } }), false, 'asking for a check-in is not a refusal');
  for (const status of [0, 429, 500, 502, 503, 504]) assert.equal(signInRefused({ status }), false, `status ${status} keeps the sign-in`);
  assert.equal(signInRefused(new SyntaxError('Unexpected token <')), false, 'a proxy error page keeps the sign-in');
  assert.equal(signInRefused(undefined), false);
});

test('a gateway or proxy page is no answer from TaskFlow: status 0, so the sign-in and offline queues are kept', async () => {
  const { signInRefused } = await import('../src/lib/access.js');
  const { readAnswer, ApiError } = await import('../src/api/client.js');
  assert.deepEqual(readAnswer('', { status: 204 }), {});
  assert.deepEqual(readAnswer('{"error":"Session expired"}', { status: 401 }), { error: 'Session expired' });
  for (const status of [401, 403, 413, 502, 504, 200]) {
    let caught = null;
    try { readAnswer('<html><body>Bad Gateway</body></html>', { status }); } catch (err) { caught = err; }
    assert.ok(caught instanceof ApiError, `an HTML ${status} page throws an ApiError`);
    assert.equal(caught.status, 0, 'counts like a lost connection');
    assert.equal(caught.details.code, 'UNREADABLE_ANSWER');
    assert.equal(caught.details.http_status, status);
    assert.equal(signInRefused(caught), false, `an HTML ${status} page never signs anyone out`);
  }
  // what the notebook's offline queue and the phone-call queue test for
  let gateway = null;
  try { readAnswer('<html>502</html>', { status: 502 }); } catch (err) { gateway = err; }
  assert.ok(gateway.status === 0 || gateway.status === undefined, 'useNotebookDay keeps its queue');
  assert.ok(!gateway.status, 'PhoneCall keeps its queued call');
  assert.match(gateway.message, /not answering/);
});

test('an empty gateway answer is no answer too, and only a lost connection reads as offline', async () => {
  const { readAnswer, lostConnection, ApiError } = await import('../src/api/client.js');
  for (const status of [502, 503, 504]) {
    let caught = null;
    try { readAnswer('', { status }); } catch (err) { caught = err; }
    assert.equal(caught?.status, 0, `an empty ${status} counts like a lost connection`);
    assert.equal(lostConnection(caught), false, 'but the words say the server is not answering, not offline');
  }
  assert.deepEqual(readAnswer('', { status: 500 }), {}, 'an empty 500 is still TaskFlow failing');
  assert.equal(lostConnection(new ApiError('Cannot reach the server — check your connection', 0)), true);
  assert.equal(lostConnection(new ApiError('Not found', 404)), false);
  assert.equal(lostConnection(undefined), false);
});
