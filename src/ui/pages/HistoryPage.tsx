import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db } from '../../core/db';
import { STATUS_LABEL } from '../../core/types';
import { addDays, formatDateShort, hhmm, todayKey } from '../../core/util';
import { summarize } from '../../services/analytics';
import { decideCorrection, listCorrections, listSessions, studentHistory } from '../../services/attendance';
import { listStudents } from '../../services/people';
import { can } from '../../services/rbac';
import { useApp, useData } from '../state';
import { Icon } from '../components/Icon';
import { Empty, Field, StatusPill, Tabs } from '../components/ui';
import { myClasses } from './SessionsPage';

export function HistoryPage() {
  const { ctx, run } = useApp();
  const family = ctx.user.role === 'siswa' || ctx.user.role === 'orang_tua';
  const [tab, setTab] = useState<'sesi' | 'siswa' | 'koreksi'>(family ? 'siswa' : 'sesi');
  const [from, setFrom] = useState(addDays(todayKey(), -14));
  const [to, setTo] = useState(todayKey());
  const [classId, setClassId] = useState('');
  const [studentId, setStudentId] = useState('');
  const nav = useNavigate();
  const { data: classes } = useData(() => (family ? Promise.resolve([]) : myClasses(ctx)), [ctx.schoolId]);
  const { data: sessions } = useData(() => (family ? Promise.resolve([]) : listSessions(ctx, { from, to, classId: classId || undefined })), [from, to, classId, ctx.schoolId]);
  const { data: stats } = useData(async () => {
    const m = new Map<string, ReturnType<typeof summarize>>();
    for (const s of sessions ?? []) m.set(s.id, summarize((await db.records.where('sessionId').equals(s.id).toArray()).map((r) => r.status)));
    return m;
  }, [sessions]);
  const { data: students } = useData(() => listStudents(ctx, { classId: classId || undefined }), [classId, ctx.schoolId]);
  const sid = studentId || (family ? students?.[0]?.id ?? '' : '');
  const { data: hist } = useData(() => (sid ? studentHistory(ctx, sid, from, to) : Promise.resolve([])), [sid, from, to]);
  const { data: corrections } = useData(() => listCorrections(ctx), [ctx.schoolId]);
  const classMap = new Map(classes?.map((c) => [c.id, c.name]));
  const studentMap = new Map(students?.map((s) => [s.id, s.name]));
  const pending = corrections?.filter((c) => c.state === 'pending') ?? [];

  const tabs = family
    ? [{ id: 'siswa' as const, label: 'Riwayat' }, { id: 'koreksi' as const, label: `Permohonan koreksi` }]
    : [{ id: 'sesi' as const, label: 'Per sesi' }, { id: 'siswa' as const, label: 'Per siswa' }, { id: 'koreksi' as const, label: `Koreksi${pending.length ? ` (${pending.length})` : ''}` }];

  return (
    <>
      <div className="page-head"><h1>Riwayat Absensi</h1></div>
      <Tabs value={tab} onChange={setTab} items={tabs} />
      <div className="card" style={{ padding: 14 }}>
        <div className="form-grid">
          <Field label="Dari"><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="Sampai"><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          {!family && (
            <Field label="Kelas">
              <select className="select" value={classId} onChange={(e) => { setClassId(e.target.value); setStudentId(''); }}>
                <option value="">Semua kelas</option>
                {classes?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          )}
          {tab === 'siswa' && (students?.length ?? 0) > (family ? 1 : 0) && (
            <Field label="Siswa">
              <select className="select" value={sid} onChange={(e) => setStudentId(e.target.value)}>
                {!family && <option value="">Pilih siswa…</option>}
                {students?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
          )}
        </div>
      </div>

      {tab === 'sesi' && (
        <section className="card pad0">
          {!sessions?.length ? <Empty title="Tidak ada sesi pada rentang ini" icon="calendar" /> : (
            <div className="table-wrap">
              <table className="t">
                <thead><tr><th>Tanggal</th><th>Kelas</th><th>Sesi</th><th>H</th><th>T</th><th>I</th><th>S</th><th>A</th><th>D</th><th>%</th><th>Status</th></tr></thead>
                <tbody>
                  {sessions.map((s) => {
                    const c = stats?.get(s.id);
                    return (
                      <tr key={s.id} className="clickable" onClick={() => nav(`/sesi/${s.id}`)}>
                        <td>{formatDateShort(s.date)}</td>
                        <td className="bold">{classMap.get(s.classId) ?? '—'}</td>
                        <td>{s.title}</td>
                        <td>{c?.H}</td><td>{c?.T}</td><td>{c?.I}</td><td>{c?.S}</td><td>{c?.A}</td><td>{c?.D}</td>
                        <td className="bold">{c?.total ? `${c.rate}%` : '—'}</td>
                        <td><span className={`pill ${s.status === 'open' ? 'warn' : 'ok'}`}>{s.status === 'open' ? 'Berlangsung' : s.status === 'locked' ? 'Dikunci' : 'Terverifikasi'}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'siswa' && (
        <section className="card">
          {!sid ? <Empty title="Pilih siswa" icon="users" /> : !hist?.length ? <Empty title="Belum ada riwayat pada rentang ini" /> : (
            <>
              <div className="row small">
                {(() => {
                  const c = summarize(hist.filter((h) => h.record).map((h) => h.record!.status));
                  return <><b>{c.rate}% kehadiran</b><span className="muted">· H {c.H} · T {c.T} · I {c.I} · S {c.S} · A {c.A} · D {c.D}</span></>;
                })()}
              </div>
              {hist.map((h) => (
                <div key={h.session.id} className="list-item">
                  <div style={{ flex: 1 }}>
                    <b>{formatDateShort(h.session.date)} · {h.session.title}</b>
                    <div className="small muted">{h.record ? `${hhmm(h.record.recordedAt)} · ${h.record.method === 'qr' ? 'QR' : h.record.method}` : 'Belum tercatat'}{h.record?.note ? ` · ${h.record.note}` : ''}</div>
                  </div>
                  <StatusPill status={h.record?.status ?? null} />
                </div>
              ))}
            </>
          )}
        </section>
      )}

      {tab === 'koreksi' && (
        <section className="card">
          {!corrections?.length ? <Empty title="Belum ada koreksi" icon="edit" /> : corrections.map((c) => (
            <div key={c.id} className="list-item" style={{ alignItems: 'flex-start' }}>
              <div style={{ flex: 1 }}>
                <b>{studentMap.get(c.studentId) ?? 'Siswa'}</b>
                <div className="small">{c.fromStatus ? STATUS_LABEL[c.fromStatus] : 'Belum'} → <b>{STATUS_LABEL[c.toStatus]}</b> · {c.reason}</div>
                <div className="tiny muted">{new Date(c.createdAt).toLocaleString('id-ID')}</div>
              </div>
              {c.state === 'pending' && can(ctx.user.role, 'correction.decide') ? (
                <div className="row">
                  <button className="btn sm danger" onClick={() => run(() => decideCorrection(ctx, c.id, false), 'Permohonan ditolak.')}><Icon name="x" size={14} />Tolak</button>
                  <button className="btn sm primary" onClick={() => run(() => decideCorrection(ctx, c.id, true), 'Koreksi disetujui.')}><Icon name="check" size={14} />Setujui</button>
                </div>
              ) : (
                <span className={`pill ${c.state === 'pending' ? 'warn' : c.state === 'rejected' ? 'bad' : 'ok'}`}>{c.state === 'pending' ? 'Menunggu' : c.state === 'rejected' ? 'Ditolak' : c.state === 'approved' ? 'Disetujui' : 'Diterapkan'}</span>
              )}
            </div>
          ))}
        </section>
      )}
    </>
  );
}
