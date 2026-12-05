import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ROLE_LABEL } from '../core/types';
import { logout, switchSchool } from '../services/auth';
import { unreadCount } from '../services/notifications';
import { listSchools } from '../services/people';
import { can } from '../services/rbac';
import { syncStatus, type SyncStatus } from '../services/sync';
import { useApp, useData } from './state';
import { Icon } from './components/Icon';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  show: boolean;
  section?: string;
}

export function Layout() {
  const { ctx, setCtx, school, version, run } = useApp();
  const [open, setOpen] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const loc = useLocation();
  const nav = useNavigate();
  const role = ctx.user.role;
  const family = role === 'siswa' || role === 'orang_tua';
  const { data: unread } = useData(() => unreadCount(ctx), [ctx.user.id]);
  const { data: schools } = useData(() => listSchools(ctx), [ctx.user.id]);

  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  useEffect(() => {
    syncStatus().then(setSync);
  }, [version, loc.pathname]);

  const items: NavItem[] = [
    { to: '/', label: family ? 'Beranda' : 'Dashboard', icon: 'home', show: true },
    { to: '/sesi', label: 'Sesi Absensi', icon: 'calendar', show: can(role, 'session.create') },
    { to: '/riwayat', label: 'Riwayat Absensi', icon: 'clock', show: true },
    { to: '/siswa', label: 'Siswa', icon: 'users', show: !family, section: 'DATA MASTER' },
    { to: '/guru', label: 'Guru', icon: 'teacher', show: can(role, 'master.write') },
    { to: '/kelas', label: 'Kelas & Jadwal', icon: 'layers', show: can(role, 'master.write') },
    { to: '/laporan', label: 'Laporan', icon: 'file', show: true, section: 'LAINNYA' },
    { to: '/notifikasi', label: 'Notifikasi', icon: 'bell', show: true },
    { to: '/pengguna', label: 'Pengguna & Akses', icon: 'shield', show: can(role, 'user.manage') },
    { to: '/pengaturan', label: 'Pengaturan', icon: 'settings', show: true }
  ];

  let lastSection = '';
  return (
    <div className="shell">
      <div className={`drawer-back${open ? ' open' : ''}`} onClick={() => setOpen(false)} />
      <nav className={`sidebar${open ? ' open' : ''}`} aria-label="Navigasi utama">
        <div className="brand">
          <div className="brand-mark"><Icon name="check" size={22} stroke={2.6} /></div>
          <div style={{ minWidth: 0 }}>
            <div className="brand-title">Student Attendance</div>
            <div className="brand-sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{school?.name ?? '—'}</div>
          </div>
        </div>
        {items.filter((i) => i.show).map((i) => {
          const header = i.section && i.section !== lastSection ? i.section : null;
          if (i.section) lastSection = i.section;
          return (
            <div key={i.to} style={{ display: 'contents' }}>
              {header && <span className="nav-label">{header}</span>}
              <NavLink to={i.to} end={i.to === '/'} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
                <Icon name={i.icon} />
                {i.label}
                {i.to === '/notifikasi' && !!unread && <span className="nav-badge">{unread}</span>}
              </NavLink>
            </div>
          );
        })}
        <div className="sync-card">
          <b><span className="dot" style={{ background: online ? 'var(--mint)' : '#f0a35a' }} />{online ? 'Online' : 'Offline'}</b>
          <span>
            {sync?.configured
              ? `Sync: ${sync.pending + sync.failed} antre${sync.lastSyncAt ? ` · terakhir ${new Date(sync.lastSyncAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}` : ''}`
              : `Mode lokal · ${sync ? sync.pending + sync.failed : 0} perubahan tersimpan di perangkat`}
          </span>
        </div>
        <div style={{ flex: 1 }} />
        <div style={{ padding: '14px 8px 4px', display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ color: '#fff', fontWeight: 700 }}>{ctx.user.name}</span>
          <span className="small" style={{ color: 'var(--brand-muted)' }}>{ROLE_LABEL[role]}</span>
        </div>
        <button className="nav-link" onClick={async () => { await logout(ctx); setCtx(null); }}>
          <Icon name="logout" />Keluar
        </button>
      </nav>
      <div className="main">
        <header className="topbar">
          <button className="btn ghost icon-btn menu-btn" aria-label="Buka menu" onClick={() => setOpen(true)}><Icon name="menu" /></button>
          <div className="grow row nowrap" style={{ gap: 8 }}>
            {role === 'super_admin' && schools && schools.length > 0 ? (
              <select
                className="select"
                aria-label="Pilih sekolah"
                style={{ maxWidth: 280 }}
                value={ctx.schoolId ?? ''}
                onChange={(e) => run(async () => { setCtx(await switchSchool(ctx, e.target.value)); nav('/'); })}
              >
                {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            ) : (
              <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{school?.name}</b>
            )}
          </div>
          <span className={`pill ${online ? 'ok' : 'warn'} hide-sm`}><Icon name={online ? 'wifi' : 'wifiOff'} size={14} />{online ? 'Online' : 'Offline'}</span>
          <NavLink to="/notifikasi" className="btn ghost icon-btn" aria-label={`Notifikasi${unread ? `, ${unread} belum dibaca` : ''}`} style={{ position: 'relative' }}>
            <Icon name="bell" />
            {!!unread && <span className="dot" style={{ position: 'absolute', top: 10, right: 10, background: 'var(--c-A)' }} />}
          </NavLink>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
