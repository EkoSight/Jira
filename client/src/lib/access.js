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
