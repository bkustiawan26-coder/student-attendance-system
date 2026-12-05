import { db } from '../core/db';
import type { EntityTable, SyncOp } from '../core/types';
import { now, nowIso, uuid } from '../core/util';
import { audit, getDeviceId, getMeta, setMeta } from './base';

export interface RemoteChange {
  opId: string;
  entity: EntityTable;
  entityId: string;
  op: 'upsert' | 'delete';
  payload: Record<string, unknown> | null;
  deviceId: string;
  at: string;
}

export interface SyncTransport {
  name: string;
  push(ops: SyncOp[]): Promise<{ acked: string[] }>;
  pull(cursor: string | null, deviceId: string): Promise<{ changes: RemoteChange[]; cursor: string | null }>;
}

let transport: SyncTransport | null = null;

export function setTransport(t: SyncTransport | null): void {
  transport = t;
}

export function getTransport(): SyncTransport | null {
  return transport;
}

export interface SyncStatus {
  configured: boolean;
  transportName: string;
  pending: number;
  failed: number;
  synced: number;
  lastSyncAt: string | null;
  lastError: string | null;
  online: boolean;
}

export async function syncStatus(): Promise<SyncStatus> {
  const [pending, failed, synced] = await Promise.all([
    db.syncQueue.where('status').equals('pending').count(),
    db.syncQueue.where('status').equals('failed').count(),
    db.syncQueue.where('status').equals('synced').count()
  ]);
  return {
    configured: !!transport,
    transportName: transport?.name ?? 'Belum dikonfigurasi',
    pending,
    failed,
    synced,
    lastSyncAt: (await getMeta<string>('lastSyncAt')) ?? null,
    lastError: (await getMeta<string>('lastSyncError')) ?? null,
    online: typeof navigator === 'undefined' ? true : navigator.onLine
  };
}

export function backoffMs(attempts: number): number {
  return Math.min(5000 * 2 ** Math.max(0, attempts - 1), 10 * 60 * 1000);
}

export interface SyncRunResult {
  pushed: number;
  pulled: number;
  applied: number;
  conflicts: number;
  error: string | null;
}

let running = false;

export async function runSync(batchSize = 100): Promise<SyncRunResult> {
  const result: SyncRunResult = { pushed: 0, pulled: 0, applied: 0, conflicts: 0, error: null };
  if (!transport || running) return result;
  running = true;
  try {
    const ts = nowIso();
    const due = (await db.syncQueue.where('status').anyOf('pending', 'failed').toArray())
      .filter((o) => o.nextAttemptAt <= ts)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(0, batchSize);
    if (due.length) {
      try {
        const { acked } = await transport.push(due);
        const ackSet = new Set(acked);
        await db.transaction('rw', db.syncQueue, async () => {
          for (const op of due) {
            if (ackSet.has(op.id)) await db.syncQueue.update(op.id, { status: 'synced', lastError: '' });
          }
        });
        result.pushed = ackSet.size;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await db.transaction('rw', db.syncQueue, async () => {
          for (const op of due) {
            const attempts = op.attempts + 1;
            await db.syncQueue.update(op.id, {
              status: 'failed',
              attempts,
              lastError: msg,
              nextAttemptAt: new Date(now().getTime() + backoffMs(attempts)).toISOString()
            });
          }
        });
        throw e;
      }
    }
    const deviceId = await getDeviceId();
    const cursor = (await getMeta<string>('syncCursor')) ?? null;
    const pulled = await transport.pull(cursor, deviceId);
    result.pulled = pulled.changes.length;
    for (const ch of pulled.changes) {
      const r = await applyRemoteChange(ch);
      if (r === 'applied') result.applied++;
      if (r === 'conflict_local_wins' || r === 'conflict_remote_wins') result.conflicts++;
      if (r === 'conflict_remote_wins') result.applied++;
    }
    await setMeta('syncCursor', pulled.cursor);
    await setMeta('lastSyncAt', nowIso());
    await setMeta('lastSyncError', null);
  } catch (e) {
    result.error = e instanceof Error ? e.message : String(e);
    await setMeta('lastSyncError', result.error);
  } finally {
    running = false;
  }
  return result;
}

interface Versioned {
  id: string;
  updatedAt?: string;
  version?: number;
  deviceId?: string;
}

export function pickWinner<T extends Versioned>(local: T, remote: T): 'local' | 'remote' {
  const lu = local.updatedAt ?? '';
  const ru = remote.updatedAt ?? '';
  if (lu !== ru) return ru > lu ? 'remote' : 'local';
  const lv = local.version ?? 0;
  const rv = remote.version ?? 0;
  if (lv !== rv) return rv > lv ? 'remote' : 'local';
  return (remote.deviceId ?? '') > (local.deviceId ?? '') ? 'remote' : 'local';
}

export type ApplyOutcome = 'applied' | 'skipped_duplicate' | 'skipped_own' | 'unchanged' | 'conflict_local_wins' | 'conflict_remote_wins';

function sameContent(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return JSON.stringify({ ...a, updatedAt: 0, version: 0, deviceId: 0 }) === JSON.stringify({ ...b, updatedAt: 0, version: 0, deviceId: 0 });
}

export async function applyRemoteChange(ch: RemoteChange): Promise<ApplyOutcome> {
  const deviceId = await getDeviceId();
  if (ch.deviceId === deviceId) return 'skipped_own';
  const appliedKey = `applied:${ch.opId}`;
  if (await db.meta.get(appliedKey)) return 'skipped_duplicate';
  const table = db.table(ch.entity);
  const tables = [...new Set([ch.entity, 'meta', 'auditLogs', 'syncQueue', 'records'])];
  return db.transaction('rw', tables, async () => {
    let outcome: ApplyOutcome = 'applied';
    const local = (await table.get(ch.entityId)) as (Versioned & Record<string, unknown>) | undefined;
    const hasPendingLocal = (await db.syncQueue.where('entityId').equals(ch.entityId).toArray()).some((o) => o.status !== 'synced');
    if (ch.op === 'delete') {
      if (local && hasPendingLocal && (local.updatedAt ?? '') > ch.at) {
        outcome = 'conflict_local_wins';
        await audit(null, 'sync.conflict', ch.entity, ch.entityId, local, { remote: 'delete', at: ch.at }, (local.schoolId as string) ?? null, deviceId);
      } else if (local) {
        await table.delete(ch.entityId);
        await audit(null, 'sync.remote_delete', ch.entity, ch.entityId, local, null, (local.schoolId as string) ?? null, deviceId);
      } else outcome = 'unchanged';
    } else {
      const remote = ch.payload as Versioned & Record<string, unknown>;
      if (ch.entity === 'records' && !local) {
        const twin = await db.records.where('[sessionId+studentId]').equals([remote.sessionId as string, remote.studentId as string]).first();
        if (twin) {
          const winner = pickWinner(twin as unknown as Versioned, remote);
          if (winner === 'remote') {
            await db.records.delete(twin.id);
            await db.records.put(remote as never);
            outcome = 'conflict_remote_wins';
          } else outcome = 'conflict_local_wins';
          await audit(null, 'sync.conflict', 'records', twin.id, twin, remote, (remote.schoolId as string) ?? null, deviceId);
          await db.meta.put({ key: appliedKey, value: nowIso() });
          return outcome;
        }
      }
      if (!local) {
        await table.put(remote);
      } else if (sameContent(local, remote)) {
        outcome = 'unchanged';
        if (pickWinner(local, remote) === 'remote') await table.put(remote);
      } else if (pickWinner(local, remote) === 'remote') {
        await table.put(remote);
        outcome = hasPendingLocal ? 'conflict_remote_wins' : 'applied';
        if (hasPendingLocal) await audit(null, 'sync.conflict', ch.entity, ch.entityId, local, remote, (remote.schoolId as string) ?? null, deviceId);
      } else {
        outcome = 'conflict_local_wins';
        await audit(null, 'sync.conflict', ch.entity, ch.entityId, remote, local, (local.schoolId as string) ?? null, deviceId);
      }
    }
    await db.meta.put({ key: appliedKey, value: nowIso() });
    return outcome;
  });
}

export function createMemoryServer(): { transport: (name?: string) => SyncTransport; log: RemoteChange[]; failNext: (n: number) => void } {
  const log: RemoteChange[] = [];
  const seen = new Set<string>();
  let failures = 0;
  return {
    log,
    failNext(n: number) {
      failures = n;
    },
    transport(name = 'Server uji') {
      return {
        name,
        async push(ops: SyncOp[]) {
          if (failures > 0) {
            failures--;
            throw new Error('Server tidak dapat dihubungi');
          }
          for (const op of ops) {
            if (seen.has(op.id)) continue;
            seen.add(op.id);
            log.push({ opId: op.id, entity: op.entity, entityId: op.entityId, op: op.op, payload: op.payload as Record<string, unknown>, deviceId: op.deviceId, at: op.createdAt });
          }
          return { acked: ops.map((o) => o.id) };
        },
        async pull(cursor: string | null, deviceId: string) {
          const start = cursor ? Number(cursor) : 0;
          const changes = log.slice(start).filter((c) => c.deviceId !== deviceId);
          return { changes, cursor: String(log.length) };
        }
      };
    }
  };
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startAutoSync(intervalMs = 30000, onResult?: (r: SyncRunResult) => void): () => void {
  const tick = async () => {
    if (!transport) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const r = await runSync();
    onResult?.(r);
  };
  if (timer) clearInterval(timer);
  timer = setInterval(tick, intervalMs);
  const onOnline = () => void tick();
  if (typeof window !== 'undefined') window.addEventListener('online', onOnline);
  return () => {
    if (timer) clearInterval(timer);
    timer = null;
    if (typeof window !== 'undefined') window.removeEventListener('online', onOnline);
  };
}

export async function exportQueue(): Promise<string> {
  const ops = await db.syncQueue.where('status').anyOf('pending', 'failed').toArray();
  return JSON.stringify({ format: 'SAS-SYNC-QUEUE', exportedAt: nowIso(), deviceId: await getDeviceId(), id: uuid(), ops }, null, 2);
}
