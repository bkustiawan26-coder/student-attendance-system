import { useState } from 'react';
import { Link } from 'react-router-dom';
import { STATUS_KEYS, STATUS_LABEL } from '../../core/types';
import { formatDateLong, formatPercent, todayKey } from '../../core/util';
import { listAcademicYears, listClasses } from '../../services/academic';
import { dashboard } from '../../services/analytics';
import { can } from '../../services/rbac';
import { useApp, useData } from '../state';
import { Icon } from '../components/Icon';
import { Avatar, Bars, Empty, Field, Kpi, Seg } from '../components/ui';

export function DashboardPage() {
  const { ctx, settings } = useApp();
  const [date, setDate] = useState(todayKey());
  const [classId, setClassId] = useState('');
  const [yearId, setYearId] = useState('');
  const [range, setRange] = useState<'day' | 'week' | 'month'>('day');
  const { data: years } = useData(() => listAcademicYears(ctx), [ctx.schoolId]);
  const { data: classes } = useData(() => listClasses(ctx, { academicYearId: yearId || undefined }), [ctx.schoolId, yearId]);
  const { data: d, loading, error } = useData(() => dashboard(ctx, { date, classId: classId || undefined, academicYearId: yearId || undefined }), [ctx.schoolId, date, classId, yearId]);

  const series = d ? (range === 'day' ? d.daily : range === 'week' ? d.weekly : d.monthly) : [];
  const present = d ? d.today.H + d.today.T + d.today.D : 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Dashboard Kehadiran</h1>
          <div className="sub">{formatDateLong(date)}</div>
        </div>
        <div className="row">
          <Link className="btn" to="/laporan"><Icon name="download" />Laporan</Link>
          {can(ctx.user.role, 'session.create') && <Link className="btn primary" to="/sesi"><Icon name="plus" />Mulai Sesi Absensi</Link>}
        </div>
      </div>

      <div className="card" style={{ padding: 14 }}>
        <div className="form-grid">
          <Field label="Tanggal"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value || todayKey())} /></Field>
          <Field label="Tahun ajaran">
            <select className="select" value={yearId} onChange={(e) => { setYearId(e.target.value); setClassId(''); }}>
              <option value="">Tahun ajaran aktif</option>
              {years?.map((y) => <option key={y.id} value={y.id}>{y.name} {y.semester}{y.active ? ' (aktif)' : ''}</option>)}
            </select>
          </Field>
          <Field label="Kelas">
            <select className="select" value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">Semua kelas{classes ? ` (${classes.length})` : ''}</option>
              {classes?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        </div>
      </div>

      {error && <div className="banner bad"><Icon name="warn" />{error}</div>}
      {loading && !d && <div className="muted">Menghitung…</div>}
      {d && (
        <>
          {!d.effectiveDay && (
            <div className="banner info"><Icon name="calendar" /><span>{d.holidayName ? `Hari libur: ${d.holidayName}.` : 'Tanggal ini bukan hari efektif sekolah.'} Pilih tanggal lain untuk melihat rekap harian; grafik dan ranking tetap menampilkan data terbaru.</span></div>
          )}
          <section className="grid kpi" aria-label="Ringkasan">
            <Kpi hero label="Persentase kehadiran" value={formatPercent(d.today.rate)} sub={`${present} dari ${d.today.total} tercatat`} />
            <Kpi label="Total siswa" value={d.totalStudents} sub={`${d.unmarked} belum tercatat`} />
            {STATUS_KEYS.map((k) => (
              <Kpi key={k} label={`● ${STATUS_LABEL[k]}`} color={`var(--c-${k})`} value={d.today[k]} sub={d.today.total ? formatPercent((d.today[k] / d.today.total) * 100) : '—'} />
            ))}
          </section>

          <div className="grid two">
            <section className="card" style={{ gridColumn: 'span 1' }}>
              <div className="card-head">
                <div>
                  <h2>Grafik kehadiran</h2>
                  <span className="small muted">Hadir + terlambat + dispensasi</span>
                </div>
                <Seg value={range} onChange={setRange} label="Rentang grafik" items={[{ id: 'day', label: 'Harian' }, { id: 'week', label: 'Mingguan' }, { id: 'month', label: 'Bulanan' }]} />
              </div>
              <Bars points={series.slice(-10).map((p) => ({ label: p.label, value: p.rate }))} threshold={settings.attendanceThreshold} />
              {d.lowDays.length > 0 && (
                <div className="banner warn"><Icon name="warn" /><span><b>Perhatian:</b> {d.lowDays.length} hari dalam 2 minggu terakhir kehadiran di bawah ambang {settings.attendanceThreshold}% ({d.lowDays.map((p) => p.label).join(', ')}).</span></div>
              )}
            </section>
            <section className="card">
              <div>
                <h2>Status sesi hari ini</h2>
                <span className="small muted">Sesi kedatangan pagi & mapel</span>
              </div>
              <div className="stack">
                <span style={{ flex: d.sessionsToday.verified, background: 'var(--c-H)' }} />
                <span style={{ flex: d.sessionsToday.locked, background: 'var(--accent)' }} />
                <span style={{ flex: d.sessionsToday.open, background: 'var(--c-T)' }} />
                <span style={{ flex: d.classesWithoutMorning.length, background: 'var(--border-strong)' }} />
              </div>
              <div className="col small" style={{ gap: 6 }}>
                <div className="row"><span>Terverifikasi wali kelas</span><span className="spacer" /><b>{d.sessionsToday.verified}</b></div>
                <div className="row"><span>Dikunci</span><span className="spacer" /><b>{d.sessionsToday.locked}</b></div>
                <div className="row"><span>Sedang berlangsung</span><span className="spacer" /><b>{d.sessionsToday.open}</b></div>
                <div className="row" style={{ color: 'var(--c-A)' }}><span>Kelas belum membuka sesi pagi</span><span className="spacer" /><b>{d.classesWithoutMorning.length}</b></div>
              </div>
              {d.classesWithoutMorning.length > 0 && (
                <div className="small muted">{d.classesWithoutMorning.map((c) => c.name).join(', ')}</div>
              )}
            </section>
          </div>

          <div className="grid two">
            <section className="card">
              <div className="card-head"><h2>Ranking kehadiran kelas</h2><span className="small muted">Bulan ini</span></div>
              {d.ranking.length === 0 ? <Empty title="Belum ada data bulan ini" /> : (
                <div className="table-wrap">
                  <table className="t">
                    <thead><tr><th>#</th><th>Kelas</th><th className="hide-sm">Wali kelas</th><th>Siswa</th><th style={{ width: '38%' }}>Kehadiran</th></tr></thead>
                    <tbody>
                      {d.ranking.map((r, i) => (
                        <tr key={r.classRoom.id}>
                          <td className="bold">{i + 1}</td>
                          <td className="bold">{r.classRoom.name}</td>
                          <td className="hide-sm">{r.homeroom}</td>
                          <td>{r.students}</td>
                          <td>
                            <div className="row nowrap" style={{ gap: 8 }}>
                              <div className="hbar"><div style={{ width: `${r.counts.rate}%`, background: r.counts.rate >= settings.attendanceThreshold + 5 ? 'var(--c-H)' : r.counts.rate >= settings.attendanceThreshold ? 'var(--c-T)' : 'var(--c-A)' }} /></div>
                              <b>{formatPercent(r.counts.rate)}</b>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <section className="card">
              <div className="card-head">
                <h2>Perlu perhatian</h2>
                <span className="pill bad">Ambang alpa ≥ {settings.alpaThreshold}×</span>
              </div>
              {d.problems.length === 0 ? <Empty title="Tidak ada siswa bermasalah" icon="check" /> : (
                <div>
                  {d.problems.slice(0, 6).map((p) => (
                    <div key={p.student.id} className="list-item">
                      <Avatar name={p.student.name} photo={p.student.photo} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <b>{p.student.name}</b>
                        <div className="small muted">{p.className} · {p.reasons.join(' · ')}</div>
                      </div>
                      <b className="small" style={{ color: 'var(--c-A)' }}>{formatPercent(p.counts.rate)}</b>
                    </div>
                  ))}
                  {d.problems.length > 6 && <div className="small muted" style={{ paddingTop: 8 }}>+{d.problems.length - 6} siswa lainnya — lihat Laporan ketidakhadiran.</div>}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </>
  );
}
