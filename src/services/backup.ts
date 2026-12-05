import { ALL_TABLES, db, SCHOOL_SCOPED_TABLES } from '../core/db';
import { decryptText, encryptText, sha256Hex } from '../core/crypto';
import type { Ctx } from '../core/types';
import { AppError, nowIso } from '../core/util';
import { audit, setMeta } from './base';
import { activeSchool, requirePermission } from './rbac';

const FORMAT = 'SAS-BACKUP';
const VERSION = 1;
const DATA_TABLES = ALL_TABLES.filter((t) => t !== 'meta' && t !== 'syncQueue');

interface BackupBody {
  format: string;
  version: number;
  createdAt: string;
  createdBy: string;
  scope: { schoolId: string | null; schoolName: string };
  tables: Record<string, unknown[]>;
}

interface BackupFile {
  format: string;
  version: number;
  encrypted: boolean;
  checksum: string;
  body?: BackupBody;
  cipher?: { salt: string; iv: string; data: string };
}

async function collect(scopeSchoolId: string | null): Promise<Record<string, unknown[]>> {
  const tables: Record<string, unknown[]> = {};
  for (const name of DATA_TABLES) {
    const rows = (await db.table(name).toArray()) as Record<string, unknown>[];
    if (!scopeSchoolId) tables[name] = rows;
    else if (name === 'schools') tables[name] = rows.filter((r) => r.id === scopeSchoolId);
    else tables[name] = rows.filter((r) => r.schoolId === scopeSchoolId);
  }
  return tables;
}

export async function exportBackup(ctx: Ctx, opts: { password?: string; allSchools?: boolean } = {}): Promise<string> {
  requirePermission(ctx, 'backup.manage');
  const all = ctx.user.role === 'super_admin' && opts.allSchools !== false;
  const schoolId = all ? null : activeSchool(ctx);
  const school = schoolId ? await db.schools.get(schoolId) : null;
  const body: BackupBody = {
    format: FORMAT,
    version: VERSION,
    createdAt: nowIso(),
    createdBy: ctx.user.name,
    scope: { schoolId, schoolName: school?.name ?? 'Semua sekolah' },
    tables: await collect(schoolId)
  };
  const json = JSON.stringify(body);
  const checksum = await sha256Hex(json);
  const file: BackupFile = opts.password
    ? { format: FORMAT, version: VERSION, encrypted: true, checksum, cipher: await encryptText(json, opts.password) }
    : { format: FORMAT, version: VERSION, encrypted: false, checksum, body };
  await audit(ctx, 'backup.export', 'backup', schoolId ?? 'all', null, { encrypted: !!opts.password }, schoolId);
  await setMeta('lastBackupAt', nowIso());
  return JSON.stringify(file);
}

export async function readBackup(text: string, password?: string): Promise<BackupBody> {
  let file: BackupFile;
  try {
    file = JSON.parse(text);
  } catch {
    throw new AppError('invalid_backup', 'File backup tidak dapat dibaca.');
  }
  if (file.format !== FORMAT) throw new AppError('invalid_backup', 'Bukan file backup Student Attendance System.');
  if (file.version > VERSION) throw new AppError('invalid_backup', 'Versi backup lebih baru dari aplikasi ini.');
  let json: string;
  if (file.encrypted) {
    if (!password) throw new AppError('password_required', 'Backup terenkripsi. Masukkan kata sandi backup.');
    try {
      json = await decryptText(file.cipher!, password);
    } catch {
      throw new AppError('bad_password', 'Kata sandi backup salah.');
    }
  } else {
    json = JSON.stringify(file.body);
  }
  if ((await sha256Hex(json)) !== file.checksum) throw new AppError('corrupt_backup', 'Checksum tidak cocok. File backup rusak atau diubah.');
  const body = JSON.parse(json) as BackupBody;
  for (const t of DATA_TABLES) {
    if (!Array.isArray(body.tables[t])) throw new AppError('invalid_backup', `Tabel ${t} tidak ada di backup.`);
  }
  return body;
}

export async function restoreBackup(ctx: Ctx, text: string, password?: string): Promise<{ counts: Record<string, number>; scope: string; currentUserKept: boolean }> {
  requirePermission(ctx, 'backup.manage');
  const body = await readBackup(text, password);
  const scope = body.scope.schoolId;
  if (ctx.user.role !== 'super_admin') {
    if (!scope || scope !== ctx.user.schoolId) throw new AppError('forbidden', 'Backup ini bukan milik sekolah Anda.');
  }
  for (const [name, rows] of Object.entries(body.tables)) {
    if (scope && name !== 'schools' && (rows as Record<string, unknown>[]).some((r) => r.schoolId !== scope)) {
      throw new AppError('invalid_backup', 'Backup berisi data di luar cakupan sekolahnya.');
    }
  }
  const safety = await exportBackup(ctx, { allSchools: true });
  await setMeta('preRestoreBackup', { at: nowIso(), data: safety });
  const counts: Record<string, number> = {};
  await db.transaction('rw', [...DATA_TABLES, 'syncQueue'], async () => {
    for (const name of DATA_TABLES) {
      const table = db.table(name);
      if (!scope) await table.clear();
      else if (name === 'schools') await table.delete(scope);
      else if ((SCHOOL_SCOPED_TABLES as readonly string[]).includes(name)) await table.where('schoolId').equals(scope).delete();
      const rows = body.tables[name] as Record<string, unknown>[];
      await table.bulkPut(rows);
      counts[name] = rows.length;
    }
  });
  const currentUserKept = !!(await db.users.get(ctx.user.id));
  await audit(currentUserKept ? ctx : null, 'backup.restore', 'backup', scope ?? 'all', null, { counts, from: body.createdAt }, scope, ctx.deviceId);
  return { counts, scope: body.scope.schoolName, currentUserKept };
}

export async function undoLastRestore(ctx: Ctx): Promise<boolean> {
  requirePermission(ctx, 'backup.manage');
  const snap = await db.meta.get('preRestoreBackup');
  const value = snap?.value as { data: string } | undefined;
  if (!value) return false;
  const body = await readBackup(value.data);
  await db.transaction('rw', DATA_TABLES as unknown as string[], async () => {
    for (const name of DATA_TABLES) {
      await db.table(name).clear();
      await db.table(name).bulkPut(body.tables[name]);
    }
  });
  await db.meta.delete('preRestoreBackup');
  return true;
}
