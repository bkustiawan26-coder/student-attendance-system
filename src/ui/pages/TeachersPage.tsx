import { useState } from 'react';
import { db } from '../../core/db';
import type { Teacher } from '../../core/types';
import { listClasses } from '../../services/academic';
import { deleteTeacher, listTeachers, saveTeacher, saveUser } from '../../services/people';
import { useApp, useData } from '../state';
import { Icon } from '../components/Icon';
import { Avatar, Confirm, Empty, Field, Modal } from '../components/ui';

type Form = Partial<Teacher> & { name: string; nip: string; account: boolean; username: string; password: string; role: 'guru' | 'wali_kelas' };

export function TeachersPage() {
  const { ctx, run } = useApp();
  const [form, setForm] = useState<Form | null>(null);
  const [del, setDel] = useState<Teacher | null>(null);
  const [q, setQ] = useState('');
  const { data: teachers } = useData(() => listTeachers(ctx), [ctx.schoolId]);
  const { data: classes } = useData(() => listClasses(ctx), [ctx.schoolId]);
  const { data: accounts } = useData(async () => new Set((await db.users.toArray()).filter((u) => u.teacherId).map((u) => u.teacherId!)), [ctx.schoolId]);
  const list = (teachers ?? []).filter((t) => !q || t.name.toLowerCase().includes(q.toLowerCase()) || t.nip.includes(q));

  const save = async () => {
    if (!form) return;
    const ok = await run(async () => {
      const t = await saveTeacher(ctx, { id: form.id, name: form.name, nip: form.nip, phone: form.phone ?? '', email: form.email ?? '', classIds: form.classIds ?? [], active: form.active ?? true });
      if (form.account && !form.id) await saveUser(ctx, { username: form.username, name: t.name, role: form.role, password: form.password, teacherId: t.id });
      return t;
    }, 'Data guru tersimpan.');
    if (ok) setForm(null);
  };

  return (
    <>
      <div className="page-head">
        <div><h1>Guru</h1><div className="sub">{teachers?.length ?? 0} guru terdaftar</div></div>
        <button className="btn primary" onClick={() => setForm({ name: '', nip: '', phone: '', email: '', classIds: [], active: true, account: true, username: '', password: '', role: 'guru' })}><Icon name="plus" />Tambah Guru</button>
      </div>
      <label className="search" style={{ maxWidth: 420 }}><Icon name="search" size={16} /><input className="input" type="search" placeholder="Cari nama atau NIP" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari guru" /></label>
      <section className="card pad0">
        {!list.length ? <Empty title="Belum ada guru" icon="teacher" /> : (
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>Guru</th><th>NIP</th><th>Wali kelas</th><th>Penugasan kelas</th><th>Akun</th><th>Status</th></tr></thead>
              <tbody>
                {list.map((t) => (
                  <tr key={t.id} className="clickable" onClick={() => setForm({ ...t, account: false, username: '', password: '', role: 'guru' })}>
                    <td><div className="row nowrap" style={{ gap: 10 }}><Avatar name={t.name} /><div><b>{t.name}</b><div className="tiny muted">{t.email || t.phone}</div></div></div></td>
                    <td>{t.nip}</td>
                    <td>{classes?.filter((c) => c.homeroomTeacherId === t.id).map((c) => c.name).join(', ') || '—'}</td>
                    <td>{classes?.filter((c) => t.classIds?.includes(c.id)).map((c) => c.name).join(', ') || '—'}</td>
                    <td>{accounts?.has(t.id) ? <span className="pill ok">Ada</span> : <span className="pill neutral">Belum</span>}</td>
                    <td><span className={`pill ${t.active ? 'ok' : 'neutral'}`}>{t.active ? 'Aktif' : 'Nonaktif'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {form && (
        <Modal
          title={form.id ? 'Edit guru' : 'Tambah guru'}
          onClose={() => setForm(null)}
          footer={
            <>
              {form.id && <button className="btn danger" onClick={() => { setDel(form as Teacher); setForm(null); }}><Icon name="trash" />Hapus</button>}
              <span className="spacer" />
              <button className="btn" onClick={() => setForm(null)}>Batal</button>
              <button className="btn primary" onClick={save}>Simpan</button>
            </>
          }
        >
          <div className="form-grid">
            <Field label="Nama"><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="NIP / ID guru"><input className="input" value={form.nip} onChange={(e) => setForm({ ...form, nip: e.target.value })} /></Field>
            <Field label="Telepon"><input className="input" inputMode="tel" value={form.phone ?? ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            <Field label="Email"><input className="input" type="email" value={form.email ?? ''} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          </div>
          <Field label="Penugasan kelas (bisa mengabsen kelas ini)">
            <div className="row">
              {classes?.map((c) => (
                <label key={c.id} className="check" style={{ minWidth: 80 }}>
                  <input type="checkbox" checked={form.classIds?.includes(c.id) ?? false} onChange={(e) => setForm({ ...form, classIds: e.target.checked ? [...(form.classIds ?? []), c.id] : (form.classIds ?? []).filter((x) => x !== c.id) })} />
                  {c.name}
                </label>
              ))}
            </div>
          </Field>
          <label className="check"><input type="checkbox" checked={form.active ?? true} onChange={(e) => setForm({ ...form, active: e.target.checked })} />Aktif</label>
          {!form.id && (
            <>
              <label className="check"><input type="checkbox" checked={form.account} onChange={(e) => setForm({ ...form, account: e.target.checked })} />Buat akun login sekaligus</label>
              {form.account && (
                <div className="form-grid">
                  <Field label="Username"><input className="input" autoCapitalize="none" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></Field>
                  <Field label="Kata sandi awal" hint="Min. 8 karakter, huruf & angka"><input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
                  <Field label="Peran">
                    <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Form['role'] })}><option value="guru">Guru</option><option value="wali_kelas">Wali Kelas</option></select>
                  </Field>
                </div>
              )}
            </>
          )}
        </Modal>
      )}
      {del && (
        <Confirm title="Hapus guru?" danger confirmLabel="Hapus" message={<>Guru yang masih tercatat sebagai wali kelas, di jadwal, atau di riwayat sesi akan <b>dinonaktifkan</b>, bukan dihapus.</>} onClose={() => setDel(null)} onConfirm={async () => { const r = await run(() => deleteTeacher(ctx, del.id)); if (r) run(async () => r, r === 'deleted' ? 'Guru dihapus.' : 'Guru dinonaktifkan karena masih memiliki riwayat.'); }} />
      )}
    </>
  );
}
