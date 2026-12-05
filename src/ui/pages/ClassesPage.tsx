import { useState } from 'react';
import type { AcademicYear, ClassRoom, Schedule, Subject } from '../../core/types';
import { dayName, formatDateShort } from '../../core/util';
import {
  deleteClass,
  deleteHoliday,
  deleteSchedule,
  deleteSubject,
  listAcademicYears,
  listClasses,
  listHolidays,
  listSchedules,
  listSubjects,
  saveAcademicYear,
  saveClass,
  saveHoliday,
  saveSchedule,
  saveSubject
} from '../../services/academic';
import { listStudents, listTeachers } from '../../services/people';
import { useApp, useData } from '../state';
import { Icon } from '../components/Icon';
import { Empty, Field, Modal, Tabs } from '../components/ui';

type Tab = 'kelas' | 'tahun' | 'mapel' | 'jadwal' | 'libur';

export function ClassesPage() {
  const { ctx, run, school } = useApp();
  const [tab, setTab] = useState<Tab>('kelas');
  const { data: years } = useData(() => listAcademicYears(ctx), [ctx.schoolId]);
  const { data: classes } = useData(() => listClasses(ctx), [ctx.schoolId]);
  const { data: teachers } = useData(() => listTeachers(ctx, false), [ctx.schoolId]);
  const { data: subjects } = useData(() => listSubjects(ctx), [ctx.schoolId]);
  const { data: students } = useData(() => listStudents(ctx), [ctx.schoolId]);
  const [scheduleClass, setScheduleClass] = useState('');
  const { data: schedules } = useData(() => listSchedules(ctx, scheduleClass || undefined), [ctx.schoolId, scheduleClass]);
  const { data: holidays } = useData(() => listHolidays(ctx), [ctx.schoolId]);
  const [cls, setCls] = useState<Partial<ClassRoom> | null>(null);
  const [yr, setYr] = useState<Partial<AcademicYear> | null>(null);
  const [sub, setSub] = useState<Partial<Subject> | null>(null);
  const [sch, setSch] = useState<Partial<Schedule> | null>(null);
  const [hol, setHol] = useState<{ id?: string; date: string; name: string } | null>(null);
  const tName = (id: string | null | undefined) => teachers?.find((t) => t.id === id)?.name ?? '—';
  const cName = (id: string) => classes?.find((c) => c.id === id)?.name ?? '—';
  const sName = (id: string) => subjects?.find((s) => s.id === id)?.name ?? '—';
  const activeYear = years?.find((y) => y.active);
  const gradeRange = school?.level === 'SD' ? [1, 6] : school?.level === 'SMP' ? [7, 9] : [10, 12];

  return (
    <>
      <div className="page-head">
        <div><h1>Kelas & Jadwal</h1><div className="sub">Tahun ajaran aktif: {activeYear ? `${activeYear.name} ${activeYear.semester}` : '—'} · Jenjang {school?.level}</div></div>
      </div>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'kelas', label: 'Kelas' }, { id: 'tahun', label: 'Tahun Ajaran' }, { id: 'mapel', label: 'Mata Pelajaran' }, { id: 'jadwal', label: 'Jadwal' }, { id: 'libur', label: 'Kalender Libur' }]} />

      {tab === 'kelas' && (
        <section className="card pad0">
          <div className="card-head" style={{ padding: 14 }}><h2>Kelas</h2><button className="btn primary sm" onClick={() => setCls({ grade: gradeRange[0], name: '', homeroomTeacherId: null })}><Icon name="plus" size={14} />Tambah kelas</button></div>
          {!classes?.length ? <Empty title="Belum ada kelas" icon="layers" /> : (
            <div className="table-wrap"><table className="t">
              <thead><tr><th>Kelas</th><th>Tingkat</th><th>Wali kelas</th><th>Siswa aktif</th><th></th></tr></thead>
              <tbody>{classes.map((c) => (
                <tr key={c.id} className="clickable" onClick={() => setCls(c)}>
                  <td className="bold">{c.name}</td><td>{c.grade}</td><td>{tName(c.homeroomTeacherId)}</td>
                  <td>{students?.filter((s) => s.classId === c.id).length ?? 0}</td>
                  <td style={{ textAlign: 'right' }}><Icon name="chevron" /></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      )}

      {tab === 'tahun' && (
        <section className="card pad0">
          <div className="card-head" style={{ padding: 14 }}><h2>Tahun ajaran</h2><button className="btn primary sm" onClick={() => setYr({ name: '', semester: 'Ganjil', startDate: '', endDate: '', active: false })}><Icon name="plus" size={14} />Tambah</button></div>
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Tahun ajaran</th><th>Semester</th><th>Periode</th><th>Status</th></tr></thead>
            <tbody>{years?.map((y) => (
              <tr key={y.id} className="clickable" onClick={() => setYr(y)}>
                <td className="bold">{y.name}</td><td>{y.semester}</td><td>{formatDateShort(y.startDate)} – {formatDateShort(y.endDate)}</td>
                <td>{y.active ? <span className="pill ok">Aktif</span> : <span className="pill neutral">—</span>}</td>
              </tr>
            ))}</tbody>
          </table></div>
          <div className="small muted" style={{ padding: 14 }}>Kelas dibuat per tahun ajaran. Saat naik kelas, aktifkan tahun ajaran baru, buat kelasnya, lalu pindahkan siswa dari menu Siswa — riwayat kelas tetap tersimpan.</div>
        </section>
      )}

      {tab === 'mapel' && (
        <section className="card pad0">
          <div className="card-head" style={{ padding: 14 }}><h2>Mata pelajaran</h2><button className="btn primary sm" onClick={() => setSub({ code: '', name: '' })}><Icon name="plus" size={14} />Tambah</button></div>
          {!subjects?.length ? <Empty title="Belum ada mata pelajaran" /> : (
            <div className="table-wrap"><table className="t"><thead><tr><th>Kode</th><th>Nama</th></tr></thead>
              <tbody>{subjects.map((s) => <tr key={s.id} className="clickable" onClick={() => setSub(s)}><td className="bold">{s.code}</td><td>{s.name}</td></tr>)}</tbody>
            </table></div>
          )}
        </section>
      )}

      {tab === 'jadwal' && (
        <section className="card pad0">
          <div className="card-head" style={{ padding: 14 }}>
            <select className="select" style={{ maxWidth: 220 }} value={scheduleClass} onChange={(e) => setScheduleClass(e.target.value)} aria-label="Filter kelas">
              <option value="">Semua kelas</option>
              {classes?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button className="btn primary sm" disabled={!classes?.length || !subjects?.length || !teachers?.length} onClick={() => setSch({ classId: scheduleClass || classes?.[0]?.id, subjectId: subjects?.[0]?.id, teacherId: teachers?.[0]?.id, dayOfWeek: 1, startTime: '07:30', endTime: '09:00' })}><Icon name="plus" size={14} />Tambah jadwal</button>
          </div>
          {!schedules?.length ? <Empty title="Belum ada jadwal" icon="calendar">Jadwal dipakai untuk mengisi jam sesi per mapel dan menentukan keterlambatan.</Empty> : (
            <div className="table-wrap"><table className="t"><thead><tr><th>Hari</th><th>Jam</th><th>Kelas</th><th>Mapel</th><th>Guru</th></tr></thead>
              <tbody>{schedules.map((s) => (
                <tr key={s.id} className="clickable" onClick={() => setSch(s)}><td>{dayName(s.dayOfWeek % 7)}</td><td>{s.startTime}–{s.endTime}</td><td className="bold">{cName(s.classId)}</td><td>{sName(s.subjectId)}</td><td>{tName(s.teacherId)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      )}

      {tab === 'libur' && (
        <section className="card pad0">
          <div className="card-head" style={{ padding: 14 }}><h2>Kalender libur</h2><button className="btn primary sm" onClick={() => setHol({ date: '', name: '' })}><Icon name="plus" size={14} />Tambah libur</button></div>
          {!holidays?.length ? <Empty title="Belum ada hari libur" icon="calendar">Sesi absensi tidak dapat dibuka pada hari libur (kecuali Kegiatan khusus). Hari efektif mingguan diatur di Pengaturan.</Empty> : (
            <div className="table-wrap"><table className="t"><thead><tr><th>Tanggal</th><th>Keterangan</th><th></th></tr></thead>
              <tbody>{holidays.map((h) => (
                <tr key={h.id}><td>{formatDateShort(h.date)}</td><td>{h.name}</td><td style={{ textAlign: 'right' }}><button className="btn sm danger" onClick={() => run(() => deleteHoliday(ctx, h.id), 'Libur dihapus.')}><Icon name="trash" size={14} /></button></td></tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      )}

      {cls && (
        <Modal title={cls.id ? `Edit kelas ${cls.name}` : 'Tambah kelas'} onClose={() => setCls(null)} footer={<>
          {cls.id && <button className="btn danger" onClick={async () => { const ok = await run(() => deleteClass(ctx, cls.id!), 'Kelas dihapus.'); if (ok !== undefined) setCls(null); }}><Icon name="trash" />Hapus</button>}
          <span className="spacer" /><button className="btn" onClick={() => setCls(null)}>Batal</button>
          <button className="btn primary" onClick={async () => { const ok = await run(() => saveClass(ctx, { id: cls.id, name: cls.name ?? '', grade: Number(cls.grade), homeroomTeacherId: cls.homeroomTeacherId ?? null }), 'Kelas tersimpan.'); if (ok) setCls(null); }}>Simpan</button>
        </>}>
          <div className="form-grid">
            <Field label="Nama kelas"><input className="input" value={cls.name ?? ''} onChange={(e) => setCls({ ...cls, name: e.target.value })} placeholder="7A" /></Field>
            <Field label="Tingkat">
              <select className="select" value={cls.grade} onChange={(e) => setCls({ ...cls, grade: Number(e.target.value) })}>
                {Array.from({ length: 13 }, (_, i) => i + 1).map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </Field>
            <Field label="Wali kelas">
              <select className="select" value={cls.homeroomTeacherId ?? ''} onChange={(e) => setCls({ ...cls, homeroomTeacherId: e.target.value || null })}>
                <option value="">Belum ditentukan</option>
                {teachers?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
          </div>
        </Modal>
      )}

      {yr && (
        <Modal title={yr.id ? 'Edit tahun ajaran' : 'Tambah tahun ajaran'} onClose={() => setYr(null)} footer={<><button className="btn" onClick={() => setYr(null)}>Batal</button><button className="btn primary" onClick={async () => { const ok = await run(() => saveAcademicYear(ctx, yr as AcademicYear), 'Tahun ajaran tersimpan.'); if (ok) setYr(null); }}>Simpan</button></>}>
          <div className="form-grid">
            <Field label="Tahun ajaran"><input className="input" value={yr.name ?? ''} onChange={(e) => setYr({ ...yr, name: e.target.value })} placeholder="2026/2027" /></Field>
            <Field label="Semester"><select className="select" value={yr.semester} onChange={(e) => setYr({ ...yr, semester: e.target.value as AcademicYear['semester'] })}><option>Ganjil</option><option>Genap</option></select></Field>
            <Field label="Mulai"><input className="input" type="date" value={yr.startDate ?? ''} onChange={(e) => setYr({ ...yr, startDate: e.target.value })} /></Field>
            <Field label="Selesai"><input className="input" type="date" value={yr.endDate ?? ''} onChange={(e) => setYr({ ...yr, endDate: e.target.value })} /></Field>
          </div>
          <label className="check"><input type="checkbox" checked={!!yr.active} onChange={(e) => setYr({ ...yr, active: e.target.checked })} />Jadikan tahun ajaran aktif</label>
        </Modal>
      )}

      {sub && (
        <Modal title={sub.id ? 'Edit mata pelajaran' : 'Tambah mata pelajaran'} onClose={() => setSub(null)} footer={<>
          {sub.id && <button className="btn danger" onClick={async () => { const ok = await run(() => deleteSubject(ctx, sub.id!), 'Dihapus.'); if (ok !== undefined) setSub(null); }}><Icon name="trash" />Hapus</button>}
          <span className="spacer" /><button className="btn" onClick={() => setSub(null)}>Batal</button>
          <button className="btn primary" onClick={async () => { const ok = await run(() => saveSubject(ctx, { id: sub.id, code: sub.code ?? '', name: sub.name ?? '' }), 'Tersimpan.'); if (ok) setSub(null); }}>Simpan</button>
        </>}>
          <div className="form-grid">
            <Field label="Kode"><input className="input" value={sub.code ?? ''} onChange={(e) => setSub({ ...sub, code: e.target.value })} placeholder="MTK" /></Field>
            <Field label="Nama"><input className="input" value={sub.name ?? ''} onChange={(e) => setSub({ ...sub, name: e.target.value })} /></Field>
          </div>
        </Modal>
      )}

      {sch && (
        <Modal title={sch.id ? 'Edit jadwal' : 'Tambah jadwal'} onClose={() => setSch(null)} footer={<>
          {sch.id && <button className="btn danger" onClick={async () => { await run(() => deleteSchedule(ctx, sch.id!), 'Jadwal dihapus.'); setSch(null); }}><Icon name="trash" />Hapus</button>}
          <span className="spacer" /><button className="btn" onClick={() => setSch(null)}>Batal</button>
          <button className="btn primary" onClick={async () => { const ok = await run(() => saveSchedule(ctx, sch as Schedule), 'Jadwal tersimpan.'); if (ok) setSch(null); }}>Simpan</button>
        </>}>
          <div className="form-grid">
            <Field label="Kelas"><select className="select" value={sch.classId} onChange={(e) => setSch({ ...sch, classId: e.target.value })}>{classes?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            <Field label="Mata pelajaran"><select className="select" value={sch.subjectId} onChange={(e) => setSch({ ...sch, subjectId: e.target.value })}>{subjects?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <Field label="Guru"><select className="select" value={sch.teacherId} onChange={(e) => setSch({ ...sch, teacherId: e.target.value })}>{teachers?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
            <Field label="Hari"><select className="select" value={sch.dayOfWeek} onChange={(e) => setSch({ ...sch, dayOfWeek: Number(e.target.value) })}>{[1, 2, 3, 4, 5, 6, 7].map((d) => <option key={d} value={d}>{dayName(d % 7)}</option>)}</select></Field>
            <Field label="Mulai"><input className="input" type="time" value={sch.startTime} onChange={(e) => setSch({ ...sch, startTime: e.target.value })} /></Field>
            <Field label="Selesai"><input className="input" type="time" value={sch.endTime} onChange={(e) => setSch({ ...sch, endTime: e.target.value })} /></Field>
          </div>
        </Modal>
      )}

      {hol && (
        <Modal title="Tambah hari libur" onClose={() => setHol(null)} footer={<><button className="btn" onClick={() => setHol(null)}>Batal</button><button className="btn primary" onClick={async () => { const ok = await run(() => saveHoliday(ctx, hol), 'Libur tersimpan.'); if (ok) setHol(null); }}>Simpan</button></>}>
          <div className="form-grid">
            <Field label="Tanggal"><input className="input" type="date" value={hol.date} onChange={(e) => setHol({ ...hol, date: e.target.value })} /></Field>
            <Field label="Keterangan"><input className="input" value={hol.name} onChange={(e) => setHol({ ...hol, name: e.target.value })} placeholder="Libur semester" /></Field>
          </div>
        </Modal>
      )}
    </>
  );
}
