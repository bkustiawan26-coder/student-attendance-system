import { describe, expect, it } from 'vitest';
import { db } from '../src/core/db';
import { deleteClass, listAcademicYears, saveAcademicYear, saveClass, saveHoliday, saveSchedule, saveSubject } from '../src/services/academic';
import { createSession, markAttendance } from '../src/services/attendance';
import { deleteStudent, getClassHistory, listStudents, moveStudents, saveStudent, setStudentStatus } from '../src/services/people';
import { exportStudentsCsv, importStudents, parseStudentFile, studentCardsPdf } from '../src/services/studentio';
import { world } from './helpers';

describe('Student CRUD', () => {
  it('creates, validates, updates, archives and deletes students', async () => {
    const w = await world();
    const s = await saveStudent(w.admin, { nis: '9001', nisn: '0123456789', name: 'Budi', gender: 'L', classId: w.classA, parentPhone: '081234567890' });
    expect(s.version).toBe(1);
    await expect(saveStudent(w.admin, { nis: '9001', name: 'Duplikat', gender: 'P' })).rejects.toThrow(/sudah dipakai/);
    await expect(saveStudent(w.admin, { nis: '9002', nisn: '123', name: 'X', gender: 'L' })).rejects.toThrow(/NISN/);
    await expect(saveStudent(w.admin, { nis: '9003', name: '', gender: 'L' })).rejects.toThrow(/Nama/);
    const upd = await saveStudent(w.admin, { ...s, name: 'Budi Santoso' });
    expect(upd.name).toBe('Budi Santoso');
    expect(upd.version).toBe(2);
    await setStudentStatus(w.admin, s.id, 'archived');
    expect((await listStudents(w.admin)).some((x) => x.id === s.id)).toBe(false);
    expect((await listStudents(w.admin, { status: 'archived' })).map((x) => x.id)).toContain(s.id);
    await deleteStudent(w.admin, s.id);
    expect(await db.students.get(s.id)).toBeUndefined();
  });

  it('blocks deleting a student with attendance history and keeps class history on transfer', async () => {
    const w = await world();
    const ses = await createSession(w.admin, { classId: w.classA, type: 'pagi' });
    await markAttendance(w.admin, ses.id, w.studentsA[1], 'H');
    await expect(deleteStudent(w.admin, w.studentsA[1])).rejects.toThrow(/Arsipkan/);
    expect(await moveStudents(w.admin, [w.studentsA[1]], w.classB)).toBe(1);
    const hist = await getClassHistory(w.admin, w.studentsA[1]);
    expect(hist).toHaveLength(2);
    expect(hist.find((h) => h.classId === w.classA)!.toDate).not.toBeNull();
    expect(hist.find((h) => h.classId === w.classB)!.toDate).toBeNull();
  });

  it('imports students from CSV with create, update and row errors, and exports CSV', async () => {
    const w = await world();
    const csv = 'nis,nisn,nama,jenis_kelamin,tanggal_lahir,kelas,nama_orang_tua,kontak_wali,alamat\n' +
      'A000,,Siswa A0 Update,P,,7A,Ibu,081200000000,Jl\n' +
      'N100,0011223344,Baru Satu,L,2013-01-01,7B,Pak,081200000001,Jl\n' +
      'N101,,Kelas Salah,L,,9Z,,,\n' +
      'N102,,,L,,7A,,,\n';
    const rows = await parseStudentFile('data.csv', new TextEncoder().encode(csv));
    const res = await importStudents(w.admin, rows, { updateExisting: true });
    expect(res.created).toBe(1);
    expect(res.updated).toBe(1);
    expect(res.errors.map((e) => e.row)).toEqual([4, 5]);
    expect((await db.students.get(w.studentsA[0]))!.name).toBe('Siswa A0 Update');
    const out = await exportStudentsCsv(w.admin);
    expect(out).toContain('Baru Satu');
    expect(out.split('\n')[0]).toContain('nis,nisn,nama');
    const skip = await importStudents(w.admin, rows.slice(0, 1), { updateExisting: false });
    expect(skip.skipped).toBe(1);
  });

  it('generates printable QR ID cards as PDF', async () => {
    const w = await world();
    const pdf = await studentCardsPdf(w.admin, w.studentsA);
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(5000);
  });
});

describe('Class & academic management', () => {
  it('keeps one active academic year and prevents duplicate classes', async () => {
    const w = await world();
    await saveAcademicYear(w.admin, { name: '2027/2028', semester: 'Ganjil', startDate: '2027-07-01', endDate: '2027-12-31', active: true });
    const years = await listAcademicYears(w.admin);
    expect(years.filter((y) => y.active)).toHaveLength(1);
    expect(years.find((y) => y.active)!.name).toBe('2027/2028');
    await expect(saveAcademicYear(w.admin, { name: '2027', semester: 'Ganjil', startDate: '2027-07-01', endDate: '2027-12-31' })).rejects.toThrow(/Format/);
    const old = years.find((y) => !y.active)!;
    await expect(saveClass(w.admin, { grade: 7, name: '7a', academicYearId: old.id })).rejects.toThrow(/sudah ada/);
  });

  it('rejects overlapping schedules, duplicate holidays and deleting classes in use', async () => {
    const w = await world();
    const sub = await saveSubject(w.admin, { code: 'mtk', name: 'Matematika' });
    expect(sub.code).toBe('MTK');
    await saveSchedule(w.admin, { classId: w.classA, subjectId: sub.id, teacherId: w.teacherA, dayOfWeek: 1, startTime: '07:30', endTime: '09:00' });
    await expect(saveSchedule(w.admin, { classId: w.classA, subjectId: sub.id, teacherId: w.teacherA, dayOfWeek: 1, startTime: '08:30', endTime: '10:00' })).rejects.toThrow(/bentrok/);
    await saveHoliday(w.admin, { date: '2026-12-25', name: 'Natal' });
    await expect(saveHoliday(w.admin, { date: '2026-12-25', name: 'Lagi' })).rejects.toThrow(/sudah tercatat/);
    await expect(deleteClass(w.admin, w.classA)).rejects.toThrow(/masih memiliki/);
    const empty = await saveClass(w.admin, { grade: 9, name: '9Z' });
    await deleteClass(w.admin, empty.id);
    expect(await db.classes.get(empty.id)).toBeUndefined();
  });
});
