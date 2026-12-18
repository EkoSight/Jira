import { useRef } from 'react';
import { Modal } from '../ui.jsx';
import SearchPanel from './SearchPanel.jsx';
import useReturnFocus from './useReturnFocus.js';

/**
 * Find a document (Ctrl K / ⌘ K, anywhere in TaskFlow): the library's search in
 * a small window, so a link is two keystrokes away while writing an email.
 * The same keys as the Library home; Escape closes, and the focus goes back
 * to where it was (the email being written, say) after a copy.
 */
export default function Finder({ onClose }) {
  useReturnFocus();
  const input = useRef(null);
  return (
    <Modal title="Find a document" onClose={onClose} size="finder">
      <SearchPanel inputRef={input} autoFocus compact onPicked={onClose} />
    </Modal>
  );
}
