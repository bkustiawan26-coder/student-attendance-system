import { describe, expect, it } from 'vitest';
import { AttendanceDB, db, useDatabase } from '../src/core/db';
import { setMeta } from '../src/services/base';
import { createSession, markAttendance } from '../src/services/attendance';
import { applyRemoteChange, backoffMs, createMemoryServer, pickWinner, runSync, setTransport, syncStatus } from '../src/services/sync';
import { at, world } from './helpers';

describe('Offline mode', () => {
  it('works fully without a server: data saved locally and every change queued with a UUID', async () => {
    setTransport(null);
    const w = await world();
    const s = await createSession(w.guru, { classId: w.classA, type: 'pagi' });
    const r = await markAttendance(w.guru, s.id, w.studentsA[0], 'H');
    expect(await db.records.get(r.id)).toBeTruthy();
    const ops = await db.syncQueue.where('entityId').equals(r.id).toArray();
    expect(ops).toHaveLength(1);
    expect(ops[0].id).toMatch(/^[0-9a-f-]{36}$/);
    const st = await syncStatus();
    expect(st.configured).toBe(false);
    expect(st.pending).toBeGreaterThan(10);
    const res = await runSync();
    expect(res.pushed).toBe(0);
    expect((await syncStatus()).pending).toBe(st.pending);
  });
});

describe('Synchronization', () => {
  it('retries with backoff when the server fails and never deletes local data', async () => {
    const w = await world();
    const server = createMemoryServer();
    setTransport(server.transport());
    const s = await createSession(w.guru, { classId: w.classA, type: 'pagi' });
    const r = await markAttendance(w.guru, s.id, w.studentsA[0], 'H');
    server.failNext(1);
    const fail = await runSync();
    expect(fail.error).toMatch(/tidak dapat dihubungi/);
    const failed = await db.syncQueue.where('status').equals('failed').toArray();
    expect(failed.length).toBeGreaterThan(0);
    expect(failed[0].attempts).toBe(1);
    expect(await db.records.get(r.id)).toBeTruthy();
    expect(backoffMs(1)).toBe(5000);
    expect(backoffMs(20)).toBe(600000);
    const early = await runSync();
    expect(early.pushed).toBe(0);
    at('2026-12-07T06:31:00');
    const ok = await runSync();
    expect(ok.error).toBeNull();
    expect(ok.pushed).toBe(failed.length);
    expect((await syncStatus()).failed).toBe(0);
    setTransport(null);
  });

  it('is idempotent: re-pushing and re-applying the same operation records it once', async () => {
    const w = await world();
    const server = createMemoryServer();
    const t = server.transport();
    const s = await createSession(w.guru, { classId: w.classA, type: 'pagi' });
    await markAttendance(w.guru, s.id, w.studentsA[0], 'H');
    const ops = await db.syncQueue.toArray();
    await t.push(ops);
    await t.push(ops);
    expect(server.log).toHaveLength(ops.length);
    const remote = { opId: 'op-1', entity: 'records' as const, entityId: 'rec-x', op: 'upsert' as const, payload: { id: 'rec-x', schoolId: w.schoolId, sessionId: s.id, studentId: w.studentsA[3], status: 'S', updatedAt: '2026-12-07T06:40:00.000Z', version: 1, deviceId: 'DEV-OTHER' }, deviceId: 'DEV-OTHER', at: '2026-12-07T06:40:00.000Z' };
    expect(await applyRemoteChange(remote)).toBe('applied');
    expect(await applyRemoteChange(remote)).toBe('skipped_duplicate');
    expect(await db.records.where('studentId').equals(w.studentsA[3]).count()).toBe(1);
  });

  it('syncs between two devices and resolves conflicts consistently with an audit trail', async () => {
    const w = await world();
    const devA = db;
    const server = createMemoryServer();
    setTransport(server.transport());
    await runSync();
    const devB = new AttendanceDB(`devB-${Math.random()}`);
    useDatabase(devB);
    await setMeta('deviceId', 'DEV-B');
    await runSync();
    expect(await devB.students.count()).toBe(8);
    const sessionB = (await devB.sessions.count());
    expect(sessionB).toBe(0);

    useDatabase(devA);
    const s = await createSession(w.guru, { classId: w.classA, type: 'pagi' });
    await markAttendance(w.guru, s.id, w.studentsA[0], 'H');
    await runSync();

    useDatabase(devB);
    await runSync();
    const recB = await devB.records.where('studentId').equals(w.studentsA[0]).first();
    expect(recB!.status).toBe('H');

    at('2026-12-07T06:45:00');
    await devB.records.put({ ...recB!, status: 'S', updatedAt: '2026-12-07T06:45:00.000Z', version: recB!.version + 1, deviceId: 'DEV-B' });
    await devB.syncQueue.add({ id: crypto.randomUUID(), schoolId: w.schoolId, entity: 'records', entityId: recB!.id, op: 'upsert', payload: { ...recB!, status: 'S', updatedAt: '2026-12-07T06:45:00.000Z', version: recB!.version + 1, deviceId: 'DEV-B' }, createdAt: '2026-12-07T06:45:00.000Z', status: 'pending', attempts: 0, lastError: '', nextAttemptAt: '2026-12-07T06:45:00.000Z', deviceId: 'DEV-B' });

    useDatabase(devA);
    at('2026-12-07T06:50:00');
    await markAttendance(w.guru, s.id, w.studentsA[0], 'I');

    useDatabase(devB);
    await runSync();
    useDatabase(devA);
    const res = await runSync();
    expect(res.conflicts).toBe(1);
    expect((await devA.records.where('studentId').equals(w.studentsA[0]).first())!.status).toBe('I');
    expect((await devA.auditLogs.toArray()).some((l) => l.action === 'sync.conflict')).toBe(true);

    useDatabase(devB);
    await runSync();
    expect((await devB.records.where('studentId').equals(w.studentsA[0]).first())!.status).toBe('I');
    useDatabase(devA);
    setTransport(null);
  });

  it('merges two different records for the same student and session into one', async () => {
    const w = await world();
    const s = await createSession(w.guru, { classId: w.classA, type: 'pagi' });
    const local = await markAttendance(w.guru, s.id, w.studentsA[1], 'H');
    const out = await applyRemoteChange({
      opId: 'twin-1', entity: 'records', entityId: 'other-device-record', op: 'upsert', deviceId: 'DEV-Z', at: '2026-12-07T07:00:00.000Z',
      payload: { ...local, id: 'other-device-record', status: 'A', updatedAt: '2026-12-07T07:00:00.000Z', deviceId: 'DEV-Z' }
    });
    expect(out).toBe('conflict_remote_wins');
    const recs = await db.records.where('[sessionId+studentId]').equals([s.id, w.studentsA[1]]).toArray();
    expect(recs).toHaveLength(1);
    expect(recs[0].status).toBe('A');
  });

  it('picks winners deterministically', () => {
    expect(pickWinner({ id: '1', updatedAt: 'b' }, { id: '1', updatedAt: 'a' })).toBe('local');
    expect(pickWinner({ id: '1', updatedAt: 'a', version: 1 }, { id: '1', updatedAt: 'a', version: 2 })).toBe('remote');
    expect(pickWinner({ id: '1', updatedAt: 'a', version: 1, deviceId: 'A' }, { id: '1', updatedAt: 'a', version: 1, deviceId: 'B' })).toBe('remote');
    expect(pickWinner({ id: '1', updatedAt: 'a', version: 1, deviceId: 'B' }, { id: '1', updatedAt: 'a', version: 1, deviceId: 'A' })).toBe('local');
  });
});
