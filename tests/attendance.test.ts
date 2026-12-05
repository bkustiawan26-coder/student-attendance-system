import { describe, expect, it } from 'vitest';
import { db } from '../src/core/db';
import { saveHoliday } from '../src/services/academic';
import {
  computeArrival,
  correctRecord,
  createSession,
  decideCorrection,
  getSessionDetail,
  issueQrToken,
  lockSession,
  markAllPresent,
  markAttendance,
  requestCorrection,
  scanQr,
  studentQrPayload,
  verifySession
} from '../src/services/attendance';
import { listMyNotifications } from '../src/services/notifications';
import { rotateQrKey } from '../src/services/people';
import { at, world } from './helpers';

describe('Manual attendance', () => {
  it('creates a session with schedule defaults and blocks holidays, non-effective days and duplicates', async () => {
    const w = await world();
    const s = await createSession(w.guru, { classId: w.classA, type: 'pagi' });
    expect(s.startTime).toBe('07:00');
    expect(s.teacherId).toBe(w.teacherA);
    await expect(createSession(w.guru, { classId: w.classA, type: 'pagi' })).rejects.toThrow(/sudah dibuat/);
    await saveHoliday(w.admin, { date: '2026-12-08', name: 'Libur' });
    await expect(createSession(w.guru, { classId: w.classA, type: 'pagi', date: '2026-12-08' })).rejects.toThrow(/libur/);
    await expect(createSession(w.guru, { classId: w.classA, type: 'pagi', date: '2026-12-12' })).rejects.toThrow(/bukan hari efektif/);
    const keg = await createSession(w.guru, { classId: w.classA, type: 'kegiatan', date: '2026-12-12', title: 'Pramuka' });
    expect(keg.title).toBe('Pramuka');
  });

  it('marks students, marks all present, and stores one record per student per session', async () => {
    const w = await world();
    const s = await createSession(w.guru, { classId: w.classA, type: 'pagi' });
    await markAttendance(w.guru, s.id, w.studentsA[0], 'S', { note: 'Demam' });
    await markAttendance(w.guru, s.id, w.studentsA[0], 'S');
    expect(await markAllPresent(w.guru, s.id)).toBe(3);
    await markAttendance(w.guru, s.id, w.studentsA[1], 'I');
    const recs = await db.records.where('sessionId').equals(s.id).toArray();
    expect(recs).toHaveLength(4);
    expect(recs.find((r) => r.studentId === w.studentsA[1])!.status).toBe('I');
    await expect(
      db.records.add({ ...recs[0], id: 'dupe-id' })
    ).rejects.toThrow();
    await expect(markAttendance(w.guru, s.id, w.studentsB[0], 'H')).rejects.toThrow(/bukan anggota/);
    const detail = await getSessionDetail(w.guru, s.id);
    expect(detail.records.size).toBe(4);
  });

  it('detects late arrivals from the session schedule', async () => {
    const w = await world();
    const s = await createSession(w.guru, { classId: w.classA, type: 'pagi' });
    expect(computeArrival(s, new Date('2026-12-07T07:10:00')).status).toBe('H');
    const late = computeArrival(s, new Date('2026-12-07T07:25:00'));
    expect(late).toEqual({ status: 'T', minutesLate: 25 });
    at('2026-12-07T07:31:00');
    const r = await markAttendance(w.guru, s.id, w.studentsA[2], 'H', { autoLate: true });
    expect(r.status).toBe('T');
    expect(r.minutesLate).toBe(31);
    const pulang = await createSession(w.guru, { classId: w.classA, type: 'pulang' });
    expect(computeArrival(pulang, new Date('2026-12-07T23:00:00')).status).toBe('H');
  });

  it('locks a session (requiring completion or auto-alpa) and only the homeroom teacher verifies', async () => {
    const w = await world();
    const s = await createSession(w.guru, { classId: w.classA, type: 'pagi' });
    await markAttendance(w.guru, s.id, w.studentsA[0], 'H');
    await expect(lockSession(w.guru, s.id)).rejects.toThrow(/belum diabsen/);
    const res = await lockSession(w.guru, s.id, { markMissingAs: 'A' });
    expect(res.autoMarked).toBe(3);
    await expect(markAttendance(w.guru, s.id, w.studentsA[0], 'S')).rejects.toThrow(/dikunci/);
    await expect(verifySession(w.guru, s.id)).rejects.toThrow(/hak akses|wali kelas/);
    expect((await verifySession(w.wali, s.id)).status).toBe('verified');
  });
});

describe('Corrections with audit trail', () => {
  it('requires a reason, records the correction and audit log, and notifies the parent', async () => {
    const w = await world();
    const s = await createSession(w.guru, { classId: w.classA, type: 'pagi' });
    await markAllPresent(w.guru, s.id);
    await lockSession(w.guru, s.id);
    await expect(correctRecord(w.guru, s.id, w.studentsA[0], 'I', '')).rejects.toThrow(/Alasan/);
    const r = await correctRecord(w.guru, s.id, w.studentsA[0], 'I', 'Surat izin menyusul');
    expect(r.status).toBe('I');
    const corr = await db.corrections.where('studentId').equals(w.studentsA[0]).toArray();
    expect(corr[0]).toMatchObject({ fromStatus: 'H', toStatus: 'I', state: 'applied' });
    const logs = await db.auditLogs.where('entityId').equals(r.id).toArray();
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(['attendance.create', 'attendance.correct']));
    const notes = await listMyNotifications(w.ortu);
    expect(notes.some((n) => n.type === 'attendance.changed' && n.body.includes('Hadir → Izin'))).toBe(true);
  });

  it('lets a parent request a correction that the homeroom teacher approves', async () => {
    const w = await world();
    const s = await createSession(w.guru, { classId: w.classA, type: 'pagi' });
    await markAllPresent(w.guru, s.id);
    await markAttendance(w.guru, s.id, w.studentsA[0], 'A');
    await expect(requestCorrection(w.ortu, s.id, w.studentsA[1], 'S', 'Anak saya sakit')).rejects.toThrow(/terhubung/);
    const c = await requestCorrection(w.ortu, s.id, w.studentsA[0], 'S', 'Anak saya sakit demam');
    expect(c.state).toBe('pending');
    expect((await listMyNotifications(w.wali)).some((n) => n.type === 'correction.request')).toBe(true);
    await expect(decideCorrection(w.otherGuru, c.id, true)).rejects.toThrow();
    const done = await decideCorrection(w.wali, c.id, true);
    expect(done.state).toBe('approved');
    expect((await db.records.where('[sessionId+studentId]').equals([s.id, w.studentsA[0]]).first())!.status).toBe('S');
  });
});

describe('QR attendance', () => {
  it('records via QR with a valid session token, rejects repeats, forgeries and expired tokens', async () => {
    const w = await world();
    const s = await createSession(w.guru, { classId: w.classA, type: 'pagi' });
    const school = (await db.schools.get(w.schoolId))!;
    const student = (await db.students.get(w.studentsA[0]))!;
    const payload = await studentQrPayload(student, school);
    await expect(scanQr(w.guru, s.id, 'no-token', payload)).rejects.toThrow(/Token sesi tidak valid/);
    at('2026-12-07T07:20:00');
    const withToken = await issueQrToken(w.guru, s.id);
    const first = await scanQr(w.guru, s.id, withToken.qrToken!, payload);
    expect(first.result).toBe('recorded');
    expect(first.record.method).toBe('qr');
    expect(first.record.status).toBe('T');
    expect(first.record.deviceId).toBe(w.guru.deviceId);
    const again = await scanQr(w.guru, s.id, withToken.qrToken!, payload);
    expect(again.result).toBe('duplicate');
    expect(await db.records.where('sessionId').equals(s.id).count()).toBe(1);
    const forged = payload.slice(0, -4) + 'abcd';
    await expect(scanQr(w.guru, s.id, withToken.qrToken!, forged)).rejects.toThrow(/Tanda tangan/);
    await expect(scanQr(w.guru, s.id, withToken.qrToken!, 'hello')).rejects.toThrow(/bukan kartu/);
    const other = await studentQrPayload((await db.students.get(w.studentsB[0]))!, school);
    await expect(scanQr(w.guru, s.id, withToken.qrToken!, other)).rejects.toThrow(/bukan anggota/);
    at('2026-12-07T07:36:00');
    const p2 = await studentQrPayload((await db.students.get(w.studentsA[1]))!, school);
    await expect(scanQr(w.guru, s.id, withToken.qrToken!, p2)).rejects.toThrow(/kedaluwarsa/);
  });

  it('invalidates old cards after the school rotates its QR key', async () => {
    const w = await world();
    const s = await issueQrToken(w.guru, (await createSession(w.guru, { classId: w.classA, type: 'pagi' })).id);
    const oldPayload = await studentQrPayload((await db.students.get(w.studentsA[0]))!, (await db.schools.get(w.schoolId))!);
    await rotateQrKey(w.admin);
    await expect(scanQr(w.guru, s.id, s.qrToken!, oldPayload)).rejects.toThrow(/kartu lama/);
  });
});
