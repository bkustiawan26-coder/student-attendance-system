import { db } from '../core/db';
import type { AttendanceStatus, Ctx } from '../core/types';
import { audit } from './base';
import { requirePermission, assertSchoolAccess } from './rbac';

export interface SchoolSettings {
  schoolStartTime: string;
  schoolEndTime: string;
  lateToleranceMin: number;
  alpaThreshold: number;
  attendanceThreshold: number;
  lateThreshold: number;
  effectiveDays: number[];
  notifyStatuses: AttendanceStatus[];
  qrTokenMinutes: number;
}

export const DEFAULT_SETTINGS: SchoolSettings = {
  schoolStartTime: '07:00',
  schoolEndTime: '14:00',
  lateToleranceMin: 10,
  alpaThreshold: 3,
  attendanceThreshold: 85,
  lateThreshold: 5,
  effectiveDays: [1, 2, 3, 4, 5],
  notifyStatuses: ['H', 'T', 'I', 'S', 'A', 'D'],
  qrTokenMinutes: 15
};

export async function getSettings(schoolId: string): Promise<SchoolSettings> {
  const rows = await db.settings.where('schoolId').equals(schoolId).toArray();
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) out[r.key] = r.value;
  return out as unknown as SchoolSettings;
}

export async function saveSettings(ctx: Ctx, schoolId: string, patch: Partial<SchoolSettings>): Promise<SchoolSettings> {
  requirePermission(ctx, 'settings.manage');
  assertSchoolAccess(ctx, schoolId);
  validateSettings(patch);
  const before = await getSettings(schoolId);
  await db.transaction('rw', db.settings, db.auditLogs, async () => {
    for (const [key, value] of Object.entries(patch)) {
      await db.settings.put({ id: `${schoolId}:${key}`, schoolId, key, value });
    }
    await audit(ctx, 'settings.update', 'settings', schoolId, before, patch, schoolId);
  });
  return getSettings(schoolId);
}

function validateSettings(p: Partial<SchoolSettings>): void {
  const timeRe = /^\d{2}:\d{2}$/;
  if (p.schoolStartTime !== undefined && !timeRe.test(p.schoolStartTime)) throw new Error('Format jam masuk tidak valid (HH:MM).');
  if (p.schoolEndTime !== undefined && !timeRe.test(p.schoolEndTime)) throw new Error('Format jam pulang tidak valid (HH:MM).');
  if (p.lateToleranceMin !== undefined && (p.lateToleranceMin < 0 || p.lateToleranceMin > 180)) throw new Error('Toleransi terlambat harus 0–180 menit.');
  if (p.alpaThreshold !== undefined && p.alpaThreshold < 1) throw new Error('Ambang alpa minimal 1.');
  if (p.attendanceThreshold !== undefined && (p.attendanceThreshold < 1 || p.attendanceThreshold > 100)) throw new Error('Ambang kehadiran harus 1–100%.');
  if (p.qrTokenMinutes !== undefined && (p.qrTokenMinutes < 1 || p.qrTokenMinutes > 240)) throw new Error('Masa berlaku token 1–240 menit.');
  if (p.effectiveDays !== undefined && (!p.effectiveDays.length || p.effectiveDays.some((d) => d < 1 || d > 7))) throw new Error('Hari efektif tidak valid.');
}
