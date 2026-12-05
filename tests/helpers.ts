import { AttendanceDB, useDatabase } from '../src/core/db';
import { setClock } from '../src/core/util';
import type { Ctx } from '../src/core/types';
import { login, setupFirstRun } from '../src/services/auth';
import { saveClass } from '../src/services/academic';
import { saveSchool, saveStudent, saveTeacher, saveUser } from '../src/services/people';

let counter = 0;

export function freshDb(): AttendanceDB {
  const d = new AttendanceDB(`test-${Date.now()}-${counter++}-${Math.random()}`);
  useDatabase(d);
  return d;
}

export function at(iso: string): void {
  setClock(() => new Date(iso));
}

export const PW = 'rahasia123';

export async function bootstrap(): Promise<{ superCtx: Ctx; schoolId: string }> {
  freshDb();
  at('2026-12-07T06:30:00');
  const superCtx = await setupFirstRun({
    school: { name: 'SMP Nusantara 1', level: 'SMP', npsn: '20100001', address: 'Jl. Merdeka 1', phone: '021-555', headmaster: 'Drs. Kepala' },
    admin: { name: 'Super Admin', username: 'super', password: PW }
  });
  return { superCtx, schoolId: superCtx.schoolId! };
}

export interface World {
  superCtx: Ctx;
  schoolId: string;
  admin: Ctx;
  guru: Ctx;
  wali: Ctx;
  otherGuru: Ctx;
  siswa: Ctx;
  ortu: Ctx;
  classA: string;
  classB: string;
  teacherA: string;
  studentsA: string[];
  studentsB: string[];
}

export async function world(): Promise<World> {
  const { superCtx, schoolId } = await bootstrap();
  const tA = await saveTeacher(superCtx, { name: 'Agus Pratama', nip: 'T001' });
  const tW = await saveTeacher(superCtx, { name: 'Wulan Anggraini', nip: 'T002' });
  const tO = await saveTeacher(superCtx, { name: 'Oki Lain', nip: 'T003' });
  const cA = await saveClass(superCtx, { grade: 7, name: '7A', homeroomTeacherId: tW.id });
  const cB = await saveClass(superCtx, { grade: 7, name: '7B', homeroomTeacherId: tO.id });
  await saveTeacher(superCtx, { ...tA, classIds: [cA.id] });
  const studentsA: string[] = [];
  const studentsB: string[] = [];
  for (let i = 0; i < 4; i++) {
    studentsA.push((await saveStudent(superCtx, { nis: `A00${i}`, name: `Siswa A${i}`, gender: i % 2 ? 'L' : 'P', classId: cA.id })).id);
    studentsB.push((await saveStudent(superCtx, { nis: `B00${i}`, name: `Siswa B${i}`, gender: 'L', classId: cB.id })).id);
  }
  await saveUser(superCtx, { username: 'admin', name: 'Admin', role: 'admin', password: PW });
  await saveUser(superCtx, { username: 'guru', name: 'Agus', role: 'guru', password: PW, teacherId: tA.id });
  await saveUser(superCtx, { username: 'wali', name: 'Wulan', role: 'wali_kelas', password: PW, teacherId: tW.id });
  await saveUser(superCtx, { username: 'guru2', name: 'Oki', role: 'guru', password: PW, teacherId: tO.id });
  await saveUser(superCtx, { username: 'siswa', name: 'Siswa A0', role: 'siswa', password: PW, studentId: studentsA[0] });
  await saveUser(superCtx, { username: 'ortu', name: 'Ortu A0', role: 'orang_tua', password: PW, childIds: [studentsA[0]] });
  return {
    superCtx,
    schoolId,
    admin: await login('admin', PW),
    guru: await login('guru', PW),
    wali: await login('wali', PW),
    otherGuru: await login('guru2', PW),
    siswa: await login('siswa', PW),
    ortu: await login('ortu', PW),
    classA: cA.id,
    classB: cB.id,
    teacherA: tA.id,
    studentsA,
    studentsB
  };
}

export async function secondSchool(superCtx: Ctx): Promise<{ ctxB: Ctx; schoolB: string; studentB: string }> {
  const school = await saveSchool(superCtx, { name: 'SMA Harapan', level: 'SMA' });
  const ctx = { ...superCtx, schoolId: school.id };
  const cls = await saveClass(ctx, { grade: 10, name: '10A' });
  const st = await saveStudent(ctx, { nis: 'X001', name: 'Siswa Sekolah Lain', gender: 'P', classId: cls.id });
  await saveUser(ctx, { username: 'adminb', name: 'Admin B', role: 'admin', password: PW });
  return { ctxB: await login('adminb', PW), schoolB: school.id, studentB: st.id };
}
