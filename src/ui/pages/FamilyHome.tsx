import { useEffect, useState } from 'react';
import type { AttendanceSession, AttendanceStatus } from '../../core/types';
import { STATUS_KEYS, STATUS_LABEL } from '../../core/types';
import { formatDateLong, formatDateShort, formatPercent, hhmm, monthName, todayKey } from '../../core/util';
import { summarize } from '../../services/analytics';
import { listCorrections, requestCorrection, studentHistory } from '../../services/attendance';
import { listMyNotifications } from '../../services/notifications';
import { listStudents } from '../../services/people';
import { useApp, useData } from '../state';
import { Icon } from '../components/Icon';
import { Empty, Field, Modal, StatusPill } from '../components/ui';

export function FamilyHome() {
  const { ctx, run } = useApp();
  const { data: kids } = useData(() => listStudents(ctx), [ctx.user.id]);
  const [kidId, setKidId] = useState('');
  useEffect(() => {
    if (kids?.length && !kidId) setKidId(kids[0].id);
  }, [kids, kidId]);
  const today = todayKey();
  const monthFrom = `${today.slice(0, 7)}-01`;
  const { data: hist } = useData(() => (kidId ? studentHistory(ctx, kidId) : Promise.resolve([])), [kidId]);
  const { data: notes } = useData(() => listMyNotifications(ctx), [ctx.user.id]);
  const { data: corrections } = useData(() => listCorrections(ctx), [ctx.user.id]);
  const [req, setReq] = useState<{ session: AttendanceSession; current: AttendanceStatus | null } | null>(null);
  const [to, setTo] = useState<AttendanceStatus>('S');
  const [reason, setReason] = useState('');

  const kid = kids?.find((k) => k.id === kidId);
  const todayItem = hist?.find((h) => h.session.date === today && h.record);
  const month = summarize((hist ?? []).filter((h) => h.session.date >= monthFrom && h.record).map((h) => h.record!.status));
  const d = new Date();

  if (kids && kids.length === 0) return <Empty title="Akun belum terhubung ke data siswa">Hubungi administrator sekolah.</Empty>;

  return (
    <>
      <div className="page-head">
        <div>
          <span className="muted">Selamat datang,</span>
          <h1>{ctx.user.name}</h1>
        </div>
        {kids && kids.length > 1 && (
          <select className="select" style={{ maxWidth: 280 }} value={kidId} onChange={(e) => setKidId(e.target.value)} aria-label="Pilih anak">
            {kids.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
        )}
      </div>
      <div className="grid two">
        <section className="card" style={{ background: 'var(--brand)', borderColor: 'var(--brand)', color: '#fff' }}>
          <div className="row"><span style={{ color: 'var(--brand-muted)' }}>Hari ini · {formatDateLong(today)}</span></div>
          <div className="row nowrap" style={{ gap: 14 }}>
            <span className="brand-mark" style={{ width: 52, height: 52, borderRadius: 16 }}><Icon name={todayItem ? 'check' : 'clock'} size={28} stroke={2.4} /></span>
            <div>
              <b style={{ fontSize: 26 }}>{todayItem ? STATUS_LABEL[todayItem.record!.status] : 'Belum tercatat'}</b>
              <div className="small" style={{ color: 'var(--brand-text)' }}>
                {kid?.name}
                {todayItem && ` · ${hhmm(todayItem.record!.recordedAt)} · ${todayItem.session.title}`}
                {todayItem?.record?.status === 'T' && ` · terlambat ${todayItem.record.minutesLate} menit`}
              </div>
            </div>
          </div>
        </section>
        <section className="card">
          <div className="card-head"><h2>Rekap {monthName(d.getMonth())}</h2><b style={{ color: 'var(--accent-text)' }}>{month.total ? `${formatPercent(month.rate)} hadir` : '—'}</b></div>
          <div className="chips">
            {STATUS_KEYS.map((k) => (
              <div key={k} className="chip" style={{ background: `var(--bg-${k})`, color: `var(--c-${k})` }}><b>{month[k]}</b><span>{STATUS_LABEL[k]}</span></div>
            ))}
          </div>
        </section>
      </div>
      <div className="grid two">
        <section className="card">
          <div className="card-head"><h2>Riwayat kehadiran</h2><span className="small muted">Ketuk untuk ajukan koreksi</span></div>
          {!hist?.length ? <Empty title="Belum ada riwayat" /> : (
            <div>
              {hist.slice(0, 30).map((h) => (
                <button key={h.session.id} className="list-item" style={{ width: '100%', background: 'none', border: 0, borderTop: '1px solid var(--border)', textAlign: 'left', cursor: 'pointer' }} onClick={() => { setReq({ session: h.session, current: h.record?.status ?? null }); setReason(''); }}>
                  <div style={{ flex: 1 }}>
                    <b>{formatDateShort(h.session.date)}</b>
                    <div className="small muted">{h.session.title}{h.record ? ` · ${hhmm(h.record.recordedAt)}` : ''}{h.record?.note ? ` · ${h.record.note}` : ''}</div>
                  </div>
                  <StatusPill status={h.record?.status ?? null} />
                </button>
              ))}
            </div>
          )}
        </section>
        <section className="card">
          <h2>Pemberitahuan</h2>
          {!notes?.length ? <Empty title="Belum ada pemberitahuan" icon="bell" /> : notes.slice(0, 8).map((n) => (
            <div key={n.id} className="list-item">
              <span className="dot" style={{ background: n.readAt ? 'var(--border-strong)' : 'var(--accent)', marginTop: 4, alignSelf: 'flex-start' }} />
              <div style={{ flex: 1 }}><b>{n.title}</b><div className="small muted">{n.body}</div><div className="tiny muted">{new Date(n.createdAt).toLocaleString('id-ID')}</div></div>
            </div>
          ))}
          {!!corrections?.length && (
            <>
              <h3 style={{ marginTop: 8 }}>Permohonan koreksi</h3>
              {corrections.slice(0, 5).map((c) => (
                <div key={c.id} className="list-item small">
                  <div style={{ flex: 1 }}>{STATUS_LABEL[c.toStatus]} · {c.reason}</div>
                  <span className={`pill ${c.state === 'pending' ? 'warn' : c.state === 'rejected' ? 'bad' : 'ok'}`}>{c.state === 'pending' ? 'Menunggu' : c.state === 'rejected' ? 'Ditolak' : 'Disetujui'}</span>
                </div>
              ))}
            </>
          )}
        </section>
      </div>
      {req && kid && (
        <Modal
          title="Ajukan koreksi absensi"
          onClose={() => setReq(null)}
          footer={
            <>
              <button className="btn" onClick={() => setReq(null)}>Batal</button>
              <button className="btn primary" onClick={async () => { const ok = await run(() => requestCorrection(ctx, req.session.id, kid.id, to, reason), 'Permohonan dikirim ke wali kelas.'); if (ok) setReq(null); }}>Kirim</button>
            </>
          }
        >
          <div className="small muted">{kid.name} · {req.session.title} · {formatDateShort(req.session.date)} · status saat ini: <b>{req.current ? STATUS_LABEL[req.current] : 'Belum tercatat'}</b></div>
          <Field label="Ubah menjadi">
            <select className="select" value={to} onChange={(e) => setTo(e.target.value as AttendanceStatus)}>
              {STATUS_KEYS.map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
            </select>
          </Field>
          <Field label="Alasan"><textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contoh: anak sakit, surat dokter menyusul" /></Field>
        </Modal>
      )}
    </>
  );
}
