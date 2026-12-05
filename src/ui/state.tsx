import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Ctx, School } from '../core/types';
import { db } from '../core/db';
import { getSettings, DEFAULT_SETTINGS, type SchoolSettings } from '../services/settings';

interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'error';
}

interface AppState {
  ctx: Ctx;
  setCtx: (c: Ctx | null) => void;
  school: School | null;
  settings: SchoolSettings;
  version: number;
  bump: () => void;
  toast: (text: string, kind?: 'ok' | 'error') => void;
  run: <T>(fn: () => Promise<T>, okText?: string) => Promise<T | undefined>;
}

const AppCtx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(AppCtx);
  if (!v) throw new Error('AppCtx missing');
  return v;
}

const ToastCtx = createContext<(text: string, kind?: 'ok' | 'error') => void>(() => {});

export function useToast() {
  return useContext(ToastCtx);
}

export function ToastHost({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: string, kind: 'ok' | 'error' = 'ok') => {
    const id = ++seq.current;
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 5000 : 2800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-wrap" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast${t.kind === 'error' ? ' error' : ''}`}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function AppProvider({ ctx, setCtx, children }: { ctx: Ctx; setCtx: (c: Ctx | null) => void; children: ReactNode }) {
  const toast = useToast();
  const [version, setVersion] = useState(0);
  const [school, setSchool] = useState<School | null>(null);
  const [settings, setSettings] = useState<SchoolSettings>(DEFAULT_SETTINGS);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let alive = true;
    (async () => {
      if (!ctx.schoolId) return;
      const s = await db.schools.get(ctx.schoolId);
      const st = await getSettings(ctx.schoolId);
      if (alive) {
        setSchool(s ?? null);
        setSettings(st);
      }
    })();
    return () => {
      alive = false;
    };
  }, [ctx.schoolId, version]);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, okText?: string): Promise<T | undefined> => {
      try {
        const r = await fn();
        if (okText) toast(okText);
        bump();
        return r;
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e), 'error');
        return undefined;
      }
    },
    [toast, bump]
  );
  return <AppCtx.Provider value={{ ctx, setCtx, school, settings, version, bump, toast, run }}>{children}</AppCtx.Provider>;
}

export function useData<T>(fn: () => Promise<T>, deps: unknown[] = []): { data: T | undefined; loading: boolean; error: string | null; reload: () => void } {
  const { version } = useApp();
  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    fn()
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [version, tick, ...deps]);
  return { data, loading, error, reload: () => setTick((t) => t + 1) };
}
