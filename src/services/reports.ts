import { db } from '../core/db';
import type { AttendanceStatus, Ctx } from '../core/types';
import { STATUS_KEYS, STATUS_LABEL } from '../core/types';
import { AppError, addDays, dayOfWeek, formatDateShort, formatPercent, hhmm, monthName, nowIso, parseDateKey, percent } from '../core/util';
import { getActiveYear } from './academic';
import { dailyStatuses, loadDataset, summarize } from './analytics';
import { studentHistory } from './attendance';
import { accessibleStudentIds, activeSchool, requirePermission } from './rbac';

export type ReportType =
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'semester'
  | 'yearly'
  | 'per_student'
  | 'per_class'
  | 'per_teacher'
  | 'late'
  | 'absence';

export const REPORT_LABEL: Record<ReportType, string> = {
  daily: 'Laporan harian',
  weekly: 'Laporan mingguan',
  monthly: 'Laporan bulanan',
  semester: 'Laporan semester',
  yearly: 'Laporan tahunan',
  per_student: 'Laporan per siswa',
  per_class: 'Laporan per kelas',
  per_teacher: 'Laporan per guru',
  late: 'Laporan keterlambatan',
  absence: 'Laporan ketidakhadiran'
};

export interface ReportRequest {
  type: ReportType;
  refDate: string;
  from?: string;
  to?: string;
  classId?: string;
  studentId?: string;
}

export interface Report {
  type: ReportType;
  title: string;
  school: { name: string; level: string; npsn: string; address: string; phone: string; headmaster: string };
  period: { from: string; to: string; label: string };
  scope: string;
  summary: { label: string; value: string }[];
  columns: string[];
  rows: (string | number)[][];
  legend: string;
  generatedAt: string;
  generatedBy: string;
  signer: { left: string; right: string; rightTitle: string };
}

export const LEGEND = 'H Hadir · T Terlambat · I Izin · S Sakit · A Alpa · D Dispensasi · Persentase = (H + T + D) ÷ total hari tercatat';

export async function periodFor(schoolId: string, req: ReportRequest): Promise<{ from: string; to: string; label: string }> {
  if (req.from && req.to) {
    if (req.from > req.to) throw new AppError('invalid', 'Periode awal harus sebelum periode akhir.');
    return { from: req.from, to: req.to, label: `${formatDateShort(req.from)} – ${formatDateShort(req.to)}` };
  }
  const d = req.refDate;
  const dt = parseDateKey(d);
  switch (req.type) {
    case 'daily':
      return { from: d, to: d, label: formatDateShort(d) };
    case 'weekly': {
      const from = addDays(d, 1 - dayOfWeek(d));
      const to = addDays(from, 6);
      return { from, to, label: `${formatDateShort(from)} – ${formatDateShort(to)}` };
    }
    case 'semester': {
      const y = await getActiveYear(schoolId);
      if (y) return { from: y.startDate, to: y.endDate, label: `Semester ${y.semester} ${y.name}` };
      break;
    }
    case 'yearly': {
      const start = dt.getMonth() >= 6 ? dt.getFullYear() : dt.getFullYear() - 1;
      return { from: `${start}-07-01`, to: `${start + 1}-06-30`, label: `Tahun ajaran ${start}/${start + 1}` };
    }
  }
  const from = `${d.slice(0, 7)}-01`;
  const last = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
  return { from, to: `${d.slice(0, 7)}-${String(last).padStart(2, '0')}`, label: `${monthName(dt.getMonth())} ${dt.getFullYear()}` };
}

export async function buildReport(ctx: Ctx, req: ReportRequest): Promise<Report> {
  requirePermission(ctx, 'report.view');
  const schoolId = activeSchool(ctx);
  const school = await db.schools.get(schoolId);
  if (!school) throw new AppError('not_found', 'Sekolah tidak ditemukan.');
  const isFamily = ctx.user.role === 'siswa' || ctx.user.role === 'orang_tua';
  if (isFamily && req.type !== 'per_student') throw new AppError('forbidden', 'Akun siswa/orang tua hanya dapat melihat laporan per siswa.');
  if (isFamily && req.studentId && !(await accessibleStudentIds(ctx)).includes(req.studentId)) throw new AppError('forbidden', 'Data siswa ini tidak dapat diakses.');
  if ((req.type === 'per_class') && !req.classId) throw new AppError('invalid', 'Pilih kelas untuk laporan per kelas.');
  if (req.type === 'per_student' && !req.studentId) throw new AppError('invalid', 'Pilih siswa untuk laporan per siswa.');
  const period = await periodFor(schoolId, req);
  const base = {
    type: req.type,
    title: REPORT_LABEL[req.type].replace('Laporan', 'LAPORAN').toUpperCase() + ' KEHADIRAN SISWA',
    school: { name: school.name, level: school.level, npsn: school.npsn, address: school.address, phone: school.phone, headmaster: school.headmaster },
    period,
    legend: LEGEND,
    generatedAt: nowIso(),
    generatedBy: ctx.user.name,
    signer: { left: school.headmaster || '', right: ctx.user.name, rightTitle: 'Pembuat laporan' }
  };
  const classMap = new Map((await db.classes.where('schoolId').equals(schoolId).toArray()).map((c) => [c.id, c]));
  const scopeClass = req.classId ? classMap.get(req.classId) : undefined;
  if (req.classId && !scopeClass) throw new AppError('not_found', 'Kelas tidak ditemukan.');
  if (scopeClass?.homeroomTeacherId) {
    const t = await db.teachers.get(scopeClass.homeroomTeacherId);
    if (t) base.signer = { ...base.signer, right: t.name, rightTitle: `Wali Kelas ${scopeClass.name}` };
  }
  const scope = scopeClass ? `Kelas ${scopeClass.name}` : 'Semua kelas';

  if (req.type === 'per_student') {
    const st = await db.students.get(req.studentId!);
    if (!st) throw new AppError('not_found', 'Siswa tidak ditemukan.');
    const hist = await studentHistory(ctx, st.id, period.from, period.to);
    const rows = hist.map((h, i) => [i + 1, formatDateShort(h.session.date), h.session.title, h.record ? STATUS_LABEL[h.record.status] : 'Belum tercatat', h.record ? hhmm(h.record.recordedAt) : '-', h.record?.note ?? ''] as (string | number)[]);
    const counts = summarize(hist.filter((h) => h.record).map((h) => h.record!.status));
    return {
      ...base,
      scope: `${st.name} · NIS ${st.nis} · ${classMap.get(st.classId ?? '')?.name ?? '-'}`,
      summary: summaryFrom(counts, 'Sesi tercatat'),
      columns: ['No', 'Tanggal', 'Sesi', 'Status', 'Waktu', 'Keterangan'],
      rows
    };
  }

  const ds = await loadDataset(ctx, period.from, period.to, req.classId);
  const sessionById = new Map(ds.sessions.map((s) => [s.id, s]));
  const studentById = new Map(ds.students.map((s) => [s.id, s]));
  const allStudents = new Map((await db.students.where('schoolId').equals(schoolId).toArray()).map((s) => [s.id, s]));

  if (req.type === 'per_teacher') {
    const teachers = await db.teachers.where('schoolId').equals(schoolId).toArray();
    const rows: (string | number)[][] = [];
    let i = 0;
    for (const t of teachers.sort((a, b) => a.name.localeCompare(b.name))) {
      const sess = ds.sessions.filter((s) => s.teacherId === t.id);
      if (!sess.length) continue;
      const ids = new Set(sess.map((s) => s.id));
      const c = summarize(ds.records.filter((r) => ids.has(r.sessionId)).map((r) => r.status));
      const locked = sess.filter((s) => s.status !== 'open').length;
      rows.push([++i, t.name, t.nip, sess.length, locked, c.total, ...STATUS_KEYS.map((k) => c[k]), formatPercent(c.rate)]);
    }
    const all = summarize(ds.records.map((r) => r.status));
    return {
      ...base,
      scope,
      summary: [{ label: 'Guru aktif mengabsen', value: String(rows.length) }, { label: 'Total sesi', value: String(ds.sessions.length) }, ...summaryFrom(all, 'Catatan')],
      columns: ['No', 'Guru', 'NIP', 'Sesi', 'Dikunci', 'Catatan', ...STATUS_KEYS, '%'],
      rows
    };
  }

  if (req.type === 'late' || req.type === 'absence') {
    const want: AttendanceStatus[] = req.type === 'late' ? ['T'] : ['I', 'S', 'A'];
    const recs = ds.records
      .filter((r) => want.includes(r.status))
      .sort((a, b) => (sessionById.get(a.sessionId)!.date + a.recordedAt).localeCompare(sessionById.get(b.sessionId)!.date + b.recordedAt));
    const rows = recs.map((r, i) => {
      const s = sessionById.get(r.sessionId)!;
      const st = studentById.get(r.studentId) ?? allStudents.get(r.studentId);
      const cls = classMap.get(s.classId)?.name ?? '-';
      return req.type === 'late'
        ? [i + 1, formatDateShort(s.date), st?.name ?? '-', cls, s.title, hhmm(r.recordedAt), r.minutesLate]
        : [i + 1, formatDateShort(s.date), st?.name ?? '-', cls, s.title, STATUS_LABEL[r.status], r.note];
    });
    const uniqueStudents = new Set(recs.map((r) => r.studentId)).size;
    const avgLate = recs.length ? Math.round(recs.reduce((a, r) => a + r.minutesLate, 0) / recs.length) : 0;
    return {
      ...base,
      scope,
      summary:
        req.type === 'late'
          ? [{ label: 'Kejadian terlambat', value: String(recs.length) }, { label: 'Siswa', value: String(uniqueStudents) }, { label: 'Rata-rata', value: `${avgLate} menit` }]
          : [
              { label: 'Izin', value: String(recs.filter((r) => r.status === 'I').length) },
              { label: 'Sakit', value: String(recs.filter((r) => r.status === 'S').length) },
              { label: 'Alpa', value: String(recs.filter((r) => r.status === 'A').length) },
              { label: 'Siswa', value: String(uniqueStudents) }
            ],
      columns: req.type === 'late' ? ['No', 'Tanggal', 'Nama', 'Kelas', 'Sesi', 'Jam', 'Menit'] : ['No', 'Tanggal', 'Nama', 'Kelas', 'Sesi', 'Status', 'Keterangan'],
      rows
    };
  }

  if (req.type === 'daily') {
    const daily = dailyStatuses(ds).get(period.from) ?? new Map<string, AttendanceStatus>();
    const recByStudent = new Map<string, { at: string; note: string }>();
    for (const r of ds.records) {
      const s = sessionById.get(r.sessionId)!;
      if (s.date === period.from && !recByStudent.has(r.studentId)) recByStudent.set(r.studentId, { at: r.recordedAt, note: r.note });
    }
    const students = ds.students.filter((s) => s.status === 'active').sort((a, b) => (classMap.get(a.classId!)?.name ?? '').localeCompare(classMap.get(b.classId!)?.name ?? '') || a.name.localeCompare(b.name));
    const rows = students.map((s, i) => {
      const st = daily.get(s.id);
      const rec = recByStudent.get(s.id);
      return [i + 1, s.nis, s.name, classMap.get(s.classId!)?.name ?? '-', st ? STATUS_LABEL[st] : 'Belum tercatat', rec ? hhmm(rec.at) : '-', rec?.note ?? ''];
    });
    const counts = summarize([...daily.values()]);
    return {
      ...base,
      scope,
      summary: [{ label: 'Siswa', value: String(students.length) }, ...summaryFrom(counts, 'Tercatat'), { label: 'Belum tercatat', value: String(students.length - daily.size) }],
      columns: ['No', 'NIS', 'Nama', 'Kelas', 'Status', 'Waktu', 'Keterangan'],
      rows
    };
  }

  const daily = dailyStatuses(ds);
  const per = new Map<string, AttendanceStatus[]>();
  for (const m of daily.values()) for (const [sid, st] of m) per.set(sid, [...(per.get(sid) ?? []), st]);
  const students = [...new Set([...ds.students.filter((s) => s.status === 'active').map((s) => s.id), ...per.keys()])]
    .map((id) => studentById.get(id) ?? allStudents.get(id))
    .filter(Boolean)
    .sort((a, b) => (classMap.get(a!.classId ?? '')?.name ?? '').localeCompare(classMap.get(b!.classId ?? '')?.name ?? '') || a!.name.localeCompare(b!.name));
  const rows = students.map((s, i) => {
    const c = summarize(per.get(s!.id) ?? []);
    return [i + 1, s!.nis, s!.name, classMap.get(s!.classId ?? '')?.name ?? '-', ...STATUS_KEYS.map((k) => c[k]), c.total ? formatPercent(c.rate) : '-'];
  });
  const all = summarize([...per.values()].flat());
  const effectiveDays = daily.size;
  return {
    ...base,
    scope,
    summary: [{ label: 'Hari efektif tercatat', value: String(effectiveDays) }, { label: 'Siswa', value: String(students.length) }, ...summaryFrom(all, 'Catatan harian')],
    columns: ['No', 'NIS', 'Nama', 'Kelas', ...STATUS_KEYS, '%'],
    rows
  };
}

function summaryFrom(c: ReturnType<typeof summarize>, totalLabel: string): { label: string; value: string }[] {
  return [
    { label: totalLabel, value: String(c.total) },
    { label: 'Kehadiran', value: formatPercent(percent(c.H + c.T + c.D, c.total)) },
    ...STATUS_KEYS.map((k) => ({ label: STATUS_LABEL[k], value: String(c[k]) }))
  ];
}
