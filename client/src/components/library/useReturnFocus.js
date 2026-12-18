import { useEffect, useState } from 'react';

/**
 * Puts the focus back where it was when a dialog opened (the button that
 * opened it), once the dialog closes. The element is taken at the first
 * render, before the dialog moves the focus into itself (and before a button
 * that opened it can be disabled while it works).
 */
export default function useReturnFocus() {
  const [opener] = useState(() => (typeof document !== 'undefined' ? document.activeElement : null));
  useEffect(() => {
    return () => {
      if (!opener || opener === document.body) return;
      requestAnimationFrame(() => {
        // not when something else (a dialog opened after this one) took it meanwhile
        const now = document.activeElement;
        if (opener.isConnected && (!now || now === document.body || !now.isConnected)) opener.focus();
      });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
