/** Employee ID patterns on screen: what a pattern means, in words, and an example. */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "EKO, the department code (OPS), the year (21) and month (04) of joining, then a 3-digit number counting up within that department and month". */
export function patternWords(template) {
  const t = String(template || '');
  const parts = [];
  const fixed = t.split(/\{(?:DEPT|YYYY|YY|MM|N{1,8})\}/).map((x) => x.replace(/^-|-$/g, '')).filter(Boolean);
  if (fixed.length) parts.push(fixed[0]);
  const dept = /\{DEPT\}/.test(t);
  if (dept) parts.push('the department code (OPS)');
  const year = /\{YYYY\}/.test(t) ? 'the year (2021)' : /\{YY\}/.test(t) ? 'the year (21)' : null;
  const month = /\{MM\}/.test(t) ? 'month (04)' : null;
  if (year && month) parts.push(`${year} and ${month} of joining`);
  else if (year) parts.push(`${year} of joining`);
  else if (month) parts.push(`the ${month} of joining`);
  const n = (t.match(/\{(N{1,8})\}/) || [])[1];
  if (n) {
    const within = [dept ? 'department' : null, month ? 'month' : year ? 'year' : null].filter(Boolean).join(' and ');
    parts.push(within ? `then a ${n.length}-digit number counting up within that ${within}` : `then a ${n.length}-digit running number`);
  }
  return parts.join(', ');
}

/** The month a joining date gives, in words: "April 2021". */
export function monthWords(date) {
  const m = String(date || '').match(/^(\d{4})-(\d{2})/);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
}

/** Whether a pattern needs the joining date, or the department. */
export const usesJoining = (template) => /\{(YYYY|YY|MM)\}/.test(String(template || ''));
export const usesDept = (template) => /\{DEPT\}/.test(String(template || ''));
