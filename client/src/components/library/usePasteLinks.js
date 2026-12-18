import { useEffect, useRef } from 'react';
import { looksLikeLinks, parsePastedLinks } from '../../lib/library.js';
import { typingIn } from '../../lib/todos.js';

/**
 * Pasting a link anywhere on a library page (Ctrl V with no box focused), or
 * dropping one from the address bar, opens Add filled in; several lines open
 * Add several. A paste into a box, or inside a dialog, is left alone.
 * Nothing is fetched: the address and any title the clipboard carried are
 * all that is used.
 *
 * onOne({ url, title }) and onSeveral(rows[{ title, url }]).
 */
export default function usePasteLinks({ onOne, onSeveral, enabled = true }) {
  const handlers = useRef({ onOne, onSeveral });
  handlers.current = { onOne, onSeveral };

  useEffect(() => {
    if (!enabled) return undefined;
    const take = (html, text) => {
      // without rich links, only text that is mostly links counts
      const rows = parsePastedLinks(html, text);
      if (!rows.length) return false;
      const fromAnchors = /<a\b[^>]*href/i.test(html || '');
      if (!fromAnchors && !looksLikeLinks(text)) return false;
      if (rows.length === 1) handlers.current.onOne?.(rows[0]);
      else handlers.current.onSeveral?.(rows);
      return true;
    };
    const busyElsewhere = (target) => typingIn(target) || Boolean(document.querySelector('.modal-backdrop'));

    const onPaste = (e) => {
      if (busyElsewhere(e.target) || busyElsewhere(document.activeElement)) return;
      const data = e.clipboardData;
      if (!data) return;
      if (take(data.getData('text/html'), data.getData('text/plain'))) e.preventDefault();
    };
    const onDragOver = (e) => {
      const types = [...(e.dataTransfer?.types || [])];
      if (types.includes('text/uri-list') || types.includes('text/plain')) e.preventDefault();
    };
    const onDrop = (e) => {
      if (busyElsewhere(e.target)) return;
      const data = e.dataTransfer;
      if (!data) return;
      const list = (data.getData('text/uri-list') || '').split(/\r?\n/).filter((l) => l && !l.startsWith('#')).join('\n');
      if (take(data.getData('text/html'), list || data.getData('text/plain'))) e.preventDefault();
    };

    document.addEventListener('paste', onPaste);
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('dragover', onDragOver);
      document.removeEventListener('drop', onDrop);
    };
  }, [enabled]);
}
