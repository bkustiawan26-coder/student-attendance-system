import { useEffect, useState } from 'react';
import { db } from '../../core/db';
import type { AttendanceStatus, School } from '../../core/types';
import { STATUS_KEYS, STATUS_LABEL } from '../../core/types';
import { dayName } from '../../core/util';
import { changePassword } from '../../services/auth';
import { getMeta } from '../../services/base';
import { exportBackup, restoreBackup, undoLastRestore } from '../../services/backup';
import { rotateQrKey, saveSchool } from '../../services/people';
import { can } from '../../services/rbac';
import { createDemoData, DEMO_PASSWORD } from '../../services/seed';
import { saveSettings, type SchoolSettings } from '../../services/settings';
import { exportQueue, runSync, syncStatus } from '../../services/sync';
import { useApp, useData } from '../state';
import { Icon } from '../components/Icon';
import { Confirm, Field, Modal, Seg, Tabs } from '../components/ui';
import { getTheme, pickFile, saveFile, setTheme, type Theme } from '../platform';

type Tab = 'akun' | 'sekolah' | 'aturan' | 'sync' | 'backup' | 'audit' | 'tentang';

export function SettingsPage() {
  const { ctx, run, school, settings, setCtx } = useApp();
  const admin = can(ctx.user.role, 'settings.manage');
  const [tab, setTab] = useState<Tab>('akun');
  const tabs: { id: Tab; label: string }[] = [
    { id: 'akun', label: 'Akun & tampilan' },
    ...(admin ? [{ id: 'sekolah' as Tab, label: 'Profil sekolah' }, { id: 'aturan' as Tab, label: 'Aturan absensi' }, { id: 'sync' as Tab, label: 'Sinkronisasi' }, { id: 'backup' as Tab, label: 'Backup & restore' }, { id: 'audit' as Tab, label: 'Audit log' }] : []),
    { id: 'tentang', label: 'Tentang' }
  ];
  return (
    <>
      <div className="page-head"><h1>Pengaturan</h1></div>
      <Tabs value={tab} onChange={setTab} items={tabs} />
      {tab === 'akun' && <AccountTab />}
      {tab === 'sekolah' && school && <SchoolTab school={school} />}
      {tab === 'aturan' && <RulesTab initial={settings} />}
      {tab === 'sync' && <SyncTab />}
      {tab === 'backup' && <BackupTab onLostSession={() => setCtx(null)} />}
      {tab === 'audit' && <AuditTab />}
      {tab === 'tentang' && <AboutTab />}
      {admin && tab === 'sekolah' && (
        <section className="card">
          <h2>Data contoh</h2>
          <span className="small muted">Mengisi 4 kelas, 6 guru, 40 siswa, jadwal, akun contoh (admin, guru, wali, siswa, ortu — sandi {DEMO_PASSWORD}) dan riwayat 20 hari. Hanya untuk sekolah yang masih kosong.</span>
          <div><button className="btn" onClick={() => run(() => createDemoData(ctx), 'Data contoh dibuat.')}><Icon name="database" />Isi data contoh</button></div>
        </section>
      )}
    </>
  );
}

function AccountTab() {
  const { ctx, run } = useApp();
  const [theme, setT] = useState<Theme>(getTheme());
  const [pw, setPw] = useState({ old: '', next: '', again: '' });
  return (
    <div className="grid two">
      <section className="card">
        <h2>Tampilan</h2>
        <Seg value={theme} onChange={(t) => { setT(t); setTheme(t); }} label="Tema" items={[{ id: 'light', label: 'Terang' }, { id: 'dark', label: 'Gelap' }, { id: 'system', label: 'Ikuti sistem' }]} />
      </section>
      <section className="card">
        <h2>Ganti kata sandi</h2>
        <Field label="Kata sandi lama"><input className="input" type="password" value={pw.old} onChange={(e) => setPw({ ...pw, old: e.target.value })} /></Field>
        <Field label="Kata sandi baru" hint="Min. 8 karakter, huruf & angka"><input className="input" type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
        <Field label="Ulangi kata sandi baru"><input className="input" type="password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} /></Field>
        <div>
          <button className="btn primary" onClick={() => run(async () => { if (pw.next !== pw.again) throw new Error('Konfirmasi kata sandi tidak sama.'); await changePassword(ctx, pw.old, pw.next); setPw({ old: '', next: '', again: '' }); }, 'Kata sandi diperbarui.')}>Simpan kata sandi</button>
        </div>
      </section>
    </div>
  );
}

function SchoolTab({ school }: { school: School }) {
  const { ctx, run } = useApp();
  const [s, setS] = useState(school);
  const [rotate, setRotate] = useState(false);
  useEffect(() => setS(school), [school]);
  return (
    <section className="card">
      <h2>Profil sekolah</h2>
      <span className="small muted">Identitas ini tampil di kop laporan dan kartu siswa.</span>
      <div className="form-grid">
        <Field label="Nama sekolah"><input className="input" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} /></Field>
        <Field label="Jenjang"><select className="select" value={s.level} onChange={(e) => setS({ ...s, level: e.target.value as School['level'] })}>{['SD', 'SMP', 'SMA', 'SMK'].map((l) => <option key={l}>{l}</option>)}</select></Field>
        <Field label="NPSN"><input className="input" value={s.npsn} onChange={(e) => setS({ ...s, npsn: e.target.value })} /></Field>
        <Field label="Kepala sekolah"><input className="input" value={s.headmaster} onChange={(e) => setS({ ...s, headmaster: e.target.value })} /></Field>
        <Field label="Telepon"><input className="input" value={s.phone} onChange={(e) => setS({ ...s, phone: e.target.value })} /></Field>
      </div>
      <Field label="Alamat"><input className="input" value={s.address} onChange={(e) => setS({ ...s, address: e.target.value })} /></Field>
      <div className="row">
        <button className="btn primary" onClick={() => run(() => saveSchool(ctx, s), 'Profil sekolah tersimpan.')}>Simpan profil</button>
        <span className="spacer" />
        <button className="btn danger" onClick={() => setRotate(true)}><Icon name="key" />Ganti kunci QR</button>
      </div>
      {rotate && <Confirm title="Ganti kunci QR sekolah?" danger confirmLabel="Ganti kunci" message="Semua kartu QR lama langsung tidak berlaku dan harus dicetak ulang. Lakukan bila kartu hilang atau diduga disalahgunakan." onClose={() => setRotate(false)} onConfirm={() => run(() => rotateQrKey(ctx), 'Kunci QR diganti. Cetak ulang kartu siswa.').then(() => undefined)} />}
    </section>
  );
}

function RulesTab({ initial }: { initial: SchoolSettings }) {
  const { ctx, run } = useApp();
  const [s, setS] = useState(initial);
  useEffect(() => setS(initial), [initial]);
  const num = (k: keyof SchoolSettings) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: Number(e.target.value) });
  return (
    <section className="card">
      <h2>Aturan absensi</h2>
      <div className="form-grid">
        <Field label="Jam masuk sekolah"><input className="input" type="time" value={s.schoolStartTime} onChange={(e) => setS({ ...s, schoolStartTime: e.target.value })} /></Field>
        <Field label="Jam pulang"><input className="input" type="time" value={s.schoolEndTime} onChange={(e) => setS({ ...s, schoolEndTime: e.target.value })} /></Field>
        <Field label="Toleransi terlambat (menit)"><input className="input" type="number" min={0} max={180} value={s.lateToleranceMin} onChange={num('lateToleranceMin')} /></Field>
        <Field label="Masa berlaku token QR (menit)"><input className="input" type="number" min={1} max={240} value={s.qrTokenMinutes} onChange={num('qrTokenMinutes')} /></Field>
        <Field label="Ambang alpa per bulan"><input className="input" type="number" min={1} value={s.alpaThreshold} onChange={num('alpaThreshold')} /></Field>
        <Field label="Ambang kehadiran minimal (%)"><input className="input" type="number" min={1} max={100} value={s.attendanceThreshold} onChange={num('attendanceThreshold')} /></Field>
        <Field label="Ambang terlambat per bulan"><input className="input" type="number" min={1} value={s.lateThreshold} onChange={num('lateThreshold')} /></Field>
      </div>
      <Field label="Hari efektif sekolah">
        <div className="row">
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <label key={d} className="check"><input type="checkbox" checked={s.effectiveDays.includes(d)} onChange={(e) => setS({ ...s, effectiveDays: e.target.checked ? [...s.effectiveDays, d].sort() : s.effectiveDays.filter((x) => x !== d) })} />{dayName(d % 7)}</label>
          ))}
        </div>
      </Field>
      <Field label="Kirim notifikasi ke orang tua saat status">
        <div className="row">
          {STATUS_KEYS.map((k) => (
            <label key={k} className="check"><input type="checkbox" checked={s.notifyStatuses.includes(k)} onChange={(e) => setS({ ...s, notifyStatuses: e.target.checked ? [...s.notifyStatuses, k] : s.notifyStatuses.filter((x: AttendanceStatus) => x !== k) })} />{STATUS_LABEL[k]}</label>
          ))}
        </div>
      </Field>
      <span className="small muted">Perubahan status (koreksi) selalu diberitahukan ke orang tua.</span>
      <div><button className="btn primary" onClick={() => run(() => saveSettings(ctx, ctx.schoolId!, s), 'Aturan tersimpan.')}>Simpan aturan</button></div>
    </section>
  );
}

function SyncTab() {
  const { run } = useApp();
  const { data: st, reload } = useData(() => syncStatus(), []);
  return (
    <section className="card">
      <h2>Sinkronisasi</h2>
      <div className="banner info"><Icon name="database" /><span>Versi ini berjalan <b>offline penuh</b>: semua data tersimpan di perangkat. Setiap perubahan tetap dicatat di antrean sinkronisasi (UUID unik, idempoten) sehingga dapat dikirim ke server saat fitur server diaktifkan, tanpa data tercatat ganda.</span></div>
      <div className="grid kpi">
        <div className="kpi-tile"><span className="small muted">Server</span><b>{st?.transportName}</b></div>
        <div className="kpi-tile"><span className="small muted">Menunggu dikirim</span><span className="v">{st?.pending ?? 0}</span></div>
        <div className="kpi-tile"><span className="small muted">Gagal (akan dicoba ulang)</span><span className="v">{st?.failed ?? 0}</span></div>
        <div className="kpi-tile"><span className="small muted">Terkirim</span><span className="v">{st?.synced ?? 0}</span></div>
      </div>
      {st?.lastError && <div className="banner warn"><Icon name="warn" />{st.lastError}</div>}
      <div className="row">
        <button className="btn" disabled={!st?.configured} onClick={() => run(async () => { await runSync(); reload(); }, 'Sinkronisasi selesai.')}><Icon name="refresh" />Sinkron sekarang</button>
        <button className="btn" onClick={() => run(async () => saveFile(`antrean_sync_${Date.now()}.json`, await exportQueue()), 'Antrean diekspor.')}><Icon name="download" />Ekspor antrean</button>
      </div>
      <span className="small muted">Data lokal tidak pernah dihapus karena sinkronisasi gagal. Konflik diselesaikan dengan aturan versi terbaru (waktu ubah → nomor versi → ID perangkat) dan dicatat di audit log.</span>
    </section>
  );
}

function BackupTab({ onLostSession }: { onLostSession: () => void }) {
  const { ctx, run } = useApp();
  const [pw, setPw] = useState('');
  const [restore, setRestore] = useState<{ name: string; text: string } | null>(null);
  const [rpw, setRpw] = useState('');
  const { data: last } = useData(() => getMeta<string>('lastBackupAt'), []);
  return (
    <div className="grid two">
      <section className="card">
        <h2>Buat backup</h2>
        <span className="small muted">{ctx.user.role === 'super_admin' ? 'Berisi seluruh sekolah di perangkat ini.' : 'Berisi seluruh data sekolah Anda.'} Terakhir: {last ? new Date(last).toLocaleString('id-ID') : 'belum pernah'}.</span>
        <Field label="Kata sandi enkripsi (disarankan)" hint="Backup berisi data pribadi siswa. Simpan kata sandi ini — tanpa itu backup tidak dapat dipulihkan."><input className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <div><button className="btn primary" onClick={() => run(async () => saveFile(`backup_absensi_${new Date().toISOString().slice(0, 10)}.json`, await exportBackup(ctx, { password: pw || undefined })), 'Backup dibuat.')}><Icon name="download" />Unduh backup</button></div>
      </section>
      <section className="card">
        <h2>Pulihkan dari backup</h2>
        <span className="small muted">Data saat ini otomatis disimpan sebagai cadangan sebelum pemulihan, sehingga bisa dibatalkan.</span>
        <div className="row">
          <button className="btn" onClick={async () => { const f = await pickFile('.json,application/json'); if (f) setRestore({ name: f.name, text: new TextDecoder().decode(f.bytes) }); }}><Icon name="upload" />Pilih file backup</button>
          <button className="btn" onClick={() => run(async () => { if (!(await undoLastRestore(ctx))) throw new Error('Tidak ada pemulihan yang bisa dibatalkan.'); }, 'Pemulihan terakhir dibatalkan.')}>Batalkan pemulihan terakhir</button>
        </div>
      </section>
      {restore && (
        <Modal title="Pulihkan data?" onClose={() => setRestore(null)} footer={<><button className="btn" onClick={() => setRestore(null)}>Batal</button><button className="btn danger" onClick={async () => { const r = await run(() => restoreBackup(ctx, restore.text, rpw || undefined)); if (r) { setRestore(null); if (!r.currentUserKept) onLostSession(); } }}>Pulihkan</button></>}>
          <div>File: <b>{restore.name}</b>. Data pada cakupan backup akan diganti dengan isi backup.</div>
          <Field label="Kata sandi backup (jika terenkripsi)"><input className="input" type="password" value={rpw} onChange={(e) => setRpw(e.target.value)} /></Field>
        </Modal>
      )}
    </div>
  );
}

function AuditTab() {
  const { ctx } = useApp();
  const [q, setQ] = useState('');
  const { data: logs } = useData(async () => {
    const list = await db.auditLogs.where('schoolId').equals(ctx.schoolId ?? '').toArray();
    const users = new Map((await db.users.toArray()).map((u) => [u.id, u.name]));
    return list.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 500).map((l) => ({ ...l, userName: l.userId ? users.get(l.userId) ?? '—' : 'Sistem' }));
  }, [ctx.schoolId]);
  const list = (logs ?? []).filter((l) => !q || l.action.includes(q) || l.userName.toLowerCase().includes(q.toLowerCase()));
  return (
    <section className="card pad0">
      <div style={{ padding: 14 }}><label className="search"><Icon name="search" size={16} /><input className="input" placeholder="Filter aksi (mis. attendance.correct) atau nama" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter audit log" /></label></div>
      <div className="table-wrap"><table className="t">
        <thead><tr><th>Waktu</th><th>Pengguna</th><th>Aksi</th><th>Entitas</th><th>Perangkat</th></tr></thead>
        <tbody>{list.slice(0, 200).map((l) => (
          <tr key={l.id}><td className="small">{new Date(l.at).toLocaleString('id-ID')}</td><td>{l.userName}</td><td><code>{l.action}</code></td><td className="small">{l.entity}</td><td className="small">{l.deviceId}</td></tr>
        ))}</tbody>
      </table></div>
    </section>
  );
}

function AboutTab() {
  const { ctx } = useApp();
  return (
    <section className="card">
      <h2>Student Attendance System</h2>
      <div className="small col" style={{ gap: 6 }}>
        <span>Versi 1.0.0 · mode offline penuh</span>
        <span>ID perangkat: <b>{ctx.deviceId}</b></span>
        <span>Keamanan: kata sandi akun disimpan sebagai hash PBKDF2-SHA256 dengan salt; file backup dapat dienkripsi AES-256-GCM; setiap perubahan data tercatat di audit log.</span>
        <span>Perlindungan data: aplikasi tidak mengumpulkan lokasi maupun data biometrik. Data siswa hanya tampil sesuai peran pengguna, mengikuti prinsip UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi.</span>
        <span>Arsitektur modular (presentation, business logic, data, auth, sync, reporting, notification) dan siap diintegrasikan dengan ekosistem BOBO BELAJAR.</span>
      </div>
    </section>
  );
}
