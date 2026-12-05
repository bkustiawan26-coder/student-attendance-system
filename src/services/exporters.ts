import Papa from 'papaparse';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Report } from './reports';
import { formatDateLong, toDateKey } from '../core/util';

export function reportFileName(r: Report, ext: string): string {
  const scope = r.scope.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
  return `${r.type}_${r.period.from}_${r.period.to}_${scope || 'semua'}.${ext}`;
}

function headerLines(r: Report): string[][] {
  return [
    [r.school.name],
    [r.title],
    [`Periode: ${r.period.label}`],
    [`Cakupan: ${r.scope}`],
    ...r.summary.map((s) => [s.label, s.value]),
    []
  ];
}

export function reportToCsv(r: Report): string {
  const data = [...headerLines(r), r.columns, ...r.rows.map((row) => row.map(String)), [], [r.legend]];
  return '﻿' + Papa.unparse(data, { newline: '\r\n' });
}

export async function reportToXlsx(r: Report): Promise<Uint8Array> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Student Attendance System';
  wb.created = new Date(r.generatedAt);
  const ws = wb.addWorksheet('Laporan');
  const width = Math.max(r.columns.length, 2);
  const title = (text: string, size: number, bold = true) => {
    const row = ws.addRow([text]);
    ws.mergeCells(row.number, 1, row.number, width);
    row.getCell(1).font = { bold, size };
    row.getCell(1).alignment = { horizontal: 'center' };
  };
  title(r.school.name.toUpperCase(), 14);
  title([r.school.address, r.school.npsn ? `NPSN ${r.school.npsn}` : '', r.school.phone].filter(Boolean).join(' · ') || ' ', 10, false);
  ws.addRow([]);
  title(r.title, 12);
  title(`${r.period.label} · ${r.scope}`, 10, false);
  ws.addRow([]);
  for (const s of r.summary) {
    const row = ws.addRow([s.label, s.value]);
    row.getCell(1).font = { bold: true };
  }
  ws.addRow([]);
  const header = ws.addRow(r.columns);
  header.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2A24' } };
    c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  });
  for (const row of r.rows) {
    const added = ws.addRow(row);
    added.eachCell((c) => {
      c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
    });
  }
  ws.addRow([]);
  ws.addRow([r.legend]);
  ws.columns.forEach((col, i) => {
    const values = [r.columns[i] ?? '', ...r.rows.map((row) => String(row[i] ?? ''))];
    col.width = Math.min(40, Math.max(6, ...values.map((v) => v.length + 2)));
  });
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}

export function reportToPdf(r: Report): Uint8Array {
  const landscape = r.columns.length > 8;
  const doc = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(r.school.name.toUpperCase(), pageW / 2, 16, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const info = [r.school.address, r.school.npsn ? `NPSN ${r.school.npsn}` : '', r.school.phone].filter(Boolean).join(' · ');
  if (info) doc.text(info, pageW / 2, 21, { align: 'center' });
  doc.setLineWidth(0.6);
  doc.line(14, 24, pageW - 14, 24);
  doc.setLineWidth(0.2);
  doc.line(14, 25, pageW - 14, 25);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(r.title, pageW / 2, 32, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`${r.period.label} · ${r.scope}`, pageW / 2, 37, { align: 'center' });
  autoTable(doc, {
    startY: 42,
    head: [r.summary.map((s) => s.label)],
    body: [r.summary.map((s) => s.value)],
    theme: 'grid',
    styles: { fontSize: 8, halign: 'center' },
    headStyles: { fillColor: [241, 244, 242], textColor: [20, 24, 31] }
  });
  const afterSummary = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  autoTable(doc, {
    startY: afterSummary + 5,
    head: [r.columns],
    body: r.rows.map((row) => row.map(String)),
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 1.5 },
    headStyles: { fillColor: [15, 42, 36], textColor: 255 },
    alternateRowStyles: { fillColor: [248, 250, 249] }
  });
  let y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  const pageH = doc.internal.pageSize.getHeight();
  if (y > pageH - 50) {
    doc.addPage();
    y = 20;
  }
  doc.setFontSize(7.5);
  doc.text(r.legend, 14, y);
  y += 10;
  doc.setFontSize(9);
  const dateLine = formatDateLong(toDateKey(new Date(r.generatedAt)));
  doc.text('Mengetahui,', 30, y);
  doc.text('Kepala Sekolah', 30, y + 5);
  doc.text(dateLine, pageW - 80, y);
  doc.text(r.signer.rightTitle, pageW - 80, y + 5);
  doc.text(r.signer.left || '(.................................)', 30, y + 28);
  doc.text(r.signer.right || '(.................................)', pageW - 80, y + 28);
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(7);
    doc.text(`Dibuat ${new Date(r.generatedAt).toLocaleString('id-ID')} oleh ${r.generatedBy} · Halaman ${i}/${pages}`, 14, pageH - 8);
  }
  return new Uint8Array(doc.output('arraybuffer'));
}
