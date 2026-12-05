import { db } from '../core/db';
import type { AcademicYear, ClassRoom, Ctx, Holiday, Schedule, Subject } from '../core/types';
import { AppError, now, timeToMinutes, uuid } from '../core/util';
import { commit, commitDelete, TX_BASE } from './base';
import { activeSchool, assertSchoolAccess, requirePermission } from './rbac';

const blank = { createdAt: '', updatedAt: '', version: 0, deviceId: '' };

export async function createDefaultAcademicYear(ctx: Ctx, schoolId: string): Promise<AcademicYear> {
  const d = now();
  const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
  const ganjil = d.getMonth() >= 6;
  const year: AcademicYear = {
    id: uuid(),
    ...blank,
    schoolId,
    name: `${y}/${y + 1}`,
    semester: ganjil ? 'Ganjil' : 'Genap',
    startDate: ganjil ? `${y}-07-01` : `${y + 1}-01-01`,
    endDate: ganjil ? `${y}-12-31` : `${y + 1}-06-30`,
    active: true
  };
  return commit(ctx, 'academicYears', year, null, 'academic_year.create');
}

export async function listAcademicYears(ctx: Ctx): Promise<AcademicYear[]> {
  const schoolId = activeSchool(ctx);
  return (await db.academicYears.where('schoolId').equals(schoolId).toArray()).sort((a, b) => b.startDate.localeCompare(a.startDate));
}

export async function getActiveYear(schoolId: string): Promise<AcademicYear | undefined> {
  const list = await db.academicYears.where('schoolId').equals(schoolId).toArray();
  return list.find((y) => y.active) ?? list.sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
}

export async function saveAcademicYear(ctx: Ctx, input: Partial<AcademicYear> & Pick<AcademicYear, 'name' | 'semester' | 'startDate' | 'endDate'>): Promise<AcademicYear> {
  requirePermission(ctx, 'master.write');
  const schoolId = activeSchool(ctx);
  if (!/^\d{4}\/\d{4}$/.test(input.name)) throw new AppError('invalid', 'Format tahun ajaran: 2026/2027.');
  if (input.startDate > input.endDate) throw new AppError('invalid', 'Tanggal mulai harus sebelum tanggal selesai.');
  const before = input.id ? await db.academicYears.get(input.id) : undefined;
  if (before) assertSchoolAccess(ctx, before.schoolId);
  const entity: AcademicYear = { ...blank, ...before, ...input, id: before?.id ?? uuid(), schoolId, active: input.active ?? before?.active ?? false } as AcademicYear;
  return db.transaction('rw', [db.academicYears, ...TX_BASE], async () => {
    if (entity.active) {
      const others = await db.academicYears.where('schoolId').equals(schoolId).toArray();
      for (const o of others) if (o.id !== entity.id && o.active) await commit(ctx, 'academicYears', { ...o, active: false }, o, 'academic_year.deactivate');
    }
    return commit(ctx, 'academicYears', entity, before ?? null, before ? 'academic_year.update' : 'academic_year.create');
  });
}

export async function listClasses(ctx: Ctx, opts: { academicYearId?: string; all?: boolean } = {}): Promise<ClassRoom[]> {
  const schoolId = activeSchool(ctx);
  let list = await db.classes.where('schoolId').equals(schoolId).toArray();
  if (!opts.all) {
    const yearId = opts.academicYearId ?? (await getActiveYear(schoolId))?.id;
    if (yearId) list = list.filter((c) => c.academicYearId === yearId);
  }
  return list.sort((a, b) => a.grade - b.grade || a.name.localeCompare(b.name));
}

export async function saveClass(ctx: Ctx, input: Partial<ClassRoom> & Pick<ClassRoom, 'name' | 'grade'>): Promise<ClassRoom> {
  requirePermission(ctx, 'master.write');
  const schoolId = activeSchool(ctx);
  if (!input.name.trim()) throw new AppError('invalid', 'Nama kelas wajib diisi.');
  if (!Number.isInteger(input.grade) || input.grade < 1 || input.grade > 13) throw new AppError('invalid', 'Tingkat kelas harus 1–13.');
  const before = input.id ? await db.classes.get(input.id) : undefined;
  if (before) assertSchoolAccess(ctx, before.schoolId);
  const yearId = input.academicYearId ?? before?.academicYearId ?? (await getActiveYear(schoolId))?.id;
  if (!yearId) throw new AppError('invalid', 'Buat tahun ajaran terlebih dahulu.');
  const dup = (await db.classes.where('schoolId').equals(schoolId).toArray()).find(
    (c) => c.academicYearId === yearId && c.name.toLowerCase() === input.name.trim().toLowerCase() && c.id !== before?.id
  );
  if (dup) throw new AppError('duplicate', `Kelas ${input.name} sudah ada di tahun ajaran ini.`);
  if (input.homeroomTeacherId) {
    const t = await db.teachers.get(input.homeroomTeacherId);
    if (!t || t.schoolId !== schoolId) throw new AppError('invalid', 'Wali kelas tidak valid.');
  }
  const entity: ClassRoom = {
    ...blank,
    ...before,
    id: before?.id ?? uuid(),
    schoolId,
    academicYearId: yearId,
    grade: input.grade,
    name: input.name.trim(),
    homeroomTeacherId: input.homeroomTeacherId ?? null
  } as ClassRoom;
  return db.transaction('rw', [db.classes, ...TX_BASE], () => commit(ctx, 'classes', entity, before ?? null, before ? 'class.update' : 'class.create'));
}

export async function deleteClass(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, 'master.write');
  const cls = await db.classes.get(id);
  if (!cls) throw new AppError('not_found', 'Kelas tidak ditemukan.');
  assertSchoolAccess(ctx, cls.schoolId);
  const students = await db.students.where('classId').equals(id).count();
  const sessions = await db.sessions.where('classId').equals(id).count();
  if (students || sessions) throw new AppError('in_use', 'Kelas masih memiliki siswa atau riwayat absensi. Pindahkan siswa terlebih dahulu.');
  await db.transaction('rw', [db.classes, ...TX_BASE], () => commitDelete(ctx, 'classes', cls, 'class.delete'));
}

export async function listSubjects(ctx: Ctx): Promise<Subject[]> {
  const schoolId = activeSchool(ctx);
  return (await db.subjects.where('schoolId').equals(schoolId).toArray()).sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveSubject(ctx: Ctx, input: Partial<Subject> & Pick<Subject, 'name' | 'code'>): Promise<Subject> {
  requirePermission(ctx, 'master.write');
  const schoolId = activeSchool(ctx);
  if (!input.name.trim()) throw new AppError('invalid', 'Nama mata pelajaran wajib diisi.');
  const before = input.id ? await db.subjects.get(input.id) : undefined;
  if (before) assertSchoolAccess(ctx, before.schoolId);
  const entity: Subject = { ...blank, ...before, id: before?.id ?? uuid(), schoolId, name: input.name.trim(), code: input.code.trim().toUpperCase() } as Subject;
  return db.transaction('rw', [db.subjects, ...TX_BASE], () => commit(ctx, 'subjects', entity, before ?? null, before ? 'subject.update' : 'subject.create'));
}

export async function deleteSubject(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, 'master.write');
  const s = await db.subjects.get(id);
  if (!s) return;
  assertSchoolAccess(ctx, s.schoolId);
  const used = (await db.schedules.where('schoolId').equals(s.schoolId).toArray()).some((x) => x.subjectId === id);
  if (used) throw new AppError('in_use', 'Mata pelajaran dipakai di jadwal.');
  await db.transaction('rw', [db.subjects, ...TX_BASE], () => commitDelete(ctx, 'subjects', s, 'subject.delete'));
}

export async function listSchedules(ctx: Ctx, classId?: string): Promise<Schedule[]> {
  const schoolId = activeSchool(ctx);
  let list = await db.schedules.where('schoolId').equals(schoolId).toArray();
  if (classId) list = list.filter((s) => s.classId === classId);
  return list.sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));
}

export async function saveSchedule(ctx: Ctx, input: Partial<Schedule> & Pick<Schedule, 'classId' | 'subjectId' | 'teacherId' | 'dayOfWeek' | 'startTime' | 'endTime'>): Promise<Schedule> {
  requirePermission(ctx, 'master.write');
  const schoolId = activeSchool(ctx);
  if (input.dayOfWeek < 1 || input.dayOfWeek > 7) throw new AppError('invalid', 'Hari tidak valid.');
  if (timeToMinutes(input.startTime) >= timeToMinutes(input.endTime)) throw new AppError('invalid', 'Jam selesai harus setelah jam mulai.');
  const [cls, sub, t] = await Promise.all([db.classes.get(input.classId), db.subjects.get(input.subjectId), db.teachers.get(input.teacherId)]);
  if (!cls || cls.schoolId !== schoolId || !sub || sub.schoolId !== schoolId || !t || t.schoolId !== schoolId) {
    throw new AppError('invalid', 'Kelas, mata pelajaran, atau guru tidak valid.');
  }
  const before = input.id ? await db.schedules.get(input.id) : undefined;
  const overlap = (await db.schedules.where('classId').equals(input.classId).toArray()).find(
    (s) =>
      s.id !== before?.id &&
      s.dayOfWeek === input.dayOfWeek &&
      timeToMinutes(s.startTime) < timeToMinutes(input.endTime) &&
      timeToMinutes(input.startTime) < timeToMinutes(s.endTime)
  );
  if (overlap) throw new AppError('overlap', 'Jadwal bentrok dengan jadwal lain di kelas ini.');
  const entity: Schedule = { ...blank, ...before, ...input, id: before?.id ?? uuid(), schoolId } as Schedule;
  return db.transaction('rw', [db.schedules, ...TX_BASE], () => commit(ctx, 'schedules', entity, before ?? null, before ? 'schedule.update' : 'schedule.create'));
}

export async function deleteSchedule(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, 'master.write');
  const s = await db.schedules.get(id);
  if (!s) return;
  assertSchoolAccess(ctx, s.schoolId);
  await db.transaction('rw', [db.schedules, ...TX_BASE], () => commitDelete(ctx, 'schedules', s, 'schedule.delete'));
}

export async function listHolidays(ctx: Ctx): Promise<Holiday[]> {
  const schoolId = activeSchool(ctx);
  return (await db.holidays.where('schoolId').equals(schoolId).toArray()).sort((a, b) => a.date.localeCompare(b.date));
}

export async function saveHoliday(ctx: Ctx, input: { id?: string; date: string; name: string }): Promise<Holiday> {
  requirePermission(ctx, 'master.write');
  const schoolId = activeSchool(ctx);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new AppError('invalid', 'Tanggal tidak valid.');
  if (!input.name.trim()) throw new AppError('invalid', 'Keterangan libur wajib diisi.');
  const before = input.id ? await db.holidays.get(input.id) : undefined;
  const dup = await db.holidays.where('[schoolId+date]').equals([schoolId, input.date]).first();
  if (dup && dup.id !== before?.id) throw new AppError('duplicate', 'Tanggal ini sudah tercatat sebagai libur.');
  const entity: Holiday = { ...blank, ...before, id: before?.id ?? uuid(), schoolId, date: input.date, name: input.name.trim() } as Holiday;
  return db.transaction('rw', [db.holidays, ...TX_BASE], () => commit(ctx, 'holidays', entity, before ?? null, before ? 'holiday.update' : 'holiday.create'));
}

export async function deleteHoliday(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, 'master.write');
  const h = await db.holidays.get(id);
  if (!h) return;
  assertSchoolAccess(ctx, h.schoolId);
  await db.transaction('rw', [db.holidays, ...TX_BASE], () => commitDelete(ctx, 'holidays', h, 'holiday.delete'));
}

export async function isHoliday(schoolId: string, date: string): Promise<Holiday | undefined> {
  return db.holidays.where('[schoolId+date]').equals([schoolId, date]).first();
}
