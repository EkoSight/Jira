import { formatDate, deadlineClock } from '../../lib/format.js';
import { NOTICE_LABEL } from '../../../../shared/libraryKinds.js';
import { dateBadge, noticeShown } from '../../lib/libraryDates.js';
import { Badge, Field } from '../ui.jsx';

/** A stored day (YYYY-MM-DD) in words, the same day wherever the device is: '2026-12-28' → '28 Dec'. */
export const formatDay = (value) => (value && /^\d{4}-\d{2}-\d{2}/.test(value) ? formatDate(`${String(value).slice(0, 10)}T12:00:00Z`) : formatDate(value));

/** The company's today (its time zone, as task deadlines use). */
export const companyToday = () => deadlineClock().today;

/**
 * A row's date badge (1b): amber when its next date is within 30 days, the
 * critical tone once a date that matters has gone by. Nothing otherwise.
 * `always` (Coming up) shows the next date however far it is.
 */
export function DateBadge({ item, always = false }) {
  const badge = dateBadge(item, { today: companyToday(), formatDay, always });
  if (!badge) return null;
  return (
    <span className="lib-date-badge">
      <Badge tone={badge.tone === 'neutral' ? 'neutral' : badge.tone} title={badge.title}>{badge.text}</Badge>
    </span>
  );
}

/**
 * Some of a kind's extra fields (kindFields), as form boxes under the kind's
 * own labels ("Ends on" for an MOU, "Valid until" for a trademark). With
 * `showNotice`, the worked-out "Renew or give notice by" follows, read-only:
 * it is never typed.
 *
 * Props: { idPrefix, kind, fields, values, onChange(key, value), error: { field, text } | null, showNotice }
 */
export default function KindFields({ idPrefix, kind, fields, values, onChange, error = null, showNotice = false }) {
  if (!fields.length) return null;
  const notice = showNotice ? noticeShown(kind, values) : null;
  const hasNotice = showNotice && fields.some((f) => f.key === 'notice_days');
  return (
    <div className="lib-form-row lib-kind-fields">
      {fields.map((field) => {
        const id = `${idPrefix}-${field.key}`;
        const bad = error?.field === field.key;
        const common = {
          id,
          className: `input${field.type === 'number' ? ' lib-narrow' : ''}`,
          value: values[field.key] ?? '',
          onChange: (e) => onChange(field.key, e.target.value),
          'aria-invalid': bad ? 'true' : undefined,
          autoComplete: 'off',
        };
        return (
          <Field key={field.key} label={`${field.label} (optional)`} error={bad ? error.text : null}
            hint={field.key === 'notice_days' ? 'How long before it ends notice must be given' : undefined}>
            {field.type === 'date' && <input {...common} type="date" min="1900-01-01" max="2999-12-31" />}
            {field.type === 'number' && <input {...common} type="number" inputMode="numeric" min={0} max={3650} step={1} />}
            {field.type === 'text' && <input {...common} type="text" maxLength={field.max || 200} />}
          </Field>
        );
      })}
      {hasNotice && (
        <div className="field lib-notice-field">
          <span className="lib-notice-label" id={`${idPrefix}-notice`}>{NOTICE_LABEL}</span>
          <output className="lib-notice-value" aria-labelledby={`${idPrefix}-notice`} aria-live="polite">
            {notice ? formatDay(notice) : 'Worked out from Ends on and the notice period'}
          </output>
        </div>
      )}
    </div>
  );
}
