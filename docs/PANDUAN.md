# Panduan Student Attendance System

## 1. Instalasi APK

1. Salin `StudentAttendance-v1.0.0.apk` ke HP/tablet Android 7.0 ke atas.
2. Buka file, izinkan "Instal dari sumber ini" bila diminta.
3. Buka aplikasi. Saat pertama dipakai untuk absensi QR, izinkan akses Kamera.

## 2. Konfigurasi awal (sekali)

Isi profil sekolah dan akun Super Administrator. Centang **Isi data contoh** bila hanya ingin mencoba: tersedia akun `admin`, `guru`, `wali`, `siswa`, `ortu` dengan sandi `demo1234`.

Urutan pengisian data nyata: **Kelas & Jadwal** (tahun ajaran, kelas, mapel, jadwal, libur) → **Guru** (sekaligus akun login) → **Siswa** (tambah atau import Excel/CSV) → **Pengguna** (akun siswa/orang tua bila perlu) → **Pengaturan › Aturan absensi**.

## 3. Guru: mengabsen satu kelas

1. **Sesi Absensi** → ketuk nama kelas di "Kedatangan pagi", atau **Mulai absensi** pada jadwal mapel.
2. **Tandai semua hadir**, lalu ubah siswa yang izin/sakit/alpa. Tersimpan otomatis.
3. Atau **Pindai QR**: arahkan kartu siswa ke kamera. Terlambat dihitung otomatis dari jam mulai + toleransi.
4. **Kunci sesi**. Siswa yang belum diabsen bisa ditandai Alpa otomatis.
5. Setelah dikunci, ubah status lewat koreksi dengan alasan (tercatat di audit log).

## 4. Wali kelas

- Verifikasi sesi yang sudah dikunci (tombol **Verifikasi**).
- **Riwayat › Koreksi**: setujui/tolak permohonan dari siswa atau orang tua.
- Dashboard menampilkan siswa dengan ketidakhadiran tinggi.

## 5. Siswa & orang tua

Beranda menampilkan status hari ini, rekap bulan, riwayat, dan pemberitahuan. Ketuk satu riwayat untuk mengajukan koreksi. Laporan per siswa dapat diunduh di menu **Laporan**.

## 6. Laporan

**Laporan** → pilih jenis (harian … ketidakhadiran), tanggal acuan atau rentang khusus, kelas/siswa → **Buat pratinjau** → **PDF / Excel / CSV**. Di Android, file dibuka lewat menu bagikan (simpan ke Files/Drive, kirim WhatsApp, atau cetak).

## 7. Backup & restore (administrator)

- **Pengaturan › Backup & restore › Unduh backup**. Isi kata sandi enkripsi (disarankan) dan simpan file di tempat aman (Drive/komputer). Lakukan minimal seminggu sekali dan sebelum perubahan besar.
- **Pulihkan**: pilih file backup, masukkan kata sandinya. Data saat ini otomatis dicadangkan; bisa dibatalkan dengan **Batalkan pemulihan terakhir**.
- Data aplikasi tidak ikut backup otomatis Android (demi perlindungan data anak). Menghapus aplikasi = menghapus data, jadi selalu simpan backup.

## 8. Keamanan

- Kata sandi minimal 8 karakter berisi huruf dan angka; 5 kali salah = akun terkunci 5 menit.
- Sesi login berlaku 12 jam.
- Kartu QR hilang/disalahgunakan: **Pengaturan › Profil sekolah › Ganti kunci QR**, lalu cetak ulang kartu.
- Semua perubahan data tercatat di **Pengaturan › Audit log**.

## 9. Batasan versi 1.0 (offline penuh)

- Data hanya ada di satu perangkat. Orang tua melihat data bila login di perangkat yang sama.
- Antrean sinkronisasi sudah merekam semua perubahan; sinkron antar perangkat aktif setelah server dipasang.
- Push notification, WhatsApp, dan email belum aktif (sudah disiapkan provider-nya).
