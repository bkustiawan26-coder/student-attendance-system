import { useEffect } from 'react';
import { can } from '../../services/rbac';
import { listMyNotifications, listNotificationLog, listProviders, markRead } from '../../services/notifications';
import { useApp, useData } from '../state';
import { Icon } from '../components/Icon';
import { Empty } from '../components/ui';

export function NotificationsPage() {
  const { ctx, bump } = useApp();
  const { data: mine } = useData(() => listMyNotifications(ctx), [ctx.user.id]);
  const admin = can(ctx.user.role, 'audit.view');
  const { data: log } = useData(() => (admin ? listNotificationLog(ctx) : Promise.resolve([])), [ctx.schoolId]);
  useEffect(() => {
    const unread = mine?.filter((n) => !n.readAt).map((n) => n.id) ?? [];
    if (unread.length) markRead(ctx, unread).then(bump);
  }, [mine]);
  return (
    <>
      <div className="page-head"><h1>Notifikasi</h1></div>
      <div className="grid two">
        <section className="card">
          <h2>Untuk saya</h2>
          {!mine?.length ? <Empty title="Belum ada notifikasi" icon="bell" /> : mine.map((n) => (
            <div key={n.id} className="list-item" style={{ alignItems: 'flex-start' }}>
              <span className="dot" style={{ background: n.readAt ? 'var(--border-strong)' : 'var(--accent)', marginTop: 6 }} />
              <div style={{ flex: 1 }}><b>{n.title}</b><div className="small muted">{n.body}</div><div className="tiny muted">{new Date(n.createdAt).toLocaleString('id-ID')}</div></div>
            </div>
          ))}
        </section>
        <div className="col">
          <section className="card">
            <h2>Saluran pengiriman</h2>
            <span className="small muted">Notifikasi orang tua dikirim lewat semua saluran yang aktif. Saluran eksternal dapat ditambahkan tanpa mengubah alur absensi.</span>
            {listProviders().map((p) => (
              <div key={p.channel} className="list-item">
                <Icon name={p.isConfigured() ? 'check' : 'x'} />
                <div style={{ flex: 1 }}><b>{p.name}</b><div className="small muted">{p.description}</div></div>
                <span className={`pill ${p.isConfigured() ? 'ok' : 'neutral'}`}>{p.isConfigured() ? 'Aktif' : 'Belum dikonfigurasi'}</span>
              </div>
            ))}
          </section>
          {admin && (
            <section className="card">
              <h2>Riwayat pengiriman sekolah</h2>
              {!log?.length ? <Empty title="Belum ada pengiriman" /> : log.slice(0, 50).map((n) => (
                <div key={n.id} className="list-item small">
                  <div style={{ flex: 1 }}><b>{n.title}</b><div className="muted">{n.body}</div></div>
                  <span className={`pill ${n.deliveryStatus === 'sent' ? 'ok' : n.deliveryStatus === 'failed' ? 'bad' : 'neutral'}`}>{n.channel === 'in_app' ? 'Aplikasi' : n.channel} · {n.deliveryStatus}</span>
                </div>
              ))}
            </section>
          )}
        </div>
      </div>
    </>
  );
}
