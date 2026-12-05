import { useEffect, useState } from 'react';
import { todayKey } from '../../core/util';
import { reportFileName, reportToCsv, reportToPdf, reportToXlsx } from '../../services/exporters';
import { buildReport, REPORT_LABEL, type Report, type ReportType } from '../../services/reports';
import { listStudents } from '../../services/people';
import { useApp, useData } from '../state';
import { Icon } from '../components/Icon';
import { Empty, Field } from '../components/ui';
import { saveFile } from '../platform';
import { myClasses } from './SessionsPage';

export function ReportsPage() {
  const { ctx, run } = useApp();
  const family = ctx.user.role === 'siswa' || ctx.user.role === 'orang_tua';
  const [type, setType] = useState<ReportType>(family ? 'per_student' : 'monthly');
  const [refDate, setRefDate] = useState(todayKey());
  const [custom, setCustom] = useState(false);
  const [from, setFrom] = useState(`${todayKey().slice(0, 7)}-01`);
  const [to, setTo] = useState(todayKey());
  const [classId, setClassId] = useState('');
  const [studentId, setStudentId] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const { data: classes } = useData(() => (family ? Promise.resolve([]) : myClasses(ctx)), [ctx.schoolId]);
  const { data: students } = useData(() => listStudents(ctx, { classId: classId || undefined }), [classId, ctx.schoolId]);
  useEffect(() => {
    if (family && students?.length && !studentId) setStudentId(students[0].id);
  }, [family, students, studentId]);

  const generate = () => run(async () => setReport(await buildReport(ctx, { type, refDate, from: custom ? from : undefined, to: custom ? to : undefined, classId: classId || undefined, studentId: studentId || undefined })));
  const types = (Object.keys(REPORT_LABEL) as ReportType[]).filter((t) => !family || t === 'per_student');

  return (
    <>
      <div className="page-head"><div><h1>Laporan Kehadiran</h1><div className="sub">Pilih jenis dan periode, lihat pratinjau, lalu ekspor PDF, Excel atau CSV.</div></div></div>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', alignItems: 'start', gap: 16 }}>
        <section className="card">
          <Field label="Jenis laporan">
            <div className="row" style={{ gap: 6 }}>
              {types.map((t) => (
                <button key={t} type="button" className={`btn sm${type === t ? ' primary' : ''}`} onClick={() => setType(t)}>{REPORT_LABEL[t].replace('Laporan ', '').replace(/^./, (c) => c.toUpperCase())}</button>
              ))}
            </div>
          </Field>
          <label className="check"><input type="checkbox" checked={custom} onChange={(e) => setCustom(e.target.checked)} />Rentang tanggal khusus</label>
          {custom ? (
            <div className="form-grid">
              <Field label="Dari"><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="Sampai"><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            </div>
          ) : (
            <Field label="Tanggal acuan" hint="Periode dihitung otomatis dari tanggal ini (minggu, bulan, semester, atau tahun ajaran)"><input className="input" type="date" value={refDate} onChange={(e) => setRefDate(e.target.value)} /></Field>
          )}
          {!family && (
            <Field label="Kelas">
              <select className="select" value={classId} onChange={(e) => { setClassId(e.target.value); setStudentId(''); }}>
                <option value="">Semua kelas</option>
                {classes?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          )}
          {type === 'per_student' && (
            <Field label="Siswa">
              <select className="select" value={studentId} onChange={(e) => setStudentId(e.target.value)}>
                {!family && <option value="">Pilih siswa…</option>}
                {students?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
          )}
          <button className="btn primary" onClick={generate}><Icon name="file" />Buat pratinjau</button>
          {report && (
            <div className="row">
              <button className="btn" onClick={() => run(async () => saveFile(reportFileName(report, 'pdf'), reportToPdf(report)), 'PDF siap.')}><Icon name="download" />PDF</button>
              <button className="btn" onClick={() => run(async () => saveFile(reportFileName(report, 'xlsx'), await reportToXlsx(report)), 'Excel siap.')}><Icon name="download" />Excel</button>
              <button className="btn" onClick={() => run(async () => saveFile(reportFileName(report, 'csv'), reportToCsv(report)), 'CSV siap.')}><Icon name="download" />CSV</button>
            </div>
          )}
          <span className="small muted">Untuk mencetak, unduh PDF lalu cetak dari aplikasi PDF atau bagikan ke printer.</span>
        </section>

        <section className="card" style={{ gridColumn: 'span 2', minWidth: 0, background: 'var(--surface-3)' }}>
          {!report ? <Empty title="Belum ada pratinjau" icon="file">Atur laporan lalu tekan Buat pratinjau.</Empty> : (
            <article style={{ background: '#fff', color: '#14181f', padding: '28px 26px', borderRadius: 8, boxShadow: 'var(--shadow)', display: 'flex', flexDirection: 'column', gap: 14, overflowX: 'auto' }}>
              <div style={{ textAlign: 'center', borderBottom: '3px double #14181f', paddingBottom: 10 }}>
                <b style={{ fontSize: 16 }}>{report.school.name.toUpperCase()}</b>
                <div className="small" style={{ color: '#5b6660' }}>{[report.school.address, report.school.npsn && `NPSN ${report.school.npsn}`, report.school.phone].filter(Boolean).join(' · ')}</div>
              </div>
              <div style={{ textAlign: 'center' }}><b>{report.title}</b><div className="small" style={{ color: '#5b6660' }}>{report.period.label} · {report.scope}</div></div>
              <div className="row" style={{ gap: 6 }}>
                {report.summary.map((s) => <div key={s.label} style={{ border: '1px solid #d5ddd8', padding: '6px 10px', borderRadius: 6 }}><div className="tiny" style={{ color: '#5b6660' }}>{s.label}</div><b>{s.value}</b></div>)}
              </div>
              {!report.rows.length ? <div className="small" style={{ color: '#5b6660' }}>Tidak ada data pada periode ini.</div> : (
                <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
                  <thead><tr>{report.columns.map((c) => <th key={c} style={{ border: '1px solid #d5ddd8', padding: 5, background: '#f1f4f2', textAlign: 'left' }}>{c}</th>)}</tr></thead>
                  <tbody>
                    {report.rows.slice(0, 300).map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} style={{ border: '1px solid #d5ddd8', padding: 5 }}>{v}</td>)}</tr>)}
                  </tbody>
                </table>
              )}
              {report.rows.length > 300 && <div className="small">… {report.rows.length - 300} baris lainnya ada di file ekspor.</div>}
              <div className="tiny" style={{ color: '#5b6660' }}>{report.legend}</div>
            </article>
          )}
        </section>
      </div>
    </>
  );
}
