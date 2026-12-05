import Papa from 'papaparse';
import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import { db } from '../core/db';
import type { Ctx, Student } from '../core/types';
import { AppError } from '../core/util';
import { listClasses } from './academic';
import { studentQrPayload } from './attendance';
import { listStudents, saveStudent, type StudentFilter, type StudentInput } from './people';
import { activeSchool, requirePermission } from './rbac';

export const STUDENT_COLUMNS = ['nis', 'nisn', 'nama', 'jenis_kelamin', 'tanggal_lahir', 'kelas', 'nama_orang_tua', 'kontak_wali', 'alamat', 'status'];

export function studentTemplateCsv(): string {
  return '﻿' + Papa.unparse([STUDENT_COLUMNS, ['2526001', '0112345678', 'Contoh Nama Siswa', 'L', '2013-05-17', '7A', 'Nama Orang Tua', '081234567890', 'Alamat lengkap', 'active']]);
}

export async function exportStudentsCsv(ctx: Ctx, f: StudentFilter = {}): Promise<string> {
  const students = await listStudents(ctx, f);
  const classes = new Map((await listClasses(ctx, { all: true })).map((c) => [c.id, c.name]));
  const rows = students.map((s) => [s.nis, s.nisn, s.name, s.gender, s.birthDate, classes.get(s.classId ?? '') ?? '', s.parentName, s.parentPhone, s.address, s.status]);
  return '﻿' + Papa.unparse([STUDENT_COLUMNS, ...rows]);
}

export async function parseStudentFile(name: string, bytes: Uint8Array): Promise<Record<string, string>[]> {
  const lower = name.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) throw new AppError('invalid_file', 'File Excel kosong.');
    const header: string[] = [];
    const out: Record<string, string>[] = [];
    ws.eachRow((row, idx) => {
      const values = (row.values as unknown[]).slice(1).map((v) => {
        if (v instanceof Date) return v.toISOString().slice(0, 10);
        if (v && typeof v === 'object' && 'text' in (v as Record<string, unknown>)) return String((v as { text: string }).text);
        return v === null || v === undefined ? '' : String(v);
      });
      if (idx === 1) header.push(...values.map((h) => h.trim().toLowerCase()));
      else out.push(Object.fromEntries(header.map((h, i) => [h, (values[i] ?? '').trim()])));
    });
    return out;
  }
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = new TextDecoder().decode(bytes).replace(/^﻿/, '');
    const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase() });
    return parsed.data.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? '').trim()])));
  }
  throw new AppError('invalid_file', 'Format file harus .csv atau .xlsx.');
}

export interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  errors: { row: number; message: string }[];
}

export async function importStudents(ctx: Ctx, rows: Record<string, string>[], opts: { updateExisting: boolean }): Promise<ImportResult> {
  requirePermission(ctx, 'student.write');
  const schoolId = activeSchool(ctx);
  const classes = await listClasses(ctx);
  const byName = new Map(classes.map((c) => [c.name.toLowerCase(), c.id]));
  const res: ImportResult = { created: 0, updated: 0, skipped: 0, errors: [] };
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rowNo = i + 2;
    try {
      const nis = (r.nis ?? '').trim();
      if (seen.has(nis)) throw new AppError('duplicate', `NIS ${nis} muncul lebih dari sekali di file.`);
      seen.add(nis);
      const className = (r.kelas ?? '').trim().toLowerCase();
      const classId = className ? byName.get(className) : null;
      if (className && !classId) throw new AppError('invalid', `Kelas "${r.kelas}" tidak ditemukan di tahun ajaran aktif.`);
      const g = (r.jenis_kelamin ?? r.jk ?? '').trim().toUpperCase();
      const gender = g.startsWith('P') ? 'P' : g.startsWith('L') ? 'L' : (g as 'L');
      const existing = nis ? await db.students.where('[schoolId+nis]').equals([schoolId, nis]).first() : undefined;
      if (existing && !opts.updateExisting) {
        res.skipped++;
        continue;
      }
      const status = (['active', 'inactive', 'archived'].includes(r.status) ? r.status : existing?.status ?? 'active') as Student['status'];
      const input: StudentInput = {
        id: existing?.id,
        nis,
        nisn: r.nisn ?? '',
        name: r.nama ?? r.name ?? '',
        gender,
        birthDate: r.tanggal_lahir ?? '',
        classId: classId ?? existing?.classId ?? null,
        parentName: r.nama_orang_tua ?? '',
        parentPhone: r.kontak_wali ?? '',
        address: r.alamat ?? '',
        status
      };
      await saveStudent(ctx, input);
      if (existing) res.updated++;
      else res.created++;
    } catch (e) {
      res.errors.push({ row: rowNo, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return res;
}

export async function studentCardsPdf(ctx: Ctx, studentIds: string[]): Promise<Uint8Array> {
  requirePermission(ctx, 'student.read');
  const schoolId = activeSchool(ctx);
  const school = await db.schools.get(schoolId);
  if (!school) throw new AppError('not_found', 'Sekolah tidak ditemukan.');
  const classes = new Map((await listClasses(ctx, { all: true })).map((c) => [c.id, c.name]));
  const students = (await Promise.all(studentIds.map((id) => db.students.get(id)))).filter((s): s is Student => !!s && s.schoolId === schoolId);
  if (!students.length) throw new AppError('invalid', 'Pilih minimal satu siswa.');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const cardW = 85.6;
  const cardH = 54;
  const marginX = (210 - cardW * 2 - 8) / 2;
  const marginY = 14;
  for (let i = 0; i < students.length; i++) {
    const s = students[i];
    const pos = i % 10;
    if (i > 0 && pos === 0) doc.addPage();
    const x = marginX + (pos % 2) * (cardW + 8);
    const y = marginY + Math.floor(pos / 2) * (cardH + 2);
    doc.setDrawColor(200);
    doc.setFillColor(15, 42, 36);
    doc.roundedRect(x, y, cardW, cardH, 3, 3, 'F');
    doc.setTextColor(159, 189, 178);
    doc.setFontSize(6.5);
    doc.text('KARTU SISWA', x + 5, y + 7);
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(8);
    doc.text(school.name.slice(0, 42), x + 5, y + 11.5);
    doc.setFontSize(10.5);
    doc.setFont('helvetica', 'bold');
    doc.text(doc.splitTextToSize(s.name, 46).slice(0, 2), x + 5, y + 22);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(201, 218, 211);
    doc.text(`NIS ${s.nis}${s.nisn ? ` · NISN ${s.nisn}` : ''}`, x + 5, y + 36);
    doc.text(`Kelas ${classes.get(s.classId ?? '') ?? '-'}`, x + 5, y + 41);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x + cardW - 33, y + 14, 29, 29, 2, 2, 'F');
    const payload = await studentQrPayload(s, school);
    const dataUrl = await QRCode.toDataURL(payload, { margin: 0, width: 240, errorCorrectionLevel: 'M' });
    doc.addImage(dataUrl, 'PNG', x + cardW - 31.5, y + 15.5, 26, 26);
    doc.setFontSize(5.5);
    doc.setTextColor(159, 189, 178);
    doc.text('Pindai saat sesi absensi dibuka guru', x + 5, y + cardH - 4);
  }
  return new Uint8Array(doc.output('arraybuffer'));
}

export async function studentQrDataUrl(ctx: Ctx, studentId: string): Promise<string> {
  const s = await db.students.get(studentId);
  if (!s) throw new AppError('not_found', 'Siswa tidak ditemukan.');
  const school = await db.schools.get(s.schoolId);
  if (!school || s.schoolId !== activeSchool(ctx)) throw new AppError('forbidden', 'Tidak diizinkan.');
  return QRCode.toDataURL(await studentQrPayload(s, school), { margin: 1, width: 320 });
}
