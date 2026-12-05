import { db } from '../core/db';
import type { AttendanceRecord, AttendanceSession, AttendanceStatus, ClassRoom, Ctx, Student } from '../core/types';
import { addDays, dayName, dayOfWeek, parseDateKey, percent, todayKey } from '../core/util';
import { getActiveYear, isHoliday, listClasses } from './academic';
import { accessibleClassIds, activeSchool, isSchoolAdmin } from './rbac';
import { getSettings } from './settings';

export type Counts = Record<AttendanceStatus, number> & { total: number; rate: number };

export function emptyCounts(): Counts {
  return { H: 0, T: 0, I: 0, S: 0, A: 0, D: 0, total: 0, rate: 0 };
}

export function isPresent(s: AttendanceStatus): boolean {
  return s === 'H' || s === 'T' || s === 'D';
}

export function summarize(statuses: AttendanceStatus[]): Counts {
  const c = emptyCounts();
  for (const s of statuses) c[s]++;
  c.total = statuses.length;
  c.rate = percent(c.H + c.T + c.D, c.total);
  return c;
}

export interface Dataset {
  sessions: AttendanceSession[];
  records: AttendanceRecord[];
  students: Student[];
  classes: ClassRoom[];
}

export async function loadDataset(ctx: Ctx, from: string, to: string, classId?: string, academicYearId?: string): Promise<Dataset> {
  const schoolId = activeSchool(ctx);
  let classes = await listClasses(ctx, { all: true });
  if (!isSchoolAdmin(ctx)) {
    const allowed = await accessibleClassIds(ctx);
    if (allowed !== 'all') classes = classes.filter((c) => allowed.has(c.id));
  }
  if (classId) classes = classes.filter((c) => c.id === classId);
  if (academicYearId) classes = classes.filter((c) => c.academicYearId === academicYearId);
  const classSet = new Set(classes.map((c) => c.id));
  const sessions = (await db.sessions.where('schoolId').equals(schoolId).toArray()).filter((s) => classSet.has(s.classId) && s.date >= from && s.date <= to);
  const sessionSet = new Set(sessions.map((s) => s.id));
  const records = (await db.records.where('schoolId').equals(schoolId).toArray()).filter((r) => sessionSet.has(r.sessionId));
  const students = (await db.students.where('schoolId').equals(schoolId).toArray()).filter((s) => s.classId && classSet.has(s.classId));
  return { sessions, records, students, classes };
}

export function dailyStatuses(ds: Dataset): Map<string, Map<string, AttendanceStatus>> {
  const sessionById = new Map(ds.sessions.map((s) => [s.id, s]));
  const rank = (s: AttendanceSession) => (s.type === 'pagi' ? 0 : s.type === 'mapel' ? 1 : s.type === 'kegiatan' ? 2 : 3);
  const best = new Map<string, { rank: number; time: string; status: AttendanceStatus }>();
  for (const r of ds.records) {
    const s = sessionById.get(r.sessionId);
    if (!s) continue;
    const key = `${s.date}|${r.studentId}`;
    const cand = { rank: rank(s), time: s.startTime, status: r.status };
    const cur = best.get(key);
    if (!cur || cand.rank < cur.rank || (cand.rank === cur.rank && cand.time < cur.time)) best.set(key, cand);
  }
  const out = new Map<string, Map<string, AttendanceStatus>>();
  for (const [key, v] of best) {
    const [date, sid] = key.split('|');
    if (!out.has(date)) out.set(date, new Map());
    out.get(date)!.set(sid, v.status);
  }
  return out;
}

export interface TrendPoint {
  label: string;
  key: string;
  rate: number;
  counts: Counts;
}

export function trend(ds: Dataset, granularity: 'day' | 'week' | 'month'): TrendPoint[] {
  const daily = dailyStatuses(ds);
  const buckets = new Map<string, { label: string; statuses: AttendanceStatus[] }>();
  const dates = [...daily.keys()].sort();
  for (const date of dates) {
    const d = parseDateKey(date);
    let key = date;
    let label = `${d.getDate()}/${d.getMonth() + 1}`;
    if (granularity === 'week') {
      const monday = addDays(date, 1 - dayOfWeek(date));
      key = monday;
      const md = parseDateKey(monday);
      label = `Mg ${md.getDate()}/${md.getMonth() + 1}`;
    } else if (granularity === 'month') {
      key = date.slice(0, 7);
      label = d.toLocaleString('id-ID', { month: 'short', year: '2-digit' });
    }
    if (!buckets.has(key)) buckets.set(key, { label, statuses: [] });
    buckets.get(key)!.statuses.push(...daily.get(date)!.values());
  }
  return [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, v]) => {
    const counts = summarize(v.statuses);
    return { key, label: v.label, rate: counts.rate, counts };
  });
}

export interface ClassRank {
  classRoom: ClassRoom;
  homeroom: string;
  students: number;
  counts: Counts;
}

export async function classRanking(ds: Dataset): Promise<ClassRank[]> {
  const sessionById = new Map(ds.sessions.map((s) => [s.id, s]));
  const teachers = new Map((await db.teachers.toArray()).map((t) => [t.id, t.name]));
  return ds.classes
    .map((c) => {
      const statuses = ds.records.filter((r) => sessionById.get(r.sessionId)?.classId === c.id).map((r) => r.status);
      return {
        classRoom: c,
        homeroom: c.homeroomTeacherId ? (teachers.get(c.homeroomTeacherId) ?? '-') : '-',
        students: ds.students.filter((s) => s.classId === c.id && s.status === 'active').length,
        counts: summarize(statuses)
      };
    })
    .filter((r) => r.counts.total > 0)
    .sort((a, b) => b.counts.rate - a.counts.rate);
}

export interface ProblemStudent {
  student: Student;
  className: string;
  counts: Counts;
  reasons: string[];
  severity: number;
}

export async function problemStudents(ctx: Ctx, ds: Dataset): Promise<ProblemStudent[]> {
  const settings = await getSettings(activeSchool(ctx));
  const daily = dailyStatuses(ds);
  const classNames = new Map(ds.classes.map((c) => [c.id, c.name]));
  const dates = [...daily.keys()].sort();
  const out: ProblemStudent[] = [];
  for (const st of ds.students.filter((s) => s.status === 'active')) {
    const seq: { date: string; status: AttendanceStatus }[] = [];
    for (const date of dates) {
      const s = daily.get(date)!.get(st.id);
      if (s) seq.push({ date, status: s });
    }
    if (!seq.length) continue;
    const counts = summarize(seq.map((x) => x.status));
    const reasons: string[] = [];
    let severity = 0;
    if (counts.A >= settings.alpaThreshold) {
      reasons.push(`Alpa ${counts.A}× (ambang ${settings.alpaThreshold})`);
      severity += counts.A * 3;
    }
    if (counts.total >= 5 && counts.rate < settings.attendanceThreshold) {
      reasons.push(`Kehadiran ${counts.rate}% di bawah ${settings.attendanceThreshold}%`);
      severity += Math.round(settings.attendanceThreshold - counts.rate);
    }
    if (counts.T >= settings.lateThreshold) {
      reasons.push(`Terlambat ${counts.T}×`);
      severity += counts.T;
    }
    let streak = 0;
    let maxStreak = 0;
    for (const x of seq) {
      streak = x.status === 'A' ? streak + 1 : 0;
      maxStreak = Math.max(maxStreak, streak);
    }
    if (maxStreak >= 3) {
      reasons.push(`Alpa ${maxStreak} hari berturut-turut`);
      severity += maxStreak * 2;
    }
    const absentDays = seq.filter((x) => x.status === 'A' || x.status === 'S' || x.status === 'I');
    if (absentDays.length >= 3) {
      const byDow = new Map<number, number>();
      absentDays.forEach((x) => byDow.set(dayOfWeek(x.date), (byDow.get(dayOfWeek(x.date)) ?? 0) + 1));
      const [dow, n] = [...byDow.entries()].sort((a, b) => b[1] - a[1])[0];
      if (n >= 2 && n / absentDays.length >= 0.5) {
        reasons.push(`Pola: sering tidak hadir hari ${dayName(dow % 7)}`);
        severity += n;
      }
    }
    if (reasons.length) out.push({ student: st, className: classNames.get(st.classId ?? '') ?? '-', counts, reasons, severity });
  }
  return out.sort((a, b) => b.severity - a.severity);
}

export interface DashboardData {
  date: string;
  effectiveDay: boolean;
  holidayName: string | null;
  totalStudents: number;
  today: Counts;
  unmarked: number;
  sessionsToday: { open: number; locked: number; verified: number };
  classesWithoutMorning: ClassRoom[];
  daily: TrendPoint[];
  weekly: TrendPoint[];
  monthly: TrendPoint[];
  ranking: ClassRank[];
  problems: ProblemStudent[];
  lowDays: TrendPoint[];
}

export async function dashboard(ctx: Ctx, opts: { date?: string; classId?: string; academicYearId?: string; rangeDays?: number } = {}): Promise<DashboardData> {
  const date = opts.date ?? todayKey();
  const from = addDays(date, -(opts.rangeDays ?? 180));
  const ds = await loadDataset(ctx, from, date, opts.classId, opts.academicYearId);
  const settings = await getSettings(activeSchool(ctx));
  const activeStudents = ds.students.filter((s) => s.status === 'active');
  const todayStatuses = dailyStatuses({ ...ds, sessions: ds.sessions.filter((s) => s.date === date) }).get(date) ?? new Map();
  const today = summarize([...todayStatuses.values()]);
  const sessionsToday = ds.sessions.filter((s) => s.date === date);
  const year = await getActiveYear(activeSchool(ctx));
  const effective = settings.effectiveDays.includes(dayOfWeek(date));
  const classesWithoutMorning = effective
    ? ds.classes.filter((c) => c.academicYearId === (opts.academicYearId ?? year?.id) && !sessionsToday.some((s) => s.classId === c.id && s.type === 'pagi'))
    : [];
  const daily = trend({ ...ds, sessions: ds.sessions.filter((s) => s.date > addDays(date, -14)) }, 'day');
  const monthStart = `${date.slice(0, 7)}-01`;
  const monthDs = { ...ds, sessions: ds.sessions.filter((s) => s.date >= monthStart) };
  const holiday = await isHoliday(activeSchool(ctx), date);
  return {
    date,
    effectiveDay: effective && !holiday,
    holidayName: holiday?.name ?? null,
    totalStudents: activeStudents.length,
    today,
    unmarked: Math.max(0, activeStudents.length - todayStatuses.size),
    sessionsToday: {
      open: sessionsToday.filter((s) => s.status === 'open').length,
      locked: sessionsToday.filter((s) => s.status === 'locked').length,
      verified: sessionsToday.filter((s) => s.status === 'verified').length
    },
    classesWithoutMorning,
    daily,
    weekly: trend({ ...ds, sessions: ds.sessions.filter((s) => s.date > addDays(date, -84)) }, 'week'),
    monthly: trend(ds, 'month'),
    ranking: await classRanking(monthDs),
    problems: await problemStudents(ctx, { ...ds, sessions: ds.sessions.filter((s) => s.date > addDays(date, -30)) }),
    lowDays: daily.filter((p) => p.counts.total > 0 && p.rate < settings.attendanceThreshold)
  };
}

export function countStatuses(records: AttendanceRecord[]): Counts {
  return summarize(records.map((r) => r.status));
}

