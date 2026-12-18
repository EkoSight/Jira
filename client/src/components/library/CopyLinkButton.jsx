import { Icon } from '../ui.jsx';
import { VARIANT_NOTE, variantChoices } from '../../lib/libraryDates.js';
import MenuButton from './MenuButton.jsx';
import { useItemActions } from './useItemActions.js';

/**
 * Copy link ▾: the button copies the document's clean address (plain text,
 * as Drive's and Canva's own Copy link do); the menu offers the TaskFlow link
 * for colleagues, which opens only for people who can already see it, and
 * (1b) the Google variants of the address: a slideshow link for Slides, a
 * "Make a copy" and a PDF download link for Docs, Sheets and Slides, a
 * preview and a direct download link for Drive files. They are worked out
 * from the saved address (nothing is fetched) and open only for people
 * Google already lets open the file.
 */
export default function CopyLinkButton({ item, className = 'btn btn-sm' }) {
  const actions = useItemActions();
  const hasLink = Boolean(actions.link(item));
  const variants = hasLink ? variantChoices(item?.version) : [];
  return (
    <span className="lib-split">
      <button type="button" className={`${className} lib-split-main`} onClick={() => actions.copyLink(item)} disabled={!hasLink}>
        <Icon name="link" size={14} /> Copy link
      </button>
      <MenuButton
        label="More ways to copy the link"
        icon="chevron"
        className={`${className} lib-split-more`}
        items={[
          { label: 'TaskFlow link (for colleagues)', hint: 'Opens here, only for people who can see it', onSelect: () => actions.copyTaskflowLink(item) },
          ...variants.map((v) => ({ label: v.label, hint: VARIANT_NOTE, onSelect: () => actions.copyVariant(item, v) })),
        ]}
      />
    </span>
  );
}
