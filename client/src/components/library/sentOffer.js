import { useEffect, useSyncExternalStore } from 'react';

/**
 * "Did you send it? Record it" (plan, "Copy, share and Gmail"): after Copy
 * link, Copy for email, Gmail, Email, WhatsApp or Share, a small line offers
 * to record that the document was sent. This is the one place that line's
 * offer lives, so it reaches the line wherever the action happened: on a
 * library page, in a document's panel (which shows it in place) or in the
 * Ctrl K finder, which has closed by then (Layout shows it then).
 *
 * Nothing is recorded until the person fills in the small form; TaskFlow
 * never sends anything.
 */

let offer = null; // { key, item: { id, title, version }, channel }
let recorded = 0; // bumped after a record is saved, so an open panel reloads its list
let counter = 0;
const inline = new Map(); // item id → how many panels show the line in place
const listeners = new Set();
const emit = () => { for (const fn of listeners) fn(); };
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

/** Offers the line for one document; a new offer replaces the last one. */
export function offerRecord(item, channel = 'OTHER') {
  if (!item?.id) return;
  counter += 1;
  offer = {
    key: counter,
    item: { id: item.id, title: item.title || '', version: item.version ? { id: item.version.id ?? null, label: item.version.label ?? null, no: item.version.no ?? null } : null },
    channel,
  };
  emit();
}

/** Takes the line away (dismissed, recorded, or another document opened). */
export function clearOffer(key) {
  if (!offer || (key !== undefined && offer.key !== key)) return;
  offer = null;
  emit();
}

/** Takes the line away when it is about this document (its panel closed). */
export function clearOfferFor(itemId) {
  if (!offer || String(offer.item.id) !== String(itemId)) return;
  offer = null;
  emit();
}

/** Says a record was saved: the panels showing that document load its list again. */
export function recordedOne() {
  recorded += 1;
  emit();
}

const snapshot = () => offer;
const recordedSnapshot = () => recorded;
const inlineSnapshot = () => inline;
let inlineVersion = 0;
const inlineVersionSnapshot = () => inlineVersion;

/** The current offer, or null. */
export const useSentOffer = () => useSyncExternalStore(subscribe, snapshot, snapshot);

/** A number that changes after every saved record. */
export const useRecordedCount = () => useSyncExternalStore(subscribe, recordedSnapshot, recordedSnapshot);

/**
 * A document's panel shows the line itself, in place, while it is open (a
 * line outside the panel could not be reached with the keyboard, because the
 * panel keeps Tab inside it). The line outside is then left out.
 */
export function useInlineOffer(itemId) {
  useEffect(() => {
    if (!itemId) return undefined;
    const id = String(itemId);
    inline.set(id, (inline.get(id) || 0) + 1);
    inlineVersion += 1;
    emit();
    return () => {
      const n = (inline.get(id) || 1) - 1;
      if (n > 0) inline.set(id, n); else inline.delete(id);
      inlineVersion += 1;
      emit();
    };
  }, [itemId]);
}

/** The offer the line outside the panels shows: none while a panel shows it in place. */
export function useOutsideOffer() {
  const current = useSentOffer();
  useSyncExternalStore(subscribe, inlineVersionSnapshot, inlineVersionSnapshot);
  if (!current) return null;
  return inlineSnapshot().has(String(current.item.id)) ? null : current;
}
