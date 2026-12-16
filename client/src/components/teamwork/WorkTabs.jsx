import { Link, useLocation } from 'react-router-dom';
import { useTeamWorkAccess } from '../../lib/useTeamWorkAccess.js';

/**
 * My tasks' three tabs: Mine, Team tasks and Managers. They are links (each
 * tab has its own address), and the last two show only to people who may use
 * them. With neither of those, nothing is shown and My tasks looks as before.
 */
export default function WorkTabs() {
  const { pathname } = useLocation();
  const { status, access } = useTeamWorkAccess();
  if (status !== 'ready' || !access) return null;
  const tabs = [
    { to: '/my-tasks', label: 'Mine', match: (p) => p === '/my-tasks' || p === '/my-tasks/' },
    access.can_use && { to: '/my-tasks/team', label: 'Team tasks', match: (p) => p.startsWith('/my-tasks/team') },
    access.managers && { to: '/my-tasks/managers', label: 'Managers', match: (p) => p.startsWith('/my-tasks/managers') },
  ].filter(Boolean);
  if (tabs.length < 2) return null;
  return (
    <nav className="tabs tabs-scroll tw-tabs" aria-label="My tasks views">
      {tabs.map((tab) => {
        const active = tab.match(pathname);
        // the exact page, or (on a person's page) the section it belongs to
        const current = active ? (pathname === tab.to ? 'page' : 'true') : undefined;
        return (
          <Link key={tab.to} to={tab.to} className={`tab${active ? ' active' : ''}`} aria-current={current}>
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
