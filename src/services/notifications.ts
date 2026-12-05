import { db } from '../core/db';
import type { AppNotification, AttendanceRecord, AttendanceStatus, Ctx, NotificationChannel, Student, User } from '../core/types';
import { STATUS_LABEL } from '../core/types';
import { hhmm, uuid } from '../core/util';
import { commit, TX_BASE } from './base';
import { parentUsersOf } from './people';
import { activeSchool, requirePermission } from './rbac';
import { getSettings } from './settings';

export interface OutgoingMessage {
  schoolId: string;
  recipient: User;
  studentId: string | null;
  type: string;
  title: string;
  body: string;
}

export interface DeliveryResult {
  status: 'sent' | 'skipped' | 'failed';
  note: string;
}

export interface NotificationProvider {
  channel: NotificationChannel;
  name: string;
  description: string;
  isConfigured(): boolean;
  send(msg: OutgoingMessage): Promise<DeliveryResult>;
}

class InAppProvider implements NotificationProvider {
  channel: NotificationChannel = 'in_app';
  name = 'Notifikasi dalam aplikasi';
  description = 'Tersimpan di perangkat dan tampil di menu Notifikasi penerima.';
  isConfigured(): boolean {
    return true;
  }
  async send(): Promise<DeliveryResult> {
    return { status: 'sent', note: '' };
  }
}

class NotConfiguredProvider implements NotificationProvider {
  constructor(public channel: NotificationChannel, public name: string, public description: string) {}
  isConfigured(): boolean {
    return false;
  }
  async send(): Promise<DeliveryResult> {
    return { status: 'skipped', note: `${this.name} belum dikonfigurasi` };
  }
}

const registry = new Map<NotificationChannel, NotificationProvider>();

export function registerProvider(p: NotificationProvider): void {
  registry.set(p.channel, p);
}

export function listProviders(): NotificationProvider[] {
  return [...registry.values()];
}

export function resetProviders(): void {
  registry.clear();
  registerProvider(new InAppProvider());
  registerProvider(new NotConfiguredProvider('push', 'Push notification', 'Butuh server dan Firebase Cloud Messaging. Disiapkan untuk versi tersinkron.'));
  registerProvider(new NotConfiguredProvider('whatsapp', 'WhatsApp API', 'Butuh akun WhatsApp Business API (mis. gateway resmi). Tambahkan provider saat tersedia.'));
  registerProvider(new NotConfiguredProvider('email', 'Email', 'Butuh server SMTP atau layanan email. Tambahkan provider saat tersedia.'));
}

resetProviders();

export function attendanceMessage(student: Student, status: AttendanceStatus, at: string, previous: AttendanceStatus | null, minutesLate: number): { type: string; title: string; body: string } {
  const first = student.name.split(' ')[0];
  if (previous && previous !== status) {
    return {
      type: 'attendance.changed',
      title: `Status absensi ${first} diperbarui`,
      body: `${student.name}: ${STATUS_LABEL[previous]} → ${STATUS_LABEL[status]}.`
    };
  }
  const map: Record<AttendanceStatus, string> = {
    H: `${student.name} tercatat hadir pukul ${hhmm(at)}.`,
    T: `${student.name} terlambat ${minutesLate} menit (tercatat ${hhmm(at)}).`,
    I: `${student.name} tercatat izin hari ini.`,
    S: `${student.name} tercatat sakit hari ini.`,
    A: `${student.name} tidak hadir tanpa keterangan (alpa).`,
    D: `${student.name} mendapat dispensasi hari ini.`
  };
  return { type: `attendance.${status}`, title: `${first}: ${STATUS_LABEL[status]}`, body: map[status] };
}

export async function dispatch(ctx: Ctx | null, msg: OutgoingMessage): Promise<void> {
  const deviceId = ctx?.deviceId ?? '';
  for (const p of registry.values()) {
    let res: DeliveryResult;
    try {
      res = await p.send(msg);
    } catch (e) {
      res = { status: 'failed', note: e instanceof Error ? e.message : String(e) };
    }
    if (p.channel !== 'in_app' && res.status === 'skipped') continue;
    const n: AppNotification = {
      id: uuid(),
      createdAt: '',
      updatedAt: '',
      version: 0,
      deviceId: '',
      schoolId: msg.schoolId,
      recipientUserId: msg.recipient.id,
      studentId: msg.studentId,
      channel: p.channel,
      type: msg.type,
      title: msg.title,
      body: msg.body,
      deliveryStatus: res.status,
      deliveryNote: res.note,
      readAt: null
    };
    await db.transaction('rw', [db.notifications, ...TX_BASE], () => commit(ctx, 'notifications', n, null, 'notification.create', deviceId));
  }
}

export async function notifyAttendance(ctx: Ctx, record: AttendanceRecord, previous: AttendanceStatus | null): Promise<void> {
  const settings = await getSettings(record.schoolId);
  if (!previous && !settings.notifyStatuses.includes(record.status)) return;
  const student = await db.students.get(record.studentId);
  if (!student) return;
  const recipients = await parentUsersOf(student.id);
  const m = attendanceMessage(student, record.status, record.recordedAt, previous, record.minutesLate);
  for (const r of recipients) await dispatch(ctx, { schoolId: record.schoolId, recipient: r, studentId: student.id, ...m });
}

export async function notifyUsers(ctx: Ctx, users: User[], msg: { type: string; title: string; body: string; studentId?: string | null }): Promise<void> {
  const schoolId = activeSchool(ctx);
  for (const u of users) await dispatch(ctx, { schoolId, recipient: u, studentId: msg.studentId ?? null, type: msg.type, title: msg.title, body: msg.body });
}

export async function listMyNotifications(ctx: Ctx): Promise<AppNotification[]> {
  requirePermission(ctx, 'notification.view');
  const list = await db.notifications.where('recipientUserId').equals(ctx.user.id).toArray();
  return list.filter((n) => n.channel === 'in_app').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function listNotificationLog(ctx: Ctx, limit = 200): Promise<AppNotification[]> {
  requirePermission(ctx, 'audit.view');
  const schoolId = activeSchool(ctx);
  const list = await db.notifications.where('schoolId').equals(schoolId).toArray();
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}

export async function markRead(ctx: Ctx, ids: string[]): Promise<void> {
  const ts = new Date().toISOString();
  await db.transaction('rw', db.notifications, async () => {
    for (const id of ids) {
      const n = await db.notifications.get(id);
      if (n && n.recipientUserId === ctx.user.id && !n.readAt) await db.notifications.update(id, { readAt: ts });
    }
  });
}

export async function unreadCount(ctx: Ctx): Promise<number> {
  const list = await db.notifications.where('recipientUserId').equals(ctx.user.id).toArray();
  return list.filter((n) => n.channel === 'in_app' && !n.readAt).length;
}
