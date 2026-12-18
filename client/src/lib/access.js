/**
 * What decides what a person may do in TaskFlow: their role, permissions and
 * department. When this changes while the app is open, the app takes the new
 * copy and reloads the shared lists (the team list among them).
 */
export const accessKey = (u) => JSON.stringify([
  u?.role ?? null, [...(u?.permissions || [])].sort(), u?.department_id ?? null, u?.is_active ?? null,
]);

/** Whether access changed between two copies of the signed-in person. */
export const accessChanged = (before, after) => accessKey(before) !== accessKey(after);

/**
 * Whether a failed sign-in check means the server refused the saved sign-in:
 * 401 (expired, signed out elsewhere, account gone), or 403 for a switched-off
 * account. A 403 asking for today's check-in is not a refusal. Anything else
 * (no network, the server restarting, a proxy's error page, "You are offline"
 * from the offline copy) keeps the sign-in.
 */
export const signInRefused = (err) => err?.status === 401
  || (err?.status === 403 && err?.details?.code !== 'ATTENDANCE_REQUIRED');
