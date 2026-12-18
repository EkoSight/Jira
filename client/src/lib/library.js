/**
 * Company library: the words and addresses behind Copy, Share and the two
 * locks (docs/LIBRARY_PLAN.md, "Copy, share and Gmail" and "The two locks").
 *
 * Pure: nothing here talks to the server or opens anything. The screens build
 * an address here and hand it to the browser only when the person presses the
 * button. Nothing is ever sent by TaskFlow.
 */

import { cleanUrl, hostOf, isUsableAddress, linkLabel, matchKey } from '../../../shared/libraryLinks.js';

// ---------------------------------------------------------------- small helpers

/** Text made safe inside HTML, attributes included. escapeHtml('A & "B"') → 'A &amp; &quot;B&quot;' */
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

/** The one message for a hidden document and a missing one (plan, "A document"). */
export const HIDDEN_DOCUMENT = "This document isn't available to you. It may have been moved or archived, or it is in a space you're not in.";

/** The same for a space or folder: no word says which it was. */
export const HIDDEN_PLACE = "This place isn't available to you. It may have been moved or archived, or it is a space you're not in.";

/**
 * The address Open, Copy and Share use: the clean form (no /u/N/ or authuser=
 * for Google), or null when there is no usable link (withdrawn, or never one).
 * linkOf({ url: 'https://docs.google.com/document/u/1/d/ID/edit' }) → 'https://docs.google.com/document/d/ID/edit'
 */
export function linkOf(version) {
  const url = version?.url;
  if (typeof url !== 'string' || !url.trim()) return null;
  const clean = cleanUrl(url);
  if (clean) return clean;
  // the server accepted it; the stricter client check did not. Only ever http(s).
  const raw = url.trim();
  return /^https?:\/\//i.test(raw) ? raw : null;
}

/** The site's name for a web link: the host without "www." siteOf('https://www.example.com/a') → 'example.com' */
export function siteOf(url) {
  const host = hostOf(url);
  return host ? host.replace(/^www\./, '') : null;
}

/** The type name written beside the tile. typeName({ link_type: 'WEB', url: 'https://example.com/x' }) → 'Web link · example.com' */
export function typeName(version) {
  if (!version || !version.url) return 'No link';
  return linkLabel(version.link_type, version.link_type === 'WEB' || !version.link_type ? siteOf(version.url) : null);
}

/**
 * The words for a version: its label, else "v3" from the second version on.
 * A document with one unlabelled version shows no version at all.
 * versionWords({ label: 'Signed copy', no: 2 }) → 'Signed copy'; versionWords({ no: 3 }) → 'v3'; versionWords({ no: 1 }) → ''
 */
export function versionWords(version) {
  if (!version) return '';
  const label = typeof version.label === 'string' ? version.label.trim() : '';
  if (label) return label;
  return Number(version.no) > 1 ? `v${Number(version.no)}` : '';
}

/** "You manage this" / "You can add", or null for viewing only. */
export function roleWords(role) {
  if (role === 'MANAGE') return 'You manage this';
  if (role === 'ADD') return 'You can add';
  return null;
}

// ---------------------------------------------------------------- copy for email

/**
 * A short block for Gmail, Outlook, Docs and Slack, in two forms: rich
 * (text/html) and plain. Several documents give one block, one per line.
 * It never says "updated": TaskFlow cannot know when the file changed.
 * Documents without a usable link are left out and counted in `skipped`.
 *
 * copyForEmail([{ title: 'Investor deck', version: { url, link_type: 'GOOGLE_SLIDES', label: 'v7' } }])
 * → { html: '<a href="…"><b>Investor deck</b></a><br><span style="color:#5f6368;font-size:13px">Google Slides · v7</span>',
 *     plain: 'Investor deck (Google Slides, v7): …', count: 1, skipped: 0 }
 */
export function copyForEmail(items) {
  const list = Array.isArray(items) ? items : [items];
  const html = [];
  const plain = [];
  let skipped = 0;
  for (const item of list) {
    const link = linkOf(item?.version);
    if (!link) { skipped += 1; continue; }
    const title = String(item.title || '').trim() || 'Untitled';
    const type = typeName(item.version);
    const version = versionWords(item.version);
    const meta = version ? `${type} · ${version}` : type;
    html.push(`<a href="${escapeHtml(link)}"><b>${escapeHtml(title)}</b></a><br><span style="color:#5f6368;font-size:13px">${escapeHtml(meta)}</span>`);
    plain.push(`${title} (${version ? `${type}, ${version}` : type}): ${link}`);
  }
  return { html: html.join('<br><br>'), plain: plain.join('\n'), count: plain.length, skipped };
}

// ---------------------------------------------------------------- Gmail, email, WhatsApp

/**
 * A new Gmail message in this browser (desktop). Opens in the account last used here.
 * gmailComposeUrl({ title: 'Deck', link: 'https://example.com/d' })
 * → 'https://mail.google.com/mail/?view=cm&fs=1&su=Deck&body=Deck%0Ahttps%3A%2F%2Fexample.com%2Fd'
 */
export function gmailComposeUrl({ title, link }) {
  const t = String(title || '').trim();
  return `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(t)}&body=${encodeURIComponent(t)}%0A${encodeURIComponent(link || '')}`;
}

/**
 * The device's own email app, with the subject and body filled in. No address.
 * mailtoUrl({ title: 'Deck', link: 'https://example.com/d' }) → 'mailto:?subject=Deck&body=Deck%0D%0Ahttps%3A%2F%2Fexample.com%2Fd'
 */
export function mailtoUrl({ title, link }) {
  const t = String(title || '').trim();
  return `mailto:?subject=${encodeURIComponent(t)}&body=${encodeURIComponent(t)}%0D%0A${encodeURIComponent(link || '')}`;
}

/**
 * The person's own WhatsApp, never TaskFlow's number: WhatsApp Web on a
 * computer, wa.me on a phone. The title is bold (*…*). Built only; the person opens it.
 * whatsappUrl({ title: 'Deck', link: 'https://example.com/d' }) → 'https://web.whatsapp.com/send?text=*Deck*%0Ahttps%3A%2F%2Fexample.com%2Fd'
 */
export function whatsappUrl({ title, link, phone = false }) {
  const t = String(title || '').trim().replace(/\*/g, '');
  const text = `${t ? `*${encodeURIComponent(t)}*%0A` : ''}${encodeURIComponent(link || '')}`;
  return phone ? `https://wa.me/?text=${text}` : `https://web.whatsapp.com/send?text=${text}`;
}

/** What the phone's own share sheet gets. */
export const shareData = ({ title, link }) => ({ title: String(title || '').trim(), text: String(title || '').trim(), url: link });

// ---------------------------------------------------------------- the two locks

/** Where the file lives, for the words: "Google", "Canva"… or null for any other site. */
export function providerName(linkType) {
  const t = String(linkType || '');
  if (/^GOOGLE_|_IN_DRIVE$|^DRIVE_/.test(t)) return 'Google';
  if (t.startsWith('CANVA_')) return 'Canva';
  if (t.startsWith('ONEDRIVE')) return 'OneDrive';
  return { DROPBOX: 'Dropbox', NOTION: 'Notion', FIGMA: 'Figma' }[t] || null;
}

/** The chips for "How is this shared in Google / Canva?" (Published comes from the address). */
export const SHARING_CHOICES = Object.freeze([
  { value: 'UNKNOWN', label: 'Not checked' },
  { value: 'RESTRICTED', label: 'Restricted' },
  { value: 'DOMAIN', label: 'Anyone at the company' },
  { value: 'ANYONE_WITH_LINK', label: 'Anyone with the link' },
]);

/** The Sharing filter, "Not checked" among them. */
export const SHARING_FILTERS = Object.freeze([
  ...SHARING_CHOICES,
  { value: 'PUBLIC', label: 'Published on the web' },
]);

const SHARING_VALUES = new Set(SHARING_FILTERS.map((s) => s.value));

const defaultDate = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

/**
 * Everything the screens say about how a document is shared at Google or
 * Canva, as someone recorded it. TaskFlow never checked, and says so.
 *
 * sharing: { value, how, by_name, at, wider, narrower } (a document row's `sharing`)
 * options: { limited: is the document in a limited place, count: people who can see
 *   that place, linkType: for the provider's name, formatDate: (iso) → '3 Dec' }
 *
 * Returns { value, label, short, long, note, tone, warn, copied(verb), outside, wider, narrower, anyoneNote }.
 * sharingWords({ value: 'RESTRICTED' }, { limited: true }).copied().text
 * → 'Link copied · Recorded as Restricted at Google (not checked by TaskFlow)'
 */
export function sharingWords(sharing, { limited = true, count = null, linkType = null, provider, formatDate = defaultDate, driveFolder } = {}) {
  const raw = sharing?.value;
  const value = SHARING_VALUES.has(raw) ? raw : 'UNKNOWN';
  const p = provider === undefined ? providerName(linkType) : provider;
  const atP = p ? `at ${p}` : 'at its site';
  const inP = p ? `in ${p}` : 'at its site';
  const fromAddress = sharing?.how === 'ADDRESS';
  const when = sharing?.at ? formatDate(sharing.at) : '';
  const recorded = fromAddress
    ? "from the link's address"
    : sharing?.by_name ? `recorded by ${sharing.by_name}${when ? `, ${when}` : ''}` : `recorded${when ? ` ${when}` : ''}`;
  const label = SHARING_FILTERS.find((s) => s.value === value).label;

  const long = {
    UNKNOWN: 'Not checked',
    RESTRICTED: `Restricted: only people added ${inP} (${recorded})`,
    DOMAIN: `Anyone at the company with the link (${recorded})`,
    ANYONE_WITH_LINK: `Anyone with the link (${recorded})`,
    PUBLIC: `Published on the web (${recorded})`,
  }[value];
  const short = {
    UNKNOWN: 'Not checked',
    RESTRICTED: 'Restricted (recorded)',
    DOMAIN: 'Company (recorded)',
    ANYONE_WITH_LINK: 'Anyone with link ⚠',
    PUBLIC: 'Published ⚠',
  }[value];
  // open to more people than a limited place: amber
  const warn = value === 'ANYONE_WITH_LINK' || value === 'PUBLIC';
  const note = value === 'UNKNOWN'
    ? `Nobody has recorded how this is shared ${inP}.`
    : fromAddress ? null : 'TaskFlow did not check.';

  const copied = (verb = 'Link copied') => {
    if (!limited) return { text: verb, tone: 'success' };
    const text = {
      UNKNOWN: `${verb} · Sharing ${atP} not checked`,
      RESTRICTED: `${verb} · Recorded as Restricted ${atP} (not checked by TaskFlow)`,
      DOMAIN: `${verb} · Recorded as open to anyone at the company (not checked by TaskFlow)`,
      ANYONE_WITH_LINK: `${verb} · Anyone with the link can open it (recorded)`,
      PUBLIC: `${verb} · Published on the web: anyone can open it`,
    }[value];
    return { text, tone: warn ? 'warning' : 'success' };
  };

  const outside = !limited ? null : {
    UNKNOWN: `TaskFlow doesn't know how this is shared ${inP}. They may see 'Request access'.`,
    RESTRICTED: p
      ? `People outside can open this only if you share it with them in ${p} first. Open it in ${p} and press Share.`
      : 'People outside can open this only if you share it with them where it is kept first. Open it there and press Share.',
    DOMAIN: "Only people at the company can open this link. People outside may see 'Request access'.",
    ANYONE_WITH_LINK: `Anyone you send this to can open it and pass it on. Taking it back means changing its sharing ${inP}.`,
    PUBLIC: 'This is published on the web. Anyone you send it to can open it and pass it on.',
  }[value];

  return {
    value,
    label,
    short,
    long,
    note,
    tone: warn && limited ? 'warning' : 'neutral',
    warn: warn && limited,
    copied,
    outside,
    wider: sharing?.wider ? `Wider ${atP} than in TaskFlow` : null,
    narrower: sharing?.narrower ? `Narrower ${atP}: some people here may see Request access.` : null,
    anyoneNote: limited ? anyoneNote({ count, provider: p, driveFolder }) : null,
  };
}

/**
 * Said when "Anyone with the link" is chosen in a limited place (plan, "When adding").
 * anyoneNote({ count: 4 }) → 'This place is for 4 people, but anyone who gets this Google link can open it, …'
 */
export function anyoneNote({ count = null, provider = 'Google', driveFolder = false } = {}) {
  const p = provider || 'Google';
  const people = Number.isInteger(count) && count > 0 ? `${count} ${count === 1 ? 'person' : 'people'}` : null;
  const how = p === 'Google' ? 'press Share, set General access to Restricted and add them' : 'press Share, allow only the people you add, and add them';
  const first = people
    ? `This place is for ${people}, but anyone who gets this ${p} link can open it, even people with no TaskFlow account.`
    : `This place is limited, but anyone who gets this ${p} link can open it, even people with no TaskFlow account.`;
  const second = people ? `To keep it to these ${people}, open it in ${p}, ${how}.` : `To keep it to them, open it in ${p}, ${how}.`;
  return `${first} ${second}${driveFolder ? ' Anything put in this Drive folder later is shared the same way.' : ''}`;
}

/** The words for the TaskFlow link: it opens only for people who can already see it. */
export const TASKFLOW_LINK_COPIED = 'TaskFlow link copied · It opens only for people who can see this place';

/** The note added when the browser could only write plain text. */
export const PLAIN_TEXT_NOTE = 'Your browser copied plain text';

// ---------------------------------------------------------------- who can see, where it sits

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const andList = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/**
 * Who can see a space, short: "Everyone", "Limited · 4 people", "Sales department + 2".
 * audienceWords({ audience: 'LIMITED', count: 4 }) → 'Limited · 4 people'
 * audienceWords({ audience: 'LIMITED', departments: ['Sales'], people: 2 }) → 'Sales department + 2'
 */
export function audienceWords({ audience, count = null, departments = [], people = null } = {}) {
  if (audience === 'EVERYONE') return 'Everyone';
  const names = (departments || []).map((d) => (typeof d === 'string' ? d : d?.name)).filter(Boolean);
  if (names.length) {
    const base = `${andList(names)} ${names.length === 1 ? 'department' : 'departments'}`;
    return Number(people) > 0 ? `${base} + ${Number(people)}` : base;
  }
  if (Number.isInteger(count) && count >= 0) return `Limited · ${plural(count, 'person', 'people')}`;
  return 'Limited';
}

/**
 * How many named people a space's people list counts (GET /spaces/:id/people):
 * not the super admins named on it (they see every space and are counted
 * apart), nor anyone who cannot use the Library now.
 */
export const countedPeople = (data) => (data?.people || []).filter((p) => !p.super_admin && p.uses_library !== false).length;

/**
 * Where a document sits, for its row: "Investors › Pitch decks".
 * `path` may hold the folder chain as names or as { name }, with or without the space.
 * placePath({ space: { name: 'Investors' }, path: ['Pitch decks'] }) → 'Investors › Pitch decks'
 */
export function placeNames(row) {
  const space = row?.space?.name || row?.space_name || '';
  const fromPath = (Array.isArray(row?.path) ? row.path : [])
    .map((p) => (typeof p === 'string' ? p : p?.name))
    .filter(Boolean);
  const folders = fromPath.length ? fromPath : row?.folder?.name ? [row.folder.name] : [];
  if (space && folders[0] === space) folders.shift();
  return space ? [space, ...folders] : folders;
}
export const placePath = (row) => placeNames(row).join(' › ');

/**
 * The folders from the top of a space down to `folderId`, from a space's
 * folder list (GET /spaces/:id folders, each with parent_id). Empty for none.
 * folderChainOf([{ id: 1, parent_id: null }, { id: 2, parent_id: 1 }], 2) → [folder 1, folder 2]
 */
export function folderChainOf(folders, folderId) {
  const byId = new Map((folders || []).map((f) => [String(f.id), f]));
  const chain = [];
  let at = folderId === null || folderId === undefined ? null : byId.get(String(folderId));
  while (at && chain.length < 10) {
    chain.unshift(at);
    at = at.parent_id === null || at.parent_id === undefined ? null : byId.get(String(at.parent_id));
  }
  return chain;
}

/**
 * Whether a document row sits in a limited place: the server's own answer on
 * the row (`limited`, the same test it applies everywhere) when it has one,
 * else `fallback` (what is known of its space; a function or a boolean).
 * rowIsLimited({ limited: false }, true) → false; rowIsLimited({}, true) → true
 */
export function rowIsLimited(row, fallback = true) {
  if (typeof row?.limited === 'boolean') return row.limited;
  return typeof fallback === 'function' ? Boolean(fallback()) : Boolean(fallback);
}

/**
 * The GET /items parameters for a space's or a folder's list. At the top of
 * a space, a filter (a kind, Sharing: Not checked…) looks through its folders
 * too (within=1), so a big import's unchecked documents can be found from the
 * space; without one the space shows its top, as Drive does.
 * listQuery({ spaceId: 4, filters: { sharing: 'UNKNOWN' } })
 * → { space_id: 4, within: 1, sort: 'newest', sharing: 'UNKNOWN', archived: 0 }
 */
export function listQuery({ spaceId, folderId = null, sort = 'newest', filters = {}, archived = false } = {}) {
  const set = Object.fromEntries(Object.entries(filters || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined));
  const folder = folderId !== null && folderId !== undefined && folderId !== '';
  return {
    space_id: spaceId,
    ...(folder ? { folder_id: folderId } : {}),
    ...(!folder && Object.keys(set).length ? { within: 1 } : {}),
    sort,
    ...set,
    archived: archived ? 1 : 0,
  };
}

/** The app's own path: '/taskflow/' → '/taskflow'; '/' or nothing → ''. */
export const appPath = (base) => String(base || '/').replace(/\/+$/, '');

/**
 * The TaskFlow address of a document, keeping the app's own path when it is
 * served below one (a build with VITE_BASE=/taskflow/).
 * taskflowAddress(12, { origin: 'https://example.com', base: '/taskflow/' }) → 'https://example.com/taskflow/library/d/12'
 */
export const taskflowAddress = (id, { origin = '', base = '/' } = {}) => `${origin}${appPath(base)}/library/d/${id}`;

/**
 * The limited-place test, as the server applies it (docs/LIBRARY_PLAN.md,
 * "Limited places"): not everyone who uses the Library can see the place.
 * Its space is Limited or archived, or a folder from the top down to it is
 * more private or archived. A space not known yet counts as limited, so the
 * words never say less than they should.
 * isLimitedPlace({ audience: 'EVERYONE' }, [{ is_private: true }]) → true
 */
export function isLimitedPlace(space, chain = []) {
  if (!space || !space.audience) return true;
  if (space.audience !== 'EVERYONE' || space.archived || space.archived_at) return true;
  return (chain || []).some((f) => f?.is_private || f?.archived || f?.archived_at);
}

// ---------------------------------------------------------------- the clipboard

function legacyCopy(text, env) {
  const doc = env?.document;
  if (!doc?.createElement || !doc.body) return false;
  const box = doc.createElement('textarea');
  box.value = text;
  box.setAttribute('readonly', '');
  box.style.position = 'fixed';
  box.style.opacity = '0';
  doc.body.appendChild(box);
  box.select();
  let ok = false;
  try { ok = Boolean(doc.execCommand?.('copy')); } catch { ok = false; }
  box.remove();
  return ok;
}

/**
 * Writes to the clipboard: rich text and plain text when both are given and
 * the browser can, else plain text. Answers which form was written ('html' or
 * 'plain'), so the screen can say "Your browser copied plain text". Throws
 * when nothing could be written.
 */
export async function writeClipboard({ html = '', plain = '' } = {}, env = globalThis) {
  const nav = env?.navigator;
  if (html && nav?.clipboard?.write && typeof env.ClipboardItem === 'function') {
    try {
      const MakeBlob = env.Blob || Blob;
      await nav.clipboard.write([new env.ClipboardItem({
        'text/html': new MakeBlob([html], { type: 'text/html' }),
        'text/plain': new MakeBlob([plain], { type: 'text/plain' }),
      })]);
      return 'html';
    } catch { /* refused or not supported: plain text below */ }
  }
  if (nav?.clipboard?.writeText) {
    try {
      await nav.clipboard.writeText(plain);
      return 'plain';
    } catch { /* try the old way */ }
  }
  if (legacyCopy(plain, env)) return 'plain';
  throw new Error('Could not copy. Select the link and copy it yourself.');
}

/** A ⋯ menu's width with its margin (styles.css .lib-menu: min-width 210px). */
export const MENU_WIDTH = 218;

/**
 * Whether a menu hangs from its button's left edge (it opens to the right):
 * when asked for and it fits, or when hanging from the right edge would run
 * off the left of the screen. rect: the button's getBoundingClientRect().
 * menuHangsLeft({ left: 155, right: 191 }, { width: 390 }) → true
 */
export function menuHangsLeft(rect, { align = 'right', width = Infinity, menuWidth = MENU_WIDTH } = {}) {
  if (!rect) return align === 'left';
  if (align === 'left') return rect.left + menuWidth <= width || rect.right - menuWidth < 0;
  return rect.right - menuWidth < 0;
}

/**
 * Where a new search starts in its rows (folders are listed first, then
 * documents): its first document, so Ctrl or Shift Enter copies at once;
 * else its first row.
 * firstDocumentRow([{ type: 'folder' }, { type: 'item' }]) → 1
 */
export function firstDocumentRow(rows) {
  const at = (rows || []).findIndex((r) => r?.type === 'item');
  return at >= 0 ? at : 0;
}

/** A phone or a narrow screen: the share sheet and wa.me instead of Gmail and WhatsApp Web. */
export function isPhoneLike(env = globalThis) {
  try {
    if (env?.matchMedia?.('(max-width: 900px)')?.matches) return true;
  } catch { /* no matchMedia */ }
  return /Android|iPhone|iPad|iPod|Mobile/i.test(env?.navigator?.userAgent || '');
}

// ---------------------------------------------------------------- pasting links

const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"'`]+/gi;
const WHOLE_URL = /^https?:\/\/[^\s<>"'`]+$/i;
const MAX_ROWS = 1000;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(text) {
  return String(text || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
    }
    return ENTITIES[code.toLowerCase()] ?? all;
  });
}

// a trailing full stop, comma or unbalanced bracket belongs to the sentence, not the address
function trimUrl(url) {
  let u = url.replace(/[.,;:!?'"»…]+$/, '');
  for (const [open, close] of [['(', ')'], ['[', ']']]) {
    while (u.endsWith(close) && u.split(open).length < u.split(close).length) u = u.slice(0, -1);
  }
  return u.replace(/[.,;:!?'"»…]+$/, '');
}

// Google wraps links in documents it publishes: https://www.google.com/url?q=<the real address>
function unwrapRedirect(url) {
  try {
    const parsed = new URL(url);
    if (/^(www\.)?google\.[a-z.]+$/i.test(parsed.hostname) && parsed.pathname === '/url') {
      const inner = parsed.searchParams.get('q') || parsed.searchParams.get('url');
      if (inner && /^https?:\/\//i.test(inner)) return inner;
    }
  } catch { /* not an address */ }
  return url;
}

function cleanTitle(text) {
  let t = String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:|•·*>]+/, '')
    .replace(/^\d{1,3}[.)]\s+/, '')
    .replace(/[\s\-–—:|•·*(<[]+$/, '')
    .trim();
  // "(see link)": the bracket opened before the link, and closes after it
  if (t.startsWith('(') && !t.includes(')')) t = t.slice(1).trim();
  return t.slice(0, 200);
}

function anchorRows(html) {
  const rows = [];
  if (!html || typeof html !== 'string') return rows;
  // drop what never shows: styles, scripts and comments
  const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script)\b[\s\S]*?<\/\1\s*>/gi, '');
  const anchor = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi;
  for (const m of body.matchAll(anchor)) {
    const url = unwrapRedirect(decodeEntities(m[1] ?? m[2] ?? m[3] ?? '').trim());
    if (!/^https?:\/\//i.test(url)) continue;
    let title = cleanTitle(decodeEntities(m[4].replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '')));
    if (WHOLE_URL.test(title)) title = '';
    rows.push({ title, url });
  }
  return rows;
}

function lineRows(line) {
  const text = line.trim();
  if (!text) return [];
  // [Title](link), as Markdown and some chat apps write it
  const md = [...text.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi)];
  if (md.length) return md.map((m) => ({ title: cleanTitle(m[1]), url: m[2] }));
  // a row copied from a sheet: Title ⇥ link, or link ⇥ Title
  if (text.includes('\t')) {
    const cells = line.split('\t').map((c) => c.trim());
    const urls = cells.filter((c) => WHOLE_URL.test(c));
    if (urls.length === 1) {
      const title = cells.find((c) => c && !WHOLE_URL.test(c)) || '';
      return [{ title: cleanTitle(title), url: trimUrl(urls[0]) }];
    }
    if (urls.length > 1) return urls.map((u) => ({ title: '', url: trimUrl(u) }));
  }
  const found = text.match(URL_IN_TEXT) || [];
  if (!found.length) return [];
  if (found.length > 1) return found.map((u) => ({ title: '', url: trimUrl(u) }));
  // "Title - link", "Title: link", "link - Title", or a bare link
  const url = trimUrl(found[0]);
  const rest = text.replace(found[0], ' ');
  return [{ title: cleanTitle(rest), url }];
}

/**
 * The links in what was pasted, for Add several, in this order: links with
 * their text from the rich clipboard (<a href>Title</a>), then tab-separated
 * rows (Title ⇥ link or link ⇥ Title), then "Title - link" lines, then bare
 * links. The same file twice (by match key) is kept once, in first place; a
 * title found later fills a row that had none. Only http(s) links.
 *
 * parsePastedLinks('', 'Investor deck - https://example.com/deck\nhttps://example.com/mou')
 * → [{ title: 'Investor deck', url: 'https://example.com/deck' }, { title: '', url: 'https://example.com/mou' }]
 */
export function parsePastedLinks(html, text) {
  const rows = [];
  const seen = new Map();
  const add = (row) => {
    if (!row?.url || rows.length >= MAX_ROWS) return;
    const url = row.url.trim();
    if (!/^https?:\/\//i.test(url)) return;
    const key = matchKey(url) || url;
    const existing = seen.get(key);
    if (existing) {
      if (!existing.title && row.title) existing.title = row.title;
      return;
    }
    const kept = { title: row.title || '', url };
    seen.set(key, kept);
    rows.push(kept);
  };
  for (const row of anchorRows(html)) add(row);
  for (const line of String(text || '').split(/\r\n|\r|\n/)) {
    for (const row of lineRows(line)) add(row);
  }
  return rows;
}

/**
 * Whether pasted plain text is links rather than prose: 'one' (open Add),
 * 'several' (open Add several) or null (leave the paste alone).
 * looksLikeLinks('https://example.com/a') → 'one'
 */
export function looksLikeLinks(text) {
  const lines = String(text || '').split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  const withLink = lines.filter((l) => /\bhttps?:\/\/\S/i.test(l)).length;
  if (!withLink || withLink * 2 < lines.length) return null;
  const rows = parsePastedLinks('', text);
  if (!rows.length) return null;
  return rows.length === 1 ? 'one' : 'several';
}

/** Whether an address can be saved, for the paste and drop handlers. */
export const usableLink = (url) => isUsableAddress(url);

// ---------------------------------------------------------------- answers from the server

/**
 * The structured part of a refusal ({ code: 'WIDENS_ACCESS', adds, sample, … }),
 * wherever the server put it: in `details` (TaskFlow's usual shape) or at the top of the body.
 */
export function problemOf(err) {
  if (!err) return null;
  const details = err.details && typeof err.details === 'object' && !Array.isArray(err.details) ? err.details : null;
  if (details?.code) return details;
  if (err.body && typeof err.body === 'object' && err.body.code) return err.body;
  return null;
}

/** A hidden or missing thing (the same 404 for both). */
export const isNotFound = (err) => err?.status === 404;

/**
 * What a version's line says after "Added … on …": when it was superseded,
 * or, for a newer version brought back after it was withdrawn (it comes back
 * as an older one, so the current version stays current), that it is not the
 * current one. Nothing for the current version or a withdrawn one.
 * versionStateWords({ no: 2, superseded_at: '…' }, { no: 1 }) → ' · Not the current version (restored)'
 */
export function versionStateWords(v, current, { formatDate = (d) => String(d) } = {}) {
  if (!v || v.withdrawn_at || !v.superseded_at) return '';
  const no = Number(v.no ?? v.version_no);
  const currentNo = Number(current?.no ?? current?.version_no);
  if (current && Number.isFinite(no) && Number.isFinite(currentNo) && no > currentNo) return ' · Not the current version (restored)';
  return ` · Superseded on ${formatDate(v.superseded_at)}`;
}

/** The Library itself switched off meanwhile (its 404 says so, router.js). */
export const isSwitchedOff = (err) => err?.status === 404 && /switched off/i.test(String(err?.message || ''));

const ACTION_WORDS = {
  ITEM_ADDED: 'Added', ITEM_CREATED: 'Added', ITEM_EDITED: 'Edited', ITEM_UPDATED: 'Edited', ITEM_MOVED: 'Moved',
  ITEM_ARCHIVED: 'Archived', ITEM_RESTORED: 'Restored', VERSION_ADDED: 'New version added', LINK_FIXED: 'Link fixed',
  VERSION_FIXED: 'Link fixed', VERSION_WITHDRAWN: 'Version withdrawn', VERSION_RESTORED: 'Version restored',
  SHARING_RECORDED: 'Sharing recorded', SHARING_CHANGED: 'Sharing recorded', OWNER_CHANGED: 'Owner changed',
  // (4) collections: the history names none of them, only what happened
  COLLECTION_MADE: 'Made a collection', COLLECTION_CHANGED: 'Changed a collection', COLLECTION_ITEM_ADDED: 'Added to a collection',
  COLLECTION_ITEM_REMOVED: 'Taken out of a collection', COLLECTION_REORDERED: 'Reordered a collection',
  COLLECTION_ARCHIVED: 'Archived a collection', COLLECTION_RESTORED: 'Restored a collection',
};

/**
 * One history line in words. The server names places only when the reader
 * can see them ("a place you can't see" otherwise), so names come from the row.
 * activityWords({ action: 'ITEM_MOVED', detail: { from_name: 'Investors', to_name: 'Marketing' } }) → 'Moved from Investors to Marketing'
 */
export function activityWords(row) {
  if (!row) return '';
  if (typeof row.summary === 'string' && row.summary) return row.summary;
  if (typeof row.text === 'string' && row.text) return row.text;
  const action = String(row.action || '');
  const base = ACTION_WORDS[action]
    || (action ? action.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'Changed');
  const d = row.detail || {};
  const from = d.from_name || d.from?.name;
  const to = d.to_name || d.to?.name;
  if (from && to) return `${base} from ${from} to ${to}`;
  if (to) return `${base} to ${to}`;
  return base;
}
