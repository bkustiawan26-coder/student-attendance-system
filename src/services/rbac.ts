import { db } from '../core/db';
import type { AttendanceSession, Ctx, Role, Student } from '../core/types';
import { AppError } from '../core/util';

export type Permission =
  | 'school.manage'
  | 'user.manage'
  | 'settings.manage'
  | 'master.write'
  | 'student.write'
  | 'student.read'
  | 'session.create'
  | 'attendance.mark'
  | 'attendance.correct'
  | 'attendance.verify'
  | 'correction.request'
  | 'correction.decide'
  | 'report.view'
  | 'backup.manage'
  | 'audit.view'
  | 'dashboard.view'
  | 'notification.view';

const MATRIX: Record<Role, Permission[]> = {
  super_admin: [
    'school.manage', 'user.manage', 'settings.manage', 'master.write', 'student.write', 'student.read', 'session.create',
    'attendance.mark', 'attendance.correct', 'attendance.verify', 'correction.decide', 'report.view', 'backup.manage',
    'audit.view', 'dashboard.view', 'notification.view'
  ],
  admin: [
    'user.manage', 'settings.manage', 'master.write', 'student.write', 'student.read', 'session.create', 'attendance.mark',
    'attendance.correct', 'attendance.verify', 'correction.decide', 'report.view', 'backup.manage', 'audit.view',
    'dashboard.view', 'notification.view'
  ],
  wali_kelas: [
    'student.read', 'session.create', 'attendance.mark', 'attendance.correct', 'attendance.verify', 'correction.decide',
    'report.view', 'dashboard.view', 'notification.view'
  ],
  guru: ['student.read', 'session.create', 'attendance.mark', 'attendance.correct', 'report.view', 'dashboard.view', 'notification.view'],
  siswa: ['student.read', 'correction.request', 'report.view', 'notification.view'],
  orang_tua: ['student.read', 'correction.request', 'report.view', 'notification.view']
};

export function can(role: Role, perm: Permission): boolean {
  return MATRIX[role].includes(perm);
}

export function requirePermission(ctx: Ctx, perm: Permission): void {
  if (!ctx.user.active) throw new AppError('forbidden', 'Akun tidak aktif.');
  if (!can(ctx.user.role, perm)) throw new AppError('forbidden', 'Anda tidak memiliki hak akses untuk tindakan ini.');
}

export function isSchoolAdmin(ctx: Ctx): boolean {
  return ctx.user.role === 'super_admin' || ctx.user.role === 'admin';
}

export function assertSchoolAccess(ctx: Ctx, schoolId: string | null | undefined): void {
  if (!schoolId) throw new AppError('forbidden', 'Sekolah tidak ditentukan.');
  if (ctx.user.role === 'super_admin') return;
  if (ctx.user.schoolId !== schoolId) throw new AppError('forbidden', 'Data sekolah lain tidak dapat diakses.');
}

export function activeSchool(ctx: Ctx): string {
  const id = ctx.user.role === 'super_admin' ? ctx.schoolId : ctx.user.schoolId;
  if (!id) throw new AppError('no_school', 'Pilih sekolah terlebih dahulu.');
  return id;
}

export async function accessibleClassIds(ctx: Ctx): Promise<Set<string> | 'all'> {
  if (isSchoolAdmin(ctx)) return 'all';
  const set = new Set<string>();
  const schoolId = activeSchool(ctx);
  if (ctx.user.teacherId) {
    const tid = ctx.user.teacherId;
    const homeroom = await db.classes.where('homeroomTeacherId').equals(tid).toArray();
    homeroom.filter((c) => c.schoolId === schoolId).forEach((c) => set.add(c.id));
    const teacher = await db.teachers.get(tid);
    teacher?.classIds?.forEach((id) => set.add(id));
    const sch = await db.schedules.where('teacherId').equals(tid).toArray();
    sch.filter((s) => s.schoolId === schoolId).forEach((s) => set.add(s.classId));
  }
  if (ctx.user.role === 'siswa' || ctx.user.role === 'orang_tua') {
    for (const sid of await accessibleStudentIds(ctx)) {
      const st = await db.students.get(sid);
      if (st?.classId) set.add(st.classId);
    }
  }
  return set;
}

export async function homeroomClassIds(ctx: Ctx): Promise<Set<string> | 'all'> {
  if (isSchoolAdmin(ctx)) return 'all';
  const set = new Set<string>();
  if (ctx.user.teacherId) {
    const list = await db.classes.where('homeroomTeacherId').equals(ctx.user.teacherId).toArray();
    list.forEach((c) => set.add(c.id));
  }
  return set;
}

export async function accessibleStudentIds(ctx: Ctx): Promise<string[]> {
  if (ctx.user.role === 'siswa') return ctx.user.studentId ? [ctx.user.studentId] : [];
  if (ctx.user.role === 'orang_tua') return [...(ctx.user.childIds || [])];
  return [];
}

export async function canViewStudent(ctx: Ctx, student: Student): Promise<boolean> {
  if (ctx.user.role !== 'super_admin' && ctx.user.schoolId !== student.schoolId) return false;
  if (isSchoolAdmin(ctx)) return true;
  if (ctx.user.role === 'siswa' || ctx.user.role === 'orang_tua') {
    return (await accessibleStudentIds(ctx)).includes(student.id);
  }
  const classes = await accessibleClassIds(ctx);
  return classes === 'all' || (!!student.classId && classes.has(student.classId));
}

export async function assertClassAccess(ctx: Ctx, classId: string): Promise<void> {
  const cls = await db.classes.get(classId);
  if (!cls) throw new AppError('not_found', 'Kelas tidak ditemukan.');
  assertSchoolAccess(ctx, cls.schoolId);
  const ids = await accessibleClassIds(ctx);
  if (ids !== 'all' && !ids.has(classId)) throw new AppError('forbidden', 'Kelas ini tidak ditugaskan kepada Anda.');
}

export async function assertSessionManage(ctx: Ctx, session: AttendanceSession): Promise<void> {
  assertSchoolAccess(ctx, session.schoolId);
  if (isSchoolAdmin(ctx)) return;
  if (ctx.user.role === 'siswa' || ctx.user.role === 'orang_tua') throw new AppError('forbidden', 'Tidak diizinkan.');
  await assertClassAccess(ctx, session.classId);
}

export async function assertHomeroom(ctx: Ctx, classId: string): Promise<void> {
  const ids = await homeroomClassIds(ctx);
  if (ids !== 'all' && !ids.has(classId)) throw new AppError('forbidden', 'Hanya wali kelas atau admin yang dapat melakukan ini.');
}
