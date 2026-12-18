import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../ui.jsx';
import { menuHangsLeft } from '../../lib/library.js';

/**
 * A small menu behind a button (the ⋯ on a row, Copy link ▾). Arrow keys move,
 * Enter or Space chooses, Escape closes and puts the focus back on the button.
 *
 * items: [{ label, onSelect?, href?, hint?, icon?, tone?: 'danger' }] (falsy entries are skipped).
 * An item with href is a link that opens in a new tab, telling the other site nothing.
 */
export default function MenuButton({ label, icon = 'more', text, items, className = 'btn btn-ghost btn-icon btn-sm', align = 'right', tabIndex, onOpenChange }) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  // which edge the menu hangs from: the button's right edge unless that runs off the screen's left
  const [left, setLeft] = useState(align === 'left');
  const button = useRef(null);
  const menu = useRef(null);
  const id = useId();
  const list = (items || []).filter(Boolean);

  const setOpenBoth = (next) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  const close = (refocus = true) => {
    setOpenBoth(false);
    if (refocus) requestAnimationFrame(() => button.current?.focus());
  };

  useEffect(() => {
    if (!open) return undefined;
    // the first item takes the focus; a click anywhere else closes
    requestAnimationFrame(() => menu.current?.querySelector('[role="menuitem"]')?.focus());
    const away = (e) => {
      if (!menu.current?.contains(e.target) && !button.current?.contains(e.target)) setOpenBoth(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (e) => {
    e.stopPropagation();
    if (!open && button.current) {
      const rect = button.current.getBoundingClientRect();
      setUp(rect.bottom + 40 * list.length + 24 > window.innerHeight && rect.top > 40 * list.length + 24);
      setLeft(menuHangsLeft(rect, { align, width: window.innerWidth }));
    }
    setOpenBoth(!open);
  };

  const onKey = (e) => {
    const entries = [...(menu.current?.querySelectorAll('[role="menuitem"]') || [])];
    const at = entries.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      // only the menu closes, not the dialog around it
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      entries[(at + step + entries.length) % entries.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      entries[e.key === 'Home' ? 0 : entries.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  const choose = (item) => (e) => {
    e.stopPropagation();
    // the focus goes back to the button before the item runs, so a dialog it
    // opens finds the button (not the menu item, which is about to go) and
    // gives the focus back to it when it closes
    if (!item.href) button.current?.focus();
    close(false);
    item.onSelect?.(e);
  };

  if (!list.length) return null;
  return (
    <span className="lib-menu-wrap" onClick={(e) => e.stopPropagation()}>
      <button
        ref={button}
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={text ? undefined : label}
        title={label}
        tabIndex={tabIndex}
        onClick={toggle}
        onKeyDown={(e) => {
          if ((e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') && !open) { e.preventDefault(); e.stopPropagation(); toggle(e); }
        }}
      >
        {icon && <Icon name={icon} size={16} />}
        {text}
      </button>
      {open && (
        <div ref={menu} id={id} role="menu" aria-label={label} className={`lib-menu ${left ? 'is-left' : ''} ${up ? 'is-up' : ''}`} onKeyDown={onKey}>
          {list.map((item) => (item.href ? (
            <a key={item.label} role="menuitem" tabIndex={-1} className={`lib-menu-item ${item.tone === 'danger' ? 'is-danger' : ''}`}
              href={item.href} target={item.sameTab ? undefined : '_blank'} rel="noopener noreferrer" onClick={choose(item)}>
              {item.icon && <Icon name={item.icon} size={14} />}
              <span className="grow">{item.label}{item.hint && <span className="lib-menu-hint">{item.hint}</span>}</span>
            </a>
          ) : (
            <button key={item.label} type="button" role="menuitem" tabIndex={-1} className={`lib-menu-item ${item.tone === 'danger' ? 'is-danger' : ''}`}
              onClick={choose(item)}>
              {item.icon && <Icon name={item.icon} size={14} />}
              <span className="grow">{item.label}{item.hint && <span className="lib-menu-hint">{item.hint}</span>}</span>
            </button>
          )))}
        </div>
      )}
    </span>
  );
}
