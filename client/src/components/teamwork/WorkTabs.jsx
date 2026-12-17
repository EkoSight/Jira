import { Link, useLocation } from 'react-router-dom';
import { useTeamWorkAccess } from '../../lib/useTeamWorkAccess.js';

const TABS = [
  { key: 'mine', to: '/my-tasks', label: 'Mine', match: (p) => p === '/my-tasks' || p === '/my-tasks/' },
  { key: 'team', to: '/my-tasks/team', label: 'Team tasks', match: (p) => p.startsWith('/my-tasks/team') },
  { key: 'managers', to: '/my-tasks/managers', label: 'Managers', match: (p) => p.startsWith('/my-tasks/managers') },
];

/**
 * My tasks' three tabs: Mine, Team tasks and Managers. They are links (each
 * tab has its own address), and the last two show only to people who may use
 * them. With neither of those, nothing is shown and My tasks looks as before.
 * When the check of what they may use fails (no connection, a server fault),
 * Mine and the tab of the page they are on still show, so there is always a
 * way back to Mine; nothing more is offered until the check answers.
 */
export default function WorkTabs() {
  const { pathname } = useLocation();
  const { status, access } = useTeamWorkAccess();
  let tabs;
  if (status === 'ready' && access) {
    tabs = TABS.filter((tab) => tab.key === 'mine'
      || (tab.key === 'team' && access.can_use)
      || (tab.key === 'managers' && access.managers));
  } else if (status === 'error') {
    tabs = TABS.filter((tab) => tab.key === 'mine' || tab.match(pathname));
  } else {
    return null;
  }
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
