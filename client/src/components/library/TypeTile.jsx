import { linkTile } from '../../../../shared/libraryLinks.js';
import { typeName } from '../../lib/library.js';

/**
 * A plain coloured square with a short mark in the provider's familiar colour
 * (blue Docs, green Sheets, yellow Slides, red PDF…). Not a logo, and never
 * alone: the type name is always written beside it, so it is hidden from
 * screen readers.
 */
export default function TypeTile({ version, linkType, size = 32 }) {
  const none = version !== undefined && (!version || !version.url);
  const tile = linkTile(linkType ?? version?.link_type);
  const mark = none ? '–' : tile.mark;
  return (
    <span
      className={`lib-tile lib-tone-${none ? 'none' : tile.tone}`}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * (mark.length > 2 ? 0.3 : 0.36))) }}
      aria-hidden="true"
    >
      {mark}
    </span>
  );
}

/** The tile and the type name together ("Google Slides"). */
export function TypeLabel({ version, size = 18, className = '' }) {
  return (
    <span className={`lib-type ${className}`}>
      <TypeTile version={version} size={size} />
      <span className="lib-type-name">{typeName(version)}</span>
    </span>
  );
}
