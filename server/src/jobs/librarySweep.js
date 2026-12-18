import { query } from '../db/pool.js';

/**
 * The Library's nightly sweep: each person's own Recent keeps 90 days
 * (docs/LIBRARY_PLAN.md, question 8), so library_opens rows older than that
 * are removed. This and a person's own unstar are the only removals the
 * Library makes at run time. It runs whether or not the Library is switched
 * on, because the 90 days are a promise about personal data.
 */
export const OPENS_KEEP_DAYS = 90;

let lastDay = null;

export async function runLibrarySweep({ force = false, now = new Date() } = {}) {
  const day = now.toISOString().slice(0, 10);
  if (!force && lastDay === day) return { skipped: 'already_today', removed: 0 };
  const { rowCount } = await query('DELETE FROM library_opens WHERE day < CURRENT_DATE - $1::int', [OPENS_KEEP_DAYS]);
  lastDay = day;
  return { removed: rowCount };
}
