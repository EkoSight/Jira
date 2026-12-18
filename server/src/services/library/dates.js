/**
 * The dates that matter for a document (docs/LIBRARY_PLAN.md, "Kinds", and
 * Coming up), on the server. The rule itself is written once, in
 * shared/libraryKinds.js (DATE_SOURCES, DATE_SOURCE_KINDS, datesAhead,
 * nextDate); this module only turns it into SQL, so lists, search, Coming
 * up, has_date_within and sort=date agree with the next_date on every row.
 *
 * "Today" is the company's day (Settings → organisation time zone), not the
 * server's, so a date never turns over at the wrong midnight.
 */
import { DATE_SOURCE_KINDS } from '../../../../shared/libraryKinds.js';
import { dateIn, orgCalendar } from '../availability.js';

/** The company's day as 'YYYY-MM-DD', worked out once per request and kept on the scope. */
export async function companyDay(scope) {
  if (scope?.today) return scope.today;
  const { timezone } = await orgCalendar();
  const day = dateIn(timezone);
  if (scope) scope.today = day;
  return day;
}

/**
 * SQL for a document's next date (a DATE, or NULL when none is today or
 * later), the same rule as nextDate() in shared/libraryKinds.js. `today` is
 * the placeholder of a 'YYYY-MM-DD' parameter already pushed. Pushes four
 * parameters (the kind lists).
 * nextDateSql(params, '$3') → 'LEAST(CASE WHEN i.kind = ANY($4::text[]) … END, …)'
 */
export function nextDateSql(params, today, alias = 'i') {
  const kinds = (source) => { params.push([...DATE_SOURCE_KINDS[source]]); return `$${params.length}::text[]`; };
  const t = `${today}::date`;
  const fee = `(${alias}.details->>'next_fee_due')`;
  return `LEAST(
      CASE WHEN ${alias}.kind = ANY(${kinds('notice_on')}) AND ${alias}.notice_days IS NOT NULL AND ${alias}.expires_on IS NOT NULL
                AND ${alias}.expires_on - ${alias}.notice_days >= ${t} THEN ${alias}.expires_on - ${alias}.notice_days END,
      CASE WHEN ${alias}.kind = ANY(${kinds('expires_on')}) AND ${alias}.expires_on >= ${t} THEN ${alias}.expires_on END,
      CASE WHEN ${alias}.kind = ANY(${kinds('review_on')}) AND ${alias}.review_on >= ${t} THEN ${alias}.review_on END,
      CASE WHEN ${alias}.kind = ANY(${kinds('next_fee_due')}) AND ${fee} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           THEN CASE WHEN ${fee}::date >= ${t} THEN ${fee}::date END END
    )`;
}

/**
 * The places whose documents the home page's Featured, New and Coming up
 * show: visible ones whose space and folders are not archived (an archived
 * place is only for its managers, and not news). Pushes two parameters.
 */
export function livePlaceSql(scope, params, alias = 'i') {
  const spaces = scope.spaceIds.filter((id) => !scope.spaceRows.get(id)?.archived);
  const folders = [];
  for (const f of scope.folders.values()) {
    let x = f;
    let archived = false;
    while (x) {
      if (x.archived) { archived = true; break; }
      x = x.parent_id ? scope.folders.get(x.parent_id) : null;
    }
    if (!archived) folders.push(f.id);
  }
  params.push(spaces, folders);
  return `(${alias}.space_id = ANY($${params.length - 1}::int[]) AND (${alias}.folder_id IS NULL OR ${alias}.folder_id = ANY($${params.length}::int[])))`;
}
