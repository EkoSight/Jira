/**
 * Company library, looking after what is in it: the words and request bodies
 * behind a more private folder's list, Needs a look's worked-out reasons and
 * reports, Report a problem, "Did you send it? Record it" and Sent
 * (recorded), Ask for it, and Feature (docs/LIBRARY_PLAN.md, phase 1b).
 *
 * Pure: nothing here talks to the server. Names in these sentences are only
 * ever ones the server sent to this reader (its previews, its people lists),
 * so nothing here can name a person or place the reader cannot see.
 */

import { morePeople, nameList, peopleCount } from './libraryManage.js';

const hasAddress = (text) => String(text ?? '').includes('://');
const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- a more private folder

/**
 * What a folder card and the folder page say about a more private folder:
 * "More private · 3 people", "More private" when the count is not known, or
 * null for a folder that has its space's people.
 * privateFolderLabel({ is_private: true, people_count: 3 }) → 'More private · 3 people'
 */
export function privateFolderLabel(folder) {
  if (!folder?.is_private) return null;
  const n = folder.people_count;
  return Number.isInteger(n) && n >= 0 ? `More private · ${peopleCount(n)}` : 'More private';
}

/**
 * The more private folder nearest to the one you are in, from the top-down
 * chain of folders (the current one last), or null when none of them is.
 * deepestPrivate([{ id: 1, is_private: true }, { id: 2 }]) → { id: 1, is_private: true }
 */
export function deepestPrivate(chain) {
  const list = Array.isArray(chain) ? chain : [];
  for (let i = list.length - 1; i >= 0; i -= 1) if (list[i]?.is_private) return list[i];
  return null;
}

/** The plan's words about a more private folder's list (plan, "Folder settings"). */
export const PRIVATE_FOLDER_WORDS = 'Its own list of named people, picked from those who can see the space. Departments are never used here, so no department move can open a private folder.';

/**
 * The effective list of a folder (GET /folders/:id/people), in words: the
 * people who can see it by name (the space's managers apart), "Also visible
 * to the space's managers: Ana, Sam", and the super admins.
 * effectiveWords({ effective: [{ id: 5, full_name: 'Ana Example', role: 'VIEW' }, { id: 3, full_name: 'Priya Sample', role: 'MANAGE' }],
 *   managers: [{ id: 3, full_name: 'Priya Sample' }], super_admins: 1 })
 * → { people: ['Ana Example'], managers: "Also visible to the space's managers: Priya Sample", superAdmins: 'and super admins, who see every space (1)' }
 */
export function effectiveWords(data) {
  const managers = (data?.managers || []).map((m) => clean(m?.full_name)).filter(Boolean);
  const managerIds = new Set((data?.managers || []).map((m) => Number(m?.id)));
  const people = (data?.effective || [])
    .filter((p) => p && p.role !== 'MANAGE' && !managerIds.has(Number(p.id)))
    .map((p) => clean(p.full_name))
    .filter(Boolean);
  const n = Number(data?.super_admins) || 0;
  return {
    people,
    managers: managers.length ? `Also visible to the space's managers: ${managers.join(', ')}` : null,
    superAdmins: `${people.length || managers.length ? 'and super admins' : 'Super admins'}, who see every space (${n})`,
  };
}

/**
 * The list as the settings edit it, from the managers' answer of GET
 * /folders/:id/people (its `people`, which is null for anyone else).
 * folderListFrom({ is_private: true, people: [{ id: 5, full_name: 'Ana Example', can_see: true }] })
 * → { on: true, people: [{ user_id: 5, full_name: 'Ana Example', can_see: true }] }
 */
export function folderListFrom(data) {
  return {
    on: Boolean(data?.is_private),
    people: (data?.people || []).map((p) => ({ user_id: Number(p.id ?? p.user_id), full_name: p.full_name || '', can_see: p.can_see !== false })),
  };
}

/**
 * The body for POST /folders/:id/people/preview and PUT /folders/:id/people:
 * named people only; turning More private off sends an empty list.
 * folderListBody({ on: true, people: [{ user_id: 5 }, { user_id: 5 }, { user_id: 7 }] }) → { is_private: true, people: [5, 7] }
 */
export function folderListBody(list) {
  if (!list?.on) return { is_private: false, people: [] };
  const ids = [...new Set((list.people || []).map((p) => Number(p.user_id)).filter((n) => Number.isInteger(n) && n > 0))];
  return { is_private: true, people: ids };
}

/** Whether two lists would save the same thing. */
export function sameFolderList(a, b) {
  const x = folderListBody(a);
  const y = folderListBody(b);
  return x.is_private === y.is_private && JSON.stringify([...x.people].sort((m, n) => m - n)) === JSON.stringify([...y.people].sort((m, n) => m - n));
}

/**
 * Who may be put on a folder's list: people who can see the space, by name,
 * never a super admin (they see every folder) and never someone switched off
 * or already on the list. In a space open to everyone that is the active
 * team; in a limited one, its named people and the people of its
 * departments (GET /spaces/:id/people). The server checks again on save.
 *
 * folderPickable({ audience: 'LIMITED', spacePeople: { people: [{ id: 5, full_name: 'Ana Example' }] }, chosen: [] })
 * → [{ id: 5, full_name: 'Ana Example' }]
 */
export function folderPickable({ audience, spacePeople = null, users = [], chosen = [] } = {}) {
  const taken = new Set((chosen || []).map((p) => Number(p.user_id ?? p.id)));
  const seen = new Map();
  const add = (p) => {
    const id = Number(p?.id ?? p?.user_id);
    if (!Number.isInteger(id) || taken.has(id) || seen.has(id)) return;
    if (p.super_admin || p.role === 'super_admin' || p.uses_library === false || p.is_active === false) return;
    seen.set(id, { id, full_name: p.full_name || '', department_name: p.department_name, job_title: p.job_title });
  };
  if (audience === 'EVERYONE') {
    for (const u of users || []) add(u);
  } else {
    for (const p of spacePeople?.people || []) add(p);
    for (const d of spacePeople?.departments || []) for (const p of d.people || []) add(p);
  }
  return [...seen.values()].sort((a, b) => a.full_name.localeCompare(b.full_name));
}

/**
 * The words of a change to a folder's list, from its preview (or a 409
 * WIDENS_ACCESS): who gains it, with Cancel focused before saving; who loses it.
 * folderChangeWords({ adds: 1, sample_adds: ['Meera Sample'], documents: 3 }, 'Sample data room')
 * → { widens: true, narrows: false, text: '1 more person will be able to see Sample data room and what is in it: Meera Sample. Save?', documents: 'It holds 3 documents.' }
 */
export function folderChangeWords(change, folderName = 'this folder') {
  const adds = Number(change?.adds) || 0;
  const removes = Number(change?.removes) || 0;
  const docs = Number(change?.documents) || 0;
  const documents = docs > 0 ? `It holds ${docs === 1 ? '1 document' : `${docs} documents`}.` : null;
  if (adds > 0) {
    const names = nameList(change?.sample_adds ?? change?.sample, adds);
    const lose = removes > 0 ? ` ${peopleCount(removes)} will no longer see it${nameList(change?.sample_removes, removes) ? `: ${nameList(change.sample_removes, removes)}` : ''}.` : '';
    return { widens: true, narrows: removes > 0, text: `${morePeople(adds)} will be able to see ${folderName} and what is in it${names ? `: ${names}` : ''}.${lose} Save?`, documents };
  }
  if (removes > 0) {
    const names = nameList(change?.sample_removes, removes);
    return { widens: false, narrows: true, text: `${peopleCount(removes)} will no longer be able to see ${folderName} and what is in it${names ? `: ${names}` : ''}. Save?`, documents };
  }
  return { widens: false, narrows: false, text: `The same people will see ${folderName}.`, documents };
}

/** What the toast says once a folder's list is saved. */
export function folderSavedWords(body, folderName) {
  return body?.is_private ? `Saved. Only the people on its list and the space's managers see ${folderName}.` : `More private is off. Everyone in the space can see ${folderName}.`;
}

// ---------------------------------------------------------------- Needs a look

/** The words on each button a worked-out reason or a report offers. */
export const REASON_ACTION_WORDS = Object.freeze({
  CHANGE_SHARING: 'Change the sharing answer',
  MOVE: 'Move…',
  NEW_VERSION: 'New version…',
  EDIT: 'Edit',
  ARCHIVE: 'Archive',
  GIVE_TO: 'Give to…',
  MARK_CURRENT: 'Mark as current',
  REMOVE_FROM_SPACE: 'Remove from this space',
  FIX_LINK: 'Fix this link',
});

/**
 * The buttons a reason (or a report flag) offers, in the server's order,
 * keeping only those this screen knows. A reason about a document always
 * also offers Open the document (not listed here).
 * reasonButtons({ actions: ['GIVE_TO', 'SOMETHING_NEW'] }) → ['GIVE_TO']
 */
export function reasonButtons(reason) {
  const out = [];
  for (const a of reason?.actions || []) {
    if (!REASON_ACTION_WORDS[a] || out.includes(a)) continue;
    if (a === 'REMOVE_FROM_SPACE' && !reason?.facts?.department?.id) continue;
    out.push(a);
  }
  return out;
}

/** Reasons are worked out from the data each time: they cannot be resolved by hand. */
export const REASON_NOTE = 'This goes away by itself once the document is changed.';

/** The words of one report reason. */
export const REPORT_REASONS = Object.freeze([
  { value: 'DOESNT_OPEN', label: "Doesn't open" },
  { value: 'ASKS_FOR_ACCESS', label: 'Asks for access' },
  { value: 'OUT_OF_DATE', label: 'Out of date' },
  { value: 'WRONG_PLACE', label: 'Wrong place' },
]);
export const reportLabel = (code) => REPORT_REASONS.find((r) => r.value === code)?.label || null;

/**
 * How a resolved flag was cleared, for the Resolved list.
 * clearedWords({ cleared: 'NEW_VERSION' }) → 'Cleared when a new version was added'
 */
export function clearedWords(flag) {
  if (flag?.cleared === 'NEW_VERSION') return 'Cleared when a new version was added';
  if (flag?.cleared === 'LINK_FIXED') return 'Cleared when the link was fixed';
  return null;
}

/**
 * The number on the Needs a look button: open flags and worked-out reasons
 * (GET /spaces/:id: needs_look and needs_look_reasons), or null when neither is known.
 * needsLookCount({ needs_look: 2, needs_look_reasons: 1 }) → 3
 */
export function needsLookCount(data) {
  const flags = typeof data?.needs_look === 'number' ? data.needs_look : (data?.needs_look?.count ?? data?.needs_look?.open ?? null);
  const reasons = typeof data?.needs_look_reasons === 'number' ? data.needs_look_reasons : null;
  if (flags === null && reasons === null) return null;
  return (Number(flags) || 0) + (Number(reasons) || 0);
}

/**
 * Remove from this space, for a grant to a switched-off department: the
 * department comes off the list and everyone else keeps their part. It goes
 * through the people preview and its confirmation like any other change.
 */
export function removeDepartmentPlan(grants, departmentId) {
  const id = Number(departmentId);
  return {
    people: (grants?.people || []).map((p) => ({ ...p })),
    departments: (grants?.departments || []).filter((d) => Number(d.department_id) !== id).map((d) => ({ ...d })),
  };
}

// ---------------------------------------------------------------- Report a problem

export const REPORTED_TOAST = "Reported. The space's managers will see it in Needs a look.";

/**
 * What is wrong with a report before it is sent, or null.
 * reportProblem({ reason: '' }) → 'Choose what is wrong'
 */
export function reportProblem({ reason, note = '' } = {}) {
  if (!reportLabel(reason)) return 'Choose what is wrong';
  if (hasAddress(note)) return 'Leave web addresses out of the note';
  if (String(note).trim().length > 500) return 'Keep the note to 500 characters';
  return null;
}

/** The body for POST /items/:id/report. */
export function reportBody({ reason, note = '' } = {}) {
  const text = String(note || '').trim();
  return text ? { reason, note: text } : { reason };
}

// ---------------------------------------------------------------- Did you send it? Record it

/** The ways a document can be recorded as sent (the server's own words). */
export const CLAIM_CHANNELS = Object.freeze([
  { value: 'EMAIL', label: 'Email' },
  { value: 'WHATSAPP', label: 'WhatsApp' },
  { value: 'LINKEDIN', label: 'LinkedIn' },
  { value: 'IN_PERSON', label: 'In person' },
  { value: 'CALL', label: 'A call' },
  { value: 'OTHER', label: 'Another way' },
]);
export const channelLabel = (code) => CLAIM_CHANNELS.find((c) => c.value === code)?.label || null;

/** The label on the form and the answer, in the plan's words. */
export const CLAIM_WORDS = 'Recorded as sent by you. TaskFlow did not send anything.';
export const RECORD_OFFER = 'Did you send it?';
export const RECORD_BUTTON = 'Record it';
/** Who reads the recipient and the note (plan, "Who may see what"). */
export const RECIPIENT_HINT = "Only you, the document's owner and the space's managers see who it went to.";

/**
 * The channel the form starts on, from what the person just did.
 * channelFor('WHATSAPP') → 'WHATSAPP'; channelFor('COPY_LINK') → 'OTHER'
 */
export function channelFor(action) {
  if (['EMAIL', 'GMAIL', 'COPY_EMAIL', 'MAIL'].includes(action)) return 'EMAIL';
  if (action === 'WHATSAPP') return 'WHATSAPP';
  return 'OTHER';
}

/**
 * What is wrong with a record before it is sent, or null.
 * claimProblem({ channel: 'EMAIL', recipient: 'https://example.com' }) → 'Leave web addresses out of the recipient'
 */
export function claimProblem({ channel, recipient = '', note = '' } = {}) {
  if (!channelLabel(channel)) return 'Choose how you sent it';
  if (hasAddress(recipient)) return 'Leave web addresses out of the recipient';
  if (hasAddress(note)) return 'Leave web addresses out of the note';
  if (String(recipient).trim().length > 200) return 'Keep the recipient to 200 characters';
  if (String(note).trim().length > 500) return 'Keep the note to 500 characters';
  return null;
}

/**
 * The body for POST /items/:id/claims: the version it is about when known,
 * the optional parts only when filled in.
 * claimBody({ channel: 'EMAIL', recipient: ' Sample Buyer ', note: '' }, { id: 4 }) → { channel: 'EMAIL', recipient: 'Sample Buyer', version_id: 4 }
 */
export function claimBody({ channel, recipient = '', note = '' } = {}, version = null) {
  const body = { channel };
  const to = String(recipient || '').trim();
  const text = String(note || '').trim();
  if (to) body.recipient = to;
  if (text) body.note = text;
  const vid = Number(version?.id);
  if (Number.isInteger(vid) && vid > 0) body.version_id = vid;
  return body;
}

/**
 * One line of Sent (recorded): channel, person and date, and the recipient
 * and note only when the server sent them (it sends them only to the person
 * who recorded it, the owner and the space's managers).
 * claimLine({ channel: 'EMAIL', shared_by: { full_name: 'Ravi Example' }, shared_at: '…', recipient: null, details_shown: false }, { formatDate: () => '18 Dec' })
 * → { text: 'Email · Ravi Example · 18 Dec', to: null, note: null, version: null }
 */
export function claimLine(claim, { formatDate = (d) => String(d) } = {}) {
  if (!claim) return null;
  const how = claim.channel_label || channelLabel(claim.channel) || 'Sent';
  const who = claim.mine ? 'You' : (claim.shared_by?.full_name || 'Someone');
  const when = claim.shared_at ? formatDate(claim.shared_at) : '';
  const shown = claim.details_shown !== false;
  const to = shown && typeof claim.recipient === 'string' && claim.recipient.trim() ? claim.recipient.trim() : null;
  const note = shown && typeof claim.note === 'string' && claim.note.trim() ? claim.note.trim() : null;
  const v = claim.version;
  const version = v ? (String(v.label || '').trim() || (Number(v.no) ? `v${Number(v.no)}` : null)) : null;
  return { text: [how, who, when].filter(Boolean).join(' · '), to, note, version };
}

// ---------------------------------------------------------------- Ask for it

export const ASK_OFFER = "Can't find it? Ask for it";
export const ASKED_TOAST = 'Asked. People who manage the Library will see your note.';
export const ASK_HINT = 'People who manage the Library get your words as a notice. It names no space.';
export const ASK_MAX = 300;

/**
 * The words the box starts with, from the search.
 * askPrefill('  MOU   Sample Agro ') → 'MOU Sample Agro'
 */
export const askPrefill = (q) => clean(q).slice(0, ASK_MAX);

/**
 * What is wrong with the words before they are sent, or null.
 * askProblem('a') → 'Say what you are looking for'
 */
export function askProblem(words) {
  const text = String(words ?? '').trim();
  if (text.length < 2) return 'Say what you are looking for';
  if (text.length > ASK_MAX) return `Keep it to ${ASK_MAX} characters`;
  return null;
}

/**
 * A refusal in plain words: too many asks in the last hour (429) keeps the
 * server's own sentence, which says when to try again.
 */
export function askRefusal(err) {
  if (err?.status === 429) return err.message && !/^Request failed/.test(err.message) ? err.message : 'You have asked several times in the last hour. Try again later.';
  return err?.message || 'Could not send it just now. Try again.';
}

// ---------------------------------------------------------------- Featured

/**
 * The toast after Feature or Unfeature.
 * featureToast(true, 'Investors') → 'Featured in Investors'
 */
export function featureToast(featured, spaceName) {
  return featured ? `Featured${spaceName ? ` in ${spaceName}` : ''}` : 'No longer featured';
}
