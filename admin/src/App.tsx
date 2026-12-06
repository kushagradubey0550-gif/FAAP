import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { Layout } from './components/Layout';
import { APP_NAME } from './config';
import { DashboardPage } from './pages/DashboardPage';
import { EpisodePage } from './pages/EpisodePage';
import { LoginPage } from './pages/LoginPage';
import { ModerationPage } from './pages/ModerationPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { PagesPage } from './pages/PagesPage';
import { SeriesCreatePage } from './pages/SeriesCreatePage';
import { SeriesDetailPage } from './pages/SeriesDetailPage';
import { SeriesListPage } from './pages/SeriesListPage';
import { UsersPage } from './pages/UsersPage';

export function App() {
  useEffect(() => {
    document.title = `${APP_NAME} Admin`;
  }, []);

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<Layout />}>
        <Route index element={<DashboardPage />} />
        <Route path="/series" element={<SeriesListPage />} />
        <Route path="/series/new" element={<SeriesCreatePage />} />
        <Route path="/series/:id" element={<SeriesDetailPage />} />
        <Route path="/episodes/:id" element={<EpisodePage />} />
        <Route path="/moderation" element={<ModerationPage />} />
        <Route path="/users" element={<UsersPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/pages" element={<PagesPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
