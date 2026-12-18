import { useCallback } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { EmptyState, PageErrorBoundary, Spinner } from '../../components/ui.jsx';
import { LibraryActionsProvider } from '../../components/library/LibraryActions.jsx';
import DocumentPanel from '../../components/library/DocumentPanel.jsx';
import { clearLibraryAccess, useLibraryAccess } from '../../lib/useLibraryAccess.js';
import Checkups from './Checkups.jsx';
import CollectionPage from './CollectionPage.jsx';
import Dates from './Dates.jsx';
import LibraryHome from './LibraryHome.jsx';
import NeedsLook from './NeedsLook.jsx';
import SetUp from './SetUp.jsx';
import SpacePage from './SpacePage.jsx';
import SpaceSettings from './SpaceSettings.jsx';

/** The document panel, over the page it was opened from (or over the Library home). */
function PanelRoute() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const hasBackground = Boolean(location.state?.background);
  const close = useCallback(() => {
    if (hasBackground && window.history.state?.idx > 0) navigate(-1);
    else navigate('/library', { replace: true });
  }, [hasBackground, navigate]);
  return (
    <PageErrorBoundary key={id}>
      <DocumentPanel id={id} onClose={close} />
    </PageErrorBoundary>
  );
}

/**
 * The company library: /library (home), /library/s/:spaceId (a space),
 * /library/s/:spaceId/f/:folderId (a folder) and /library/d/:id (a document,
 * as a panel over the page it was opened from). Shown only while the Library
 * is on and the person can see a space or make one; behind the check-in
 * screen like every work page (Layout).
 *
 * (4) A collection is a page of its own too (s/:spaceId/c/:id).
 *
 * Space settings (s/:spaceId/manage), Needs a look (s/:spaceId/needs-look),
 * the set-up (setup), the Dates view (dates) and Check-ups (checkups) are
 * pages of their own; each checks who may use it.
 */
export default function Library() {
  const location = useLocation();
  const access = useLibraryAccess();
  // a document opened from a list keeps that list behind it; a direct visit
  // shows the Library home behind it
  const fromState = location.state?.background;
  const background = fromState?.pathname?.startsWith('/library') && !fromState.pathname.startsWith('/library/d/') ? fromState : null;
  const isPanel = /^\/library\/d\/[^/]+\/?$/.test(location.pathname);
  const pageLocation = background || (isPanel ? { ...location, pathname: '/library', search: '', hash: '' } : location);

  if (access.loading) return <Spinner label="Opening the library" />;
  if (access.failed) {
    return (
      <EmptyState title="Could not open the Library just now" action={<button type="button" className="btn btn-sm" onClick={clearLibraryAccess}>Try again</button>}>
        Check your connection, then try again.
      </EmptyState>
    );
  }
  if (!access.on) {
    return (
      <EmptyState title="The Library is switched off">
        An admin can turn it on in Settings, under Workspace.
      </EmptyState>
    );
  }
  if (!access.has_spaces && !access.can_make_space) {
    return <EmptyState title="Nothing here for you yet">Ask a library manager to add you to a space.</EmptyState>;
  }

  return (
    <LibraryActionsProvider>
      {/* keyed by the page behind the panel, so opening a document never reloads it */}
      <PageErrorBoundary key={pageLocation.pathname}>
        <Routes location={pageLocation}>
          <Route index element={<LibraryHome />} />
          <Route path="s/:spaceId" element={<SpacePage />} />
          <Route path="s/:spaceId/f/:folderId" element={<SpacePage />} />
          <Route path="s/:spaceId/c/:id" element={<CollectionPage />} />
          <Route path="s/:spaceId/manage" element={<SpaceSettings />} />
          <Route path="s/:spaceId/needs-look" element={<NeedsLook />} />
          <Route path="setup" element={<SetUp />} />
          <Route path="dates" element={<Dates />} />
          <Route path="checkups" element={<Checkups />} />
          <Route path="*" element={<Navigate to="/library" replace />} />
        </Routes>
      </PageErrorBoundary>
      {isPanel && (
        <Routes>
          <Route path="d/:id" element={<PanelRoute />} />
        </Routes>
      )}
    </LibraryActionsProvider>
  );
}
