import { db } from '../core/db';
import type { ClassHistory, Ctx, Role, School, Student, Teacher, User } from '../core/types';
import { AppError, randomHex, todayKey, uuid } from '../core/util';
import { commit, commitDelete, TX_BASE } from './base';
import { buildUser, normalizeUsername, validatePassword } from './auth';
import { hashPassword } from '../core/crypto';
import { activeSchool, accessibleClassIds, accessibleStudentIds, assertSchoolAccess, isSchoolAdmin, requirePermission } from './rbac';
import { createDefaultAcademicYear, getActiveYear } from './academic';

const blank = { createdAt: '', updatedAt: '', version: 0, deviceId: '' };

export async function listSchools(ctx: Ctx): Promise<School[]> {
  if (ctx.user.role === 'super_admin') return db.schools.orderBy('name').toArray();
  const s = ctx.user.schoolId ? await db.schools.get(ctx.user.schoolId) : undefined;
  return s ? [s] : [];
}

export async function saveSchool(ctx: Ctx, input: Partial<School> & Pick<School, 'name' | 'level'>): Promise<School> {
  const before = input.id ? await db.schools.get(input.id) : undefined;
  if (!before) requirePermission(ctx, 'school.manage');
  else {
    requirePermission(ctx, 'settings.manage');
    assertSchoolAccess(ctx, before.id);
  }
  if (!input.name.trim()) throw new AppError('invalid', 'Nama sekolah wajib diisi.');
  if (!['SD', 'SMP', 'SMA', 'SMK'].includes(input.level)) throw new AppError('invalid', 'Jenjang tidak valid.');
  const entity: School = {
    ...blank,
    npsn: '',
    address: '',
    phone: '',
    headmaster: '',
    qrKey: randomHex(32),
    ...before,
    ...input,
    id: before?.id ?? uuid(),
    name: input.name.trim()
  } as School;
  return db.transaction('rw', [db.schools, db.academicYears, ...TX_BASE], async () => {
    const saved = await commit(ctx, 'schools', entity, before ?? null, before ? 'school.update' : 'school.create');
    if (!before) await createDefaultAcademicYear({ ...ctx, schoolId: saved.id }, saved.id);
    return saved;
  });
}

export async function rotateQrKey(ctx: Ctx): Promise<School> {
  requirePermission(ctx, 'settings.manage');
  const id = activeSchool(ctx);
  const before = await db.schools.get(id);
  if (!before) throw new AppError('not_found', 'Sekolah tidak ditemukan.');
  return db.transaction('rw', [db.schools, ...TX_BASE], () => commit(ctx, 'schools', { ...before, qrKey: randomHex(32) }, before, 'school.qr_key_rotate'));
}

export async function listTeachers(ctx: Ctx, includeInactive = true): Promise<Teacher[]> {
  const schoolId = activeSchool(ctx);
  const list = await db.teachers.where('schoolId').equals(schoolId).toArray();
  return list.filter((t) => includeInactive || t.active).sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveTeacher(ctx: Ctx, input: Partial<Teacher> & Pick<Teacher, 'name' | 'nip'>): Promise<Teacher> {
  requirePermission(ctx, 'master.write');
  const schoolId = activeSchool(ctx);
  if (!input.name.trim()) throw new AppError('invalid', 'Nama guru wajib diisi.');
  if (!input.nip.trim()) throw new AppError('invalid', 'NIP / ID guru wajib diisi.');
  if (input.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email)) throw new AppError('invalid', 'Format email tidak valid.');
  const before = input.id ? await db.teachers.get(input.id) : undefined;
  if (before) assertSchoolAccess(ctx, before.schoolId);
  const dup = await db.teachers.where('[schoolId+nip]').equals([schoolId, input.nip.trim()]).first();
  if (dup && dup.id !== before?.id) throw new AppError('duplicate', 'NIP sudah terdaftar.');
  const classIds = input.classIds ?? before?.classIds ?? [];
  for (const cid of classIds) {
    const c = await db.classes.get(cid);
    if (!c || c.schoolId !== schoolId) throw new AppError('invalid', 'Penugasan kelas tidak valid.');
  }
  const entity: Teacher = {
    ...blank,
    phone: '',
    email: '',
    active: true,
    ...before,
    ...input,
    classIds,
    id: before?.id ?? uuid(),
    schoolId,
    name: input.name.trim(),
    nip: input.nip.trim()
  } as Teacher;
  return db.transaction('rw', [db.teachers, ...TX_BASE], () => commit(ctx, 'teachers', entity, before ?? null, before ? 'teacher.update' : 'teacher.create'));
}

export async function deleteTeacher(ctx: Ctx, id: string): Promise<'deleted' | 'deactivated'> {
  requirePermission(ctx, 'master.write');
  const t = await db.teachers.get(id);
  if (!t) throw new AppError('not_found', 'Guru tidak ditemukan.');
  assertSchoolAccess(ctx, t.schoolId);
  const used =
    (await db.classes.where('homeroomTeacherId').equals(id).count()) +
    (await db.schedules.where('teacherId').equals(id).count()) +
    (await db.sessions.where('teacherId').equals(id).count());
  return db.transaction('rw', [db.teachers, db.users, ...TX_BASE], async () => {
    if (used) {
      await commit(ctx, 'teachers', { ...t, active: false }, t, 'teacher.deactivate');
      return 'deactivated' as const;
    }
    await commitDelete(ctx, 'teachers', t, 'teacher.delete');
    return 'deleted' as const;
  });
}

export interface StudentFilter {
  classId?: string;
  status?: Student['status'] | 'all';
  q?: string;
}

export async function listStudents(ctx: Ctx, f: StudentFilter = {}): Promise<Student[]> {
  requirePermission(ctx, 'student.read');
  const schoolId = activeSchool(ctx);
  let list = await db.students.where('schoolId').equals(schoolId).toArray();
  if (ctx.user.role === 'siswa' || ctx.user.role === 'orang_tua') {
    const ids = await accessibleStudentIds(ctx);
    list = list.filter((s) => ids.includes(s.id));
  } else if (!isSchoolAdmin(ctx)) {
    const classes = await accessibleClassIds(ctx);
    if (classes !== 'all') list = list.filter((s) => s.classId && classes.has(s.classId));
  }
  const status = f.status ?? 'active';
  if (status !== 'all') list = list.filter((s) => s.status === status);
  if (f.classId) list = list.filter((s) => s.classId === f.classId);
  if (f.q) {
    const q = f.q.trim().toLowerCase();
    list = list.filter((s) => s.name.toLowerCase().includes(q) || s.nis.includes(q) || s.nisn.includes(q));
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

export type StudentInput = Partial<Student> & Pick<Student, 'nis' | 'name' | 'gender'>;

export function validateStudent(input: StudentInput): void {
  if (!input.name?.trim()) throw new AppError('invalid', 'Nama siswa wajib diisi.');
  if (!/^[0-9A-Za-z.-]{3,20}$/.test(input.nis?.trim() ?? '')) throw new AppError('invalid', 'NIS wajib diisi (3–20 karakter, angka/huruf).');
  if (input.nisn && !/^\d{10}$/.test(input.nisn.trim())) throw new AppError('invalid', 'NISN harus 10 digit angka.');
  if (!['L', 'P'].includes(input.gender)) throw new AppError('invalid', 'Jenis kelamin harus L atau P.');
  if (input.birthDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.birthDate)) throw new AppError('invalid', 'Tanggal lahir tidak valid (YYYY-MM-DD).');
  if (input.parentPhone && !/^[0-9+\- ]{8,20}$/.test(input.parentPhone)) throw new AppError('invalid', 'Nomor kontak wali tidak valid.');
}

export async function saveStudent(ctx: Ctx, input: StudentInput): Promise<Student> {
  requirePermission(ctx, 'student.write');
  const schoolId = activeSchool(ctx);
  validateStudent(input);
  const before = input.id ? await db.students.get(input.id) : undefined;
  if (before) assertSchoolAccess(ctx, before.schoolId);
  const nis = input.nis.trim();
  const dup = await db.students.where('[schoolId+nis]').equals([schoolId, nis]).first();
  if (dup && dup.id !== before?.id) throw new AppError('duplicate', `NIS ${nis} sudah dipakai ${dup.name}.`);
  const classId = input.classId === undefined ? (before?.classId ?? null) : input.classId;
  if (classId) {
    const c = await db.classes.get(classId);
    if (!c || c.schoolId !== schoolId) throw new AppError('invalid', 'Kelas tidak valid.');
  }
  const entity: Student = {
    ...blank,
    birthDate: '',
    parentName: '',
    parentPhone: '',
    address: '',
    photo: '',
    status: 'active',
    ...before,
    ...input,
    id: before?.id ?? uuid(),
    schoolId,
    nis,
    name: input.name.trim(),
    nisn: (input.nisn ?? before?.nisn ?? '').trim(),
    classId
  } as Student;
  return db.transaction('rw', [db.students, db.classHistory, db.classes, ...TX_BASE], async () => {
    const saved = await commit(ctx, 'students', entity, before ?? null, before ? 'student.update' : 'student.create');
    if ((before?.classId ?? null) !== classId && classId) await recordClassChange(ctx, saved, before?.classId ?? null, classId, before ? 'Pindah kelas' : 'Penempatan awal');
    return saved;
  });
}

async function recordClassChange(ctx: Ctx, student: Student, fromClassId: string | null, toClassId: string, note: string): Promise<void> {
  const today = todayKey();
  if (fromClassId) {
    const open = (await db.classHistory.where('studentId').equals(student.id).toArray()).filter((h) => h.classId === fromClassId && !h.toDate);
    for (const h of open) await commit(ctx, 'classHistory', { ...h, toDate: today }, h, 'class_history.close');
  }
  const cls = await db.classes.get(toClassId);
  const entry: ClassHistory = {
    ...blank,
    id: uuid(),
    schoolId: student.schoolId,
    studentId: student.id,
    classId: toClassId,
    academicYearId: cls?.academicYearId ?? '',
    fromDate: today,
    toDate: null,
    note
  };
  await commit(ctx, 'classHistory', entry, null, 'class_history.create');
}

export async function moveStudents(ctx: Ctx, studentIds: string[], toClassId: string): Promise<number> {
  requirePermission(ctx, 'student.write');
  const schoolId = activeSchool(ctx);
  const cls = await db.classes.get(toClassId);
  if (!cls || cls.schoolId !== schoolId) throw new AppError('invalid', 'Kelas tujuan tidak valid.');
  let n = 0;
  await db.transaction('rw', [db.students, db.classHistory, db.classes, ...TX_BASE], async () => {
    for (const id of studentIds) {
      const s = await db.students.get(id);
      if (!s || s.schoolId !== schoolId || s.classId === toClassId) continue;
      const saved = await commit(ctx, 'students', { ...s, classId: toClassId }, s, 'student.move');
      await recordClassChange(ctx, saved, s.classId, toClassId, 'Pindah kelas');
      n++;
    }
  });
  return n;
}

export async function setStudentStatus(ctx: Ctx, id: string, status: Student['status']): Promise<Student> {
  requirePermission(ctx, 'student.write');
  const s = await db.students.get(id);
  if (!s) throw new AppError('not_found', 'Siswa tidak ditemukan.');
  assertSchoolAccess(ctx, s.schoolId);
  return db.transaction('rw', [db.students, ...TX_BASE], () => commit(ctx, 'students', { ...s, status }, s, `student.${status === 'archived' ? 'archive' : 'status'}`));
}

export async function deleteStudent(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, 'student.write');
  const s = await db.students.get(id);
  if (!s) throw new AppError('not_found', 'Siswa tidak ditemukan.');
  assertSchoolAccess(ctx, s.schoolId);
  const hasRecords = await db.records.where('studentId').equals(id).count();
  if (hasRecords) throw new AppError('in_use', 'Siswa memiliki riwayat absensi. Gunakan Arsipkan agar riwayat tetap tersimpan.');
  await db.transaction('rw', [db.students, db.classHistory, ...TX_BASE], async () => {
    const hist = await db.classHistory.where('studentId').equals(id).toArray();
    for (const h of hist) await commitDelete(ctx, 'classHistory', h, 'class_history.delete');
    await commitDelete(ctx, 'students', s, 'student.delete');
  });
}

export async function getClassHistory(ctx: Ctx, studentId: string): Promise<ClassHistory[]> {
  requirePermission(ctx, 'student.read');
  const s = await db.students.get(studentId);
  if (!s) return [];
  assertSchoolAccess(ctx, s.schoolId);
  return (await db.classHistory.where('studentId').equals(studentId).toArray()).sort((a, b) => b.fromDate.localeCompare(a.fromDate));
}

export async function listUsers(ctx: Ctx): Promise<User[]> {
  requirePermission(ctx, 'user.manage');
  const all = await db.users.toArray();
  const list = ctx.user.role === 'super_admin' ? all.filter((u) => u.schoolId === ctx.schoolId || u.schoolId === null) : all.filter((u) => u.schoolId === ctx.user.schoolId);
  return list.sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
}

export interface UserInput {
  id?: string;
  username: string;
  name: string;
  role: Role;
  password?: string;
  teacherId?: string | null;
  studentId?: string | null;
  childIds?: string[];
  active?: boolean;
}

async function validateLinks(schoolId: string, input: UserInput): Promise<void> {
  if ((input.role === 'guru' || input.role === 'wali_kelas') && !input.teacherId) throw new AppError('invalid', 'Akun guru harus terhubung ke data guru.');
  if (input.teacherId) {
    const t = await db.teachers.get(input.teacherId);
    if (!t || t.schoolId !== schoolId) throw new AppError('invalid', 'Data guru tidak valid.');
  }
  if (input.role === 'siswa' && !input.studentId) throw new AppError('invalid', 'Akun siswa harus terhubung ke data siswa.');
  if (input.studentId) {
    const s = await db.students.get(input.studentId);
    if (!s || s.schoolId !== schoolId) throw new AppError('invalid', 'Data siswa tidak valid.');
  }
  if (input.role === 'orang_tua' && !(input.childIds && input.childIds.length)) throw new AppError('invalid', 'Akun orang tua harus terhubung ke minimal satu siswa.');
  for (const cid of input.childIds ?? []) {
    const s = await db.students.get(cid);
    if (!s || s.schoolId !== schoolId) throw new AppError('invalid', 'Data anak tidak valid.');
  }
}

export async function saveUser(ctx: Ctx, input: UserInput): Promise<User> {
  requirePermission(ctx, 'user.manage');
  if (input.role === 'super_admin' && ctx.user.role !== 'super_admin') throw new AppError('forbidden', 'Hanya Super Administrator yang dapat membuat akun Super Administrator.');
  const schoolId = input.role === 'super_admin' ? null : activeSchool(ctx);
  if (schoolId) await validateLinks(schoolId, input);
  const before = input.id ? await db.users.get(input.id) : undefined;
  if (before) {
    if (before.role === 'super_admin' && ctx.user.role !== 'super_admin') throw new AppError('forbidden', 'Tidak diizinkan.');
    if (before.schoolId) assertSchoolAccess(ctx, before.schoolId);
  }
  const username = normalizeUsername(input.username);
  const dup = await db.users.where('username').equals(username).first();
  if (dup && dup.id !== before?.id) throw new AppError('duplicate', 'Username sudah dipakai.');
  let entity: User;
  if (!before) {
    if (!input.password) throw new AppError('invalid', 'Kata sandi awal wajib diisi.');
    entity = await buildUser({ schoolId, username, name: input.name, role: input.role, password: input.password, teacherId: input.teacherId, studentId: input.studentId, childIds: input.childIds });
  } else {
    if (before.id === ctx.user.id && input.active === false) throw new AppError('invalid', 'Tidak dapat menonaktifkan akun sendiri.');
    entity = {
      ...before,
      username,
      name: input.name.trim(),
      role: input.role,
      schoolId,
      teacherId: input.teacherId ?? null,
      studentId: input.studentId ?? null,
      childIds: input.childIds ?? [],
      active: input.active ?? before.active
    };
    if (input.password) {
      validatePassword(input.password);
      const h = await hashPassword(input.password);
      entity = { ...entity, passwordHash: h.hash, salt: h.salt, iterations: h.iterations, failedAttempts: 0, lockedUntil: null };
    }
  }
  return db.transaction('rw', [db.users, ...TX_BASE], () => commit(ctx, 'users', entity, before ?? null, before ? 'user.update' : 'user.create'));
}

export async function deleteUser(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, 'user.manage');
  const u = await db.users.get(id);
  if (!u) return;
  if (u.id === ctx.user.id) throw new AppError('invalid', 'Tidak dapat menghapus akun sendiri.');
  if (u.role === 'super_admin' && ctx.user.role !== 'super_admin') throw new AppError('forbidden', 'Tidak diizinkan.');
  if (u.schoolId) assertSchoolAccess(ctx, u.schoolId);
  await db.transaction('rw', [db.users, ...TX_BASE], () => commitDelete(ctx, 'users', u, 'user.delete'));
}

export async function parentUsersOf(studentId: string): Promise<User[]> {
  const all = await db.users.where('role').equals('orang_tua').toArray();
  const students = await db.users.where('studentId').equals(studentId).toArray();
  return [...all.filter((u) => u.active && u.childIds.includes(studentId)), ...students.filter((u) => u.active)];
}

export async function getActiveYearId(schoolId: string): Promise<string> {
  const y = await getActiveYear(schoolId);
  if (!y) throw new AppError('invalid', 'Tahun ajaran aktif belum dibuat.');
  return y.id;
}

