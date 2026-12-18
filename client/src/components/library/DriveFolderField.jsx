import { DRIVE_FOLDER_HINT, driveFolderProblem } from '../../lib/libraryDates.js';
import { Field } from '../ui.jsx';

/**
 * (1b) Also in Drive: the space's or folder's own Google Drive folder. Only a
 * Drive folder's address is taken; anything else is said in plain words as
 * it is typed, before saving. TaskFlow never opens the address.
 *
 * Props: { id, value, onChange, error (from saving) }
 */
export default function DriveFolderField({ id, value, onChange, error = null, label = 'Also in Drive (optional)' }) {
  const problem = error || driveFolderProblem(value);
  return (
    <Field label={label} hint={DRIVE_FOLDER_HINT} error={problem}>
      <input
        id={id}
        className="input"
        type="url"
        inputMode="url"
        value={value}
        maxLength={2048}
        onChange={(e) => onChange(e.target.value)}
        placeholder="https://drive.google.com/drive/folders/…"
        autoComplete="off"
        aria-invalid={problem ? 'true' : undefined}
      />
    </Field>
  );
}
