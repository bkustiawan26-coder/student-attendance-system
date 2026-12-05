import Dexie, { type Table } from 'dexie';
import type {
  AcademicYear,
  AppNotification,
  AttendanceCorrection,
  AttendanceRecord,
  AttendanceSession,
  AuditLog,
  ClassHistory,
  ClassRoom,
  Holiday,
  MetaRow,
  Schedule,
  School,
  SettingRow,
  Student,
  Subject,
  SyncOp,
  Teacher,
  User
} from './types';

export class AttendanceDB extends Dexie {
  schools!: Table<School, string>;
  users!: Table<User, string>;
  teachers!: Table<Teacher, string>;
  academicYears!: Table<AcademicYear, string>;
  classes!: Table<ClassRoom, string>;
  subjects!: Table<Subject, string>;
  schedules!: Table<Schedule, string>;
  holidays!: Table<Holiday, string>;
  students!: Table<Student, string>;
  classHistory!: Table<ClassHistory, string>;
  sessions!: Table<AttendanceSession, string>;
  records!: Table<AttendanceRecord, string>;
  corrections!: Table<AttendanceCorrection, string>;
  notifications!: Table<AppNotification, string>;
  auditLogs!: Table<AuditLog, string>;
  syncQueue!: Table<SyncOp, string>;
  settings!: Table<SettingRow, string>;
  meta!: Table<MetaRow, string>;

  constructor(name = 'student-attendance') {
    super(name);
    this.version(1).stores({
      schools: 'id, name',
      users: 'id, &username, schoolId, role, teacherId, studentId',
      teachers: 'id, schoolId, &[schoolId+nip]',
      academicYears: 'id, schoolId',
      classes: 'id, schoolId, academicYearId, homeroomTeacherId',
      subjects: 'id, schoolId',
      schedules: 'id, schoolId, classId, teacherId',
      holidays: 'id, schoolId, &[schoolId+date]',
      students: 'id, schoolId, classId, status, &[schoolId+nis]',
      classHistory: 'id, schoolId, studentId',
      sessions: 'id, schoolId, classId, teacherId, date, status, [classId+date]',
      records: 'id, schoolId, sessionId, studentId, recordedAt, &[sessionId+studentId]',
      corrections: 'id, schoolId, recordId, sessionId, studentId, state',
      notifications: 'id, schoolId, recipientUserId, studentId, createdAt',
      auditLogs: 'id, schoolId, at, entity, entityId, userId',
      syncQueue: 'id, status, schoolId, createdAt, entityId',
      settings: 'id, schoolId',
      meta: 'key'
    });
  }
}

export let db = new AttendanceDB();

export function useDatabase(instance: AttendanceDB): void {
  db = instance;
}

export const SCHOOL_SCOPED_TABLES = [
  'users',
  'teachers',
  'academicYears',
  'classes',
  'subjects',
  'schedules',
  'holidays',
  'students',
  'classHistory',
  'sessions',
  'records',
  'corrections',
  'notifications',
  'auditLogs',
  'syncQueue',
  'settings'
] as const;

export const ALL_TABLES = ['schools', ...SCHOOL_SCOPED_TABLES, 'meta'] as const;
