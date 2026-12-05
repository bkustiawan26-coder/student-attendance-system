import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { SessionType } from '../../core/types';
import { SESSION_TYPE_LABEL } from '../../core/types';
import { dayOfWeek, formatDateLong, todayKey } from '../../core/util';
import { listClasses, listSchedules, listSubjects } from '../../services/academic';
import { createSession, listSessions } from '../../services/attendance';
import { accessibleClassIds } from '../../services/rbac';
import { db } from '../../core/db';
import { useApp, useData } from '../state';
import { Icon } from '../components/Icon';
import { Empty, Field, Modal } from '../components/ui';

export async function myClasses(ctx: Parameters<typeof listClasses>[0]) {
  const all = await listClasses(ctx);
  const allowed = await accessibleClassIds(ctx);
  return allowed === 'all' ? all : all.filter((c) => allowed.has(c.id));
}

export function SessionsPage() {
  const { ctx, run } = useApp();
  const nav = useNavigate();
  const [date, setDate] = useState(todayKey());
  const [show, setShow] = useState(false);
  const { data: sessions } = useData(() => listSessions(ctx, { date }), [date, ctx.schoolId]);
  const { data: classes } = useData(() => myClasses(ctx), [ctx.schoolId]);
  const { data: subjects } = useData(() => listSubjects(ctx), [ctx.schoolId]);
  const { data: todaySchedules } = useData(async () => {
    if (!ctx.user.teacherId) return [];
    return (await listSchedules(ctx)).filter((s) => s.teacherId === ctx.user.teacherId && s.dayOfWeek === dayOfWeek(date));
  }, [date, ctx.schoolId]);
  const { data: counts } = useData(async () => {
    const m = new Map<string, number>();
    for (const s of sessions ?? []) m.set(s.id, await db.records.where('sessionId').equals(s.id).count());
    return m;
  }, [sessions]);
  const [f, setF] = useState({ classId: '', type: 'pagi' as SessionType, subjectId: '', startTime: '', endTime: '', title: '' });
  const className = (id: string) => classes?.find((c) => c.id === id)?.name ?? '—';
  const subjectName = (id: string | null) => subjects?.find((s) => s.id === id)?.name ?? '';

  const start = async (input: Parameters<typeof createSession>[1]) => {
    const s = await run(() => createSession(ctx, { ...input, date }), 'Sesi dibuka.');
    if (s) nav(`/sesi/${s.id}`);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Sesi Absensi</h1>
          <div className="sub">{formatDateLong(date)}</div>
        </div>
        <div className="row">
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value || todayKey())} aria-label="Tanggal" style={{ width: 170 }} />
          <button className="btn primary" onClick={() => { setF({ classId: classes?.[0]?.id ?? '', type: 'pagi', subjectId: '', startTime: '', endTime: '', title: '' }); setShow(true); }}><Icon name="plus" />Sesi baru</button>
        </div>
      </div>

      {!!todaySchedules?.length && (
        <section className="card">
          <h2>Jadwal mengajar Anda</h2>
          <div className="grid kpi">
            {todaySchedules.map((s) => {
              const existing = sessions?.find((x) => x.classId === s.classId && x.subjectId === s.subjectId && x.type === 'mapel');
              return (
                <div key={s.id} className="kpi-tile">
                  <b>{className(s.classId)} · {subjectName(s.subjectId)}</b>
                  <span className="small muted">{s.startTime}–{s.endTime}</span>
                  {existing ? (
                    <Link className="btn sm" to={`/sesi/${existing.id}`}>Buka sesi</Link>
                  ) : (
                    <button className="btn sm primary" onClick={() => start({ classId: s.classId, type: 'mapel', subjectId: s.subjectId, startTime: s.startTime, endTime: s.endTime })}>Mulai absensi</button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {!!classes?.length && (
        <section className="card">
          <h2>Kedatangan pagi</h2>
          <div className="row">
            {classes.map((c) => {
              const existing = sessions?.find((x) => x.classId === c.id && x.type === 'pagi');
              return existing ? (
                <Link key={c.id} className="btn sm" to={`/sesi/${existing.id}`}><Icon name={existing.status === 'open' ? 'clock' : 'check'} size={14} />{c.name}</Link>
              ) : (
                <button key={c.id} className="btn sm primary" onClick={() => start({ classId: c.id, type: 'pagi' })}><Icon name="plus" size={14} />{c.name}</button>
              );
            })}
          </div>
        </section>
      )}

      <section className="card pad0">
        <div className="card-head" style={{ padding: 16 }}><h2>Sesi pada tanggal ini</h2><span className="small muted">{sessions?.length ?? 0} sesi</span></div>
        {!sessions?.length ? <Empty title="Belum ada sesi" icon="calendar">Buat sesi baru atau mulai dari jadwal.</Empty> : (
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>Kelas</th><th>Sesi</th><th>Jam</th><th>Tercatat</th><th>Status</th></tr></thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id} className="clickable" onClick={() => nav(`/sesi/${s.id}`)}>
                    <td className="bold">{className(s.classId)}</td>
                    <td>{s.title}<div className="tiny muted">{SESSION_TYPE_LABEL[s.type]}</div></td>
                    <td>{s.startTime}–{s.endTime}</td>
                    <td>{counts?.get(s.id) ?? '…'}</td>
                    <td><span className={`pill ${s.status === 'open' ? 'warn' : 'ok'}`}>{s.status === 'open' ? 'Berlangsung' : s.status === 'locked' ? 'Dikunci' : 'Terverifikasi'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {show && (
        <Modal
          title="Buka sesi absensi"
          onClose={() => setShow(false)}
          footer={
            <>
              <button className="btn" onClick={() => setShow(false)}>Batal</button>
              <button className="btn primary" onClick={() => start({ classId: f.classId, type: f.type, subjectId: f.subjectId || null, startTime: f.startTime || undefined, endTime: f.endTime || undefined, title: f.title || undefined })}>Buka sesi</button>
            </>
          }
        >
          <div className="form-grid">
            <Field label="Kelas">
              <select className="select" value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}>
                {classes?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Jenis sesi">
              <select className="select" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as SessionType })}>
                {Object.entries(SESSION_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            {f.type === 'mapel' && (
              <Field label="Mata pelajaran">
                <select className="select" value={f.subjectId} onChange={(e) => setF({ ...f, subjectId: e.target.value })}>
                  <option value="">Pilih…</option>
                  {subjects?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </Field>
            )}
            {f.type === 'kegiatan' && <Field label="Nama kegiatan"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Pramuka, upacara, dll." /></Field>}
            <Field label="Jam mulai" hint="Kosongkan untuk mengikuti jadwal/pengaturan"><input className="input" type="time" value={f.startTime} onChange={(e) => setF({ ...f, startTime: e.target.value })} /></Field>
            <Field label="Jam berakhir"><input className="input" type="time" value={f.endTime} onChange={(e) => setF({ ...f, endTime: e.target.value })} /></Field>
          </div>
          {!classes?.length && <div className="banner warn"><Icon name="warn" />Belum ada kelas yang ditugaskan kepada Anda.</div>}
        </Modal>
      )}
    </>
  );
}
