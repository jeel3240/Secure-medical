import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/store';
import { BrandMark } from '../components/BrandMark';
import { IncomingCall } from './IncomingCall';
import { TakingCalls } from './TakingCalls';
import { UserMenu } from './UserMenu';

export function AppShell() {
  const user = useAuth((s) => s.user)!;

  return (
    <div className="shell">
      <header className="appbar">
        <div className="appbar__inner">
          <NavLink to="/" className="appbar__brand">
            <BrandMark />
            SM Call Center
          </NavLink>

          <nav className="appbar__nav" aria-label="Primary">
            <NavLink to="/queue" className="appbar__link">
              Queue
            </NavLink>
            {/* Everyone's, agents included - DASHBOARD.md. */}
            <NavLink to="/dashboard" className="appbar__link">
              Dashboard
            </NavLink>
            {/* Everyone's too: anyone signed in uploads and starts a list (Jeel, 2026-12-14) - CALL-LISTS.md. */}
            <NavLink to="/lists" className="appbar__link">
              Lists
            </NavLink>
            <NavLink to="/callbacks" className="appbar__link">
              My Callbacks
            </NavLink>
            {user.role === 'superadmin' ? (
              <NavLink to="/admin" className="appbar__link">
                Admin
              </NavLink>
            ) : null}
          </nav>

          <div className="appbar__right">
            <TakingCalls />
            <UserMenu user={user} />
          </div>
        </div>
      </header>

      <main className="shell__content">
        <Outlet />
      </main>

      {/* A lead calling in can arrive on any screen - INCOMING-CALLS.md. */}
      <IncomingCall />
    </div>
  );
}
