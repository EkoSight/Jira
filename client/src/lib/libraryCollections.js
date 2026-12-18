/**
 * Company library, phase 4: pure helpers for Collections and "Also linked
 * from" (docs/LIBRARY.md). Nothing here sends anything: each builds the text
 * or the address the person's own app opens.
 *
 * A collection holds only the documents the reader can see (the server
 * leaves the rest out), so everything here works on the rows it was given.
 */
import { copyForEmail, linkOf, rowIsLimited } from './library.js';
import { documentCount } from '../../../shared/libraryCollections.js';

export { COLLECTION_DESCRIPTION_MAX, COLLECTION_ITEMS_MAX, COLLECTION_NAME_MAX, collectionTextProblem, documentCount } from '../../../shared/libraryCollections.js';

/** A collection's page. collectionPath({ id: 4, space: { id: 2 } }) → '/library/s/2/c/4' */
export const collectionPath = (coll) => `/library/s/${coll?.space?.id ?? coll?.space_id}/c/${coll?.id}`;

/** Copy for email of every document shown: the existing block, several at once. */
export const collectionForEmail = (items) => copyForEmail(items || []);

/**
 * Copy links: one clean address per line, in the collection's order;
 * documents without a link are left out and counted.
 * collectionLinks([{ version: { url: 'https://example.com/a' } }, { version: null }])
 *   → { plain: 'https://example.com/a', count: 1, skipped: 1 }
 */
export function collectionLinks(items) {
  const links = [];
  let skipped = 0;
  for (const item of items || []) {
    const link = linkOf(item?.version);
    if (link) links.push(link); else skipped += 1;
  }
  return { plain: links.join('\n'), count: links.length, skipped };
}

/**
 * The text a share gets: the collection's name, then "Title: link" per
 * document. → { subject, body, count, skipped }
 * shareText('Sample Investor pack', [{ title: 'Sample deck', version: { url: 'https://example.com/d' } }])
 *   → { subject: 'Sample Investor pack', body: 'Sample Investor pack\n\nSample deck: https://example.com/d', count: 1, skipped: 0 }
 */
export function shareText(name, items) {
  const subject = String(name || '').trim() || 'Documents';
  const lines = [];
  let skipped = 0;
  for (const item of items || []) {
    const link = linkOf(item?.version);
    if (!link) { skipped += 1; continue; }
    lines.push(`${String(item.title || '').trim() || 'Untitled'}: ${link}`);
  }
  return { subject, body: `${subject}\n\n${lines.join('\n')}`, count: lines.length, skipped };
}

/** A new Gmail message in this browser, with every link in the body. */
export function collectionGmailUrl(name, items) {
  const { subject, body } = shareText(name, items);
  return `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** The device's own email app. */
export function collectionMailtoUrl(name, items) {
  const { subject, body } = shareText(name, items);
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\n/g, '\r\n'))}`;
}

/** The person's own WhatsApp (never TaskFlow's number); the name in bold. */
export function collectionWhatsappUrl(name, items, { phone = false } = {}) {
  const { subject, body } = shareText(name, items);
  const text = `*${subject.replace(/\*/g, '')}*${body.slice(subject.length)}`;
  return `${phone ? 'https://wa.me/' : 'https://web.whatsapp.com/send'}?text=${encodeURIComponent(text)}`;
}

/** How many of the documents sit in a limited place (the Share window says more then). */
export const limitedCount = (items) => (items || []).filter((i) => rowIsLimited(i, true)).length;

/**
 * The words above a collection's share buttons, or null when every document
 * sits where everyone who uses the Library can see it.
 */
export function limitedWords(items) {
  const n = limitedCount(items);
  if (!n) return null;
  const which = n === (items || []).length ? (n === 1 ? 'It sits' : 'They sit') : `${n} of them sit`;
  return `${which} in a limited place. People outside the company can open a link only if it is shared with them at Google or Canva.`;
}

/**
 * A new order with one document moved by `by` places (−1 up, +1 down), or
 * the same order at the ends. moveBy([1, 2, 3], 3, -1) → [1, 3, 2]
 */
export function moveBy(ids, id, by) {
  const list = [...(ids || [])];
  const at = list.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= list.length) return list;
  list.splice(at, 1);
  list.splice(to, 0, id);
  return list;
}

/** Search results not already in the collection, for Add documents. */
export const notIn = (rows, items) => {
  const have = new Set((items || []).map((i) => i.id));
  return (rows || []).filter((r) => !have.has(r.id));
};

/** A collection's line under its name: "3 documents · For Example Capital". */
export function collectionLine(coll) {
  return [documentCount(coll?.count), coll?.description].filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------- Also linked from

/**
 * The line under a record found in "Also linked from": where its link is,
 * and whether it is an older version's address.
 * alsoLinkedLine({ where_words: ['Attached link'], current: false }) → 'Attached link · an older version'
 */
export function alsoLinkedLine(hit) {
  const where = (hit?.where_words || []).join(', ');
  return [where, hit && hit.current === false ? 'an older version' : null].filter(Boolean).join(' · ');
}
