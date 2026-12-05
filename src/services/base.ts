import { db } from '../core/db';
import type { AuditLog, Ctx, EntityTable, SyncOp } from '../core/types';
import { nowIso, uuid } from '../core/util';

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await db.meta.get(key);
  return row?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

export async function getDeviceId(): Promise<string> {
  let id = await getMeta<string>('deviceId');
  if (!id) {
    id = `DEV-${uuid().slice(0, 8).toUpperCase()}`;
    await setMeta('deviceId', id);
  }
  return id;
}

export function stamp<T extends { id: string; createdAt?: string; updatedAt?: string; version?: number; deviceId?: string }>(entity: T, deviceId: string): T {
  const ts = nowIso();
  return {
    ...entity,
    createdAt: entity.createdAt || ts,
    updatedAt: ts,
    version: (entity.version || 0) + 1,
    deviceId
  };
}

function scrub(value: unknown): unknown {
  if (value && typeof value === 'object' && 'passwordHash' in (value as Record<string, unknown>)) {
    const copy = { ...(value as Record<string, unknown>) };
    delete copy.passwordHash;
    delete copy.salt;
    return copy;
  }
  return value;
}

export async function audit(ctx: Ctx | null, action: string, entity: string, entityId: string, before: unknown, after: unknown, schoolId?: string | null, deviceId?: string): Promise<void> {
  const log: AuditLog = {
    id: uuid(),
    schoolId: schoolId ?? ctx?.schoolId ?? null,
    at: nowIso(),
    userId: ctx?.user.id ?? null,
    action,
    entity,
    entityId,
    before: scrub(before) ?? null,
    after: scrub(after) ?? null,
    deviceId: deviceId ?? ctx?.deviceId ?? ''
  };
  await db.auditLogs.add(log);
}

export async function enqueue(entity: EntityTable, entityId: string, op: 'upsert' | 'delete', payload: unknown, schoolId: string | null, deviceId: string): Promise<void> {
  const ts = nowIso();
  const item: SyncOp = {
    id: uuid(),
    schoolId,
    entity,
    entityId,
    op,
    payload,
    createdAt: ts,
    status: 'pending',
    attempts: 0,
    lastError: '',
    nextAttemptAt: ts,
    deviceId
  };
  await db.syncQueue.add(item);
}

export const TX_BASE = ['auditLogs', 'syncQueue'] as const;

export async function commit<T extends { id: string; schoolId?: string | null }>(
  ctx: Ctx | null,
  table: EntityTable,
  entity: T,
  before: T | null | undefined,
  action: string,
  deviceId?: string
): Promise<T> {
  const dev = deviceId ?? ctx?.deviceId ?? '';
  const stamped = stamp(entity as T & { createdAt?: string; updatedAt?: string; version?: number; deviceId?: string }, dev);
  const tbl = db.table(table);
  await tbl.put(stamped);
  const schoolId = table === 'schools' ? stamped.id : (stamped.schoolId ?? null);
  await audit(ctx, action, table, stamped.id, before ?? null, stamped, schoolId, dev);
  await enqueue(table, stamped.id, 'upsert', stamped, schoolId, dev);
  return stamped;
}

export async function commitDelete<T extends { id: string; schoolId?: string | null }>(ctx: Ctx | null, table: EntityTable, before: T, action: string): Promise<void> {
  const dev = ctx?.deviceId ?? '';
  await db.table(table).delete(before.id);
  const schoolId = table === 'schools' ? before.id : (before.schoolId ?? null);
  await audit(ctx, action, table, before.id, before, null, schoolId, dev);
  await enqueue(table, before.id, 'delete', { id: before.id }, schoolId, dev);
}
