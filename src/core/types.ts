export type Role = 'super_admin' | 'admin' | 'guru' | 'wali_kelas' | 'siswa' | 'orang_tua';

export type SchoolLevel = 'SD' | 'SMP' | 'SMA' | 'SMK';

export type AttendanceStatus = 'H' | 'T' | 'I' | 'S' | 'A' | 'D';

export type SessionType = 'pagi' | 'mapel' | 'pulang' | 'kegiatan';

export type SessionStatus = 'open' | 'locked' | 'verified';

export interface BaseEntity {
  id: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  deviceId: string;
}

export interface School extends BaseEntity {
  name: string;
  level: SchoolLevel;
  npsn: string;
  address: string;
  phone: string;
  headmaster: string;
  qrKey: string;
}

export interface User extends BaseEntity {
  schoolId: string | null;
  username: string;
  name: string;
  role: Role;
  passwordHash: string;
  salt: string;
  iterations: number;
  teacherId: string | null;
  studentId: string | null;
  childIds: string[];
  active: boolean;
  failedAttempts: number;
  lockedUntil: string | null;
}

export interface Teacher extends BaseEntity {
  schoolId: string;
  nip: string;
  name: string;
  phone: string;
  email: string;
  classIds: string[];
  active: boolean;
}

export interface AcademicYear extends BaseEntity {
  schoolId: string;
  name: string;
  semester: 'Ganjil' | 'Genap';
  startDate: string;
  endDate: string;
  active: boolean;
}

export interface ClassRoom extends BaseEntity {
  schoolId: string;
  academicYearId: string;
  grade: number;
  name: string;
  homeroomTeacherId: string | null;
}

export interface Subject extends BaseEntity {
  schoolId: string;
  code: string;
  name: string;
}

export interface Schedule extends BaseEntity {
  schoolId: string;
  classId: string;
  subjectId: string;
  teacherId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

export interface Holiday extends BaseEntity {
  schoolId: string;
  date: string;
  name: string;
}

export type StudentStatus = 'active' | 'inactive' | 'archived';

export interface Student extends BaseEntity {
  schoolId: string;
  nis: string;
  nisn: string;
  name: string;
  gender: 'L' | 'P';
  birthDate: string;
  classId: string | null;
  parentName: string;
  parentPhone: string;
  address: string;
  photo: string;
  status: StudentStatus;
}

export interface ClassHistory extends BaseEntity {
  schoolId: string;
  studentId: string;
  classId: string;
  academicYearId: string;
  fromDate: string;
  toDate: string | null;
  note: string;
}

export interface AttendanceSession extends BaseEntity {
  schoolId: string;
  academicYearId: string;
  classId: string;
  subjectId: string | null;
  teacherId: string | null;
  type: SessionType;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  lateToleranceMin: number;
  status: SessionStatus;
  qrToken: string | null;
  qrTokenExpiresAt: string | null;
  createdBy: string;
  verifiedBy: string | null;
  verifiedAt: string | null;
}

export type RecordMethod = 'manual' | 'qr' | 'auto';

export interface AttendanceRecord extends BaseEntity {
  schoolId: string;
  sessionId: string;
  studentId: string;
  status: AttendanceStatus;
  method: RecordMethod;
  recordedAt: string;
  recordedBy: string;
  minutesLate: number;
  note: string;
}

export type CorrectionState = 'pending' | 'approved' | 'rejected' | 'applied';

export interface AttendanceCorrection extends BaseEntity {
  schoolId: string;
  recordId: string | null;
  sessionId: string;
  studentId: string;
  fromStatus: AttendanceStatus | null;
  toStatus: AttendanceStatus;
  reason: string;
  state: CorrectionState;
  requestedBy: string;
  decidedBy: string | null;
  decidedAt: string | null;
}

export type NotificationChannel = 'in_app' | 'push' | 'whatsapp' | 'email';

export interface AppNotification extends BaseEntity {
  schoolId: string;
  recipientUserId: string | null;
  studentId: string | null;
  channel: NotificationChannel;
  type: string;
  title: string;
  body: string;
  deliveryStatus: 'sent' | 'skipped' | 'failed';
  deliveryNote: string;
  readAt: string | null;
}

export interface AuditLog {
  id: string;
  schoolId: string | null;
  at: string;
  userId: string | null;
  action: string;
  entity: string;
  entityId: string;
  before: unknown;
  after: unknown;
  deviceId: string;
}

export type SyncOpKind = 'upsert' | 'delete';

export interface SyncOp {
  id: string;
  schoolId: string | null;
  entity: EntityTable;
  entityId: string;
  op: SyncOpKind;
  payload: unknown;
  createdAt: string;
  status: 'pending' | 'synced' | 'failed';
  attempts: number;
  lastError: string;
  nextAttemptAt: string;
  deviceId: string;
}

export interface SettingRow {
  id: string;
  schoolId: string | null;
  key: string;
  value: unknown;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export type EntityTable =
  | 'schools'
  | 'users'
  | 'teachers'
  | 'academicYears'
  | 'classes'
  | 'subjects'
  | 'schedules'
  | 'holidays'
  | 'students'
  | 'classHistory'
  | 'sessions'
  | 'records'
  | 'corrections'
  | 'notifications';

export interface Ctx {
  user: User;
  schoolId: string | null;
  deviceId: string;
}

export const STATUS_LABEL: Record<AttendanceStatus, string> = {
  H: 'Hadir',
  T: 'Terlambat',
  I: 'Izin',
  S: 'Sakit',
  A: 'Alpa',
  D: 'Dispensasi'
};

export const STATUS_KEYS: AttendanceStatus[] = ['H', 'T', 'I', 'S', 'A', 'D'];

export const ROLE_LABEL: Record<Role, string> = {
  super_admin: 'Super Administrator',
  admin: 'Administrator Sekolah',
  guru: 'Guru',
  wali_kelas: 'Wali Kelas',
  siswa: 'Siswa',
  orang_tua: 'Orang Tua / Wali'
};

export const SESSION_TYPE_LABEL: Record<SessionType, string> = {
  pagi: 'Kedatangan pagi',
  mapel: 'Mata pelajaran',
  pulang: 'Pulang sekolah',
  kegiatan: 'Kegiatan khusus'
};
