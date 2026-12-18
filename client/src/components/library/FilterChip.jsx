/**
 * A filter as a chip: a small select whose first choice is the filter's name
 * ("Kind"), showing the chosen value once one is picked.
 * options: [{ value, label }] or groups [{ label, options: [...] }].
 */
export default function FilterChip({ label, value, onChange, options }) {
  const on = value !== '' && value !== null && value !== undefined;
  return (
    <label className={`lib-chip ${on ? 'is-on' : ''}`}>
      <select value={on ? String(value) : ''} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        <option value="">{label}</option>
        {options.map((o) => (o.options ? (
          <optgroup key={o.label} label={o.label}>
            {o.options.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
          </optgroup>
        ) : (
          <option key={o.value} value={o.value}>{o.label}</option>
        )))}
      </select>
    </label>
  );
}
