/**
 * WhatsApp chat sync, Part D (extension 2.1): "Fetch WhatsApp chat" on a lead.
 *
 * A salesperson presses the button on a lead; TaskFlow keeps a request for
 * that lead's numbers for the person's own WhatsApp Web extension, which asks
 * for requests while it reads all chats, reads that one chat through WA-JS,
 * sends it through the usual /check and /messages, and reports back counts and
 * one reason code. Nothing else is kept: no text, and the numbers only until
 * the request is finished.
 *
 * In memory (one server process), like the extension's rate limit: a request
 * waits at most 15 minutes, a finished one is shown for an hour.
 */
const WAIT_MS = 15 * 60000;
const RETAKE_MS = 3 * 60000; // taken but never answered (the tab closed): offered again
const SHOW_MS = 60 * 60000;
const PER_USER = 20;

export const FETCH_REASONS = ['COPIED', 'ALREADY', 'NOT_FOUND', 'NO_NUMBER', 'NOT_A_LEAD', 'DO_NOT_SYNC', 'OWN_NUMBER', 'NOT_ALL_CHATS', 'BUSY', 'FAILED'];

const fetches = new Map(); // id → { id, userId, leadId, numbers, state, at, takenAt, sessionId, result, doneAt }
let seq = 0;

function sweep(now = Date.now()) {
  for (const [id, f] of fetches) {
    if ((f.state === 'WAITING' || f.state === 'TAKEN') && now - f.at > WAIT_MS) { f.state = 'EXPIRED'; f.doneAt = now; }
    if (f.doneAt && now - f.doneAt > SHOW_MS) fetches.delete(id);
  }
}

/** A new request for one lead's numbers, replacing an unfinished one for the same lead and person. */
export function queueFetch(userId, leadId, numbers, now = Date.now()) {
  sweep(now);
  for (const f of fetches.values()) {
    if (f.userId === userId && f.leadId === leadId && (f.state === 'WAITING' || f.state === 'TAKEN')) { f.state = 'REPLACED'; f.doneAt = now; }
  }
  const open = [...fetches.values()].filter((f) => f.userId === userId && (f.state === 'WAITING' || f.state === 'TAKEN'));
  if (open.length >= PER_USER) {
    const oldest = open.sort((a, b) => a.at - b.at)[0];
    oldest.state = 'EXPIRED';
    oldest.doneAt = now;
  }
  seq += 1;
  const f = { id: seq, userId, leadId, numbers: [...new Set(numbers)].slice(0, 2), state: 'WAITING', at: now, takenAt: null, sessionId: null, result: null, doneAt: null };
  fetches.set(f.id, f);
  return f;
}

/** The requests waiting for this sign-in's person (marked as taken by it). */
export function takeFetches(ctx, now = Date.now()) {
  sweep(now);
  const out = [];
  for (const f of fetches.values()) {
    if (f.userId !== ctx.user.id) continue;
    const retake = f.state === 'TAKEN' && now - f.takenAt > RETAKE_MS;
    if (f.state !== 'WAITING' && !retake) continue;
    f.state = 'TAKEN';
    f.takenAt = now;
    f.sessionId = ctx.session.id;
    out.push({ id: f.id, numbers: f.numbers });
  }
  return out;
}

/** The extension's answer: counts and one reason. Only the sign-in that took it may answer. */
export function fetchDone(ctx, id, result, now = Date.now()) {
  const f = fetches.get(Number(id));
  if (!f || f.userId !== ctx.user.id || f.sessionId !== ctx.session.id || f.state !== 'TAKEN') return { ok: false };
  const n = (x) => (Number.isFinite(x) && x >= 0 ? Math.min(Math.floor(x), 100000) : 0);
  f.result = { reason: FETCH_REASONS.includes(result.reason) ? result.reason : 'FAILED', found: result.found === true, messages: n(result.messages), copied: n(result.copied) };
  f.state = 'DONE';
  f.doneAt = now;
  f.numbers = []; // not kept once finished
  return { ok: true };
}

/** The person's latest request for a lead, for the lead page. */
export function fetchStatus(userId, leadId, now = Date.now()) {
  sweep(now);
  let last = null;
  for (const f of fetches.values()) if (f.userId === userId && f.leadId === leadId && f.state !== 'REPLACED' && (!last || f.at > last.at)) last = f;
  if (!last) return null;
  return { id: last.id, state: last.state, result: last.result, at: new Date(last.at).toISOString(), done_at: last.doneAt ? new Date(last.doneAt).toISOString() : null };
}

/**
 * The lead whose "Fetch WhatsApp chat" this sign-in is reading for this
 * number now (the chat is stored there), or null.
 */
export function pinnedLead(ctx, number, now = Date.now()) {
  sweep(now);
  let pick = null;
  for (const f of fetches.values()) {
    if (f.state === 'TAKEN' && f.userId === ctx.user.id && f.sessionId === ctx.session.id && f.numbers.includes(number) && (!pick || f.takenAt > pick.takenAt)) pick = f;
  }
  return pick ? pick.leadId : null;
}

export const resetFetches = () => { fetches.clear(); };
