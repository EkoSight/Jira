import { EXPECTED_SHARING, EXPECTED_SHARING_LABELS, SPACE_COLORS, SPACE_ICONS } from '../../../../shared/libraryStarter.js';
import { Icon } from '../ui.jsx';
import { ChoiceChips } from './FormParts.jsx';

/** The colour names in words (the screens map each to a theme colour that works in dark mode). */
export const COLOR_WORDS = Object.freeze({
  blue: 'Blue', green: 'Green', teal: 'Teal', amber: 'Amber', orange: 'Orange', rose: 'Rose', violet: 'Violet', slate: 'Slate',
});

const ICON_WORDS = {
  folder: 'Folder', note: 'Note', target: 'Target', bulb: 'Idea', wallet: 'Wallet', edit: 'Pen', sparkle: 'Sparkle', search: 'Search',
  flag: 'Flag', pipeline: 'Pipeline', sound: 'Speaker', image: 'Picture', list: 'List', copy: 'Copies', team: 'People', trophy: 'Trophy',
  zap: 'Lightning', calendar: 'Calendar', mail: 'Mail', link: 'Link',
};

/** Icon: one of the space icons, as radio tiles. */
export function IconPicker({ name, value, onChange }) {
  return (
    <fieldset className="lib-chips-field">
      <legend className="small">Icon</legend>
      <div className="lib-icon-pick" role="radiogroup">
        {SPACE_ICONS.map((icon) => (
          <label key={icon} className={`lib-icon-choice ${value === icon ? 'is-active' : ''}`} title={ICON_WORDS[icon] || icon}>
            <input type="radio" name={name} value={icon} checked={value === icon} onChange={() => onChange(icon)} className="lib-sr-only" />
            <Icon name={icon} size={18} />
            <span className="lib-sr-only">{ICON_WORDS[icon] || icon}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Colour: the theme's colour names, never a hex value. */
export function ColorPicker({ name, value, onChange }) {
  return (
    <fieldset className="lib-chips-field">
      <legend className="small">Colour</legend>
      <div className="lib-color-pick" role="radiogroup">
        {SPACE_COLORS.map((c) => (
          <label key={c} className={`lib-color-choice lib-color-${c} ${value === c ? 'is-active' : ''}`}>
            <input type="radio" name={name} value={c} checked={value === c} onChange={() => onChange(c)} className="lib-sr-only" />
            <span className="lib-color-dot" aria-hidden="true" />
            <span>{COLOR_WORDS[c]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** How documents here are expected to be shared at Google or Canva. */
export function ExpectedSharing({ name, value, onChange }) {
  return (
    <ChoiceChips
      name={name}
      legend="Expected sharing at Google / Canva"
      value={value}
      options={EXPECTED_SHARING.map((v) => ({ value: v, label: EXPECTED_SHARING_LABELS[v] }))}
      onChange={onChange}
    />
  );
}

/** Who can see it: Everyone or Limited. */
export function AudienceChips({ name, value, onChange, disabled, legendHidden = false }) {
  return (
    <ChoiceChips
      name={name}
      legend="Who can see it"
      legendHidden={legendHidden}
      value={value}
      options={[{ value: 'EVERYONE', label: 'Everyone' }, { value: 'LIMITED', label: 'Limited' }]}
      onChange={onChange}
      disabled={disabled}
    />
  );
}
