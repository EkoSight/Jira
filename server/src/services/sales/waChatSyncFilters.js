/**
 * The lead list's "Synced WhatsApp chats" filters (docs/WHATSAPP_CHAT_SYNC.md).
 * They read the chat summaries only: never company-number messages, and
 * never chat text. Fixed names, so saved views keep working:
 *   wa_chat_user    chats with a salesperson (a user id)
 *   wa_chat_number  on a staff number (a staff number id)
 *   wa_chat_state   any | none | they_last (waiting for us) | we_last
 *   wa_chat_days    a chat in the last N days
 * Used together they apply to the same chat. With no salesperson chosen, the
 * state comes from the lead's most recent synced chat with anyone. An unknown
 * value is ignored. Kept apart from leads.js and the chat store so the lead
 * list does not load either.
 */

export const CHAT_FILTER_KEYS = ['wa_chat_user', 'wa_chat_number', 'wa_chat_state', 'wa_chat_days'];
export const CHAT_STATES = ['any', 'none', 'they_last', 'we_last'];

const positiveInt = (v, max = 2147483647) => {
  const s = String(v ?? '').trim();
  if (!/^\d{1,10}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= max ? n : null;
};

/** The chat filters that hold a value this code understands. */
export function chatFilters(filters = {}) {
  const out = {};
  const user = positiveInt(filters.wa_chat_user);
  if (user) out.user = user;
  const number = positiveInt(filters.wa_chat_number);
  if (number) out.number = number;
  if (CHAT_STATES.includes(String(filters.wa_chat_state || ''))) out.state = String(filters.wa_chat_state);
  const days = positiveInt(filters.wa_chat_days, 3650);
  if (days) out.days = days;
  return out;
}

export const chatSyncOn = (settings = {}) => settings.whatsapp?.chatSync?.enabled === true;

/**
 * The SQL condition on lead alias `l`, or none. While chat sync is off a
 * chat filter finds nothing, and `off` says so (a saved view tells why).
 */
export function chatFilterConditions(filters, settings, push) {
  const f = chatFilters(filters);
  if (!Object.keys(f).length) return { condition: null, off: false };
  if (!chatSyncOn(settings)) return { condition: 'FALSE', off: true };
  const conds = ['s.lead_id = l.id'];
  if (f.user) conds.push(`s.user_id = ${push(f.user)}`);
  if (f.number) conds.push(`s.staff_number_id = ${push(f.number)}`);
  if (f.days) conds.push(`s.last_at >= now() - (${push(f.days)} || ' days')::interval`);
  const where = conds.join(' AND ');
  const state = f.state || 'any';
  if (state === 'none') return { condition: `NOT EXISTS (SELECT 1 FROM crm_wa_chat_summaries s WHERE ${where})`, off: false };
  if (state === 'any') return { condition: `EXISTS (SELECT 1 FROM crm_wa_chat_summaries s WHERE ${where})`, off: false };
  const dir = state === 'they_last' ? 'INBOUND' : 'OUTBOUND';
  return {
    condition: `(SELECT s.last_direction FROM crm_wa_chat_summaries s WHERE ${where} ORDER BY s.last_at DESC NULLS LAST, s.id DESC LIMIT 1) = '${dir}'`,
    off: false,
  };
}
