import { describe, expect, it } from 'vitest';
import { listClasses, saveClass } from '../src/services/academic';
import { createSession, listSessions, markAttendance } from '../src/services/attendance';
import { listStudents, saveStudent, saveUser } from '../src/services/people';
import { buildReport } from '../src/services/reports';
import { exportBackup } from '../src/services/backup';
import { PW, secondSchool, world } from './helpers';

describe('Authorization (RBAC)', () => {
  it('guru and wali cannot manage master data or users', async () => {
    const w = await world();
    await expect(saveStudent(w.guru, { nis: 'Z001', name: 'X', gender: 'L' })).rejects.toThrow(/hak akses/);
    await expect(saveClass(w.wali, { grade: 7, name: '7Z' })).rejects.toThrow(/hak akses/);
    await expect(saveUser(w.guru, { username: 'zz9', name: 'Z', role: 'admin', password: PW })).rejects.toThrow(/hak akses/);
    await expect(exportBackup(w.guru)).rejects.toThrow(/hak akses/);
  });

  it('admin cannot create a super administrator', async () => {
    const w = await world();
    await expect(saveUser(w.admin, { username: 'root2', name: 'Root', role: 'super_admin', password: PW })).rejects.toThrow(/Super Administrator/);
  });

  it('guru only sees students of assigned classes and cannot open sessions for other classes', async () => {
    const w = await world();
    const visible = await listStudents(w.guru);
    expect(visible.map((s) => s.id).sort()).toEqual([...w.studentsA].sort());
    await expect(createSession(w.guru, { classId: w.classB, type: 'pagi' })).rejects.toThrow(/tidak ditugaskan/);
    const s = await createSession(w.otherGuru, { classId: w.classB, type: 'pagi' });
    await expect(markAttendance(w.guru, s.id, w.studentsB[0], 'H')).rejects.toThrow();
    expect((await listSessions(w.guru)).some((x) => x.id === s.id)).toBe(false);
  });

  it('siswa sees only self and orang tua only their child', async () => {
    const w = await world();
    expect((await listStudents(w.siswa)).map((s) => s.id)).toEqual([w.studentsA[0]]);
    expect((await listStudents(w.ortu)).map((s) => s.id)).toEqual([w.studentsA[0]]);
    await expect(createSession(w.siswa, { classId: w.classA, type: 'pagi' })).rejects.toThrow(/hak akses/);
    await expect(buildReport(w.ortu, { type: 'per_student', refDate: '2026-12-07', studentId: w.studentsA[1] })).rejects.toThrow(/tidak dapat diakses/);
    await expect(buildReport(w.ortu, { type: 'monthly', refDate: '2026-12-07' })).rejects.toThrow(/per siswa/);
  });

  it('isolates data between schools', async () => {
    const w = await world();
    const { ctxB, studentB } = await secondSchool(w.superCtx);
    const listA = await listStudents(w.admin);
    expect(listA.some((s) => s.id === studentB)).toBe(false);
    const listB = await listStudents(ctxB);
    expect(listB.map((s) => s.id)).toEqual([studentB]);
    expect((await listClasses(ctxB)).map((c) => c.name)).toEqual(['10A']);
    const sessionA = await createSession(w.admin, { classId: w.classA, type: 'pagi' });
    await expect(markAttendance(ctxB, sessionA.id, w.studentsA[0], 'H')).rejects.toThrow(/sekolah lain/);
    await expect(saveStudent(ctxB, { id: w.studentsA[0], nis: 'A000', name: 'Hijack', gender: 'L' })).rejects.toThrow(/sekolah lain/);
  });
});
