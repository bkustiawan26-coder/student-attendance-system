import { describe, expect, it } from 'vitest';
import { db } from '../src/core/db';
import { dashboard } from '../src/services/analytics';
import { createSession, lockSession, markAllPresent, markAttendance } from '../src/services/attendance';
import { exportBackup, readBackup, restoreBackup, undoLastRestore } from '../src/services/backup';
import { reportToCsv, reportToPdf, reportToXlsx } from '../src/services/exporters';
import { buildReport } from '../src/services/reports';
import { createDemoData, DEMO_PASSWORD } from '../src/services/seed';
import { login } from '../src/services/auth';
import { at, bootstrap, secondSchool, world } from './helpers';

async function threeDays(w: Awaited<ReturnType<typeof world>>) {
  const days = ['2026-12-01', '2026-12-02', '2026-12-03'];
  for (const d of days) {
    at(`${d}T06:00:00`);
    const s = await createSession(w.guru, { classId: w.classA, type: 'pagi' });
    await markAllPresent(w.guru, s.id);
    if (d === '2026-12-02') {
      await markAttendance(w.guru, s.id, w.studentsA[1], 'A');
      at(`${d}T07:25:00`);
      await markAttendance(w.guru, s.id, w.studentsA[2], 'T');
    }
    await lockSession(w.guru, s.id);
  }
  at('2026-12-07T06:30:00');
}

describe('Report generation', () => {
  it('builds monthly, daily, late, absence and per-student reports with correct numbers', async () => {
    const w = await world();
    await threeDays(w);
    const monthly = await buildReport(w.admin, { type: 'monthly', refDate: '2026-12-07', classId: w.classA });
    expect(monthly.period).toMatchObject({ from: '2026-12-01', to: '2026-12-31', label: 'Desember 2026' });
    expect(monthly.school.name).toBe('SMP Nusantara 1');
    const row1 = monthly.rows.find((r) => r[2] === 'Siswa A1')!;
    expect(row1.slice(4, 10)).toEqual([2, 0, 0, 0, 1, 0]);
    expect(row1[10]).toBe('66,7%');
    expect(monthly.summary.find((s) => s.label === 'Hari efektif tercatat')!.value).toBe('3');
    const daily = await buildReport(w.admin, { type: 'daily', refDate: '2026-12-02', classId: w.classA });
    expect(daily.rows.find((r) => r[2] === 'Siswa A1')![4]).toBe('Alpa');
    const late = await buildReport(w.admin, { type: 'late', refDate: '2026-12-07' });
    expect(late.rows).toHaveLength(1);
    expect(late.rows[0][6]).toBe(25);
    const absence = await buildReport(w.admin, { type: 'absence', refDate: '2026-12-07' });
    expect(absence.rows.map((r) => r[5])).toEqual(['Alpa']);
    const perStudent = await buildReport(w.ortu, { type: 'per_student', refDate: '2026-12-07', studentId: w.studentsA[0] });
    expect(perStudent.rows).toHaveLength(3);
    const perTeacher = await buildReport(w.admin, { type: 'per_teacher', refDate: '2026-12-07' });
    expect(perTeacher.rows[0][1]).toBe('Agus Pratama');
    expect(perTeacher.rows[0][3]).toBe(3);
    const weekly = await buildReport(w.admin, { type: 'weekly', refDate: '2026-12-03' });
    expect(weekly.period.from).toBe('2026-11-30');
  });

  it('exports reports to CSV, Excel and PDF', async () => {
    const w = await world();
    await threeDays(w);
    const r = await buildReport(w.admin, { type: 'monthly', refDate: '2026-12-07' });
    const csv = reportToCsv(r);
    expect(csv).toContain('Siswa A1');
    expect(csv).toContain('LAPORAN BULANAN');
    const xlsx = await reportToXlsx(r);
    expect(String.fromCharCode(xlsx[0], xlsx[1])).toBe('PK');
    const pdf = reportToPdf(r);
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');
  });

  it('feeds the dashboard and flags problem students from real data', async () => {
    const { superCtx } = await bootstrap();
    at('2026-12-07T06:00:00');
    await createDemoData(superCtx, { days: 15 });
    await expect(createDemoData(superCtx)).rejects.toThrow(/sekolah yang masih kosong/);
    const d = await dashboard(superCtx, { date: '2026-12-04' });
    expect(d.totalStudents).toBe(40);
    expect(d.today.total).toBe(40);
    expect(d.ranking.length).toBe(4);
    expect(d.daily.length).toBeGreaterThan(5);
    expect(d.problems.some((p) => p.reasons.some((x) => x.includes('Senin')))).toBe(true);
    const waliView = await dashboard(await login('wali', DEMO_PASSWORD), { date: '2026-12-04' });
    expect(waliView.totalStudents).toBe(10);
  });
});

describe('Backup & restore', () => {
  it('round-trips data, detects tampering and wrong passwords, and can undo a restore', async () => {
    const w = await world();
    const plain = await exportBackup(w.admin);
    const before = await db.students.count();
    await db.students.clear();
    const res = await restoreBackup(w.admin, plain);
    expect(res.counts.students).toBe(before);
    expect(await db.students.count()).toBe(before);
    const tampered = plain.replace('Siswa A1', 'Siswa HACK');
    await expect(readBackup(tampered)).rejects.toThrow(/Checksum/);
    const enc = await exportBackup(w.admin, { password: 'kunci123' });
    expect(enc).not.toContain('Siswa A1');
    await expect(readBackup(enc)).rejects.toThrow(/terenkripsi/);
    await expect(readBackup(enc, 'salah')).rejects.toThrow(/salah/);
    expect((await readBackup(enc, 'kunci123')).tables.students.length).toBe(before);
    await db.students.clear();
    await restoreBackup(w.admin, enc, 'kunci123');
    await db.students.clear();
    expect(await undoLastRestore(w.admin)).toBe(true);
    expect(await db.students.count()).toBe(0);
  });

  it('prevents a school admin from restoring another school backup', async () => {
    const w = await world();
    const { ctxB } = await secondSchool(w.superCtx);
    const backupB = await exportBackup(ctxB);
    await expect(restoreBackup(w.admin, backupB)).rejects.toThrow(/bukan milik sekolah/);
    const backupA = await exportBackup(w.admin);
    const countB = await db.students.where('schoolId').equals(ctxB.schoolId!).count();
    await restoreBackup(w.admin, backupA);
    expect(await db.students.where('schoolId').equals(ctxB.schoolId!).count()).toBe(countB);
  });
});
