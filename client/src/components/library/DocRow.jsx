import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { formatDate } from '../../lib/format.js';
import { isPhoneLike, placePath, typeName, versionWords } from '../../lib/library.js';
import { kindLabel } from '../../../../shared/libraryKinds.js';
import { Avatar, Badge, Icon } from '../ui.jsx';
import MenuButton from './MenuButton.jsx';
import ShareMenu from './ShareMenu.jsx';
import TypeTile from './TypeTile.jsx';
import { LockBadge } from './Locks.jsx';
import { DateBadge } from './KindFields.jsx';
import { useItemActions } from './useItemActions.js';

/**
 * Where a document's panel opens: over the page you are on (it stays behind
 * the panel, so closing it brings you back to the same place).
 */
export function usePanelLink() {
  const location = useLocation();
  const background = location.state?.background || location;
  return (id) => ({ to: `/library/d/${id}`, state: { background } });
}

/** Draft grey, Current nothing, Archived muted. */
export function StatusBadge({ item }) {
  if (item.archived) return <Badge>Archived</Badge>;
  if (item.status === 'DRAFT') return <Badge>Draft</Badge>;
  return null;
}

/** Chosen by the space's managers to show first. */
export function FeaturedBadge() {
  return <Badge tone="brand" title="Featured by the space's managers">Featured</Badge>;
}

/** Your own star. Pressing it again takes it away. */
export function StarButton({ item, onChange, className = 'btn btn-ghost btn-icon btn-sm' }) {
  const toast = useToast();
  const [starred, setStarred] = useState(Boolean(item.starred));
  const [busy, setBusy] = useState(false);
  // a fresh copy of the document (a reload, a star given elsewhere) wins
  useEffect(() => setStarred(Boolean(item.starred)), [item.id, item.starred]);
  const toggle = async (e) => {
    e.stopPropagation();
    const next = !starred;
    setStarred(next);
    setBusy(true);
    try {
      await (next ? api.library.star(item.id) : api.library.unstar(item.id));
      onChange?.(next);
    } catch (err) {
      setStarred(!next);
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className={`${className} lib-star ${starred ? 'is-on' : ''}`} onClick={toggle} disabled={busy}
      aria-pressed={starred} aria-label={`Star ${item.title}`} title={starred ? 'Starred: press to take the star away' : 'Star it: it shows on your Library home'}>
      <Icon name={starred ? 'star-filled' : 'star'} size={16} />
    </button>
  );
}

/** The ⋯ menu of a document: Open, Copy link, Share… and Star on phones; more on a computer. */
export function useRowMenu(item, { onShare, onStar }) {
  const actions = useItemActions();
  const link = actions.link(item);
  const phone = isPhoneLike();
  return [
    link && { label: 'Open', icon: 'external', href: link, onSelect: () => actions.opened(item) },
    link && { label: 'Copy link', icon: 'link', onSelect: () => actions.copyLink(item) },
    link && !phone && { label: 'Copy for email', icon: 'copy', onSelect: () => actions.copyForEmail(item) },
    link && { label: 'Share…', icon: 'share', onSelect: onShare },
    onStar && { label: item.starred ? 'Take the star away' : 'Star', icon: item.starred ? 'star-filled' : 'star', onSelect: onStar },
  ];
}

/**
 * One document in a list: tile, title and version; kind and status; where it
 * sits; the owner's face and date; in limited places the Google lock; a star;
 * and Open ↗, Copy link, Copy for email and Share… on hover or under ⋯.
 * `drag` ({ onDragStart, onDragEnd }): the row can be dragged onto a folder
 * to move it (the Move dialog then opens on that place; Move… does the same
 * without a mouse).
 */
export default function DocRow({ item, showPlace = false, showLock = false, selectable = false, selected = false, onSelect, onStarChange, compact = false, dateAlways = false, extra = null, drag = null }) {
  const panel = usePanelLink();
  const actions = useItemActions();
  const [sharing, setSharing] = useState(false);
  const [starred, setStarred] = useState(Boolean(item.starred));
  useEffect(() => setStarred(Boolean(item.starred)), [item.id, item.starred]);
  const toast = useToast();
  const link = actions.link(item);
  const version = versionWords(item.version);
  const place = showPlace ? placePath(item) : '';
  // a phone's single rows read "Investors · v7" (plan, "Phone"); the whole place is the tooltip
  const phoneRow = compact && isPhoneLike();
  const date = item.version?.added_at || item.created_at;
  const toggleStar = async () => {
    const next = !starred;
    setStarred(next);
    try {
      await (next ? api.library.star(item.id) : api.library.unstar(item.id));
      onStarChange?.(next);
    } catch (err) {
      setStarred(!next);
      toast.error(err);
    }
  };
  const menu = useRowMenu({ ...item, starred }, { onShare: () => setSharing(true), onStar: compact ? toggleStar : null });

  return (
    <li className={`lib-row ${selected ? 'is-selected' : ''} ${compact ? 'is-compact' : ''} ${item.archived ? 'is-archived' : ''} ${drag ? 'is-draggable' : ''}`}
      {...(drag ? { draggable: true, onDragStart: drag.onDragStart, onDragEnd: drag.onDragEnd, title: 'Drag onto a folder to move it' } : {})}>
      {selectable && (
        <input type="checkbox" className="lib-row-check" checked={selected} onChange={(e) => onSelect?.(e.target.checked)}
          aria-label={`Select ${item.title}`} />
      )}
      <TypeTile version={item.version} size={compact ? 30 : 34} />
      <div className="lib-row-main">
        <div className="lib-row-line">
          <Link {...panel(item.id)} className="lib-row-title">{item.title}</Link>
          {version && !phoneRow && <span className="lib-row-version">{version}</span>}
          <StatusBadge item={item} />
          {item.featured && !item.archived && <FeaturedBadge />}
          <DateBadge item={item} always={dateAlways} />
        </div>
        <div className="lib-row-meta small muted">
          {phoneRow ? (
            <span className="truncate" title={placePath(item) || undefined}>{[item.space?.name || item.space_name, version].filter(Boolean).join(' · ')}</span>
          ) : compact ? (
            <span className="truncate" title={placePath(item) || undefined}>{[placePath(item), typeName(item.version)].filter(Boolean).join(' · ')}</span>
          ) : (
            <>
              <span className="lib-type-name">{typeName(item.version)}</span>
              <span aria-hidden="true">·</span>
              <span>{kindLabel(item.kind)}</span>
              {place && (<><span aria-hidden="true">·</span><span className="truncate">{place}</span></>)}
            </>
          )}
        </div>
        {extra && <div className="lib-row-extra small muted">{extra}</div>}
      </div>
      {!compact && (
        <div className="lib-row-side">
          {showLock && <LockBadge item={item} />}
          {item.owner && (
            <span className="lib-row-owner" title={`Owner: ${item.owner.full_name}`}>
              <Avatar userId={item.owner.id} name={item.owner.full_name} color={item.owner.avatar_color} size={22} />
              <span className="lib-sr-only">Owner: {item.owner.full_name}</span>
            </span>
          )}
          <span className="small muted lib-row-date" title={date ? `Added ${formatDate(date, { withTime: true })}` : undefined}>{formatDate(date)}</span>
        </div>
      )}
      {!compact && (
        <div className="lib-row-actions">
          {link && (
            <a className="btn btn-ghost btn-sm" href={link} target="_blank" rel="noopener noreferrer" onClick={() => actions.opened(item)}
              aria-label={`Open ${item.title} (new tab)`}>
              Open <Icon name="external" size={12} />
            </a>
          )}
          {link && <button type="button" className="btn btn-ghost btn-sm" onClick={() => actions.copyLink(item)} aria-label={`Copy link to ${item.title}`}>Copy link</button>}
          {link && <button type="button" className="btn btn-ghost btn-sm" onClick={() => actions.copyForEmail(item)} aria-label={`Copy ${item.title} for email`}>Copy for email</button>}
          {link && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSharing(true)} aria-label={`Share ${item.title}`}>Share…</button>}
          {!link && <span className="small muted">No link</span>}
        </div>
      )}
      {!compact && <StarButton item={{ ...item, starred }} onChange={(next) => { setStarred(next); onStarChange?.(next); }} />}
      <MenuButton label={`More for ${item.title}`} items={menu} className="btn btn-ghost btn-icon btn-sm lib-row-more" />
      {sharing && <ShareMenu item={item} onClose={() => setSharing(false)} />}
    </li>
  );
}
