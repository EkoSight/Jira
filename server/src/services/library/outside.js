/**
 * What may leave TaskFlow about a library document (docs/LIBRARY_PLAN.md,
 * "Limited places"; plan question 21). Chat messages and emails are read
 * outside TaskFlow's own access rule, so a document in a limited place is
 * never named there: they say which space it is in, and the bell, which
 * checks access again when it is read, shows the title.
 *
 * Read when a reminder is sent, never stored.
 */
import { pool } from '../../db/pool.js';
import { placeIsLimited } from './access.js';

const runner = (c) => c || pool;

/**
 * { title, kind, limited, space_name, owner_user_id, … } for one document,
 * or null when it does not exist. `limited` is the one limited-place test,
 * worked out from the database for whoever asks (a reminder, a notice).
 */
export async function documentOutside(c, itemId) {
  const { rows: [item] } = await runner(c).query(
    `SELECT i.id, i.title, i.kind, i.status, i.space_id, i.folder_id, i.owner_user_id, i.archived_at, s.name AS space_name
       FROM library_items i JOIN library_spaces s ON s.id = i.space_id WHERE i.id = $1`,
    [itemId],
  );
  if (!item) return null;
  return { ...item, limited: await placeIsLimited(item.space_id, item.folder_id, c) };
}
