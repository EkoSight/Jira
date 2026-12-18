/**
 * "Sent (recorded)" (docs/LIBRARY_PLAN.md, "Did you send it? Record it"):
 * a person's own record that they sent a document, by email, WhatsApp and so
 * on. "Recorded as sent by you. TaskFlow did not send anything." TaskFlow
 * sends nothing and checks nothing.
 *
 * Who reads what, for anyone who can see the document (the route checks
 * that first):
 *   - the channel, who recorded it, when, and which version: everyone who can
 *     see the document;
 *   - the recipient and the note (which often names the recipient): only the
 *     person who recorded it, the document's owner (while they can see it)
 *     and the space's managers (super admins manage every space).
 * For anyone else both read null, and nothing says whether there was one.
 * A withdrawn version is named only to the space's managers. The history
 * entry for a claim keeps the channel only, never the recipient or the note.
 */
import { pool } from '../../db/pool.js';
import { canManageSpace } from './access.js';

const runner = (c) => c || pool;

export const CLAIM_CHANNELS = Object.freeze(['EMAIL', 'WHATSAPP', 'LINKEDIN', 'IN_PERSON', 'CALL', 'OTHER']);
export const CHANNEL_WORDS = Object.freeze({
  EMAIL: 'Email', WHATSAPP: 'WhatsApp', LINKEDIN: 'LinkedIn', IN_PERSON: 'In person', CALL: 'A call', OTHER: 'Another way',
});
export const CLAIM_WORDS = 'Recorded as sent by you. TaskFlow did not send anything.';

/** Whether the viewer may read a claim's recipient and note. */
export const seesRecipient = (scope, viewer, item, claim) => canManageSpace(scope, item.space_id)
  || claim.shared_by === viewer.id
  || (item.owner_user_id !== null && item.owner_user_id === viewer.id);

function claimRow(r, { scope, viewer, item }) {
  const manages = canManageSpace(scope, item.space_id);
  const shown = seesRecipient(scope, viewer, item, r);
  const version = r.version_id && (!r.version_withdrawn || manages)
    ? { id: r.version_id, no: r.version_no, label: r.version_label }
    : null;
  return {
    id: r.id,
    channel: r.channel,
    channel_label: CHANNEL_WORDS[r.channel] || r.channel,
    shared_by: r.shared_by ? { id: r.shared_by, full_name: r.shared_by_name } : null,
    shared_at: r.shared_at,
    version,
    recipient: shown ? r.recipient : null,
    note: shown ? r.note : null,
    details_shown: shown,
    mine: r.shared_by === viewer.id,
  };
}

/**
 * The claims of one document the viewer can see (`item` is its row from
 * visibleItem), newest first. → { claims[], next_cursor }
 */
export async function itemClaims(scope, viewer, item, { cursor = null, limit = 50, client } = {}) {
  const take = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const params = [item.id];
  if (cursor) params.push(cursor);
  params.push(take + 1);
  const { rows } = await runner(client).query(
    `SELECT c.*, u.full_name AS shared_by_name, v.version_no, v.label AS version_label, v.withdrawn_at IS NOT NULL AS version_withdrawn
       FROM library_share_claims c
       LEFT JOIN users u ON u.id = c.shared_by
       LEFT JOIN library_versions v ON v.id = c.version_id
      WHERE c.item_id = $1 ${cursor ? 'AND c.id < $2' : ''}
      ORDER BY c.id DESC LIMIT $${params.length}`,
    params,
  );
  const more = rows.length > take;
  const page = rows.slice(0, take);
  return { claims: page.map((r) => claimRow(r, { scope, viewer, item })), next_cursor: more ? page[page.length - 1].id : null };
}

/** One claim as the viewer may see it (after it was recorded). */
export async function oneClaim(scope, viewer, item, claimId, client) {
  const { rows } = await runner(client).query(
    `SELECT c.*, u.full_name AS shared_by_name, v.version_no, v.label AS version_label, v.withdrawn_at IS NOT NULL AS version_withdrawn
       FROM library_share_claims c
       LEFT JOIN users u ON u.id = c.shared_by
       LEFT JOIN library_versions v ON v.id = c.version_id
      WHERE c.id = $1 AND c.item_id = $2`,
    [claimId, item.id],
  );
  return rows[0] ? claimRow(rows[0], { scope, viewer, item }) : null;
}
