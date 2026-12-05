import { useEffect, type ReactNode } from 'react';
import type { AttendanceStatus } from '../../core/types';
import { STATUS_LABEL } from '../../core/types';
import { Icon } from './Icon';

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2 style={{ flex: 1 }}>{title}</h2>
          <button className="btn ghost icon-btn" onClick={onClose} aria-label="Tutup">
            <Icon name="x" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      {label}
      {children}
      {hint && <span className="tiny muted" style={{ fontWeight: 500 }}>{hint}</span>}
    </label>
  );
}

export function Empty({ title, children, icon = 'file' }: { title: string; children?: ReactNode; icon?: string }) {
  return (
    <div className="empty">
      <Icon name={icon} size={28} />
      <b style={{ color: 'var(--text)' }}>{title}</b>
      {children && <div className="small">{children}</div>}
    </div>
  );
}

export function StatusPill({ status }: { status: AttendanceStatus | null }) {
  if (!status) return <span className="pill neutral">Belum</span>;
  return (
    <span className="pill" style={{ background: `var(--bg-${status})`, color: `var(--c-${status})` }}>
      {STATUS_LABEL[status]}
    </span>
  );
}

export const SHORT: Record<AttendanceStatus, string> = { H: 'Hadir', T: 'Telat', I: 'Izin', S: 'Sakit', A: 'Alpa', D: 'Disp' };

export function StatusButtons({ value, onPick, disabled, label }: { value: AttendanceStatus | null; onPick: (s: AttendanceStatus) => void; disabled?: boolean; label: string }) {
  return (
    <div className="status-grid" role="group" aria-label={label}>
      {(['H', 'T', 'I', 'S', 'A', 'D'] as AttendanceStatus[]).map((k) => {
        const on = value === k;
        return (
          <button
            key={k}
            type="button"
            className="status-btn"
            disabled={disabled}
            aria-pressed={on}
            aria-label={STATUS_LABEL[k]}
            onClick={() => onPick(k)}
            style={on ? { background: `var(--c-${k})`, borderColor: `var(--c-${k})`, color: 'var(--surface)' } : { color: `var(--c-${k})` }}
          >
            {SHORT[k]}
          </button>
        );
      })}
    </div>
  );
}

export function Kpi({ label, value, sub, color, hero }: { label: string; value: ReactNode; sub?: ReactNode; color?: string; hero?: boolean }) {
  return (
    <div className={`kpi-tile${hero ? ' hero' : ''}`}>
      <span className="small bold" style={{ color: hero ? 'var(--brand-muted)' : (color ?? 'var(--muted)') }}>{label}</span>
      <span className="v">{value}</span>
      {sub && <span className="small muted">{sub}</span>}
    </div>
  );
}

export function Bars({ points, threshold }: { points: { label: string; value: number }[]; threshold?: number }) {
  if (!points.length) return <Empty title="Belum ada data" />;
  const min = Math.max(0, Math.floor(Math.min(...points.map((p) => p.value), threshold ?? 100) / 5) * 5 - 5);
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="bars" style={{ marginTop: 18 }}>
        {points.map((p, i) => (
          <div
            key={i}
            className={`bar${i === points.length - 1 ? ' last' : ''}${threshold && p.value < threshold && i !== points.length - 1 ? ' low' : ''}`}
            style={{ height: `${Math.max(4, ((p.value - min) / (100 - min)) * 100)}%` }}
            title={`${p.label}: ${p.value}%`}
          >
            <span>{p.value.toFixed(1).replace('.', ',')}</span>
          </div>
        ))}
      </div>
      <div className="bar-labels">
        {points.map((p, i) => (
          <span key={i}>{p.label}</span>
        ))}
      </div>
    </div>
  );
}

export function Avatar({ name, photo }: { name: string; photo?: string }) {
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  return <span className="avatar">{photo ? <img src={photo} alt="" /> : ini}</span>;
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: string }[] }) {
  return (
    <div className="tabs" role="tablist">
      {items.map((it) => (
        <button key={it.id} role="tab" aria-selected={value === it.id} className={value === it.id ? 'on' : ''} onClick={() => onChange(it.id)}>
          {it.label}
        </button>
      ))}
    </div>
  );
}

export function Seg<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: { id: T; label: string }[]; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {items.map((it) => (
        <button key={it.id} type="button" className={value === it.id ? 'on' : ''} aria-pressed={value === it.id} onClick={() => onChange(it.id)}>
          {it.label}
        </button>
      ))}
    </div>
  );
}

export function Confirm({ title, message, confirmLabel = 'Ya, lanjutkan', danger, onConfirm, onClose }: { title: string; message: ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => void | Promise<void>; onClose: () => void }) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Batal</button>
          <button className={`btn ${danger ? 'danger' : 'primary'}`} onClick={async () => { await onConfirm(); onClose(); }}>{confirmLabel}</button>
        </>
      }
    >
      <div>{message}</div>
    </Modal>
  );
}
