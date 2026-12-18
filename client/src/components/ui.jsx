import { Children, Component, cloneElement, isValidElement, useEffect, useId, useRef, useState } from 'react';
import { initials } from '../lib/format.js';
import { BASE, fetchBlobUrl } from '../api/client.js';
import { usePersonColour, usePhotoUrl } from '../lib/photos.js';
import { textOn } from '../../../shared/brandTheme.js';

/**
 * An image that may live behind the API's bearer token.
 *
 * A path starting with "/" is one of ours and has to be fetched with the token,
 * so it goes through a blob URL. Anything else is already a public address and is
 * used as it stands — a logo hosted on the partner's own site is not proxied.
 */
export function AuthedImage({ src, alt, className, style, fallback = null }) {
  const internal = typeof src === 'string' && src.startsWith('/');
  const [url, setUrl] = useState(internal ? null : src || null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!internal) {
      setUrl(src || null);
      return undefined;
    }
    let objectUrl;
    let cancelled = false;
    setUrl(null);
    fetchBlobUrl(`${BASE}${src}`)
      .then((result) => {
        if (cancelled) return URL.revokeObjectURL(result);
        objectUrl = result;
        return setUrl(result);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, internal]);

  if (!src || failed || !url) return fallback;
  // a pasted link can stop working (logo CDNs expire them); fall back rather
  // than show a broken-image icon
  return <img className={className} style={style} src={url} alt={alt} onError={() => setFailed(true)} />;
}

/**
 * An organization's logo, or its initials on a tile when it has none.
 * The tile is square where a person's avatar is round, so a company and a person
 * are never mistaken for each other in the same list.
 */
export function CompanyLogo({ src, name = '', size = 28 }) {
  const tile = (
    <span className="company-logo is-initials" style={{ width: size, height: size, fontSize: Math.max(9, size * 0.36) }}
      aria-hidden="true">
      {initials(name)}
    </span>
  );
  if (!src) return tile;
  return (
    <AuthedImage src={src} alt="" className="company-logo"
      style={{ width: size, height: size }} fallback={tile} />
  );
}

// initials in white or near-black, whichever is readable on the person's colour.
// A mid-tone colour (#2a78d6) misses 4.5:1 by a hair with both; pure black
// always reaches it where white does not.
const initialsColour = (color) => {
  try {
    const best = textOn(color);
    return best.ratio >= 4.5 ? best.text : '#000000';
  } catch { return '#ffffff'; }
};

/**
 * A person: their photo when they have one (pass userId), otherwise their
 * initials on their colour. A picture that cannot load falls back to initials.
 */
export function Avatar({ name, color, size = 26, title, userId }) {
  const url = usePhotoUrl(userId, size);
  const ownColour = usePersonColour(userId);
  const [failed, setFailed] = useState(null);
  color = color || ownColour || '#3b82f6';
  if (url && failed !== url) {
    return (
      <img
        className="avatar avatar-photo"
        src={url}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        alt=""
        title={title || name}
        aria-hidden="true"
        decoding="async"
        onError={() => setFailed(url)}
      />
    );
  }
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, background: color, color: initialsColour(color), fontSize: Math.max(9, size * 0.4) }}
      title={title || name}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}

/**
 * A person named in a line: their photo (or initials) and then their name.
 * Pass `id` so the photo shows. With no name, shows `fallback` as plain text.
 * `children` replaces the name text (for "you", or a name with extra words).
 */
export function Who({ id, name, color, size = 18, fallback = null, children, title }) {
  if (!name) return fallback;
  return (
    <span className="who" title={title}>
      <Avatar userId={id} name={name} color={color} size={size} />
      <span className="who-name">{children ?? name}</span>
    </span>
  );
}

export function Badge({ tone = 'neutral', dot, children, title }) {
  const toneClass = tone === 'neutral' ? '' : `badge-${tone}`;
  return (
    <span className={`badge ${toneClass}`} title={title}>
      {dot && <span className="badge-dot" style={{ background: dot }} />}
      {children}
    </span>
  );
}

export function Spinner({ label = 'Loading' }) {
  return (
    <div className="center" style={{ padding: 40, gap: 10 }}>
      <span className="spinner" />
      <span className="muted small">{label}…</span>
    </div>
  );
}

export function EmptyState({ title, children, action }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {children && <div className="small">{children}</div>}
      {action && <div style={{ marginTop: 12 }}>{action}</div>}
    </div>
  );
}

/**
 * How many modals are currently holding the page still.
 *
 * Counted rather than set and cleared, because a dialog opened from inside
 * another one (updating a key result from its detail drawer) would otherwise
 * release the lock on the way out and leave the page scrolling behind the
 * dialog still on screen.
 */
let openModals = 0;

const TAB_STOPS = 'a[href], area[href], button, input, select, textarea, iframe, summary, audio[controls], video[controls], [contenteditable=""], [contenteditable="true"], [tabindex]';

/** What Tab can land on inside `root`, in order: enabled, on screen, and not taken out of the tab order. */
function tabStops(root) {
  return [...root.querySelectorAll(TAB_STOPS)].filter((el) => (
    el.tabIndex >= 0
    && el.type !== 'hidden'
    && !el.matches(':disabled')
    && !el.closest('[inert]')
    && el.getClientRects().length > 0 // not display: none, nor inside something that is
    && getComputedStyle(el).visibility !== 'hidden'
  ));
}

// radio buttons that share a name are one stop: Tab lands on the ticked one
const sameStop = (a, b) => a === b
  || (a?.type === 'radio' && b?.type === 'radio' && a.name !== '' && a.name === b.name && a.form === b.form);
const landingOn = (stops, el) => (el.type === 'radio' && stops.find((s) => sameStop(s, el) && s.checked)) || el;

/**
 * Tab and Shift+Tab go round inside the dialog instead of leaving it for the
 * page behind. Only the ends are handled: in between, the browser moves the
 * focus as usual. A dialog with nothing to focus keeps the focus on itself.
 */
function keepTabInside(event, box) {
  const stops = tabStops(box);
  if (!stops.length) {
    event.preventDefault();
    if (!box.hasAttribute('tabindex')) box.setAttribute('tabindex', '-1');
    box.focus();
    return;
  }
  const active = document.activeElement;
  const inside = Boolean(active) && active !== box && box.contains(active);
  const first = stops[0];
  const last = stops[stops.length - 1];
  const loose = inside && !stops.includes(active); // e.g. a heading focused by the dialog itself
  const atEnd = event.shiftKey
    ? !inside || sameStop(active, first) || (loose && Boolean(first.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_PRECEDING))
    : !inside || sameStop(active, last) || (loose && Boolean(last.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING));
  if (!atEnd) return;
  event.preventDefault();
  landingOn(stops, event.shiftKey ? last : first).focus();
}

export function Modal({ title, onClose, children, footer, size, label }) {
  const box = useRef(null);

  useEffect(() => {
    openModals += 1;
    // where this one sits in the stack, so Escape closes the dialog on top
    // rather than every dialog at once
    const depth = openModals;
    // Tab stays inside the dialog on top only: also the last one on the page,
    // because a dialog opened from inside another comes after it
    const onTop = () => {
      if (depth !== openModals || !box.current) return false;
      const open = document.querySelectorAll('.modal[aria-modal="true"]');
      return open[open.length - 1] === box.current;
    };

    const onKey = (event) => {
      if (event.key === 'Escape' && depth === openModals) onClose();
      if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey && onTop()) keepTabInside(event, box.current);
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKey);
      openModals -= 1;
      if (openModals === 0) document.body.style.overflow = '';
    };
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {/* "sheet" only differs on a narrow screen, where it rises from the bottom
          and sizes to its content instead of taking the whole display */}
      <div ref={box} className={`modal ${size ? `modal-${size}` : ''}`} role="dialog" aria-modal="true" aria-label={label || (typeof title === 'string' ? title : undefined)}>
        <div className="modal-head">
          <div className="grow truncate">{typeof title === 'string' ? <h2>{title}</h2> : title}</div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, hint, error, children }) {
  // a single form control is tied to its label, so screen readers announce it
  const generated = useId();
  const isControl = (el) => isValidElement(el) && ['input', 'select', 'textarea'].includes(el.type);
  const items = Children.toArray(children);
  const control = items.find(isControl);
  const id = control ? control.props.id || generated : undefined;
  const linked = control && !control.props.id ? items.map((el) => (el === control ? cloneElement(el, { id }) : el)) : children;
  return (
    <div className="field">
      {label && <label htmlFor={id}>{label}</label>}
      {linked}
      {hint && !error && <div className="field-hint">{hint}</div>}
      {error && <div className="field-error">{error}</div>}
    </div>
  );
}

const PATHS = {
  dashboard: 'M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z',
  board: 'M4 4h5v16H4zM10 4h5v10h-5zM16 4h4v14h-4z',
  list: 'M4 6h16M4 12h16M4 18h10',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-4 0-7 2-7 5v1h14v-1c0-3-3-5-7-5z',
  team: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7 1a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM2 19c0-3 3-5 7-5s7 2 7 5v1H2v-1zm15-4c3 0 5 1.6 5 4v1h-4v-1c0-1.5-.6-2.9-1.6-4H17z',
  flag: 'M5 3v18M5 4h12l-2 4 2 4H5',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm8.4-2.5.1-.5-.1-.5 2-1.5-2-3.4-2.3 1a7.6 7.6 0 0 0-1.7-1L16 4H8l-.4 2.6c-.6.2-1.2.6-1.7 1l-2.3-1-2 3.4 2 1.5-.1.5.1.5-2 1.5 2 3.4 2.3-1c.5.4 1.1.8 1.7 1L8 20h8l.4-2.6c.6-.2 1.2-.6 1.7-1l2.3 1 2-3.4-2-1.5z',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zm10 2-5.2-5.2',
  bell: 'M12 3a6 6 0 0 0-6 6v4l-2 3h16l-2-3V9a6 6 0 0 0-6-6zm0 19a3 3 0 0 0 3-3H9a3 3 0 0 0 3 3z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-14v5l3 2',
  alert: 'M12 3 2 20h20L12 3zm0 6v5m0 3v.5',
  check: 'M4 12l5 5L20 6',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v3m0 16v3M4.2 4.2l2.1 2.1m11.4 11.4 2.1 2.1M1 12h3m16 0h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1',
  moon: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z',
  logout: 'M10 4H5v16h5M16 8l4 4-4 4M20 12H9',
  filter: 'M3 5h18l-7 8v6l-4 2v-8L3 5z',
  chevron: 'M9 6l6 6-6 6',
  menu: 'M4 7h16M4 12h16M4 17h16',
  trash: 'M4 7h16M9 7V5h6v2M6 7l1 14h10l1-14',
  edit: 'M4 20h4L20 8l-4-4L4 16v4z',
  note: 'M5 3h14v13l-5 5H5V3zM19 16h-5v5',
  trophy: 'M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M9 19h6M12 14v5',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5V16h8v-2.5A6 6 0 0 0 12 3z',
  link: 'M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1',
  image: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6',
  paperclip: 'M21 11l-9 9a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8',
  sound: 'M4 9v6h4l5 4V5L8 9H4zM17 8a5 5 0 0 1 0 8',
  phone: 'M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1L6.6 10.8z',
  mute: 'M4 9v6h4l5 4V5L8 9H4zM17 9l4 6M21 9l-4 6',
  subtask: 'M4 5h8M4 5v8a3 3 0 0 0 3 3h5M16 9l4 4-4 4',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-4.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm0-3.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  wallet: 'M3 7h18v12H3zM3 7l3-3h12l3 3M16 13h2',
  pipeline: 'M3 6h18M3 6v4a2 2 0 0 0 2 2h4M21 6v4a2 2 0 0 1-2 2h-4M9 12v6M15 12v6M7 18h4M13 18h4',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  send: 'M4 12 20 4l-4 16-4-7-8-1zM12 13l8-9',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  zap: 'M13 3 4 14h7l-1 7 9-11h-7l1-7z',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  sparkle: 'M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6z',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  upload: 'M12 16V5M7 10l5-5 5 5M5 20h14',
  // the company library
  folder: 'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11z',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5z',
  'star-filled': 'M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5z',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  share: 'M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm12 7a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  // (4) a collection: documents in a stack
  layers: 'M12 4 3 9l9 5 9-5-9-5zM3 14l9 5 9-5',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.6 9.2a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.5M12 16.5h.01',
};

// drawn filled rather than as an outline (a star you gave, beside the outline of one you did not)
const FILLED = new Set(['star-filled']);

export function Icon({ name, size = 16, style }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={FILLED.has(name) ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={name === 'more' ? 3 : 1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
      aria-hidden="true"
    >
      <path d={PATHS[name] || PATHS.list} />
    </svg>
  );
}

export function ConfirmButton({ label, confirmLabel = 'Confirm', onConfirm, className = 'btn btn-danger btn-sm' }) {
  return (
    <button
      type="button"
      className={className}
      onClick={(event) => {
        const el = event.currentTarget;
        if (el.dataset.armed === 'true') {
          onConfirm();
          return;
        }
        el.dataset.armed = 'true';
        el.textContent = confirmLabel;
        setTimeout(() => {
          if (el.isConnected) {
            el.dataset.armed = 'false';
            el.textContent = label;
          }
        }, 3500);
      }}
    >
      {label}
    </button>
  );
}

/**
 * Catches a crash in one page so the rest of TaskFlow keeps working: the
 * person sees what happened and a way back, never a blank screen.
 */
export class PageErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[taskflow] a page failed to draw', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <EmptyState
        title="This page hit a problem"
        action={(
          <div className="row" style={{ gap: 8, justifyContent: 'center' }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => this.setState({ error: null })}>Try again</button>
            <button type="button" className="btn btn-sm" onClick={() => window.history.back()}>Go back</button>
          </div>
        )}
      >
        Nothing was lost. If it happens again, send this to your admin: {String(this.state.error?.message || this.state.error)}
      </EmptyState>
    );
  }
}
