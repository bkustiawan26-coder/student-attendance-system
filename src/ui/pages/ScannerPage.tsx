import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import jsQR from 'jsqr';
import type { AttendanceSession, Student } from '../../core/types';
import { STATUS_LABEL } from '../../core/types';
import { hhmm, now } from '../../core/util';
import { getSessionDetail, issueQrToken, markAttendance, scanQr } from '../../services/attendance';
import { useApp } from '../state';
import { Icon } from '../components/Icon';
import { Avatar, StatusPill } from '../components/ui';

type Result = { kind: 'ok' | 'dup' | 'err'; title: string; detail: string; at: number };

export function ScannerPage() {
  const { id = '' } = useParams();
  const { ctx, run, bump } = useApp();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const busyRef = useRef(false);
  const sessionRef = useRef<AttendanceSession | null>(null);
  const [session, setSession] = useState<AttendanceSession | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [className, setClassName] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [recent, setRecent] = useState<{ name: string; status: keyof typeof STATUS_LABEL; at: string }[]>([]);
  const [camError, setCamError] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const [torch, setTorch] = useState(false);
  const [manual, setManual] = useState('');
  const [done, setDone] = useState(0);

  const refresh = useCallback(async () => {
    const d = await getSessionDetail(ctx, id);
    let s = d.session;
    if (s.status === 'open' && (!s.qrToken || !s.qrTokenExpiresAt || new Date(s.qrTokenExpiresAt) <= now())) s = await issueQrToken(ctx, id);
    sessionRef.current = s;
    setSession(s);
    setStudents(d.students.filter((x) => x.classId === s.classId));
    setClassName(d.classRoom.name);
    setDone(d.records.size);
  }, [ctx, id]);

  useEffect(() => {
    refresh().catch((e) => setCamError(e instanceof Error ? e.message : String(e)));
  }, [refresh]);

  useEffect(() => {
    const t = setInterval(() => {
      const s = sessionRef.current;
      setLeft(s?.qrTokenExpiresAt ? Math.max(0, Math.floor((new Date(s.qrTokenExpiresAt).getTime() - Date.now()) / 1000)) : 0);
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const onCode = useCallback(async (code: string) => {
    const s = sessionRef.current;
    if (!s?.qrToken || busyRef.current) return;
    const nowMs = Date.now();
    if (lastRef.current.code === code && nowMs - lastRef.current.at < 4000) return;
    lastRef.current = { code, at: nowMs };
    busyRef.current = true;
    try {
      const r = await scanQr(ctx, s.id, s.qrToken, code);
      navigator.vibrate?.(r.result === 'recorded' ? 80 : [60, 60, 60]);
      if (r.result === 'recorded') {
        setRecent((x) => [{ name: r.student.name, status: r.record.status, at: r.record.recordedAt }, ...x].slice(0, 8));
        setDone((n) => n + 1);
        setResult({ kind: 'ok', title: r.student.name, detail: `${STATUS_LABEL[r.record.status]} · ${hhmm(r.record.recordedAt)}${r.record.minutesLate ? ` · terlambat ${r.record.minutesLate} menit` : ''}`, at: nowMs });
        bump();
      } else {
        setResult({ kind: 'dup', title: r.student.name, detail: `Sudah tercatat ${hhmm(r.record.recordedAt)} (${STATUS_LABEL[r.record.status]}). Pemindaian ganda diabaikan.`, at: nowMs });
      }
    } catch (e) {
      navigator.vibrate?.([200]);
      setResult({ kind: 'err', title: 'Pemindaian ditolak', detail: e instanceof Error ? e.message : String(e), at: nowMs });
    } finally {
      busyRef.current = false;
    }
  }, [ctx, bump]);

  useEffect(() => {
    let raf = 0;
    let stopped = false;
    let lastScan = 0;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Kamera tidak didukung di perangkat ini.');
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        const v = videoRef.current!;
        v.srcObject = stream;
        await v.play();
        const loop = (ts: number) => {
          if (stopped) return;
          if (ts - lastScan > 220 && v.readyState >= 2) {
            lastScan = ts;
            const c = canvasRef.current!;
            const w = 480;
            const h = Math.round((v.videoHeight / v.videoWidth) * w) || 480;
            c.width = w;
            c.height = h;
            const g = c.getContext('2d', { willReadFrequently: true })!;
            g.drawImage(v, 0, 0, w, h);
            const img = g.getImageData(0, 0, w, h);
            const code = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
            if (code?.data) void onCode(code.data);
          }
          raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setCamError(/Permission|NotAllowed/i.test(msg) ? 'Izin kamera ditolak. Aktifkan izin Kamera untuk aplikasi ini di Pengaturan Android, atau gunakan input manual di bawah.' : `Kamera tidak dapat dibuka: ${msg}`);
      }
    })();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch {
      setResult({ kind: 'err', title: 'Senter tidak tersedia', detail: 'Kamera perangkat ini tidak mendukung senter.', at: Date.now() });
    }
  };

  const ql = manual.trim().toLowerCase();
  const matches = ql ? students.filter((s) => s.name.toLowerCase().includes(ql) || s.nis.includes(ql)).slice(0, 5) : [];
  const mm = String(Math.floor(left / 60)).padStart(2, '0');
  const ss = String(left % 60).padStart(2, '0');

  return (
    <>
      <div className="page-head">
        <div className="row nowrap" style={{ gap: 8 }}>
          <Link to={`/sesi/${id}`} className="btn ghost icon-btn" aria-label="Kembali ke daftar"><Icon name="back" /></Link>
          <div>
            <h1>Pindai QR Siswa</h1>
            <div className="sub">{session?.title} · Kelas {className} · {done}/{students.length} tercatat</div>
          </div>
        </div>
        <div className="row">
          <span className={`pill ${left > 60 ? 'ok' : 'warn'}`}><span className="dot" style={{ background: 'currentColor' }} />Token sesi {left > 0 ? `berakhir ${mm}:${ss}` : 'kedaluwarsa'}</span>
          <button className="btn sm" onClick={() => run(async () => { const s = await issueQrToken(ctx, id); sessionRef.current = s; setSession(s); }, 'Token diperpanjang.')}><Icon name="refresh" size={14} />Perpanjang</button>
        </div>
      </div>
      <div className="grid two">
        <div className="col">
          <div className="scanner">
            {camError ? (
              <div className="empty" style={{ color: '#c9dad3' }}><Icon name="warn" size={28} /><span>{camError}</span></div>
            ) : (
              <>
                <video ref={videoRef} playsInline muted />
                <div className="scan-frame" />
                <div className="scan-line" />
              </>
            )}
            <button className="btn icon-btn" aria-label="Nyalakan senter" onClick={toggleTorch} style={{ position: 'absolute', top: 12, right: 12, background: 'rgba(255,255,255,0.12)', color: '#fff', border: 0 }}><Icon name="flash" /></button>
          </div>
          <canvas ref={canvasRef} style={{ display: 'none' }} />
          <span className="small muted">QR hanya berisi ID siswa bertanda tangan. Pencatatan sah hanya selama token sesi guru aktif; perangkat dan waktu tersimpan di audit log ({ctx.deviceId}).</span>
        </div>
        <div className="col">
          {result && (
            <div className="card" style={{ background: result.kind === 'ok' ? 'var(--bg-H)' : result.kind === 'dup' ? 'var(--warn-bg)' : 'var(--bg-A)', borderColor: 'transparent' }}>
              <div className="row nowrap">
                <span className="avatar" style={{ background: result.kind === 'ok' ? 'var(--c-H)' : result.kind === 'dup' ? 'var(--c-T)' : 'var(--c-A)', color: '#fff' }}><Icon name={result.kind === 'ok' ? 'check' : 'warn'} /></span>
                <div><b>{result.title}</b><div className="small">{result.detail}</div></div>
              </div>
            </div>
          )}
          <section className="card">
            <h2>Input manual</h2>
            <label className="search">
              <Icon name="search" size={16} />
              <input className="input" placeholder="Ketik nama atau NIS bila QR tidak tersedia" value={manual} onChange={(e) => setManual(e.target.value)} aria-label="Cari siswa manual" />
            </label>
            {matches.map((s) => (
              <div key={s.id} className="list-item">
                <Avatar name={s.name} photo={s.photo} />
                <div style={{ flex: 1 }}><b>{s.name}</b><div className="tiny muted">NIS {s.nis}</div></div>
                <button
                  className="btn sm primary"
                  onClick={() => run(async () => {
                    const r = await markAttendance(ctx, id, s.id, 'H', { autoLate: true });
                    setRecent((x) => [{ name: s.name, status: r.status, at: r.recordedAt }, ...x].slice(0, 8));
                    setManual('');
                    await refresh();
                  }, `${s.name} dicatat.`)}
                >Catat hadir</button>
              </div>
            ))}
          </section>
          <section className="card">
            <h2>Baru dicatat</h2>
            {!recent.length ? <span className="small muted">Belum ada pemindaian di layar ini.</span> : recent.map((r, i) => (
              <div key={i} className="list-item"><span style={{ flex: 1 }}>{r.name}</span><StatusPill status={r.status} /><span className="small muted">{hhmm(r.at)}</span></div>
            ))}
            <Link className="btn primary" to={`/sesi/${id}`}>Selesai</Link>
          </section>
        </div>
      </div>
    </>
  );
}
