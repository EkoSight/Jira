/** Birthdays on screen: month names, real days, and the words for a date. */
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** The days a month can have (29 for February: a leap-year birthday is real). */
export const daysIn = (month) => (month ? MONTH_DAYS[Number(month) - 1] : 31);

/** "14 August", or "14 August 1994" when the year is known and wanted. */
export function birthdayWords(b, { withYear = false } = {}) {
  if (!b?.month || !b?.day) return '';
  return `${b.day} ${MONTHS[b.month - 1]}${withYear && b.year ? ` ${b.year}` : ''}`;
}

/** "Today", "Tomorrow", or "in 3 days". */
export const inDaysWords = (n) => (n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `in ${n} days`);

/** A form's birthday as the API takes it: nulls when empty. */
export function birthdayBody({ month, day, year }) {
  if (!month || !day) return { month: null, day: null, year: null };
  return { month: Number(month), day: Number(day), year: year ? Number(year) : null };
}

/** "1 year", "5 years". */
export const yearsWords = (n) => `${n} ${Number(n) === 1 ? 'year' : 'years'}`;

/** "14 September 2021" from YYYY-MM-DD, and the work anniversary it gives: { day words, next year, years then }. */
export function anniversaryOf(joiningDate, today) {
  const m = String(joiningDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const [jy, jm, jd] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const [ty, tm, td] = String(today).split('-').map(Number);
  const passed = tm > jm || (tm === jm && td > jd);
  const year = passed ? ty + 1 : ty;
  return { joined: `${jd} ${MONTHS[jm - 1]} ${jy}`, day: `${jd} ${MONTHS[jm - 1]}`, year, years: year - jy };
}

