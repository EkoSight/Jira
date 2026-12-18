import { Icon } from '../ui.jsx';
import MenuButton from './MenuButton.jsx';
import { useItemActions } from './useItemActions.js';

/**
 * Copy link ▾: the button copies the document's clean address (plain text,
 * as Drive's and Canva's own Copy link do); the menu offers the TaskFlow link
 * for colleagues, which opens only for people who can already see it.
 * (1b adds the slideshow, Make a copy, PDF and download variants to the menu.)
 */
export default function CopyLinkButton({ item, className = 'btn btn-sm' }) {
  const actions = useItemActions();
  const hasLink = Boolean(actions.link(item));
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
        ]}
      />
    </span>
  );
}
