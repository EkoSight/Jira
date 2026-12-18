/**
 * Company library, phase 4: the words and limits the server and the screens
 * share for Collections and for "Also linked from" (docs/LIBRARY.md).
 *
 * A collection is a named group of documents inside one space ("Investor
 * pack"). It is not an outside link: TaskFlow keeps no files and makes no
 * link for people outside the company. Each reader sees only the documents
 * in it that they can see where those documents sit.
 */

export const COLLECTION_NAME_MAX = 80;
export const COLLECTION_DESCRIPTION_MAX = 500;
/** Documents in one collection at most. */
export const COLLECTION_ITEMS_MAX = 100;
/** Live (not archived) collections in one space at most. */
export const COLLECTIONS_PER_SPACE = 50;

/**
 * Why a collection's name or description cannot be saved, or null.
 * collectionTextProblem({ name: 'Investor pack' }) → null
 * collectionTextProblem({ name: 'See https://example.com' }) → 'Leave web addresses out of the name'
 */
export function collectionTextProblem({ name, description } = {}) {
  if (name !== undefined) {
    const n = typeof name === 'string' ? name.trim() : '';
    if (!n) return 'Give the collection a name';
    if (n.length > COLLECTION_NAME_MAX) return `Keep the name to ${COLLECTION_NAME_MAX} characters`;
    if (n.includes('://')) return 'Leave web addresses out of the name';
  }
  if (description !== undefined && description !== null) {
    const d = typeof description === 'string' ? description.trim() : '';
    if (d.length > COLLECTION_DESCRIPTION_MAX) return `Keep the description to ${COLLECTION_DESCRIPTION_MAX} characters`;
    if (d.includes('://')) return 'Leave web addresses out of the description';
  }
  return null;
}

/**
 * "4 documents", "1 document", "No documents": always the reader's own count
 * (documents they cannot see are never counted).
 */
export function documentCount(n) {
  const k = Number(n) || 0;
  if (k <= 0) return 'No documents';
  return k === 1 ? '1 document' : `${k} documents`;
}

// ---------------------------------------------------------------- Also linked from

/**
 * The places in TaskFlow that keep a link in a column of its own, and the
 * words for each. Free-text bodies (notes, comments, descriptions) are not
 * read. Each place is shown as its record, through that record's own rule.
 */
export const ALSO_LINKED_PLACES = Object.freeze({
  TASK_ATTACHMENT: 'Attached link',
  TASK_EVIDENCE: 'Outcome evidence',
  ORG_LINKS: 'In its links',
  ORG_SHARED_LINKS: 'In its links, from the shared library',
  AGREEMENT: 'Agreement link',
  PROPOSAL: 'Proposal',
  ORDER: 'Order',
  INVOICE: 'Invoice',
  PAYMENT: 'Payment',
  REQUIREMENT: 'Requirement evidence',
  APPLICATION_PAGE: 'Opportunity page',
  APPLICATION_SUBMITTED: 'Submitted link',
  MEETING: 'Meeting link',
});

/** The words for where a link was found. alsoLinkedWhere('AGREEMENT') → 'Agreement link' */
export const alsoLinkedWhere = (code) => ALSO_LINKED_PLACES[code] || 'A saved link';
