import { db } from '../core/db';
import { hashPassword, verifyPassword } from '../core/crypto';
import type { Ctx, School, SchoolLevel, User } from '../core/types';
import { AppError, now, nowIso, randomHex, uuid } from '../core/util';
import { audit, commit, getDeviceId, getMeta, setMeta } from './base';
import { createDefaultAcademicYear } from './academic';

const SESSION_HOURS = 12;
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 5;

export function validatePassword(pw: string): void {
  if (pw.length < 8) throw new AppError('weak_password', 'Kata sandi minimal 8 karakter.');
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw new AppError('weak_password', 'Kata sandi harus berisi huruf dan angka.');
}

export function normalizeUsername(u: string): string {
  return u.trim().toLowerCase();
}

export function validateUsername(u: string): void {
  if (!/^[a-z0-9._@-]{3,64}$/.test(u)) throw new AppError('invalid_username', 'Username 3–64 karakter: huruf kecil, angka, titik, garis bawah, @ atau strip.');
}

export async function isSetupDone(): Promise<boolean> {
  return (await getMeta<boolean>('setupDone')) === true;
}

export interface SetupInput {
  school: { name: string; level: SchoolLevel; npsn: string; address: string; phone: string; headmaster: string };
  admin: { name: string; username: string; password: string };
}

export async function buildUser(input: {
  schoolId: string | null;
  username: string;
  name: string;
  role: User['role'];
  password: string;
  teacherId?: string | null;
  studentId?: string | null;
  childIds?: string[];
}): Promise<User> {
  const username = normalizeUsername(input.username);
  validateUsername(username);
  validatePassword(input.password);
  if (!input.name.trim()) throw new AppError('invalid', 'Nama wajib diisi.');
  const h = await hashPassword(input.password);
  return {
    id: uuid(),
    createdAt: '',
    updatedAt: '',
    version: 0,
    deviceId: '',
    schoolId: input.schoolId,
    username,
    name: input.name.trim(),
    role: input.role,
    passwordHash: h.hash,
    salt: h.salt,
    iterations: h.iterations,
    teacherId: input.teacherId ?? null,
    studentId: input.studentId ?? null,
    childIds: input.childIds ?? [],
    active: true,
    failedAttempts: 0,
    lockedUntil: null
  };
}

export async function setupFirstRun(input: SetupInput): Promise<Ctx> {
  if (await isSetupDone()) throw new AppError('already_setup', 'Aplikasi sudah dikonfigurasi.');
  if (!input.school.name.trim()) throw new AppError('invalid', 'Nama sekolah wajib diisi.');
  const deviceId = await getDeviceId();
  const admin = await buildUser({ schoolId: null, role: 'super_admin', ...input.admin });
  const school: School = {
    id: uuid(),
    createdAt: '',
    updatedAt: '',
    version: 0,
    deviceId: '',
    name: input.school.name.trim(),
    level: input.school.level,
    npsn: input.school.npsn.trim(),
    address: input.school.address.trim(),
    phone: input.school.phone.trim(),
    headmaster: input.school.headmaster.trim(),
    qrKey: randomHex(32)
  };
  let ctx!: Ctx;
  await db.transaction('rw', [db.users, db.schools, db.academicYears, db.auditLogs, db.syncQueue, db.meta], async () => {
    const savedAdmin = await commit(null, 'users', admin, null, 'user.create', deviceId);
    ctx = { user: savedAdmin, schoolId: school.id, deviceId };
    await commit(ctx, 'schools', school, null, 'school.create');
    await createDefaultAcademicYear(ctx, school.id);
    await setMeta('setupDone', true);
  });
  return startSession(ctx.user, school.id, deviceId);
}

async function startSession(user: User, schoolId: string | null, deviceId: string): Promise<Ctx> {
  const expiresAt = new Date(now().getTime() + SESSION_HOURS * 3600 * 1000).toISOString();
  await setMeta('session', { token: randomHex(32), userId: user.id, schoolId, expiresAt });
  return { user, schoolId: user.role === 'super_admin' ? schoolId : user.schoolId, deviceId };
}

export async function login(usernameRaw: string, password: string): Promise<Ctx> {
  const username = normalizeUsername(usernameRaw);
  const user = await db.users.where('username').equals(username).first();
  const deviceId = await getDeviceId();
  if (!user) {
    await audit(null, 'auth.login_failed', 'users', username, null, { reason: 'unknown_user' }, null, deviceId);
    throw new AppError('invalid_credentials', 'Username atau kata sandi salah.');
  }
  if (!user.active) throw new AppError('inactive', 'Akun dinonaktifkan. Hubungi administrator.');
  if (user.lockedUntil && new Date(user.lockedUntil) > now()) {
    throw new AppError('locked', 'Terlalu banyak percobaan gagal. Coba lagi beberapa menit lagi.');
  }
  const ok = await verifyPassword(password, user.passwordHash, user.salt, user.iterations);
  if (!ok) {
    const attempts = user.failedAttempts + 1;
    const lockedUntil = attempts >= MAX_ATTEMPTS ? new Date(now().getTime() + LOCK_MINUTES * 60000).toISOString() : null;
    await db.users.update(user.id, { failedAttempts: lockedUntil ? 0 : attempts, lockedUntil });
    await audit(null, 'auth.login_failed', 'users', user.id, null, { attempts }, user.schoolId, deviceId);
    throw new AppError('invalid_credentials', 'Username atau kata sandi salah.');
  }
  await db.users.update(user.id, { failedAttempts: 0, lockedUntil: null });
  const fresh = (await db.users.get(user.id))!;
  let schoolId = fresh.schoolId;
  if (fresh.role === 'super_admin') {
    const first = await db.schools.orderBy('name').first();
    schoolId = first?.id ?? null;
  }
  const ctx = await startSession(fresh, schoolId, deviceId);
  await audit(ctx, 'auth.login', 'users', fresh.id, null, { at: nowIso() }, schoolId, deviceId);
  return ctx;
}

export async function restoreSession(): Promise<Ctx | null> {
  const s = await getMeta<{ userId: string; schoolId: string | null; expiresAt: string }>('session');
  if (!s) return null;
  if (new Date(s.expiresAt) <= now()) {
    await db.meta.delete('session');
    return null;
  }
  const user = await db.users.get(s.userId);
  if (!user || !user.active) {
    await db.meta.delete('session');
    return null;
  }
  const deviceId = await getDeviceId();
  return { user, schoolId: user.role === 'super_admin' ? s.schoolId : user.schoolId, deviceId };
}

export async function switchSchool(ctx: Ctx, schoolId: string): Promise<Ctx> {
  if (ctx.user.role !== 'super_admin') throw new AppError('forbidden', 'Hanya Super Administrator yang dapat berpindah sekolah.');
  const school = await db.schools.get(schoolId);
  if (!school) throw new AppError('not_found', 'Sekolah tidak ditemukan.');
  const s = await getMeta<Record<string, unknown>>('session');
  if (s) await setMeta('session', { ...s, schoolId });
  return { ...ctx, schoolId };
}

export async function logout(ctx: Ctx | null): Promise<void> {
  if (ctx) await audit(ctx, 'auth.logout', 'users', ctx.user.id, null, null);
  await db.meta.delete('session');
}

export async function changePassword(ctx: Ctx, oldPw: string, newPw: string): Promise<void> {
  const user = await db.users.get(ctx.user.id);
  if (!user) throw new AppError('not_found', 'Pengguna tidak ditemukan.');
  if (!(await verifyPassword(oldPw, user.passwordHash, user.salt, user.iterations))) {
    throw new AppError('invalid_credentials', 'Kata sandi lama salah.');
  }
  validatePassword(newPw);
  const h = await hashPassword(newPw);
  await db.transaction('rw', [db.users, db.auditLogs, db.syncQueue], async () => {
    await commit(ctx, 'users', { ...user, passwordHash: h.hash, salt: h.salt, iterations: h.iterations }, user, 'user.password_change');
  });
}
