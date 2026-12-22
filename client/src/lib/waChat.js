/**
 * Words and small helpers for WhatsApp chat sync (docs/WHATSAPP_CHAT_SYNC.md).
 *
 * Chat sync copies one-to-one chats between salespeople's work WhatsApp and
 * leads into TaskFlow: by chat file (Export chat), or automatically on a
 * number connected through the WhatsApp Business Platform. The screens use
 * these labels, so what a person reads matches Help.
 */
import { api } from '../api/client.js';

/** A staff number's state; the server's own `state_label` says more where it has it. */
export const NUMBER_STATE = {
  WAITING: { label: 'Waiting for the salesperson', tone: 'warning' },
  ON: { label: 'On', tone: 'good' },
  PAUSED: { label: 'Paused', tone: 'neutral' },
  DISCONNECTED: { label: 'Disconnected', tone: 'critical' },
  REMOVED: { label: 'Removed', tone: 'neutral' },
};

export const NUMBER_KIND = { COMPANY: 'Company number', PERSONAL: 'Personal number' };

/** How a number's chats arrive. */
export const ROUTE = { CHAT_FILE: 'By chat file', AUTOMATIC: 'Automatic (WhatsApp Business Platform)' };

/** What a message is, when it is not text: only the kind and the file name are ever kept. */
export const KIND_LABEL = {
  TEXT: 'Message', IMAGE: 'Photo', VIDEO: 'Video', DOCUMENT: 'Document', AUDIO: 'Voice note or audio', STICKER: 'Sticker',
  MEDIA: 'Photo, video or file', CONTACT: 'Contact card', LOCATION: 'Location', OTHER: 'Message',
};

/** History import's state on a connected number. */
export const HISTORY_STATE = {
  NOT_ASKED: 'Not imported', ASKED: 'Asked; waiting for the phone', RECEIVING: 'Arriving', DONE: 'Imported',
  DECLINED: 'Declined on the phone', FAILED: 'Failed', PARTNER: 'Done by the partner',
};

/** Why Meta disconnected a number (account_update). */
export const DISCONNECT_REASON = {
  ACCOUNT_DISCONNECTED: 'Disconnected in WhatsApp Business on the phone',
  BUSINESS_DOWNGRADE: 'Switched back from WhatsApp Business to WhatsApp',
  CHANGE_NUMBER: 'The phone number was changed',
  COMPANION_INACTIVITY: 'Not used on a linked device for too long',
  PRIMARY_INACTIVITY: 'WhatsApp Business not opened on the phone for 14 days',
  USER_RE_REGISTERED: 'WhatsApp was set up again on the phone',
};

/** The lead list's chat filters (server: waChatSyncFilters.js). */
export const CHAT_FILTER_KEYS = ['wa_chat_user', 'wa_chat_number', 'wa_chat_state', 'wa_chat_days'];
export const CHAT_STATE_FILTER = {
  any: 'Any synced chat', none: 'No synced chat', they_last: 'They wrote last (waiting for us)', we_last: 'We wrote last',
};
export const chatFilterActive = (filters = {}) => CHAT_FILTER_KEYS.some((k) => filters[k] !== undefined && filters[k] !== null && String(filters[k]) !== '');

/** A number as a person reads it: its label, else the number (a personal one may show as …1234). */
export function numberName(n) {
  if (!n) return 'A number no longer listed';
  return n.label ? `${n.label} (${n.number})` : String(n.number || '');
}

/** Who a message or chip is attributed to. */
export const whoseName = (x) => (x?.earlier_holder || !x?.user_id ? 'An earlier holder of the number' : x.user_name || 'Someone');

/** A chip on a lead: who chatted, on which number, who wrote last. Never words. */
export function chipText(chip) {
  const who = chip.earlier_holder ? 'Earlier holder' : chip.user_name || 'Someone';
  const num = chip.staff_number?.label || chip.staff_number?.number || '';
  return num ? `${who} · ${num}` : who;
}
export const chipTitle = (chip, when) => `${chip.messages} message${chip.messages === 1 ? '' : 's'}; last ${when(chip.last_at)}, ${chip.last_from === 'them' ? 'they wrote last' : 'we wrote last'}`;

/** What a message shows: its words for those allowed to read them, else nothing (the caller says why). */
export function messageText(m) {
  if (!m.readable) return null;
  if (m.deleted) return 'This message was deleted.';
  const kind = m.kind && m.kind !== 'TEXT' ? KIND_LABEL[m.kind] || 'Message' : null;
  const file = m.file_name ? ` · ${m.file_name}` : '';
  if (kind) return `${kind}${file}${m.body ? `: ${m.body}` : ''}`;
  return m.body || '';
}

/**
 * Messages grouped by staff number and the other person (…last four digits),
 * oldest first inside a group; the group with the newest message first.
 */
export function groupMessages(messages = []) {
  const groups = new Map();
  for (const m of messages) {
    const key = `${m.staff_number_id}|${m.other_number_last4 || ''}`;
    if (!groups.has(key)) groups.set(key, { key, staff_number_id: m.staff_number_id, other: m.other_number_last4, messages: [] });
    groups.get(key).messages.push(m);
  }
  const at = (m) => new Date(m.sent_at).getTime();
  const out = [...groups.values()];
  for (const g of out) {
    g.messages.sort((a, b) => at(a) - at(b) || Number(a.id) - Number(b.id));
    g.last_at = g.messages[g.messages.length - 1]?.sent_at;
  }
  return out.sort((a, b) => new Date(b.last_at) - new Date(a.last_at));
}

/** Adds an older page to the messages on screen, without repeats. */
export function mergePages(shown = [], older = []) {
  const seen = new Set(shown.map((m) => String(m.id)));
  return [...shown, ...older.filter((m) => !seen.has(String(m.id)))];
}

/** "Import history" on a connected number: whether it can still be asked, and the words for it. */
export function historyOffer(official) {
  if (!official) return { can: false, text: '' };
  if (official.history_by_partner) return { can: false, text: 'The partner imports the history for this number.' };
  if (official.history_state && official.history_state !== 'NOT_ASKED') return { can: false, text: HISTORY_STATE[official.history_state] || official.history_state };
  const left = Number(official.history_hours_left);
  if (!(left > 0)) return { can: false, text: 'History can be imported only within 24 hours of connecting, once. That time has passed.' };
  const h = Math.floor(left);
  return { can: true, text: h < 1 ? 'Less than an hour left to import history (from the connection time as entered).' : `${h} hour${h === 1 ? '' : 's'} left to import history (from the connection time as entered).` };
}

/** The query a chat file preview or import is sent with. */
export function importParams({ numberId, ownName, numberChoice, nameTicked, fileName }) {
  const out = { number_id: numberId };
  if (ownName !== null && ownName !== undefined) out.own_name = ownName;
  if (numberChoice) out.number_choice = numberChoice;
  if (nameTicked) out.name_ticked = '1';
  if (fileName) out.file_name = fileName;
  return out;
}

/** The server routes, in one place. */
export const waChat = {
  settings: () => api.sales.get('/wa-chat/settings'),
  numbers: (removed) => api.sales.get('/wa-chat/numbers', removed ? { removed: '1' } : undefined),
  suggestions: (userId) => api.sales.get('/wa-chat/numbers/suggestions', { user_id: userId }),
  addNumber: (body) => api.sales.post('/wa-chat/numbers', body),
  editNumber: (id, body) => api.sales.patch(`/wa-chat/numbers/${id}`, body),
  handOver: (id, body) => api.sales.post(`/wa-chat/numbers/${id}/hand-over`, body),
  pauseNumber: (id) => api.sales.post(`/wa-chat/numbers/${id}/pause`),
  removeNumber: (id) => api.sales.post(`/wa-chat/numbers/${id}/remove`),
  official: (id, body) => api.sales.post(`/wa-chat/numbers/${id}/official`, body),
  history: (id) => api.sales.post(`/wa-chat/numbers/${id}/history`),
  companyDns: () => api.sales.get('/wa-chat/do-not-sync', { scope: 'COMPANY' }),
  addCompanyDns: (body) => api.sales.post('/wa-chat/do-not-sync', body),
  removeCompanyDns: (id) => api.sales.post(`/wa-chat/do-not-sync/${id}/remove`),
  report: (params) => api.sales.get('/wa-chat/report', params),
  numberPicker: (q) => api.sales.get('/wa-chat/number-picker', { q }),
  link: (linkId, body) => api.sales.post(`/wa-chat/links/${linkId}/link`, body),

  leadChats: (leadId, before) => api.sales.get(`/leads/${leadId}/wa-chats`, before ? { before } : undefined),
  preview: (leadId, text, params) => api.sales.send(`/leads/${leadId}/wa-chats/preview`, text, 'text/plain; charset=utf-8', params),
  import: (leadId, text, params) => api.sales.send(`/leads/${leadId}/wa-chats/import`, text, 'text/plain; charset=utf-8', params),
  erase: (leadId, body) => api.sales.post(`/leads/${leadId}/wa-chats/erase`, body),
  opened: (leadId) => api.sales.post(`/leads/${leadId}/wa-chats/opened`),
  // extension 2.1: ask one's own WhatsApp Web extension to fetch this lead's chat now
  fetchChat: (leadId) => api.sales.post(`/leads/${leadId}/wa-chats/fetch`),
  noticeSent: (leadId) => api.sales.post(`/leads/${leadId}/privacy-notice-sent`),
  accountChats: (accountId) => api.sales.get(`/accounts/${accountId}/wa-chats`),
  eraseContact: (contactId, body) => api.sales.post(`/contacts/${contactId}/wa-chats/erase`, body),

  // My WhatsApp: works without checking in for the day
  mine: () => api.sales.get('/my-whatsapp'),
  switchOn: (id, version) => api.sales.post(`/my-whatsapp/numbers/${id}/on`, { version }),
  pauseMine: (id) => api.sales.post(`/my-whatsapp/numbers/${id}/pause`),
  withdraw: (id, choice) => api.sales.post(`/my-whatsapp/numbers/${id}/withdraw`, { choice }),
  addMyDns: (body) => api.sales.post('/my-whatsapp/do-not-sync', body),
  removeMyDns: (id) => api.sales.post(`/my-whatsapp/do-not-sync/${id}/remove`),
  notALead: (linkId) => api.sales.post(`/my-whatsapp/links/${linkId}/not-a-lead`),
  undoNotALead: (linkId) => api.sales.post(`/my-whatsapp/links/${linkId}/undo`),
  removeMine: (body) => api.sales.post('/my-whatsapp/remove', body),

  // the WhatsApp Web extension (Part D)
  extensionCode: (numberId) => api.sales.post(`/my-whatsapp/numbers/${numberId}/extension-code`),
  myExtensionSessions: () => api.sales.get('/my-whatsapp/extension-sessions'),
  endMyExtensionSession: (id) => api.sales.post(`/my-whatsapp/extension-sessions/${id}/end`),
  extensionZipUrl: () => api.sales.url('/my-whatsapp/extension.zip'),
  extensionSessions: () => api.sales.get('/wa-chat/extension-sessions'),
  endExtensionSession: (id) => api.sales.post(`/wa-chat/extension-sessions/${id}/end`),
};

/**
 * "Fetch WhatsApp chat" (extension 2.1): one line for the lead page, from
 * the lead's `fetch` status and, right after pressing, the sign-ins that will
 * take it. `{ text, tone, busy }`; null when there is nothing to say.
 */
export function fetchWords(fetch, { sessions = null, now = Date.now() } = {}) {
  if (!fetch) return null;
  const where = sessions?.[0]?.label ? ` on ${sessions[0].label}` : '';
  if (fetch.state === 'WAITING') return { text: `Waiting for WhatsApp Web${where} to fetch the chat (keep it open on the computer)…`, tone: 'neutral', busy: true };
  if (fetch.state === 'TAKEN') return { text: 'WhatsApp Web is reading the chat…', tone: 'neutral', busy: true };
  if (fetch.state === 'EXPIRED') return { text: 'WhatsApp Web did not pick this up within 15 minutes. Open WhatsApp Web on the computer (all chats mode) and try again.', tone: 'warning', busy: false };
  const r = fetch.result || {};
  const n = (x, one, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;
  const words = {
    COPIED: [`Copied ${n(r.copied, 'new message')}${r.messages > r.copied ? ` (${r.messages - r.copied} were here already)` : ''}.`, 'good'],
    ALREADY: [r.messages ? `Nothing new: ${n(r.messages, 'message')} from the last 30 days, all in TaskFlow already and shown on this lead.` : 'Found the chat, but it has no messages from the last 30 days.', 'good'],
    NOT_FOUND: ['WhatsApp Web has no chat with this number.', 'warning'],
    NO_NUMBER: ['No chat found by number. WhatsApp Web hides the phone number of some chats: open the chat once on WhatsApp Web, then try again.', 'warning'],
    NOT_A_LEAD: ['TaskFlow did not count this chat as yours to copy: check the lead\'s number and that you can see this lead.', 'warning'],
    DO_NOT_SYNC: ['This number is on a do-not-sync list: not copied.', 'warning'],
    OWN_NUMBER: ['This is your own WhatsApp number: not copied.', 'warning'],
    NOT_ALL_CHATS: ['WhatsApp Web is not reading all chats right now. Reload WhatsApp Web on the computer and try again.', 'warning'],
    BUSY: ['WhatsApp Web was busy loading older messages. Try again in a minute.', 'warning'],
    FAILED: ['WhatsApp Web could not finish. Try again in a minute.', 'warning'],
  }[r.reason] || ['Done.', 'neutral'];
  return { text: words[0], tone: words[1], busy: false };
}
