import { db } from '../core/db';
import type { AttendanceRecord, AttendanceSession, AttendanceStatus, Ctx, Student } from '../core/types';
import { AppError, addDays, dayOfWeek, todayKey, uuid } from '../core/util';
import { commit, TX_BASE } from './base';
import { getActiveYear, saveClass, saveSchedule, saveSubject } from './academic';
import { saveStudent, saveTeacher, saveUser } from './people';
import { activeSchool, requirePermission } from './rbac';
import { getSettings } from './settings';

function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const FIRST = ['Adinda', 'Bagas', 'Citra', 'Dimas', 'Eka', 'Fajar', 'Gita', 'Hafiz', 'Intan', 'Joko', 'Kirana', 'Lutfi', 'Maya', 'Naufal', 'Oktavia', 'Putra', 'Rani', 'Satria', 'Tiara', 'Umar', 'Vina', 'Wahyu', 'Yusuf', 'Zahra'];
const LAST = ['Saputra', 'Lestari', 'Prasetyo', 'Nurhaliza', 'Ramadhan', 'Permata', 'Alfarizi', 'Kusuma', 'Santoso', 'Maharani', 'Hakim', 'Wijaya', 'Pratama', 'Anggraini'];

export const DEMO_PASSWORD = 'demo1234';

export async function createDemoData(ctx: Ctx, opts: { days?: number } = {}): Promise<{ accounts: { username: string; role: string }[] }> {
  requirePermission(ctx, 'master.write');
  const schoolId = activeSchool(ctx);
  const school = (await db.schools.get(schoolId))!;
  if ((await db.classes.where('schoolId').equals(schoolId).count()) || (await db.students.where('schoolId').equals(schoolId).count())) {
    throw new AppError('not_empty', 'Data contoh hanya dapat dibuat untuk sekolah yang masih kosong.');
  }
  const level = school.level;
  const grades = level === 'SD' ? [4, 5, 6] : level === 'SMP' ? [7, 8, 9] : [10, 11, 12];
  const rand = rng(42);
  const teacherNames = ['Agus Pratama', 'Wulan Anggraini', 'Siti Rahma', 'Dedi Kurniawan', 'Ratna Sari', 'Hendra Wijaya'];
  const teachers = [];
  for (let i = 0; i < teacherNames.length; i++) {
    teachers.push(await saveTeacher(ctx, { name: teacherNames[i], nip: `19800${i + 1}01`, phone: `08120000${i}00`, email: `guru${i + 1}@sekolah.sch.id` }));
  }
  const subjects = [];
  for (const [code, name] of [['MTK', 'Matematika'], ['BIN', 'Bahasa Indonesia'], ['IPA', 'IPA'], ['BIG', 'Bahasa Inggris']]) {
    subjects.push(await saveSubject(ctx, { code, name }));
  }
  const classDefs = [
    { grade: grades[0], name: `${grades[0]}A`, homeroom: 1 },
    { grade: grades[0], name: `${grades[0]}B`, homeroom: 2 },
    { grade: grades[1], name: `${grades[1]}A`, homeroom: 3 },
    { grade: grades[2], name: `${grades[2]}A`, homeroom: 4 }
  ];
  const classes = [];
  for (const c of classDefs) classes.push(await saveClass(ctx, { grade: c.grade, name: c.name, homeroomTeacherId: teachers[c.homeroom].id }));
  await saveTeacher(ctx, { ...teachers[0], classIds: classes.map((c) => c.id) });
  for (let ci = 0; ci < classes.length; ci++) {
    for (let d = 1; d <= 5; d++) {
      await saveSchedule(ctx, { classId: classes[ci].id, subjectId: subjects[(ci + d) % subjects.length].id, teacherId: teachers[0].id, dayOfWeek: d, startTime: '07:30', endTime: '09:00' });
      await saveSchedule(ctx, { classId: classes[ci].id, subjectId: subjects[(ci + d + 1) % subjects.length].id, teacherId: teachers[(ci % 4) + 1].id, dayOfWeek: d, startTime: '09:15', endTime: '10:45' });
    }
  }
  const students: Student[] = [];
  let n = 1;
  for (const cls of classes) {
    for (let i = 0; i < 10; i++) {
      const name = `${FIRST[(n * 7) % FIRST.length]} ${LAST[(n * 5) % LAST.length]}`;
      students.push(
        await saveStudent(ctx, {
          nis: `26${String(n).padStart(4, '0')}`,
          nisn: `01${String(10000000 + n * 7919).slice(0, 8)}`,
          name,
          gender: n % 2 ? 'L' : 'P',
          birthDate: `${2026 - cls.grade - 6}-0${(n % 9) + 1}-1${n % 9}`,
          classId: cls.id,
          parentName: `Orang Tua ${name.split(' ')[0]}`,
          parentPhone: `0813${String(10000000 + n * 1234).slice(0, 8)}`,
          address: `Jl. Contoh No. ${n}`
        })
      );
      n++;
    }
  }
  const accounts = [
    { username: 'admin', role: 'admin' as const, name: 'Operator Sekolah' },
    { username: 'guru', role: 'guru' as const, name: teachers[0].name, teacherId: teachers[0].id },
    { username: 'wali', role: 'wali_kelas' as const, name: teachers[2].name, teacherId: teachers[2].id },
    { username: 'siswa', role: 'siswa' as const, name: students[10].name, studentId: students[10].id },
    { username: 'ortu', role: 'orang_tua' as const, name: students[10].parentName, childIds: [students[10].id] }
  ];
  for (const a of accounts) {
    const exists = await db.users.where('username').equals(a.username).first();
    if (!exists) await saveUser(ctx, { ...a, password: DEMO_PASSWORD });
  }
  const settings = await getSettings(schoolId);
  const year = await getActiveYear(schoolId);
  const days = opts.days ?? 20;
  const today = todayKey();
  const sessions: AttendanceSession[] = [];
  const records: AttendanceRecord[] = [];
  let date = addDays(today, -1);
  let made = 0;
  while (made < days) {
    if (settings.effectiveDays.includes(dayOfWeek(date))) {
      made++;
      for (const cls of classes) {
        const s: AttendanceSession = {
          id: uuid(), createdAt: '', updatedAt: '', version: 0, deviceId: '',
          schoolId, academicYearId: year!.id, classId: cls.id, subjectId: null, teacherId: cls.homeroomTeacherId,
          type: 'pagi', title: 'Kedatangan pagi', date, startTime: settings.schoolStartTime, endTime: '08:00',
          lateToleranceMin: settings.lateToleranceMin, status: 'verified', qrToken: null, qrTokenExpiresAt: null,
          createdBy: ctx.user.id, verifiedBy: ctx.user.id, verifiedAt: `${date}T09:00:00.000Z`
        };
        sessions.push(s);
        for (const st of students.filter((x) => x.classId === cls.id)) {
          const r = rand();
          const risky = st.nis.endsWith('3') || st.nis.endsWith('7');
          const mondayAbsent = st.nis.endsWith('7') && dayOfWeek(date) === 1;
          let status: AttendanceStatus = 'H';
          if (mondayAbsent) status = 'A';
          else if (r < (risky ? 0.1 : 0.02)) status = 'A';
          else if (r < (risky ? 0.2 : 0.06)) status = 'T';
          else if (r < 0.09) status = 'S';
          else if (r < 0.11) status = 'I';
          else if (r < 0.12) status = 'D';
          const minutesLate = status === 'T' ? 11 + Math.floor(rand() * 20) : 0;
          const [h, m] = settings.schoolStartTime.split(':').map(Number);
          const arrive = new Date(`${date}T00:00:00`);
          arrive.setHours(h, m + (status === 'T' ? minutesLate : -Math.floor(rand() * 25)));
          records.push({
            id: uuid(), createdAt: '', updatedAt: '', version: 0, deviceId: '',
            schoolId, sessionId: s.id, studentId: st.id, status, method: status === 'H' || status === 'T' ? 'qr' : 'manual',
            recordedAt: arrive.toISOString(), recordedBy: ctx.user.id, minutesLate, note: status === 'S' ? 'Surat keterangan sakit' : status === 'I' ? 'Izin keluarga' : ''
          });
        }
      }
    }
    date = addDays(date, -1);
  }
  await db.transaction('rw', [db.sessions, db.records, ...TX_BASE], async () => {
    for (const s of sessions) await commit(ctx, 'sessions', s, null, 'seed.session');
    for (const r of records) await commit(ctx, 'records', r, null, 'seed.record');
  });
  return { accounts: accounts.map((a) => ({ username: a.username, role: a.role })) };
}
