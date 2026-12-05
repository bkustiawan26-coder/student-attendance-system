import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { AttendanceStatus, Student } from '../../core/types';
import { STATUS_KEYS, STATUS_LABEL } from '../../core/types';
import { formatDateLong, hhmm } from '../../core/util';
import { correctRecord, getSessionDetail, lockSession, markAllPresent, markAttendance, verifySession } from '../../services/attendance';
import { can, homeroomClassIds } from '../../services/rbac';
import { useApp, useData } from '../state';
import { Icon } from '../components/Icon';
import { Avatar, Empty, Field, Modal, Seg, StatusButtons, StatusPill } from '../components/ui';

type Filter = 'all' | 'belum' | 'hadir' | 'absen';

export function SessionPage() {
  const { id = '' } = useParams();
  const { ctx, run, toast } = useApp();
  const { data: d, error } = useData(() => getSessionDetail(ctx, id), [id]);
  const { data: homeroom } = useData(() => homeroomClassIds(ctx), [ctx.user.id]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [lockOpen, setLockOpen] = useState(false);
  const [corr, setCorr] = useState<{ student: Student; to: AttendanceStatus } | null>(null);
  const [reason, setReason] = useState('');
  const [noteFor, setNoteFor] = useState<Student | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const counts = useMemo(() => {
    const c: Record<AttendanceStatus, number> = { H: 0, T: 0, I: 0, S: 0, A: 0, D: 0 };
    d?.records.forEach((r) => c[r.status]++);
    return c;
  }, [d]);

  if (error) return <div className="banner bad"><Icon name="warn" />{error}</div>;
  if (!d) return <div className="muted">Memuat…</div>;

  const { session, classRoom, students, records } = d;
  const open = session.status === 'open';
  const members = students.filter((s) => s.classId === session.classId);
  const done = members.filter((s) => records.has(s.id)).length;
  const missing = members.length - done;
  const canVerify = can(ctx.user.role, 'attendance.verify') && (homeroom === 'all' || homeroom?.has(session.classId));
  const ql = q.trim().toLowerCase();
  const rows = students.filter((s) => {
    const r = records.get(s.id);
    if (ql && !s.name.toLowerCase().includes(ql) && !s.nis.includes(ql)) return false;
    if (filter === 'belum') return !r;
    if (filter === 'hadir') return r && (r.status === 'H' || r.status === 'T');
    if (filter === 'absen') return r && ['I', 'S', 'A', 'D'].includes(r.status);
    return true;
  });

  const pick = async (s: Student, k: AttendanceStatus) => {
    if (!open) {
      if (!can(ctx.user.role, 'attendance.correct')) return toast('Sesi sudah dikunci.', 'error');
      setReason('');
      return setCorr({ student: s, to: k });
    }
    setBusy(s.id);
    await run(() => markAttendance(ctx, session.id, s.id, k));
    setBusy(null);
  };

  return (
    <>
      <div className="page-head">
        <div className="row nowrap" style={{ gap: 8 }}>
          <Link to="/sesi" className="btn ghost icon-btn" aria-label="Kembali"><Icon name="back" /></Link>
          <div>
            <h1>Kelas {classRoom.name} · {session.title}</h1>
            <div className="sub">{formatDateLong(session.date)} · {session.startTime}–{session.endTime} · toleransi {session.lateToleranceMin} menit</div>
          </div>
        </div>
        <div className="row">
          <span className={`pill ${open ? 'warn' : 'ok'}`}>{open ? 'Berlangsung' : session.status === 'locked' ? 'Dikunci' : 'Terverifikasi'}</span>
          {open && <Link className="btn dark" to={`/sesi/${session.id}/scan`}><Icon name="qr" />Pindai QR</Link>}
          {open && <button className="btn" onClick={() => setLockOpen(true)}><Icon name="lock" />Kunci sesi</button>}
          {session.status === 'locked' && canVerify && <button className="btn primary" onClick={() => run(() => verifySession(ctx, session.id), 'Sesi diverifikasi.')}><Icon name="check" />Verifikasi</button>}
        </div>
      </div>

      <section className="card">
        <div className="row"><span className="muted">Tercatat</span><span className="spacer" /><span><b style={{ fontSize: 20 }}>{done}</b> / {members.length} siswa</span></div>
        <div className="progress"><div style={{ width: `${members.length ? (done / members.length) * 100 : 0}%` }} /></div>
        <div className="chips">
          {STATUS_KEYS.map((k) => (
            <div key={k} className="chip" style={{ background: `var(--bg-${k})`, color: `var(--c-${k})` }}><b>{counts[k]}</b><span>{STATUS_LABEL[k]}</span></div>
          ))}
        </div>
        {!open && <div className="banner info"><Icon name="lock" /><span>Sesi dikunci. Ketuk status untuk mengoreksi — alasan wajib diisi dan tercatat di audit trail.</span></div>}
      </section>

      <div className="row">
        <label className="search">
          <Icon name="search" size={16} />
          <input className="input" type="search" placeholder="Cari nama atau NIS" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari siswa" />
        </label>
        {open && <button className="btn primary" disabled={!missing} onClick={() => run(() => markAllPresent(ctx, session.id), 'Siswa yang belum diabsen ditandai hadir.')}><Icon name="check" />Tandai semua hadir</button>}
      </div>
      <Seg
        value={filter}
        onChange={setFilter}
        label="Filter status"
        items={[
          { id: 'all', label: `Semua ${students.length}` },
          { id: 'belum', label: `Belum ${missing}` },
          { id: 'hadir', label: `Hadir ${counts.H + counts.T}` },
          { id: 'absen', label: `Tidak hadir ${counts.I + counts.S + counts.A + counts.D}` }
        ]}
      />

      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 10 }}>
        {rows.map((s) => {
          const r = records.get(s.id);
          return (
            <div key={s.id} className="student-row" style={{ opacity: busy === s.id ? 0.6 : 1 }}>
              <div className="row nowrap" style={{ gap: 10 }}>
                <Avatar name={s.name} photo={s.photo} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b>{s.name}</b>
                  <div className="tiny muted">
                    NIS {s.nis}
                    {r && ` · ${r.method === 'qr' ? 'QR' : r.method === 'auto' ? 'otomatis' : 'manual'} ${hhmm(r.recordedAt)}`}
                    {r?.status === 'T' && r.minutesLate > 0 && ` · ${r.minutesLate} mnt`}
                    {r?.note && ` · ${r.note}`}
                    {s.classId !== session.classId && ' · sudah pindah kelas'}
                  </div>
                </div>
                <StatusPill status={r?.status ?? null} />
                {open && r && (
                  <button className="btn ghost icon-btn" aria-label={`Catatan untuk ${s.name}`} onClick={() => { setNoteFor(s); setNote(r.note); }}><Icon name="edit" size={16} /></button>
                )}
              </div>
              <StatusButtons value={r?.status ?? null} onPick={(k) => pick(s, k)} disabled={busy === s.id} label={`Status kehadiran ${s.name}`} />
            </div>
          );
        })}
      </div>
      {!rows.length && <Empty title="Tidak ada siswa yang cocok" />}
      <div className="small muted">Setiap perubahan langsung tersimpan di perangkat dan masuk antrean sinkronisasi.</div>

      {lockOpen && (
        <Modal
          title="Kunci sesi absensi"
          onClose={() => setLockOpen(false)}
          footer={
            <>
              <button className="btn" onClick={() => setLockOpen(false)}>Batal</button>
              {missing > 0 ? (
                <button className="btn danger" onClick={async () => { await run(() => lockSession(ctx, session.id, { markMissingAs: 'A' }), 'Sesi dikunci.'); setLockOpen(false); }}>Tandai {missing} siswa Alpa & kunci</button>
              ) : (
                <button className="btn primary" onClick={async () => { await run(() => lockSession(ctx, session.id), 'Sesi dikunci.'); setLockOpen(false); }}>Kunci sesi</button>
              )}
            </>
          }
        >
          {missing > 0 ? (
            <div className="banner warn"><Icon name="warn" /><span>{missing} siswa belum diabsen: {members.filter((s) => !records.has(s.id)).map((s) => s.name).join(', ')}. Mereka akan ditandai Alpa (orang tua menerima pemberitahuan).</span></div>
          ) : (
            <div>Semua siswa sudah tercatat. Setelah dikunci, perubahan hanya lewat koreksi dengan alasan.</div>
          )}
        </Modal>
      )}

      {corr && (
        <Modal
          title="Koreksi absensi"
          onClose={() => setCorr(null)}
          footer={
            <>
              <button className="btn" onClick={() => setCorr(null)}>Batal</button>
              <button className="btn primary" onClick={async () => { const ok = await run(() => correctRecord(ctx, session.id, corr.student.id, corr.to, reason), 'Koreksi tersimpan.'); if (ok) setCorr(null); }}>Simpan koreksi</button>
            </>
          }
        >
          <div>{corr.student.name}: <b>{records.get(corr.student.id) ? STATUS_LABEL[records.get(corr.student.id)!.status] : 'Belum'}</b> → <b>{STATUS_LABEL[corr.to]}</b></div>
          <Field label="Alasan koreksi"><textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contoh: surat izin diterima pukul 10.00" /></Field>
        </Modal>
      )}

      {noteFor && (
        <Modal
          title={`Catatan · ${noteFor.name}`}
          onClose={() => setNoteFor(null)}
          footer={
            <>
              <button className="btn" onClick={() => setNoteFor(null)}>Batal</button>
              <button className="btn primary" onClick={async () => { await run(() => markAttendance(ctx, session.id, noteFor.id, records.get(noteFor.id)!.status, { note })); setNoteFor(null); }}>Simpan</button>
            </>
          }
        >
          <textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Catatan tambahan" />
        </Modal>
      )}
    </>
  );
}
