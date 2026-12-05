import { useState } from 'react';
import type { Ctx, SchoolLevel } from '../../core/types';
import { setupFirstRun } from '../../services/auth';
import { createDemoData, DEMO_PASSWORD } from '../../services/seed';
import { useToast } from '../state';
import { Icon } from '../components/Icon';
import { Field } from '../components/ui';

export function SetupPage({ onDone }: { onDone: (c: Ctx) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: '', level: 'SMP' as SchoolLevel, npsn: '', address: '', phone: '', headmaster: '', adminName: '', username: '', password: '', password2: '', demo: false });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (f.password !== f.password2) return toast('Konfirmasi kata sandi tidak sama.', 'error');
    setBusy(true);
    try {
      const ctx = await setupFirstRun({
        school: { name: f.name, level: f.level, npsn: f.npsn, address: f.address, phone: f.phone, headmaster: f.headmaster },
        admin: { name: f.adminName, username: f.username, password: f.password }
      });
      if (f.demo) {
        await createDemoData(ctx);
        toast(`Data contoh dibuat. Akun contoh: admin, guru, wali, siswa, ortu (sandi ${DEMO_PASSWORD}).`);
      }
      onDone(ctx);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-hero">
        <div className="brand-mark" style={{ width: 52, height: 52, borderRadius: 16 }}><Icon name="check" size={28} stroke={2.6} /></div>
        <h1 style={{ fontSize: 34, color: '#fff' }}>Selamat datang</h1>
        <p style={{ color: 'var(--brand-text)', fontSize: 16, lineHeight: 1.6, maxWidth: 420, margin: 0 }}>
          Siapkan sekolah pertama dan akun Super Administrator. Semua data tersimpan di perangkat ini dan tetap bisa dipakai tanpa internet.
        </p>
      </div>
      <div className="auth-panel">
        <form className="auth-card" onSubmit={submit} style={{ maxWidth: 560 }}>
          <h2>Konfigurasi awal</h2>
          <span className="bold small muted">PROFIL SEKOLAH</span>
          <div className="form-grid">
            <Field label="Nama sekolah"><input className="input" required value={f.name} onChange={set('name')} /></Field>
            <Field label="Jenjang">
              <select className="select" value={f.level} onChange={set('level')}>
                {['SD', 'SMP', 'SMA', 'SMK'].map((l) => <option key={l}>{l}</option>)}
              </select>
            </Field>
            <Field label="NPSN"><input className="input" value={f.npsn} onChange={set('npsn')} inputMode="numeric" /></Field>
            <Field label="Kepala sekolah"><input className="input" value={f.headmaster} onChange={set('headmaster')} /></Field>
          </div>
          <Field label="Alamat"><input className="input" value={f.address} onChange={set('address')} /></Field>
          <span className="bold small muted" style={{ marginTop: 6 }}>AKUN SUPER ADMINISTRATOR</span>
          <div className="form-grid">
            <Field label="Nama"><input className="input" required value={f.adminName} onChange={set('adminName')} /></Field>
            <Field label="Username"><input className="input" required autoCapitalize="none" value={f.username} onChange={set('username')} /></Field>
            <Field label="Kata sandi" hint="Minimal 8 karakter, huruf dan angka"><input className="input" type="password" required value={f.password} onChange={set('password')} /></Field>
            <Field label="Ulangi kata sandi"><input className="input" type="password" required value={f.password2} onChange={set('password2')} /></Field>
          </div>
          <label className="check"><input type="checkbox" checked={f.demo} onChange={set('demo')} />Isi data contoh (4 kelas, 40 siswa, riwayat 20 hari) untuk mencoba</label>
          <button className="btn primary block" disabled={busy}>{busy ? 'Menyiapkan…' : 'Mulai gunakan aplikasi'}</button>
          <span className="tiny muted">Data pribadi siswa dilindungi sesuai UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi. Aplikasi tidak mengumpulkan lokasi maupun biometrik.</span>
        </form>
      </div>
    </div>
  );
}
