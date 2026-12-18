import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth, useOnlineStatus, useRefData, useTheme, useToast } from '../state/AppState.jsx';
import { BrandLockup, BrandMark, introOnce } from './BrandMark.jsx';
import { Avatar, Icon, Modal, PageErrorBoundary } from './ui.jsx';
import TaskDialog from './TaskDialog.jsx';
import BellItem from './workspace/BellItem.jsx';
import { setDisplayTimezone } from '../lib/workspace.js';
import { AttendanceGate, SignOutReminder } from './Attendance.jsx';
import { useAttendance } from '../state/attendance.jsx';
import {
  announce,
  primeNotificationBaseline,
  requestNotificationPermission,
  setSoundEnabled,
  soundEnabled,
  playChime,
  notificationPermission,
} from '../lib/alerts.js';
import TodosHeaderButton from './todos/TodosDrawer.jsx';
import { useLibraryAccess } from '../lib/useLibraryAccess.js';
import { useSentOffer } from './library/sentOffer.js';

// Ctrl K / ⌘ K: the library's finder, loaded only when it is first opened.
// React keeps a failed download for good, so after a failure (offline, a new
// release) the loader is made again and the next Ctrl K downloads it afresh.
const loadFinder = () => import('./library/Finder.jsx');
let Finder = lazy(loadFinder);
// "Did you send it? Record it" after a library copy or share (loaded when first offered)
const SentOfferBar = lazy(() => import('./library/RecordSent.jsx'));

/** Around the finder only: a failure closes it with a toast, not a blank app. */
class FinderBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error('[taskflow] search could not open', error?.message || error);
    Finder = lazy(loadFinder);
    this.props.onFail?.();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const NAV = [
  { to: '/', label: 'Dashboard', icon: 'dashboard', end: true },
  { to: '/board', label: 'Board', icon: 'board' },
  { to: '/projects', label: 'Projects', icon: 'pipeline', module: 'projects' },
  { to: '/my-tasks', label: 'My tasks', icon: 'list' },
  { to: '/todos', label: 'To-dos', icon: 'check', module: 'todos' },
  // right after To-dos, so My workspace's NAV.slice(1, 5) is unchanged and the
  // Library shows after Applications there; only for people who can see a
  // space or make one (`library`, from GET /library/access)
  { to: '/library', label: 'Library', icon: 'folder', permission: 'library.view', module: 'library', library: true },
  { to: '/review', label: 'Overdue review', icon: 'alert' },
  { to: '/attendance', label: 'Attendance', icon: 'clock' },
  { to: '/standup', label: 'Daily standup', icon: 'list' },
  { to: '/goals', label: 'Goals', icon: 'target', permission: 'okr.view', module: 'okr' },
  { to: '/sales', label: 'Sales CRM', icon: 'target', permission: 'crm.view', module: 'crm' },
  { to: '/pipeline', label: 'Pipeline', icon: 'pipeline', permission: 'crm.view', module: 'crm' },
  { to: '/marketing', label: 'Email marketing', icon: 'mail', permission: 'marketing.view', module: 'marketing' },
  { to: '/notes', label: 'My notes', icon: 'note', permission: 'note.use' },
  { to: '/team', label: 'Team', icon: 'team', permission: 'user.view' },
  { to: '/recognition', label: 'Recognition', icon: 'trophy' },
  { to: '/performance', label: 'Performance', icon: 'dashboard' },
  { to: '/black-marks', label: 'Black marks', icon: 'flag', permission: 'blackmark.view' },
  { to: '/payroll', label: 'Payroll', icon: 'wallet', permission: 'payroll.view' },
  { to: '/feature-requests', label: 'Ideas & requests', icon: 'bulb', permission: 'feature.request' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
];

// where an attendance or leave notification takes you
const ATTENDANCE_TYPES = {
  leave_request: '/attendance?tab=approvals',
  attendance_correction: '/attendance?tab=approvals',
  leave_decision: '/attendance?tab=leave',
  attendance_review: '/attendance?tab=month',
  attendance_reminder: '/attendance',
  attendance_checkout_reminder: '/attendance',
  standup_review: '/standup?tab=review',
  // a holiday or closure announced to the people it covers
  holiday: '/attendance?tab=month',
};

// email marketing's notices (approvals waiting, a contact reaching a step)
const MARKETING_TYPES = { marketing_review: '/marketing?tab=overview', marketing: '/marketing?tab=contacts' };
// the sales CRM's notices without a lead or organization on them
const SALES_TYPES = { crm_approval: '/sales?tab=approvals', crm_automation: '/sales', crm_reminder: '/sales', crm_escalation: '/sales?tab=day&team=1', crm_report: '/sales?tab=reports', crm_stale_digest: '/sales?tab=leads&view=stale' };
// the Library's notices: someone asking for a document they could not find, and
// a document sent by a colleague (that one carries the document, so the bell
// opens it through the record check, BellItem)
const LIBRARY_TYPES = { library_ask: '/library', library_sent: '/library' };
const noticeRoute = (type) => ATTENDANCE_TYPES[type] || MARKETING_TYPES[type] || SALES_TYPES[type] || LIBRARY_TYPES[type] || null;

// picked by route rather than position, so adding a nav item never silently
// reshuffles the phone tab bar
const MOBILE_PATHS = ['/', '/board', '/my-tasks', '/goals', '/notes'];

export default function Layout({ children }) {
  const { user, signOut, can } = useAuth();
  const { refresh, settings } = useRefData();
  const online = useOnlineStatus();
  const [theme, toggleTheme] = useTheme();
  // the mark's intro plays once per tab, then it stays still
  const [introMode] = useState(() => introOnce());
  const navigate = useNavigate();
  const location = useLocation();

  const [creating, setCreating] = useState(false);
  const { blocked, openSession } = useAttendance();
  const [signingOut, setSigningOut] = useState(false);
  // signing out never ends the work day; with attendance open, say so first
  const handleSignOut = () => (openSession ? setSigningOut(true) : signOut());
  // the check-in screen stands in for work pages only; attendance, leave and
  // account settings stay reachable so nobody is ever locked out of them
  const gated = blocked && !['/attendance', '/settings'].some((p) => location.pathname.startsWith(p));
  const [notifications, setNotifications] = useState({ notifications: [], unread: 0 });
  const [showNotifications, setShowNotifications] = useState(false);

  // a module switched off in settings disappears from the navigation entirely
  const enabled = (item) => !item.module || settings?.[item.module]?.enabled !== false;
  // the Library: on, and the person can see at least one space or make one
  const libraryShows = useLibraryAccess().shows;
  const allowed = (item) => (!item.permission || can(item.permission)) && enabled(item) && (!item.library || libraryShows);

  // My workspace as home: "/" is My workspace and the overview keeps its own
  // entry; for everyone else the navigation is exactly as before
  const nav = user?.workspace_home
    ? [{ to: '/', label: 'My workspace', icon: 'dashboard', end: true }, { to: '/overview', label: 'Overview', icon: 'dashboard' }, ...NAV.slice(1, 5),
      { to: '/meetings', label: 'Meetings', icon: 'clock' },
      { to: '/applications', label: 'Applications', icon: 'target', permission: 'crm.view', module: 'crm' }, ...NAV.slice(5)]
    : NAV;
  const visible = nav.filter(allowed);
  // dates in My workspace are shown in the person's timezone, else the company calendar's
  useEffect(() => { setDisplayTimezone(user?.timezone || settings?.organisation?.timezone || 'Asia/Kolkata'); }, [user?.timezone, settings?.organisation?.timezone]);
  const mobileVisible = MOBILE_PATHS.map((path) => nav.find((item) => item.to === path)).filter(Boolean).filter(allowed);

  const [soundOn, setSoundOn] = useState(soundEnabled());
  const [openTaskId, setOpenTaskId] = useState(null);

  // Ctrl K / ⌘ K anywhere in TaskFlow finds a library document (no other part
  // of TaskFlow uses it; the to-do shortcut is Alt N). Only while the Library
  // shows for this person, and never behind the check-in screen. On the
  // Library home it goes to the home page's own search box.
  // (blocked, not gated: /attendance and /settings stay open before check-in, the Library does not)
  const finderOn = libraryShows && !blocked;
  const sentOffer = useSentOffer();
  const [finding, setFinding] = useState(false);
  // one function for the life of the page: the finder's dialog keeps its Esc
  // handler, so Esc in a menu opened inside it closes only that menu
  const closeFinder = useCallback(() => setFinding(false), []);
  const toast = useToast();
  const finderFailed = useCallback(() => {
    setFinding(false);
    toast?.error('Could not open search. Check your connection.');
  }, [toast]);
  useEffect(() => {
    if (!finderOn) {
      setFinding(false);
      return undefined;
    }
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || (e.code !== 'KeyK' && e.key?.toLowerCase() !== 'k')) return;
      e.preventDefault();
      const homeBox = location.pathname === '/library' && !document.querySelector('.modal-backdrop') ? document.getElementById('lib-home-search') : null;
      if (homeBox) {
        homeBox.focus();
        homeBox.select();
        return;
      }
      setFinding(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finderOn, location.pathname]);

  // links from Google Chat (and anywhere else) open a task with ?task=ID
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const id = Number(params.get('task'));
    if (!id) return;
    setOpenTaskId(id);
    params.delete('task');
    navigate({ pathname: location.pathname, search: params.toString() ? `?${params}` : '' }, { replace: true });
  }, [location.search]);
  const primed = useRef(false);

  // a follow-up reminder opens its lead, and tells the server it was seen
  const openFollowUpReminder = (n) => {
    if (n.type !== 'crm_reminder' || !n.crm_lead_id) return false;
    if (n.task_id) api.sales.post(`/followups/${n.task_id}/acknowledge`).catch(() => {});
    navigate(`/sales/leads/${n.crm_lead_id}`);
    return true;
  };
  const loadNotifications = useCallback(
    () =>
      api
        .notifications()
        .then((data) => {
          setNotifications(data);
          // first poll of the session only establishes the baseline, so a week of
          // history does not all chime at once
          if (!primed.current) {
            primeNotificationBaseline(data.notifications);
            primed.current = true;
            return;
          }
          announce(data.notifications, {
            onOpen: (notification) => {
              if (openFollowUpReminder(notification)) return;
              if (notification.task_id) setOpenTaskId(notification.task_id);
              else if (notification.objective_id) navigate(`/goals/${notification.objective_id}`);
              else if (notification.account_id) navigate(`/accounts/${notification.account_id}`);
              else if (noticeRoute(notification.type)) navigate(noticeRoute(notification.type));
            },
          });
        })
        .catch(() => {}),
    [],
  );

  useEffect(() => {
    loadNotifications();
    // 30s keeps an assignment feeling immediate without hammering the server
    const timer = setInterval(loadNotifications, 30000);
    const onFocus = () => loadNotifications();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [loadNotifications]);

  const EXTRA_TITLES = { '/workspace': 'My workspace', '/overview': 'Overview', '/applications': 'Applications', '/meetings': 'Meetings' };
  // the My tasks tabs have their own titles; checked first because '/my-tasks' would match them all
  const TAB_TITLES = [['/my-tasks/managers', 'Managers'], ['/my-tasks/team', 'Team tasks']];
  // each Library screen has its own title
  const LIBRARY_TITLES = [
    [/^\/library\/d\//, 'Library document'],
    [/^\/library\/setup/, 'Set up the library'],
    [/^\/library\/dates/, 'Library dates'],
    [/^\/library\/checkups/, 'Library check-ups'],
    [/^\/library\/s\/[^/]+\/manage/, 'Space settings'],
    [/^\/library\/s\/[^/]+\/needs-look/, 'Needs a look'],
    [/^\/library\/s\/[^/]+\/f\//, 'Library folder'],
    [/^\/library\/s\/[^/]+\/c\//, 'Library collection'],
    [/^\/library\/s\//, 'Library space'],
    [/^\/library(\/|$)/, 'Library'],
  ];
  const pageTitle = LIBRARY_TITLES.find(([p]) => p.test(location.pathname))?.[1]
    || TAB_TITLES.find(([p]) => location.pathname === p || location.pathname.startsWith(`${p}/`))?.[1]
    || visible.find((item) => (item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)))?.label
    || Object.entries(EXTRA_TITLES).find(([p]) => location.pathname.startsWith(p))?.[1]
    || 'TaskFlow';

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <BrandLockup size={30} mode={introMode} />
        </div>

        <nav className="sidebar-nav">
          {visible.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            >
              <Icon name={item.icon} />
              {item.label}
            </NavLink>
          ))}

          {can('task.create') && !gated && (
            <button type="button" className="btn btn-primary btn-block" style={{ marginTop: 14 }} onClick={() => setCreating(true)}>
              <Icon name="plus" /> New task
            </button>
          )}
        </nav>

        <div className="sidebar-foot">
          <div className="row">
            <Avatar userId={user.id} name={user.full_name} color={user.avatar_color} size={30} />
            <div className="grow truncate">
              <div className="small" style={{ fontWeight: 600 }}>{user.full_name}</div>
              <div className="small muted">{{ super_admin: 'Super admin', admin: 'Admin', manager: 'Manager', member: 'Member', viewer: 'Viewer' }[user.role] || user.role}</div>
            </div>
            <button type="button" className="btn btn-ghost btn-icon" onClick={handleSignOut} title="Sign out">
              <Icon name="logout" />
            </button>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <BrandMark size={28} mode="off" className="topbar-mark" />
          <div className="topbar-title grow truncate">{pageTitle}</div>

          {!gated && <TodosHeaderButton />}

          {/* the phone's bottom bar has no room for it: on phones the Library sits beside the To-dos button */}
          {!gated && libraryShows && (
            <NavLink to="/library" className={({ isActive }) => `btn btn-ghost btn-sm lib-head-btn ${isActive ? 'is-active' : ''}`}
              aria-label="Library" title="Library (Ctrl K finds a document)">
              <Icon name="folder" size={16} />
            </NavLink>
          )}

          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => {
              const next = !soundOn;
              setSoundEnabled(next);
              setSoundOn(next);
              if (next) {
                playChime();
                requestNotificationPermission();
              }
            }}
            title={soundOn ? 'Alert sound is on — click to mute' : 'Alert sound is off — click to enable'}
          >
            <Icon name={soundOn ? 'sound' : 'mute'} />
          </button>

          <button type="button" className="btn btn-ghost btn-icon" onClick={toggleTheme} title="Switch theme">
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => {
              setShowNotifications(true);
              if (notifications.unread) api.markNotificationsRead().then(loadNotifications);
            }}
            title="Notifications"
            style={{ position: 'relative' }}
          >
            <Icon name="bell" />
            {notifications.unread > 0 && (
              <span
                style={{
                  position: 'absolute',
                  top: 5,
                  right: 5,
                  minWidth: 15,
                  height: 15,
                  borderRadius: 999,
                  background: 'var(--critical)',
                  color: '#fff',
                  fontSize: 9.5,
                  fontWeight: 700,
                  display: 'grid',
                  placeItems: 'center',
                  padding: '0 3px',
                }}
              >
                {notifications.unread}
              </span>
            )}
          </button>

          {can('task.create') && !gated && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)} aria-label="New task">
              <Icon name="plus" size={14} />
              <span className="new-task-label">New</span>
            </button>
          )}
        </header>

        {!online && <div className="offline-banner">Offline — showing the last data loaded. Changes cannot be saved.</div>}

        <main className="page">
          <div className="page-narrow">
            {/* keyed by page, so moving to another page clears a crash */}
            {/* the Library keeps one boundary for all its addresses (it has its own per page),
                so opening a document's panel never reloads the list behind it */}
            <PageErrorBoundary key={location.pathname.startsWith('/library') ? '/library' : location.pathname}>{gated ? <AttendanceGate /> : children}</PageErrorBoundary>
          </div>
        </main>
      </div>

      <nav className="mobile-nav">
        {mobileVisible.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => `nav-item grow ${isActive ? 'active' : ''}`}
          >
            <Icon name={item.icon} size={20} />
            {item.label}
          </NavLink>
        ))}
      </nav>

      {creating && (
        <TaskDialog
          onClose={() => setCreating(false)}
          onSaved={() => {
            refresh();
            navigate(location.pathname, { replace: true, state: { refreshedAt: Date.now() } });
          }}
        />
      )}

      {showNotifications && (
        <Modal title="Notifications" onClose={() => setShowNotifications(false)}>
          {notificationPermission() === 'default' && (
            <div className="card card-pad row-between" style={{ marginBottom: 12, gap: 10 }}>
              <div className="small">
                Allow desktop alerts so new assignments reach you even when TaskFlow is in another tab.
              </div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => requestNotificationPermission()}
              >
                Allow
              </button>
            </div>
          )}
          {notifications.notifications.length === 0 ? (
            <div className="empty small">Nothing yet — assignments and deadline warnings land here.</div>
          ) : (
            notifications.notifications.map((n) => (n.entity_type || n.available === false ? (
              <BellItem key={n.id} n={n} onChanged={loadNotifications} onClose={() => setShowNotifications(false)} />
            ) : (
              <button
                key={n.id}
                type="button"
                className="activity-line"
                style={{
                  borderBottom: '1px solid var(--border)',
                  padding: '9px 0',
                  background: 'none',
                  border: 0,
                  borderBottomWidth: 1,
                  borderBottomStyle: 'solid',
                  borderBottomColor: 'var(--border)',
                  width: '100%',
                  textAlign: 'left',
                  cursor: n.task_id || n.objective_id || n.account_id || n.crm_lead_id || noticeRoute(n.type) ? 'pointer' : 'default',
                }}
                onClick={() => {
                  if (openFollowUpReminder(n)) {
                    setShowNotifications(false);
                  } else if (n.task_id) {
                    setShowNotifications(false);
                    setOpenTaskId(n.task_id);
                  } else if (n.crm_lead_id) {
                    setShowNotifications(false);
                    navigate(`/sales/leads/${n.crm_lead_id}`);
                  } else if (n.objective_id) {
                    setShowNotifications(false);
                    navigate(`/goals/${n.objective_id}`);
                  } else if (n.account_id) {
                    setShowNotifications(false);
                    navigate(`/accounts/${n.account_id}`);
                  } else if (noticeRoute(n.type)) {
                    setShowNotifications(false);
                    navigate(noticeRoute(n.type));
                  }
                }}
              >
                <Icon
                  name={
                    n.type === 'blackmark' ? 'flag'
                    : n.type === 'due_soon' ? 'clock'
                    : n.type === 'kudos' || n.type === 'recognition' ? 'trophy'
                    : n.type === 'tagged' ? 'team'
                    : n.type === 'feature_request' || n.type === 'feature_update' ? 'bulb'
                    : n.type === 'okr_digest' || n.type === 'okr_department' || n.type === 'okr_check_in' ? 'target'
                    : n.type === 'crm_digest' || n.type === 'crm_activity' || n.type === 'crm_assigned' ? 'pipeline'
                    : String(n.type).startsWith('crm_') ? 'target'
                    : ATTENDANCE_TYPES[n.type] ? 'clock'
                    : MARKETING_TYPES[n.type] ? 'mail'
                    : LIBRARY_TYPES[n.type] ? 'folder'
                    : 'bell'
                  }
                />
                <div className="grow">
                  <div style={{ fontWeight: 600 }}>{n.title}</div>
                  {n.body && <div className="small muted">{n.body}</div>}
                  {LIBRARY_TYPES[n.type] && <span className="small muted">Library · asked for a document</span>}
                  {n.task_ref && <span className="task-ref">{n.task_ref}</span>}
                  {n.objective_title && <span className="small muted">{n.objective_title}</span>}
                  {n.account_name && <span className="small muted">{n.account_name}</span>}
                </div>
                <span className="small muted">{new Date(n.created_at).toLocaleDateString()}</span>
              </button>
            )))
          )}
          {notifications.snoozed > 0 && <div className="small muted" style={{ paddingTop: 8 }}>{notifications.snoozed} snoozed by you: they come back at the time you chose.</div>}
        </Modal>
      )}

      {signingOut && openSession && (
        <SignOutReminder session={openSession} onClose={() => setSigningOut(false)} onSignOut={() => { setSigningOut(false); signOut(); }} />
      )}

      {openTaskId && (
        <TaskDialog taskId={openTaskId} onClose={() => setOpenTaskId(null)} onSaved={loadNotifications} />
      )}

      {finding && finderOn && (
        <FinderBoundary onFail={finderFailed}>
          <Suspense fallback={null}>
            <Finder onClose={closeFinder} />
          </Suspense>
        </FinderBoundary>
      )}

      {sentOffer && libraryShows && (
        <FinderBoundary>
          <Suspense fallback={null}>
            <SentOfferBar />
          </Suspense>
        </FinderBoundary>
      )}
    </div>
  );
}
