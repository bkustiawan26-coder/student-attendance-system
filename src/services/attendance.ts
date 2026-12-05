import { db } from '../core/db';
import { hmacHex } from '../core/crypto';
import type {
  AttendanceCorrection,
  AttendanceRecord,
  AttendanceSession,
  AttendanceStatus,
  ClassRoom,
  Ctx,
  RecordMethod,
  School,
  SessionType,
  Student
} from '../core/types';
import { STATUS_KEYS, STATUS_LABEL } from '../core/types';
import { AppError, dayOfWeek, minutesOfDay, now, nowIso, randomHex, timeToMinutes, toDateKey, todayKey, uuid } from '../core/util';
import { audit, commit, TX_BASE } from './base';
import { getActiveYear, isHoliday } from './academic';
import { notifyAttendance, notifyUsers } from './notifications';
import {
  accessibleClassIds,
  accessibleStudentIds,
  activeSchool,
  assertClassAccess,
  assertHomeroom,
  assertSchoolAccess,
  assertSessionManage,
  canViewStudent,
  isSchoolAdmin,
  requirePermission
} from './rbac';
import { getSettings } from './settings';

const blank = { createdAt: '', updatedAt: '', version: 0, deviceId: '' };

export interface SessionFilter {
  date?: string;
  from?: string;
  to?: string;
  classId?: string;
  status?: AttendanceSession['status'];
}

export async function listSessions(ctx: Ctx, f: SessionFilter = {}): Promise<AttendanceSession[]> {
  const schoolId = activeSchool(ctx);
  let list = await db.sessions.where('schoolId').equals(schoolId).toArray();
  if (!isSchoolAdmin(ctx)) {
    const classes = await accessibleClassIds(ctx);
    if (classes !== 'all') list = list.filter((s) => classes.has(s.classId));
  }
  if (f.date) list = list.filter((s) => s.date === f.date);
  if (f.from) list = list.filter((s) => s.date >= f.from!);
  if (f.to) list = list.filter((s) => s.date <= f.to!);
  if (f.classId) list = list.filter((s) => s.classId === f.classId);
  if (f.status) list = list.filter((s) => s.status === f.status);
  return list.sort((a, b) => b.date.localeCompare(a.date) || a.startTime.localeCompare(b.startTime));
}

export interface CreateSessionInput {
  classId: string;
  type: SessionType;
  subjectId?: string | null;
  date?: string;
  startTime?: string;
  endTime?: string;
  title?: string;
  lateToleranceMin?: number;
  allowNonEffectiveDay?: boolean;
}

export async function createSession(ctx: Ctx, input: CreateSessionInput): Promise<AttendanceSession> {
  requirePermission(ctx, 'session.create');
  const schoolId = activeSchool(ctx);
  await assertClassAccess(ctx, input.classId);
  const cls = (await db.classes.get(input.classId))!;
  const settings = await getSettings(schoolId);
  const date = input.date ?? todayKey();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError('invalid', 'Tanggal tidak valid.');
  if (!input.allowNonEffectiveDay && input.type !== 'kegiatan') {
    const hol = await isHoliday(schoolId, date);
    if (hol) throw new AppError('holiday', `Tanggal ini hari libur (${hol.name}). Gunakan jenis "Kegiatan khusus" bila tetap ada kegiatan.`);
    if (!settings.effectiveDays.includes(dayOfWeek(date))) throw new AppError('non_effective', 'Tanggal ini bukan hari efektif sekolah.');
  }
  if (input.type === 'mapel' && !input.subjectId) throw new AppError('invalid', 'Pilih mata pelajaran untuk sesi per mapel.');
  let startTime = input.startTime;
  let endTime = input.endTime;
  if (input.type === 'mapel' && input.subjectId && (!startTime || !endTime)) {
    const sch = (await db.schedules.where('classId').equals(input.classId).toArray()).find((s) => s.subjectId === input.subjectId && s.dayOfWeek === dayOfWeek(date));
    if (sch) {
      startTime = startTime ?? sch.startTime;
      endTime = endTime ?? sch.endTime;
    }
  }
  if (input.type === 'pagi') startTime = startTime ?? settings.schoolStartTime;
  if (input.type === 'pulang') startTime = startTime ?? settings.schoolEndTime;
  startTime = startTime ?? '07:00';
  endTime = endTime ?? addMinutes(startTime, input.type === 'mapel' ? 90 : 60);
  if (timeToMinutes(endTime) <= timeToMinutes(startTime)) throw new AppError('invalid', 'Jam berakhir harus setelah jam mulai.');
  const existing = (await db.sessions.where('[classId+date]').equals([input.classId, date]).toArray()).find(
    (s) => s.type === input.type && (input.type !== 'mapel' || s.subjectId === input.subjectId) && (input.type !== 'kegiatan' || s.title === (input.title ?? ''))
  );
  if (existing) throw new AppError('duplicate_session', 'Sesi yang sama untuk kelas ini sudah dibuat hari ini.');
  const year = await getActiveYear(schoolId);
  const subject = input.subjectId ? await db.subjects.get(input.subjectId) : undefined;
  const titles: Record<SessionType, string> = { pagi: 'Kedatangan pagi', mapel: subject?.name ?? 'Mata pelajaran', pulang: 'Pulang sekolah', kegiatan: input.title || 'Kegiatan khusus' };
  const session: AttendanceSession = {
    ...blank,
    id: uuid(),
    schoolId,
    academicYearId: year?.id ?? cls.academicYearId,
    classId: input.classId,
    subjectId: input.subjectId ?? null,
    teacherId: ctx.user.teacherId,
    type: input.type,
    title: input.title?.trim() || titles[input.type],
    date,
    startTime,
    endTime,
    lateToleranceMin: input.lateToleranceMin ?? settings.lateToleranceMin,
    status: 'open',
    qrToken: null,
    qrTokenExpiresAt: null,
    createdBy: ctx.user.id,
    verifiedBy: null,
    verifiedAt: null
  };
  return db.transaction('rw', [db.sessions, ...TX_BASE], () => commit(ctx, 'sessions', session, null, 'session.create'));
}

function addMinutes(t: string, m: number): string {
  const total = Math.min(timeToMinutes(t) + m, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export async function getSession(ctx: Ctx, id: string): Promise<AttendanceSession> {
  const s = await db.sessions.get(id);
  if (!s) throw new AppError('not_found', 'Sesi tidak ditemukan.');
  assertSchoolAccess(ctx, s.schoolId);
  if (!isSchoolAdmin(ctx)) {
    const classes = await accessibleClassIds(ctx);
    if (classes !== 'all' && !classes.has(s.classId)) throw new AppError('forbidden', 'Sesi ini tidak dapat diakses.');
  }
  return s;
}

export interface SessionDetail {
  session: AttendanceSession;
  classRoom: ClassRoom;
  students: Student[];
  records: Map<string, AttendanceRecord>;
}

export async function getSessionDetail(ctx: Ctx, id: string): Promise<SessionDetail> {
  const session = await getSession(ctx, id);
  const classRoom = (await db.classes.get(session.classId))!;
  const recs = await db.records.where('sessionId').equals(id).toArray();
  const records = new Map(recs.map((r) => [r.studentId, r]));
  const inClass = (await db.students.where('classId').equals(session.classId).toArray()).filter((s) => s.status === 'active');
  const recordedOthers = await Promise.all(recs.filter((r) => !inClass.some((s) => s.id === r.studentId)).map((r) => db.students.get(r.studentId)));
  const students = [...inClass, ...(recordedOthers.filter(Boolean) as Student[])].sort((a, b) => a.name.localeCompare(b.name));
  return { session, classRoom, students, records };
}

export function computeArrival(session: AttendanceSession, at: Date): { status: AttendanceStatus; minutesLate: number } {
  if (session.type === 'pulang') return { status: 'H', minutesLate: 0 };
  if (toDateKey(at) !== session.date) return { status: toDateKey(at) > session.date ? 'T' : 'H', minutesLate: 0 };
  const diff = minutesOfDay(at) - timeToMinutes(session.startTime);
  if (diff > session.lateToleranceMin) return { status: 'T', minutesLate: diff };
  return { status: 'H', minutesLate: 0 };
}

async function assertStudentInSession(session: AttendanceSession, studentId: string): Promise<Student> {
  const st = await db.students.get(studentId);
  if (!st || st.schoolId !== session.schoolId) throw new AppError('not_found', 'Siswa tidak ditemukan.');
  if (st.status !== 'active') throw new AppError('inactive_student', `${st.name} berstatus tidak aktif.`);
  if (st.classId !== session.classId) {
    const existing = await db.records.where('[sessionId+studentId]').equals([session.id, studentId]).first();
    if (!existing) throw new AppError('wrong_class', `${st.name} bukan anggota kelas sesi ini.`);
  }
  return st;
}

export interface MarkOptions {
  method?: RecordMethod;
  note?: string;
  at?: Date;
  autoLate?: boolean;
}

export async function markAttendance(ctx: Ctx, sessionId: string, studentId: string, status: AttendanceStatus, opts: MarkOptions = {}): Promise<AttendanceRecord> {
  requirePermission(ctx, 'attendance.mark');
  if (!STATUS_KEYS.includes(status)) throw new AppError('invalid', 'Status kehadiran tidak valid.');
  const session = await getSession(ctx, sessionId);
  await assertSessionManage(ctx, session);
  if (session.status !== 'open') throw new AppError('session_locked', 'Sesi sudah dikunci. Gunakan koreksi absensi dengan alasan.');
  await assertStudentInSession(session, studentId);
  const at = opts.at ?? now();
  let finalStatus = status;
  let minutesLate = 0;
  if (status === 'H' && opts.autoLate) {
    const r = computeArrival(session, at);
    finalStatus = r.status;
    minutesLate = r.minutesLate;
  }
  if (status === 'T' && !opts.autoLate) minutesLate = Math.max(0, computeArrival(session, at).minutesLate);
  const result = await db.transaction('rw', [db.records, ...TX_BASE], async () => {
    const existing = await db.records.where('[sessionId+studentId]').equals([sessionId, studentId]).first();
    if (existing) {
      if (existing.status === finalStatus && (opts.note === undefined || opts.note === existing.note)) return { record: existing, previous: existing.status, changed: false };
      const updated: AttendanceRecord = { ...existing, status: finalStatus, minutesLate: finalStatus === 'T' ? minutesLate || existing.minutesLate : 0, note: opts.note ?? existing.note, recordedBy: ctx.user.id };
      return { record: await commit(ctx, 'records', updated, existing, 'attendance.update'), previous: existing.status, changed: existing.status !== finalStatus };
    }
    const rec: AttendanceRecord = {
      ...blank,
      id: uuid(),
      schoolId: session.schoolId,
      sessionId,
      studentId,
      status: finalStatus,
      method: opts.method ?? 'manual',
      recordedAt: at.toISOString(),
      recordedBy: ctx.user.id,
      minutesLate,
      note: opts.note ?? ''
    };
    return { record: await commit(ctx, 'records', rec, null, 'attendance.create'), previous: null as AttendanceStatus | null, changed: true };
  });
  if (result.changed) await notifyAttendance(ctx, result.record, result.previous);
  return result.record;
}

export async function markAllPresent(ctx: Ctx, sessionId: string): Promise<number> {
  const detail = await getSessionDetail(ctx, sessionId);
  let n = 0;
  for (const st of detail.students) {
    if (detail.records.has(st.id) || st.classId !== detail.session.classId) continue;
    await markAttendance(ctx, sessionId, st.id, 'H');
    n++;
  }
  return n;
}

export async function studentQrPayload(student: Student, school: School): Promise<string> {
  const sig = await hmacHex(school.qrKey, `${school.id}:${student.id}`);
  return `SAS1:${school.id}:${student.id}:${sig}`;
}

export async function issueQrToken(ctx: Ctx, sessionId: string): Promise<AttendanceSession> {
  const session = await getSession(ctx, sessionId);
  requirePermission(ctx, 'attendance.mark');
  await assertSessionManage(ctx, session);
  if (session.status !== 'open') throw new AppError('session_locked', 'Sesi sudah dikunci.');
  const settings = await getSettings(session.schoolId);
  const expires = new Date(now().getTime() + settings.qrTokenMinutes * 60000).toISOString();
  return db.transaction('rw', [db.sessions, ...TX_BASE], () => commit(ctx, 'sessions', { ...session, qrToken: randomHex(16), qrTokenExpiresAt: expires }, session, 'session.qr_token'));
}

export type ScanResult =
  | { result: 'recorded'; record: AttendanceRecord; student: Student }
  | { result: 'duplicate'; record: AttendanceRecord; student: Student };

export async function scanQr(ctx: Ctx, sessionId: string, token: string, payload: string): Promise<ScanResult> {
  const session = await getSession(ctx, sessionId);
  requirePermission(ctx, 'attendance.mark');
  await assertSessionManage(ctx, session);
  if (session.status !== 'open') throw new AppError('session_locked', 'Sesi sudah dikunci.');
  if (!session.qrToken || session.qrToken !== token) throw new AppError('invalid_token', 'Token sesi tidak valid. Mulai ulang pemindaian.');
  if (!session.qrTokenExpiresAt || new Date(session.qrTokenExpiresAt) <= now()) throw new AppError('token_expired', 'Token sesi kedaluwarsa. Perpanjang token untuk melanjutkan.');
  const parts = payload.trim().split(':');
  if (parts.length !== 4 || parts[0] !== 'SAS1') throw new AppError('invalid_qr', 'QR bukan kartu siswa yang valid.');
  const [, schoolId, studentId, sig] = parts;
  if (schoolId !== session.schoolId) throw new AppError('invalid_qr', 'Kartu dari sekolah lain.');
  const school = await db.schools.get(schoolId);
  if (!school) throw new AppError('invalid_qr', 'Sekolah tidak dikenal.');
  const expected = await hmacHex(school.qrKey, `${schoolId}:${studentId}`);
  if (expected !== sig) {
    await audit(ctx, 'attendance.qr_rejected', 'records', studentId, null, { reason: 'bad_signature', sessionId }, session.schoolId);
    throw new AppError('invalid_qr', 'Tanda tangan QR tidak cocok (kartu lama atau palsu).');
  }
  const student = await assertStudentInSession(session, studentId);
  const existing = await db.records.where('[sessionId+studentId]').equals([sessionId, studentId]).first();
  if (existing) {
    await audit(ctx, 'attendance.qr_duplicate', 'records', existing.id, null, { sessionId }, session.schoolId);
    return { result: 'duplicate', record: existing, student };
  }
  const record = await markAttendance(ctx, sessionId, studentId, 'H', { method: 'qr', autoLate: true });
  return { result: 'recorded', record, student };
}

export async function lockSession(ctx: Ctx, sessionId: string, opts: { markMissingAs?: AttendanceStatus | null } = {}): Promise<{ session: AttendanceSession; autoMarked: number }> {
  const detail = await getSessionDetail(ctx, sessionId);
  requirePermission(ctx, 'attendance.mark');
  await assertSessionManage(ctx, detail.session);
  if (detail.session.status !== 'open') throw new AppError('session_locked', 'Sesi sudah dikunci.');
  const missing = detail.students.filter((s) => !detail.records.has(s.id) && s.classId === detail.session.classId);
  if (missing.length && !opts.markMissingAs) throw new AppError('incomplete', `${missing.length} siswa belum diabsen.`);
  let autoMarked = 0;
  if (opts.markMissingAs) {
    for (const s of missing) {
      await markAttendance(ctx, sessionId, s.id, opts.markMissingAs, { method: 'auto', note: 'Ditandai otomatis saat sesi dikunci' });
      autoMarked++;
    }
  }
  const fresh = (await db.sessions.get(sessionId))!;
  const session = await db.transaction('rw', [db.sessions, ...TX_BASE], () =>
    commit(ctx, 'sessions', { ...fresh, status: 'locked', qrToken: null, qrTokenExpiresAt: null }, fresh, 'session.lock')
  );
  return { session, autoMarked };
}

export async function verifySession(ctx: Ctx, sessionId: string): Promise<AttendanceSession> {
  requirePermission(ctx, 'attendance.verify');
  const s = await getSession(ctx, sessionId);
  await assertHomeroom(ctx, s.classId);
  if (s.status === 'open') throw new AppError('invalid', 'Kunci sesi terlebih dahulu sebelum verifikasi.');
  if (s.status === 'verified') return s;
  return db.transaction('rw', [db.sessions, ...TX_BASE], () =>
    commit(ctx, 'sessions', { ...s, status: 'verified', verifiedBy: ctx.user.id, verifiedAt: nowIso() }, s, 'session.verify')
  );
}

async function applyCorrection(ctx: Ctx, session: AttendanceSession, studentId: string, toStatus: AttendanceStatus, reason: string, correction: AttendanceCorrection | null): Promise<AttendanceRecord> {
  const result = await db.transaction('rw', [db.records, db.corrections, ...TX_BASE], async () => {
    const existing = await db.records.where('[sessionId+studentId]').equals([session.id, studentId]).first();
    let record: AttendanceRecord;
    if (existing) {
      record = await commit(ctx, 'records', { ...existing, status: toStatus, minutesLate: toStatus === 'T' ? existing.minutesLate : 0, note: reason, recordedBy: ctx.user.id }, existing, 'attendance.correct');
    } else {
      record = await commit(
        ctx,
        'records',
        { ...blank, id: uuid(), schoolId: session.schoolId, sessionId: session.id, studentId, status: toStatus, method: 'manual', recordedAt: nowIso(), recordedBy: ctx.user.id, minutesLate: 0, note: reason },
        null,
        'attendance.correct'
      );
    }
    const base: AttendanceCorrection = correction ?? {
      ...blank,
      id: uuid(),
      schoolId: session.schoolId,
      recordId: record.id,
      sessionId: session.id,
      studentId,
      fromStatus: existing?.status ?? null,
      toStatus,
      reason,
      state: 'applied',
      requestedBy: ctx.user.id,
      decidedBy: ctx.user.id,
      decidedAt: nowIso()
    };
    await commit(ctx, 'corrections', { ...base, recordId: record.id, state: correction ? 'approved' : 'applied', decidedBy: ctx.user.id, decidedAt: nowIso() }, correction, correction ? 'correction.approve' : 'correction.apply');
    return { record, previous: existing?.status ?? null };
  });
  await notifyAttendance(ctx, result.record, result.previous);
  return result.record;
}

export async function correctRecord(ctx: Ctx, sessionId: string, studentId: string, toStatus: AttendanceStatus, reason: string): Promise<AttendanceRecord> {
  requirePermission(ctx, 'attendance.correct');
  if (!STATUS_KEYS.includes(toStatus)) throw new AppError('invalid', 'Status tidak valid.');
  if (!reason || reason.trim().length < 5) throw new AppError('reason_required', 'Alasan koreksi wajib diisi (minimal 5 karakter).');
  const session = await getSession(ctx, sessionId);
  await assertSessionManage(ctx, session);
  if (session.status === 'verified') await assertHomeroom(ctx, session.classId);
  await assertStudentInSession(session, studentId);
  const existing = await db.records.where('[sessionId+studentId]').equals([sessionId, studentId]).first();
  if (existing?.status === toStatus) throw new AppError('no_change', 'Status sudah sama.');
  return applyCorrection(ctx, session, studentId, toStatus, reason.trim(), null);
}

export async function requestCorrection(ctx: Ctx, sessionId: string, studentId: string, toStatus: AttendanceStatus, reason: string): Promise<AttendanceCorrection> {
  requirePermission(ctx, 'correction.request');
  if (!(await accessibleStudentIds(ctx)).includes(studentId)) throw new AppError('forbidden', 'Hanya untuk data siswa yang terhubung dengan akun Anda.');
  if (!reason || reason.trim().length < 5) throw new AppError('reason_required', 'Jelaskan alasan koreksi (minimal 5 karakter).');
  const session = await db.sessions.get(sessionId);
  if (!session) throw new AppError('not_found', 'Sesi tidak ditemukan.');
  assertSchoolAccess(ctx, session.schoolId);
  const existing = await db.records.where('[sessionId+studentId]').equals([sessionId, studentId]).first();
  if (existing?.status === toStatus) throw new AppError('no_change', 'Status sudah sama.');
  const pending = (await db.corrections.where('studentId').equals(studentId).toArray()).find((c) => c.sessionId === sessionId && c.state === 'pending');
  if (pending) throw new AppError('duplicate', 'Permohonan koreksi untuk sesi ini masih menunggu keputusan.');
  const c: AttendanceCorrection = {
    ...blank,
    id: uuid(),
    schoolId: session.schoolId,
    recordId: existing?.id ?? null,
    sessionId,
    studentId,
    fromStatus: existing?.status ?? null,
    toStatus,
    reason: reason.trim(),
    state: 'pending',
    requestedBy: ctx.user.id,
    decidedBy: null,
    decidedAt: null
  };
  const saved = await db.transaction('rw', [db.corrections, ...TX_BASE], () => commit(ctx, 'corrections', c, null, 'correction.request'));
  const cls = await db.classes.get(session.classId);
  if (cls?.homeroomTeacherId) {
    const walis = (await db.users.where('teacherId').equals(cls.homeroomTeacherId).toArray()).filter((u) => u.active);
    const st = await db.students.get(studentId);
    await notifyUsers(ctx, walis, {
      type: 'correction.request',
      title: 'Permohonan koreksi absensi',
      body: `${st?.name ?? 'Siswa'} meminta perubahan ke ${STATUS_LABEL[toStatus]} untuk ${session.title} ${session.date}: ${c.reason}`,
      studentId
    });
  }
  return saved;
}

export async function decideCorrection(ctx: Ctx, correctionId: string, approve: boolean, note = ''): Promise<AttendanceCorrection> {
  requirePermission(ctx, 'correction.decide');
  const c = await db.corrections.get(correctionId);
  if (!c) throw new AppError('not_found', 'Permohonan tidak ditemukan.');
  assertSchoolAccess(ctx, c.schoolId);
  if (c.state !== 'pending') throw new AppError('invalid', 'Permohonan sudah diputuskan.');
  const session = (await db.sessions.get(c.sessionId))!;
  await assertHomeroom(ctx, session.classId);
  if (approve) {
    await applyCorrection(ctx, session, c.studentId, c.toStatus, `Koreksi disetujui: ${c.reason}${note ? ` (${note})` : ''}`, c);
    return (await db.corrections.get(c.id))!;
  }
  const saved = await db.transaction('rw', [db.corrections, ...TX_BASE], () =>
    commit(ctx, 'corrections', { ...c, state: 'rejected', decidedBy: ctx.user.id, decidedAt: nowIso(), reason: note ? `${c.reason} — ditolak: ${note}` : c.reason }, c, 'correction.reject')
  );
  const requester = await db.users.get(c.requestedBy);
  if (requester) await notifyUsers(ctx, [requester], { type: 'correction.rejected', title: 'Permohonan koreksi ditolak', body: note || 'Permohonan koreksi absensi tidak disetujui.', studentId: c.studentId });
  return saved;
}

export async function listCorrections(ctx: Ctx, state?: AttendanceCorrection['state']): Promise<AttendanceCorrection[]> {
  const schoolId = activeSchool(ctx);
  let list = await db.corrections.where('schoolId').equals(schoolId).toArray();
  if (ctx.user.role === 'siswa' || ctx.user.role === 'orang_tua') {
    const ids = await accessibleStudentIds(ctx);
    list = list.filter((c) => ids.includes(c.studentId));
  } else if (!isSchoolAdmin(ctx)) {
    const classes = await accessibleClassIds(ctx);
    const sessions = new Map((await db.sessions.where('schoolId').equals(schoolId).toArray()).map((s) => [s.id, s]));
    list = list.filter((c) => {
      const s = sessions.get(c.sessionId);
      return s && (classes === 'all' || classes.has(s.classId));
    });
  }
  if (state) list = list.filter((c) => c.state === state);
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function studentHistory(ctx: Ctx, studentId: string, from?: string, to?: string): Promise<{ session: AttendanceSession; record: AttendanceRecord | null }[]> {
  const st = await db.students.get(studentId);
  if (!st) throw new AppError('not_found', 'Siswa tidak ditemukan.');
  if (!(await canViewStudent(ctx, st))) throw new AppError('forbidden', 'Data siswa ini tidak dapat diakses.');
  const records = await db.records.where('studentId').equals(studentId).toArray();
  const byId = new Map(records.map((r) => [r.sessionId, r]));
  const classIds = new Set((await db.classHistory.where('studentId').equals(studentId).toArray()).map((h) => h.classId));
  if (st.classId) classIds.add(st.classId);
  const sessions = (await db.sessions.where('schoolId').equals(st.schoolId).toArray()).filter(
    (s) => (classIds.has(s.classId) || byId.has(s.id)) && (!from || s.date >= from) && (!to || s.date <= to)
  );
  return sessions
    .filter((s) => byId.has(s.id) || s.status !== 'open')
    .map((s) => ({ session: s, record: byId.get(s.id) ?? null }))
    .sort((a, b) => b.session.date.localeCompare(a.session.date) || b.session.startTime.localeCompare(a.session.startTime));
}
