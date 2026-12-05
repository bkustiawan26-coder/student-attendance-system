import { useState } from 'react';
import type { Student } from '../../core/types';
import { formatDateShort } from '../../core/util';
import { listClasses } from '../../services/academic';
import { deleteStudent, getClassHistory, listStudents, moveStudents, saveStudent, setStudentStatus, type StudentInput } from '../../services/people';
import { can } from '../../services/rbac';
import { exportStudentsCsv, importStudents, parseStudentFile, studentCardsPdf, studentQrDataUrl, studentTemplateCsv, type ImportResult } from '../../services/studentio';
import { useApp, useData } from '../state';
import { Icon } from '../components/Icon';
import { Avatar, Confirm, Empty, Field, Modal } from '../components/ui';
import { pickFile, readImageAsDataUrl, saveFile } from '../platform';

const EMPTY: StudentInput = { nis: '', nisn: '', name: '', gender: 'L', birthDate: '', classId: null, parentName: '', parentPhone: '', address: '', photo: '' };

export function StudentsPage() {
  const { ctx, run, school } = useApp();
  const write = can(ctx.user.role, 'student.write');
  const [q, setQ] = useState('');
  const [classId, setClassId] = useState('');
  const [status, setStatus] = useState<Student['status'] | 'all'>('active');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<StudentInput | null>(null);
  const [detail, setDetail] = useState<Student | null>(null);
  const [moveTo, setMoveTo] = useState<string | null>(null);
  const [importRes, setImportRes] = useState<ImportResult | null>(null);
  const [confirmDel, setConfirmDel] = useState<Student | null>(null);
  const { data: classes } = useData(() => listClasses(ctx), [ctx.schoolId]);
  const { data: students } = useData(() => listStudents(ctx, { q, classId: classId || undefined, status }), [q, classId, status, ctx.schoolId]);
  const { data: qr } = useData(() => (detail ? studentQrDataUrl(ctx, detail.id) : Promise.resolve('')), [detail?.id]);
  const { data: hist } = useData(() => (detail ? getClassHistory(ctx, detail.id) : Promise.resolve([])), [detail?.id]);
  const className = (id: string | null) => classes?.find((c) => c.id === id)?.name ?? '—';
  const allIds = students?.map((s) => s.id) ?? [];

  const doImport = async () => {
    const f = await pickFile('.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    if (!f) return;
    const res = await run(async () => importStudents(ctx, await parseStudentFile(f.name, f.bytes), { updateExisting: true }));
    if (res) setImportRes(res);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Manajemen Siswa</h1>
          <div className="sub">{students?.length ?? 0} siswa ditampilkan</div>
        </div>
        <div className="row">
          {write && <button className="btn" onClick={doImport}><Icon name="upload" />Import</button>}
          <button className="btn" onClick={() => run(async () => saveFile(`siswa_${school?.npsn || 'sekolah'}.csv`, await exportStudentsCsv(ctx, { q, classId: classId || undefined, status })), 'File siap.')}><Icon name="download" />Export</button>
          <button className="btn" onClick={() => run(async () => saveFile('kartu_siswa.pdf', await studentCardsPdf(ctx, sel.size ? [...sel] : allIds)), 'Kartu siap dicetak.')}><Icon name="print" />Cetak Kartu QR{sel.size ? ` (${sel.size})` : ''}</button>
          {write && <button className="btn primary" onClick={() => setForm({ ...EMPTY, classId: classId || null })}><Icon name="plus" />Tambah Siswa</button>}
        </div>
      </div>

      <section className="card pad0">
        <div className="row" style={{ padding: 14, borderBottom: '1px solid var(--border)' }}>
          <label className="search"><Icon name="search" size={16} /><input className="input" type="search" placeholder="Cari nama, NIS, atau NISN" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari siswa" /></label>
          <select className="select" style={{ flex: '1 1 140px', maxWidth: 200 }} value={classId} onChange={(e) => setClassId(e.target.value)} aria-label="Filter kelas">
            <option value="">Semua kelas</option>
            {classes?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select className="select" style={{ flex: '1 1 140px', maxWidth: 200 }} value={status} onChange={(e) => setStatus(e.target.value as Student['status'])} aria-label="Filter status">
            <option value="active">Aktif</option>
            <option value="inactive">Nonaktif</option>
            <option value="archived">Diarsipkan</option>
            <option value="all">Semua status</option>
          </select>
          {write && sel.size > 0 && <button className="btn" onClick={() => setMoveTo(classes?.[0]?.id ?? '')}>Pindah kelas ({sel.size})</button>}
        </div>
        {!students?.length ? <Empty title="Belum ada siswa" icon="users">{write ? 'Tambah satu per satu atau import dari Excel/CSV.' : ''}</Empty> : (
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th style={{ width: 40 }}><input type="checkbox" aria-label="Pilih semua" checked={sel.size === allIds.length && allIds.length > 0} onChange={(e) => setSel(e.target.checked ? new Set(allIds) : new Set())} /></th>
                  <th>Siswa</th><th>NIS</th><th>Kelas</th><th className="hide-sm">L/P</th><th className="hide-sm">Orang tua / wali</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => (
                  <tr key={s.id} className="clickable" onClick={() => setDetail(s)}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Pilih ${s.name}`} checked={sel.has(s.id)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(s.id); else n.delete(s.id); setSel(n); }} />
                    </td>
                    <td><div className="row nowrap" style={{ gap: 10 }}><Avatar name={s.name} photo={s.photo} /><div><b>{s.name}</b><div className="tiny muted">{s.nisn ? `NISN ${s.nisn}` : 'NISN —'}</div></div></div></td>
                    <td>{s.nis}</td>
                    <td>{className(s.classId)}</td>
                    <td className="hide-sm">{s.gender}</td>
                    <td className="hide-sm">{s.parentName || '—'}<div className="tiny muted">{s.parentPhone ? s.parentPhone.replace(/(\d{4})\d+(\d{4})/, '$1-••••-$2') : ''}</div></td>
                    <td><span className={`pill ${s.status === 'active' ? 'ok' : 'neutral'}`}>{s.status === 'active' ? 'Aktif' : s.status === 'inactive' ? 'Nonaktif' : 'Arsip'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {detail && (
        <Modal title="Detail siswa" onClose={() => setDetail(null)} wide>
          <div className="grid two">
            <div className="card" style={{ background: 'var(--brand)', borderColor: 'var(--brand)', color: '#fff' }}>
              <div className="row"><span className="tiny bold" style={{ color: 'var(--brand-muted)', letterSpacing: 1 }}>KARTU SISWA</span><span className="spacer" /><span className="tiny" style={{ color: 'var(--brand-muted)' }}>{school?.name}</span></div>
              <div className="row nowrap" style={{ gap: 14 }}>
                <Avatar name={detail.name} photo={detail.photo} />
                <div><b style={{ fontSize: 17 }}>{detail.name}</b><div className="small" style={{ color: 'var(--brand-text)' }}>NIS {detail.nis}{detail.nisn ? ` · NISN ${detail.nisn}` : ''}</div><div className="small" style={{ color: 'var(--brand-text)' }}>Kelas {className(detail.classId)}</div></div>
              </div>
              <div className="row nowrap" style={{ background: '#fff', color: '#14181f', borderRadius: 14, padding: 12, gap: 12 }}>
                {qr && <img src={qr} alt={`QR Code ${detail.name}`} width={110} height={110} />}
                <span className="small">QR berisi ID siswa bertanda tangan sekolah. Validasi selalu bersama token sesi guru.</span>
              </div>
            </div>
            <div className="col">
              <div className="card">
                <h3>Data siswa</h3>
                <div className="small col" style={{ gap: 6 }}>
                  <span>Jenis kelamin: <b>{detail.gender === 'L' ? 'Laki-laki' : 'Perempuan'}</b></span>
                  <span>Tanggal lahir: <b>{detail.birthDate ? formatDateShort(detail.birthDate) : '—'}</b></span>
                  <span>Orang tua: <b>{detail.parentName || '—'}</b> · {detail.parentPhone || '—'}</span>
                  <span>Alamat: {detail.address || '—'}</span>
                </div>
              </div>
              <div className="card">
                <h3>Riwayat kelas</h3>
                {!hist?.length ? <span className="small muted">Belum ada riwayat.</span> : hist.map((h) => (
                  <div key={h.id} className="small"><b>{className(h.classId)}</b> · {formatDateShort(h.fromDate)} – {h.toDate ? formatDateShort(h.toDate) : 'sekarang'} · {h.note}</div>
                ))}
              </div>
            </div>
          </div>
          {write && (
            <div className="row">
              <button className="btn" onClick={() => { setForm({ ...detail }); setDetail(null); }}><Icon name="edit" />Edit</button>
              <button className="btn" onClick={() => { setSel(new Set([detail.id])); setMoveTo(classes?.[0]?.id ?? ''); setDetail(null); }}>Pindah kelas</button>
              <button className="btn" onClick={() => run(async () => saveFile(`kartu_${detail.nis}.pdf`, await studentCardsPdf(ctx, [detail.id])), 'Kartu siap dicetak.')}><Icon name="print" />Cetak kartu</button>
              <span className="spacer" />
              {detail.status === 'active' ? (
                <button className="btn" onClick={async () => { await run(() => setStudentStatus(ctx, detail.id, 'archived'), 'Siswa diarsipkan.'); setDetail(null); }}><Icon name="archive" />Arsipkan</button>
              ) : (
                <button className="btn" onClick={async () => { await run(() => setStudentStatus(ctx, detail.id, 'active'), 'Siswa diaktifkan.'); setDetail(null); }}>Aktifkan</button>
              )}
              <button className="btn danger" onClick={() => setConfirmDel(detail)}><Icon name="trash" />Hapus</button>
            </div>
          )}
        </Modal>
      )}

      {form && <StudentForm initial={form} classes={classes ?? []} onClose={() => setForm(null)} onSave={async (v) => { const ok = await run(() => saveStudent(ctx, v), 'Data siswa tersimpan.'); if (ok) setForm(null); }} />}

      {moveTo !== null && (
        <Modal title={`Pindah ${sel.size} siswa`} onClose={() => setMoveTo(null)} footer={<><button className="btn" onClick={() => setMoveTo(null)}>Batal</button><button className="btn primary" onClick={async () => { await run(() => moveStudents(ctx, [...sel], moveTo), 'Siswa dipindahkan, riwayat kelas dicatat.'); setMoveTo(null); setSel(new Set()); }}>Pindahkan</button></>}>
          <Field label="Kelas tujuan">
            <select className="select" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
              {classes?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        </Modal>
      )}

      {importRes && (
        <Modal title="Hasil import" onClose={() => setImportRes(null)} footer={<><button className="btn" onClick={() => saveFile('template_import_siswa.csv', studentTemplateCsv())}>Unduh template</button><button className="btn primary" onClick={() => setImportRes(null)}>Tutup</button></>}>
          <div className="row"><span className="pill ok">{importRes.created} baru</span><span className="pill ok">{importRes.updated} diperbarui</span><span className="pill neutral">{importRes.skipped} dilewati</span><span className={`pill ${importRes.errors.length ? 'bad' : 'neutral'}`}>{importRes.errors.length} gagal</span></div>
          {importRes.errors.slice(0, 30).map((e) => <div key={e.row} className="small">Baris {e.row}: {e.message}</div>)}
          <span className="small muted">Kolom: nis, nisn, nama, jenis_kelamin, tanggal_lahir (YYYY-MM-DD), kelas, nama_orang_tua, kontak_wali, alamat, status.</span>
        </Modal>
      )}

      {confirmDel && (
        <Confirm
          title="Hapus siswa?"
          danger
          confirmLabel="Hapus permanen"
          message={<>Data <b>{confirmDel.name}</b> akan dihapus permanen dari perangkat ini. Siswa yang sudah memiliki riwayat absensi tidak dapat dihapus — gunakan Arsipkan.</>}
          onClose={() => setConfirmDel(null)}
          onConfirm={async () => { const ok = await run(() => deleteStudent(ctx, confirmDel.id), 'Siswa dihapus.'); if (ok !== undefined) setDetail(null); }}
        />
      )}
    </>
  );
}

function StudentForm({ initial, classes, onClose, onSave }: { initial: StudentInput; classes: { id: string; name: string }[]; onClose: () => void; onSave: (v: StudentInput) => void }) {
  const [v, setV] = useState<StudentInput>(initial);
  const set = (k: keyof StudentInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal title={initial.id ? 'Edit siswa' : 'Tambah siswa'} onClose={onClose} wide footer={<><button className="btn" onClick={onClose}>Batal</button><button className="btn primary" onClick={() => onSave(v)}>Simpan</button></>}>
      <div className="row nowrap">
        <Avatar name={v.name || '?'} photo={v.photo} />
        <label className="btn sm">
          <Icon name="upload" size={14} />Foto
          <input type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setV({ ...v, photo: await readImageAsDataUrl(f) }); }} />
        </label>
        {v.photo && <button className="btn sm ghost" onClick={() => setV({ ...v, photo: '' })}>Hapus foto</button>}
      </div>
      <div className="form-grid">
        <Field label="Nama lengkap"><input className="input" value={v.name} onChange={set('name')} /></Field>
        <Field label="NIS"><input className="input" value={v.nis} onChange={set('nis')} /></Field>
        <Field label="NISN" hint="10 digit"><input className="input" inputMode="numeric" value={v.nisn ?? ''} onChange={set('nisn')} /></Field>
        <Field label="Jenis kelamin">
          <select className="select" value={v.gender} onChange={set('gender')}><option value="L">Laki-laki</option><option value="P">Perempuan</option></select>
        </Field>
        <Field label="Tanggal lahir"><input className="input" type="date" value={v.birthDate ?? ''} onChange={set('birthDate')} /></Field>
        <Field label="Kelas">
          <select className="select" value={v.classId ?? ''} onChange={(e) => setV({ ...v, classId: e.target.value || null })}>
            <option value="">Belum ditempatkan</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Nama orang tua / wali"><input className="input" value={v.parentName ?? ''} onChange={set('parentName')} /></Field>
        <Field label="Nomor kontak wali"><input className="input" inputMode="tel" value={v.parentPhone ?? ''} onChange={set('parentPhone')} /></Field>
      </div>
      <Field label="Alamat"><textarea className="textarea" value={v.address ?? ''} onChange={set('address')} /></Field>
    </Modal>
  );
}
