import { describe, expect, it } from 'vitest';
import { db } from '../src/core/db';
import { changePassword, isSetupDone, login, logout, restoreSession, setupFirstRun } from '../src/services/auth';
import { at, bootstrap, PW } from './helpers';

describe('Authentication', () => {
  it('first-run setup creates a hashed super admin, school and active academic year', async () => {
    const { superCtx, schoolId } = await bootstrap();
    expect(await isSetupDone()).toBe(true);
    const user = await db.users.get(superCtx.user.id);
    expect(user!.role).toBe('super_admin');
    expect(user!.passwordHash).not.toContain(PW);
    expect(user!.salt.length).toBeGreaterThan(10);
    expect(await db.schools.get(schoolId)).toBeTruthy();
    expect((await db.academicYears.where('schoolId').equals(schoolId).toArray()).filter((y) => y.active)).toHaveLength(1);
    await expect(setupFirstRun({ school: { name: 'X', level: 'SD', npsn: '', address: '', phone: '', headmaster: '' }, admin: { name: 'X', username: 'xx1', password: PW } })).rejects.toThrow(/sudah dikonfigurasi/);
  });

  it('logs in with correct credentials and rejects wrong ones', async () => {
    await bootstrap();
    const ctx = await login('SUPER', PW);
    expect(ctx.user.username).toBe('super');
    await expect(login('super', 'salah12345')).rejects.toThrow(/salah/);
    await expect(login('nobody', PW)).rejects.toThrow(/salah/);
  });

  it('locks the account after 5 failed attempts, then unlocks after 5 minutes', async () => {
    await bootstrap();
    for (let i = 0; i < 5; i++) await expect(login('super', 'wrongpass1')).rejects.toThrow();
    await expect(login('super', PW)).rejects.toThrow(/Terlalu banyak/);
    at('2026-12-07T06:36:00');
    expect((await login('super', PW)).user.username).toBe('super');
  });

  it('restores a valid session and expires it after 12 hours; logout clears it', async () => {
    await bootstrap();
    await login('super', PW);
    expect(await restoreSession()).not.toBeNull();
    at('2026-12-07T19:00:00');
    expect(await restoreSession()).toBeNull();
    at('2026-12-07T20:00:00');
    const ctx = await login('super', PW);
    await logout(ctx);
    expect(await restoreSession()).toBeNull();
  });

  it('enforces password policy and supports password change', async () => {
    const { superCtx } = await bootstrap();
    await expect(changePassword(superCtx, PW, 'short')).rejects.toThrow(/minimal 8/);
    await expect(changePassword(superCtx, PW, 'abcdefghij')).rejects.toThrow(/huruf dan angka/);
    await expect(changePassword(superCtx, 'wrongold1', 'newpass123')).rejects.toThrow(/lama salah/);
    await changePassword(superCtx, PW, 'newpass123');
    await expect(login('super', PW)).rejects.toThrow();
    expect((await login('super', 'newpass123')).user.role).toBe('super_admin');
  });

  it('records login activity in the audit log without password data', async () => {
    await bootstrap();
    await login('super', PW);
    const logs = await db.auditLogs.toArray();
    expect(logs.some((l) => l.action === 'auth.login')).toBe(true);
    expect(JSON.stringify(logs)).not.toContain('passwordHash');
  });
});
