# Student Attendance System

Aplikasi absensi siswa offline-first untuk Android (APK). Semua data tersimpan di perangkat, tetap jalan tanpa internet, dan setiap perubahan dicatat di antrean sinkronisasi agar siap disambungkan ke server.

## Fitur

- 6 peran dengan RBAC: Super Administrator, Administrator Sekolah, Guru, Wali Kelas, Siswa, Orang Tua.
- Multi-sekolah (data terisolasi), multi-jenjang (SD/SMP/SMA/SMK), multi-kelas, multi-tahun ajaran.
- Absensi manual: H/T/I/S/A/D, tandai semua hadir, cari, filter, catatan, simpan otomatis, anti-duplikat (unik per sesi + siswa).
- Absensi QR: kartu QR bertanda tangan HMAC per sekolah, token sesi berbatas waktu, tolak pindai ganda/kartu palsu, ID perangkat & waktu tercatat, input manual sebagai cadangan.
- Sesi: kedatangan pagi, per mapel (jam dari jadwal), pulang, kegiatan khusus; kunci sesi, verifikasi wali kelas.
- Smart attendance: deteksi terlambat otomatis, siswa belum hadir, persentase, pola ketidakhadiran (hari tertentu, alpa beruntun), peringatan ambang.
- Koreksi dengan alasan + audit trail; permohonan koreksi dari siswa/orang tua, diputuskan wali kelas.
- Manajemen siswa: CRUD, arsip, import/export Excel/CSV, cetak kartu QR (PDF), pindah kelas + riwayat kelas.
- Guru, kelas, wali kelas, penugasan guru, mata pelajaran, jadwal, kalender libur, hari efektif.
- Dashboard: KPI per status, grafik harian/mingguan/bulanan, ranking kelas, siswa bermasalah; filter tanggal, sekolah, kelas, tahun ajaran.
- 10 jenis laporan, ekspor PDF / Excel / CSV dengan kop sekolah, periode, ringkasan, detail, tanda tangan.
- Notifikasi orang tua lewat abstraction layer (dalam aplikasi aktif; push/WhatsApp/email siap ditambahkan).
- Backup (opsional terenkripsi AES-256-GCM, checksum SHA-256), restore dengan cadangan otomatis + batalkan.
- Mode terang/gelap, responsif ponsel & tablet. Tidak mengumpulkan lokasi atau biometrik.

## Arsitektur

Modular monolith, React + TypeScript + Vite, dibungkus Capacitor untuk Android.

| Layer | Lokasi |
|---|---|
| Presentation | `src/ui` |
| Business logic | `src/services/{attendance,people,academic,analytics}.ts` |
| Data | `src/core/db.ts` (IndexedDB via Dexie) |
| Authentication & authorization | `src/services/auth.ts`, `src/services/rbac.ts` |
| Synchronization | `src/services/sync.ts` (outbox UUID, idempoten, LWW + audit) |
| Reporting | `src/services/reports.ts`, `src/services/exporters.ts` |
| Notification | `src/services/notifications.ts` |

Tabel: schools, users, teachers, academicYears, classes, subjects, schedules, holidays, students, classHistory, sessions, records, corrections, notifications, auditLogs, syncQueue, settings, meta. Indeks unik: `users.username`, `[schoolId+nis]`, `[schoolId+nip]`, `[schoolId+date]` (libur), `[sessionId+studentId]` (record absensi). Peran & hak akses ada di `rbac.ts` (matriks permission + cek cakupan sekolah/kelas/siswa).

## Pengembangan

```bash
npm ci
npm test          # 36 automated tests
npm run build     # typecheck + build web
npx cap sync android
```

APK dibangun otomatis oleh GitHub Actions (`.github/workflows/build-apk.yml`) setiap push ke `main`: test → build → `assembleRelease` (ditandatangani) → file APK di branch `apk` dan artifact workflow.

Kunci tanda tangan tidak disimpan di repo. Isi GitHub Secrets `ANDROID_KEYSTORE_BASE64` (isi file keystore dalam base64) dan `ANDROID_KEYSTORE_PASSWORD`. Tanpa secrets, workflow memakai kunci sementara sehingga update APK harus uninstall dulu (data di HP ikut terhapus). Simpan file keystore aslinya baik-baik: update APK wajib ditandatangani dengan kunci yang sama.

Panduan pengguna & administrator: [docs/PANDUAN.md](docs/PANDUAN.md).
