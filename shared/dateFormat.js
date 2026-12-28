const formatters = new Map();

/**
 * A shared Intl.DateTimeFormat for this locale and these options. Each one holds
 * native memory the garbage collector cannot see, so building one per row makes
 * the process grow far beyond its heap. Never pass a time zone that has not been
 * validated: every distinct one is kept.
 */
export function dateFormat(locale, options) {
  const key = JSON.stringify([locale, options]);
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, formatter);
  }
  return formatter;
}

/** The date and time formatter behind `date.toLocaleString(locale, { timeZone })`. */
export const dateTimeFormat = (locale, timeZone) => dateFormat(locale, {
  timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
});
