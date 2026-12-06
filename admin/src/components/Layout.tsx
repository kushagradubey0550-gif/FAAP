import { useQuery } from '@tanstack/react-query';
import { Navigate, NavLink, Outlet, useNavigate } from 'react-router';
import { authApi, moderationApi } from '../api/endpoints';
import { APP_NAME } from '../config';
import { useAuth } from '../store/auth';

/** Guards admin pages and renders the top bar. */
export function Layout() {
  const { user, refreshToken, clear } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user?.role === 'admin';
  // Open-report count for the nav badge.
  const openReports = useQuery({
    queryKey: ['reports', 'open', 'count'],
    queryFn: () => moderationApi.reports({ status: 'open', limit: 1 }).then((r) => r.pagination.total),
    enabled: isAdmin,
    refetchInterval: 60_000,
  });

  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== 'admin') {
    return (
      <div className="centered">
        <p>This account is not an admin.</p>
        <button onClick={clear}>Sign out</button>
      </div>
    );
  }

  async function logout() {
    if (refreshToken) await authApi.logout(refreshToken);
    clear();
    navigate('/login');
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          {APP_NAME} <span>Admin</span>
        </div>
        <nav>
          <NavLink to="/" end>
            Dashboard
          </NavLink>
          <NavLink to="/series">Series</NavLink>
          <NavLink to="/moderation">
            Moderation
            {!!openReports.data && (
              <span className="nav-count" aria-label={`${openReports.data} open reports`}>
                {openReports.data}
              </span>
            )}
          </NavLink>
          <NavLink to="/users">Users</NavLink>
          <NavLink to="/notifications">Notifications</NavLink>
          <NavLink to="/pages">Pages</NavLink>
        </nav>
        <div className="spacer" />
        <span className="muted">{user.email}</span>
        <button className="ghost" onClick={logout}>
          Sign out
        </button>
      </header>
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}
