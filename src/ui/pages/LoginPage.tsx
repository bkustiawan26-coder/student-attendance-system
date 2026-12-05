import { useState } from 'react';
import type { Ctx } from '../../core/types';
import { login } from '../../services/auth';
import { useToast } from '../state';
import { Icon } from '../components/Icon';
import { Field } from '../components/ui';

export function LoginPage({ onLogin }: { onLogin: (c: Ctx) => void }) {
  const toast = useToast();
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      onLogin(await login(u, p));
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
        <h1 style={{ fontSize: 34, color: '#fff' }}>Student Attendance System</h1>
        <p style={{ color: 'var(--brand-text)', fontSize: 16, margin: 0 }}>Absen cepat, tetap jalan tanpa internet.</p>
      </div>
      <div className="auth-panel">
        <form className="auth-card" onSubmit={submit}>
          <div className="row nowrap">
            <div className="brand-mark"><Icon name="check" size={22} stroke={2.6} /></div>
            <div>
              <h2>Masuk ke akun Anda</h2>
              <span className="small muted">Student Attendance System</span>
            </div>
          </div>
          <Field label="Username"><input className="input" autoCapitalize="none" autoComplete="username" required value={u} onChange={(e) => setU(e.target.value)} /></Field>
          <Field label="Kata sandi">
            <div className="row nowrap" style={{ gap: 6 }}>
              <input className="input" type={show ? 'text' : 'password'} autoComplete="current-password" required value={p} onChange={(e) => setP(e.target.value)} />
              <button type="button" className="btn icon-btn" aria-label={show ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'} onClick={() => setShow(!show)}><Icon name="eye" /></button>
            </div>
          </Field>
          <button className="btn primary block" disabled={busy} style={{ minHeight: 50 }}>{busy ? 'Memeriksa…' : 'Masuk'}</button>
          <div className="banner info"><Icon name="wifi" /><span>Login diverifikasi di perangkat ini, jadi tetap bisa masuk tanpa internet. Lupa sandi? Minta administrator sekolah mengatur ulang.</span></div>
          <span className="tiny muted" style={{ textAlign: 'center' }}>Data pribadi siswa dilindungi sesuai UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi.</span>
        </form>
      </div>
    </div>
  );
}
