import { useEffect, useState } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { Ctx } from '../core/types';
import { isSetupDone, restoreSession } from '../services/auth';
import { startAutoSync } from '../services/sync';
import { AppProvider, ToastHost } from './state';
import { Layout } from './Layout';
import { SetupPage } from './pages/SetupPage';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { FamilyHome } from './pages/FamilyHome';
import { SessionsPage } from './pages/SessionsPage';
import { SessionPage } from './pages/SessionPage';
import { ScannerPage } from './pages/ScannerPage';
import { HistoryPage } from './pages/HistoryPage';
import { StudentsPage } from './pages/StudentsPage';
import { TeachersPage } from './pages/TeachersPage';
import { ClassesPage } from './pages/ClassesPage';
import { ReportsPage } from './pages/ReportsPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { UsersPage } from './pages/UsersPage';
import { SettingsPage } from './pages/SettingsPage';

export function App() {
  const [phase, setPhase] = useState<'loading' | 'setup' | 'login' | 'ready'>('loading');
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        if (!(await isSetupDone())) return setPhase('setup');
        const c = await restoreSession();
        if (c) {
          setCtx(c);
          setPhase('ready');
        } else setPhase('login');
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return startAutoSync();
  }, []);

  const onCtx = (c: Ctx | null) => {
    if (!c || c.user.id !== ctx?.user.id) window.location.hash = '#/';
    setCtx(c);
    setPhase(c ? 'ready' : 'login');
  };

  if (error) return <div className="empty" style={{ minHeight: '100vh', justifyContent: 'center' }}><b>Gagal membuka database lokal</b><span>{error}</span></div>;
  if (phase === 'loading') return <div className="empty" style={{ minHeight: '100vh', justifyContent: 'center' }}>Memuat…</div>;

  return (
    <ToastHost>
      {phase === 'setup' && <SetupPage onDone={onCtx} />}
      {phase === 'login' && <LoginPage onLogin={onCtx} />}
      {phase === 'ready' && ctx && (
        <AppProvider ctx={ctx} setCtx={onCtx}>
          <HashRouter>
            <Routes>
              <Route element={<Layout />}>
                <Route index element={ctx.user.role === 'siswa' || ctx.user.role === 'orang_tua' ? <FamilyHome /> : <DashboardPage />} />
                <Route path="sesi" element={<SessionsPage />} />
                <Route path="sesi/:id" element={<SessionPage />} />
                <Route path="sesi/:id/scan" element={<ScannerPage />} />
                <Route path="riwayat" element={<HistoryPage />} />
                <Route path="siswa" element={<StudentsPage />} />
                <Route path="guru" element={<TeachersPage />} />
                <Route path="kelas" element={<ClassesPage />} />
                <Route path="laporan" element={<ReportsPage />} />
                <Route path="notifikasi" element={<NotificationsPage />} />
                <Route path="pengguna" element={<UsersPage />} />
                <Route path="pengaturan" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </HashRouter>
        </AppProvider>
      )}
    </ToastHost>
  );
}
