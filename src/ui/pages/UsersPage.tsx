import { useState } from 'react';
import type { Role, School, SchoolLevel } from '../../core/types';
import { ROLE_LABEL } from '../../core/types';
import { deleteUser, listSchools, listStudents, listTeachers, listUsers, saveSchool, saveUser, type UserInput } from '../../services/people';
import { useApp, useData } from '../state';
import { Icon } from '../components/Icon';
import { Avatar, Confirm, Empty, Field, Modal, Tabs } from '../components/ui';

export function UsersPage() {
  const { ctx, run } = useApp();
  const isSuper = ctx.user.role === 'super_admin';
  const [tab, setTab] = useState<'users' | 'schools'>('users');
  const [roleFilter, setRoleFilter] = useState<Role | ''>('');
  const [form, setForm] = useState<UserInput | null>(null);
  const [del, setDel] = useState<UserInput | null>(null);
  const [school, setSchool] = useState<Partial<School> | null>(null);
  const [childQ, setChildQ] = useState('');
  const { data: users } = useData(() => listUsers(ctx), [ctx.schoolId]);
  const { data: teachers } = useData(() => listTeachers(ctx), [ctx.schoolId]);
  const { data: students } = useData(() => listStudents(ctx), [ctx.schoolId]);
  const { data: schools } = useData(() => listSchools(ctx), [ctx.user.id]);
  const roles = (Object.keys(ROLE_LABEL) as Role[]).filter((r) => isSuper || r !== 'super_admin');
  const list = (users ?? []).filter((u) => !roleFilter || u.role === roleFilter);
  const studentName = (id: string | null) => students?.find((s) => s.id === id)?.name;
  const teacherName = (id: string | null) => teachers?.find((t) => t.id === id)?.name;

  return (
    <>
      <div className="page-head">
        <div><h1>Pengguna & Hak Akses</h1><div className="sub">Setiap peran hanya dapat mengakses data sesuai kewenangannya.</div></div>
        {tab === 'users' ? (
          <button className="btn primary" onClick={() => setForm({ username: '', name: '', role: 'guru', password: '', childIds: [] })}><Icon name="plus" />Tambah Pengguna</button>
        ) : (
          <button className="btn primary" onClick={() => setSchool({ name: '', level: 'SMP', npsn: '', address: '', phone: '', headmaster: '' })}><Icon name="plus" />Tambah Sekolah</button>
        )}
      </div>
      {isSuper && <Tabs value={tab} onChange={setTab} items={[{ id: 'users', label: 'Pengguna' }, { id: 'schools', label: 'Sekolah' }]} />}

      {tab === 'users' && (
        <>
          <select className="select" style={{ maxWidth: 260 }} value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as Role)} aria-label="Filter peran">
            <option value="">Semua peran</option>
            {roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
          <section className="card pad0">
            {!list.length ? <Empty title="Belum ada pengguna" icon="shield" /> : (
              <div className="table-wrap"><table className="t">
                <thead><tr><th>Nama</th><th>Username</th><th>Peran</th><th>Terhubung ke</th><th>Status</th></tr></thead>
                <tbody>{list.map((u) => (
                  <tr key={u.id} className="clickable" onClick={() => setForm({ id: u.id, username: u.username, name: u.name, role: u.role, teacherId: u.teacherId, studentId: u.studentId, childIds: u.childIds, active: u.active })}>
                    <td><div className="row nowrap" style={{ gap: 10 }}><Avatar name={u.name} /><b>{u.name}</b></div></td>
                    <td>{u.username}</td>
                    <td>{ROLE_LABEL[u.role]}</td>
                    <td className="small">{u.teacherId ? `Guru: ${teacherName(u.teacherId) ?? '—'}` : u.studentId ? `Siswa: ${studentName(u.studentId) ?? '—'}` : u.childIds.length ? `Anak: ${u.childIds.map(studentName).filter(Boolean).join(', ')}` : '—'}</td>
                    <td><span className={`pill ${u.active ? 'ok' : 'neutral'}`}>{u.active ? 'Aktif' : 'Nonaktif'}</span>{u.lockedUntil && new Date(u.lockedUntil) > new Date() && <span className="pill warn" style={{ marginLeft: 4 }}>Terkunci</span>}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </section>
        </>
      )}

      {tab === 'schools' && (
        <section className="card pad0">
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Sekolah</th><th>Jenjang</th><th>NPSN</th><th>Kepala sekolah</th></tr></thead>
            <tbody>{schools?.map((s) => (
              <tr key={s.id} className="clickable" onClick={() => setSchool(s)}><td className="bold">{s.name}</td><td>{s.level}</td><td>{s.npsn || '—'}</td><td>{s.headmaster || '—'}</td></tr>
            ))}</tbody>
          </table></div>
          <div className="small muted" style={{ padding: 14 }}>Data tiap sekolah terisolasi. Ganti sekolah aktif lewat pilihan di bagian atas layar.</div>
        </section>
      )}

      {form && (
        <Modal title={form.id ? 'Edit pengguna' : 'Tambah pengguna'} onClose={() => setForm(null)} wide footer={<>
          {form.id && form.id !== ctx.user.id && <button className="btn danger" onClick={() => { setDel(form); setForm(null); }}><Icon name="trash" />Hapus</button>}
          <span className="spacer" />
          <button className="btn" onClick={() => setForm(null)}>Batal</button>
          <button className="btn primary" onClick={async () => { const ok = await run(() => saveUser(ctx, { ...form, password: form.password || undefined }), 'Pengguna tersimpan.'); if (ok) setForm(null); }}>Simpan</button>
        </>}>
          <div className="form-grid">
            <Field label="Nama"><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Username"><input className="input" autoCapitalize="none" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></Field>
            <Field label="Peran">
              <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
                {roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
            </Field>
            <Field label={form.id ? 'Kata sandi baru (opsional)' : 'Kata sandi awal'} hint="Min. 8 karakter, huruf & angka"><input className="input" type="password" value={form.password ?? ''} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
          </div>
          {(form.role === 'guru' || form.role === 'wali_kelas') && (
            <Field label="Data guru">
              <select className="select" value={form.teacherId ?? ''} onChange={(e) => setForm({ ...form, teacherId: e.target.value || null })}>
                <option value="">Pilih guru…</option>
                {teachers?.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.nip}</option>)}
              </select>
            </Field>
          )}
          {form.role === 'siswa' && (
            <Field label="Data siswa">
              <select className="select" value={form.studentId ?? ''} onChange={(e) => setForm({ ...form, studentId: e.target.value || null })}>
                <option value="">Pilih siswa…</option>
                {students?.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.nis}</option>)}
              </select>
            </Field>
          )}
          {form.role === 'orang_tua' && (
            <Field label={`Anak (${form.childIds?.length ?? 0} dipilih)`}>
              <input className="input" placeholder="Cari nama siswa" value={childQ} onChange={(e) => setChildQ(e.target.value)} />
              <div className="col" style={{ maxHeight: 200, overflowY: 'auto', gap: 4 }}>
                {students?.filter((s) => form.childIds?.includes(s.id) || (childQ && s.name.toLowerCase().includes(childQ.toLowerCase()))).slice(0, 30).map((s) => (
                  <label key={s.id} className="check"><input type="checkbox" checked={form.childIds?.includes(s.id) ?? false} onChange={(e) => setForm({ ...form, childIds: e.target.checked ? [...(form.childIds ?? []), s.id] : (form.childIds ?? []).filter((x) => x !== s.id) })} />{s.name} · {s.nis}</label>
                ))}
              </div>
            </Field>
          )}
          {form.id && <label className="check"><input type="checkbox" checked={form.active ?? true} onChange={(e) => setForm({ ...form, active: e.target.checked })} />Akun aktif</label>}
        </Modal>
      )}

      {del && <Confirm title="Hapus pengguna?" danger confirmLabel="Hapus" message={<>Akun <b>{del.username}</b> akan dihapus. Data absensi yang pernah dicatat tetap tersimpan.</>} onClose={() => setDel(null)} onConfirm={() => run(() => deleteUser(ctx, del.id!), 'Pengguna dihapus.').then(() => undefined)} />}

      {school && (
        <Modal title={school.id ? 'Edit sekolah' : 'Tambah sekolah'} onClose={() => setSchool(null)} footer={<><button className="btn" onClick={() => setSchool(null)}>Batal</button><button className="btn primary" onClick={async () => { const ok = await run(() => saveSchool(ctx, school as School), 'Sekolah tersimpan.'); if (ok) setSchool(null); }}>Simpan</button></>}>
          <div className="form-grid">
            <Field label="Nama sekolah"><input className="input" value={school.name ?? ''} onChange={(e) => setSchool({ ...school, name: e.target.value })} /></Field>
            <Field label="Jenjang"><select className="select" value={school.level} onChange={(e) => setSchool({ ...school, level: e.target.value as SchoolLevel })}>{['SD', 'SMP', 'SMA', 'SMK'].map((l) => <option key={l}>{l}</option>)}</select></Field>
            <Field label="NPSN"><input className="input" value={school.npsn ?? ''} onChange={(e) => setSchool({ ...school, npsn: e.target.value })} /></Field>
            <Field label="Kepala sekolah"><input className="input" value={school.headmaster ?? ''} onChange={(e) => setSchool({ ...school, headmaster: e.target.value })} /></Field>
            <Field label="Telepon"><input className="input" value={school.phone ?? ''} onChange={(e) => setSchool({ ...school, phone: e.target.value })} /></Field>
          </div>
          <Field label="Alamat"><input className="input" value={school.address ?? ''} onChange={(e) => setSchool({ ...school, address: e.target.value })} /></Field>
        </Modal>
      )}
    </>
  );
}
