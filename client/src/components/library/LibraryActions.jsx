import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../../state/AppState.jsx';
import AddDialog from './AddDialog.jsx';
import AddSeveral from './AddSeveral.jsx';
import { EditDialog, FixLinkDialog, NewVersionDialog, WithdrawDialog } from './DocumentDialogs.jsx';
import MoveDialog from './MoveDialog.jsx';
import NewSpaceDialog from './NewSpaceDialog.jsx';

/**
 * The library's extension points: one place where the screens that add,
 * move, edit and manage plug in (Add, Add several, Move, Edit, New version,
 * Fix this link, Withdraw, New space; Space settings, Needs a look and the
 * set-up are routes in pages/library/Library.jsx).
 *
 * Every list, page and panel calls these through useLibraryActions(), so a
 * screen added here works from every + Add button, pasted link, ⋯ menu and
 * selection bar at once.
 *
 * To add a dialog: import it and name it in DIALOGS. It is rendered with the
 * props below plus { onClose(), onDone(result) }. onDone tells every library
 * screen to load again (useLibraryActions().changes changes) and closes it.
 */
const DIALOGS = {
  add: AddDialog, //                { url?, title?, space_id?, folder_id? }  (a pasted or dropped link, or + Add)
  addSeveral: AddSeveral, //        { rows: [{ title, url }], space_id?, folder_id? }  (parsePastedLinks in lib/library.js)
  move: MoveDialog, //              { items: [document rows], space_id? }  (POST /items/move/preview, then /items/move)
  edit: EditDialog, //              { item }
  newVersion: NewVersionDialog, //  { item }
  fixLink: FixLinkDialog, //        { item, version }
  withdraw: WithdrawDialog, //      { item, version }
  newSpace: NewSpaceDialog, //      {}  (library.manage holders who are not setting up starters)
};

// said when a screen is not built yet: the button is wired, nothing opens
const NOT_READY = {
  add: 'Adding a link', addSeveral: 'Adding several links', move: 'Moving documents', edit: 'Editing a document',
  newVersion: 'Adding a new version', fixLink: 'Fixing a link', withdraw: 'Withdrawing a version', newSpace: 'Making a space',
};

const LibraryActionsContext = createContext(null);

export function LibraryActionsProvider({ children }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [changes, setChanges] = useState(0);
  const [dialog, setDialog] = useState(null); // { type, props }
  const opener = useRef(null);
  const openNow = useRef(false);

  const changed = useCallback(() => setChanges((n) => n + 1), []);

  const open = useCallback((type, props = {}) => {
    if (!DIALOGS[type]) {
      toast.info(`${NOT_READY[type] || 'This'} is not ready yet.`);
      return;
    }
    // one dialog handing over to another (Add → Add several) keeps the first opener
    if (!openNow.current) opener.current = typeof document !== 'undefined' ? document.activeElement : null;
    openNow.current = true;
    setDialog({ type, props });
  }, [toast]);

  const close = useCallback(() => {
    openNow.current = false;
    setDialog(null);
    const back = opener.current;
    opener.current = null;
    // focus goes back to the button that opened it
    requestAnimationFrame(() => { if (back?.isConnected) back.focus(); });
  }, []);

  const actions = useMemo(() => ({
    /** Bumped after anything changes; pages add it to what they load on. */
    changes,
    /** Call after a change made outside these dialogs (archive, star, a new folder). */
    changed,
    onAdd: (prefill = {}) => open('add', prefill),
    onAddSeveral: ({ rows = [], space_id: spaceId, folder_id: folderId } = {}) => open('addSeveral', { rows, space_id: spaceId, folder_id: folderId }),
    onMove: (items, extra = {}) => open('move', { items, ...extra }),
    onEdit: (item) => open('edit', { item }),
    onNewVersion: (item) => open('newVersion', { item }),
    onFixLink: (item, version) => open('fixLink', { item, version }),
    onWithdraw: (item, version) => open('withdraw', { item, version }),
    onNewSpace: () => open('newSpace', {}),
    // screens with their own address (routes in pages/library/Library.jsx)
    onManageSpace: (space) => navigate(`/library/s/${space.id}/manage`),
    onNeedsLook: (space) => navigate(`/library/s/${space.id}/needs-look`),
    onSetUp: () => navigate('/library/setup'),
    /** Whether a dialog is built, for screens that would rather hide a button than toast. */
    ready: (type) => Boolean(DIALOGS[type]),
  }), [changes, changed, open, navigate]);

  const Dialog = dialog ? DIALOGS[dialog.type] : null;
  return (
    <LibraryActionsContext.Provider value={actions}>
      {children}
      {Dialog && (
        <Dialog
          {...dialog.props}
          onClose={close}
          onDone={(result) => {
            changed();
            dialog.props.onDone?.(result);
            close();
          }}
        />
      )}
    </LibraryActionsContext.Provider>
  );
}

/** The actions above; outside the provider every one is a quiet no-op. */
export function useLibraryActions() {
  return useContext(LibraryActionsContext) || FALLBACK;
}

const noop = () => {};
const FALLBACK = {
  changes: 0, changed: noop, onAdd: noop, onAddSeveral: noop, onMove: noop, onEdit: noop, onNewVersion: noop,
  onFixLink: noop, onWithdraw: noop, onNewSpace: noop, onManageSpace: noop, onNeedsLook: noop, onSetUp: noop, ready: () => false,
};
