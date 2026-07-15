/**
 * TOAST SYSTEM — for TRANSIENT, ACTION-SCOPED errors.
 *
 * Choosing a presentation channel is a severity/scope decision:
 *   • The error concerns ONE FIELD          → inline, next to the field.
 *   • The error concerns ONE ACTION (save,
 *     delete) and the page is still valid   → toast, with a Retry action.
 *   • The error concerns a WHOLE SECTION's
 *     data                                  → replace the section with a fallback.
 * Anti-pattern: toasting a critical data-load failure — the toast fades
 * away and the user is left staring at an empty page with no explanation.
 */

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

export interface ToastItem {
  id: number;
  title: string;
  message: string;
  tone: 'info' | 'warning' | 'error' | 'success';
  /** Optional action button (e.g. Retry). */
  actionLabel?: string;
  onAction?: () => void;
  /** Optional live countdown (429 Retry-After UX). */
  countdownMs?: number;
}

interface ToastApi {
  push: (toast: Omit<ToastItem, 'id'>) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside <ToastProvider>');
  return api;
}

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  const push = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = nextId++;
    setToasts((t) => [...t, { ...toast, id }]);
    // Auto-dismiss; errors with actions linger longer than info.
    const ttl = toast.countdownMs ? toast.countdownMs + 1500 : toast.actionLabel ? 8000 : 5000;
    setTimeout(() => dismiss(id), ttl);
  }, [dismiss]);

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <ToastCard key={t.id} toast={t} onDismiss={() => dismiss(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastCard({ toast, onDismiss }: { toast: ToastItem; onDismiss: () => void }) {
  const [remaining, setRemaining] = useState(toast.countdownMs ?? 0);
  const done = useRef(false);

  useEffect(() => {
    if (!toast.countdownMs) return;
    const started = Date.now();
    const id = setInterval(() => {
      const left = Math.max(0, toast.countdownMs! - (Date.now() - started));
      setRemaining(left);
      if (left === 0 && !done.current) {
        done.current = true;
        clearInterval(id);
      }
    }, 250);
    return () => clearInterval(id);
  }, [toast.countdownMs]);

  return (
    <div className={`toast toast-${toast.tone}`} role="status">
      <div className="toast-body">
        <strong>{toast.title}</strong>
        <span className="small">
          {toast.message}
          {toast.countdownMs !== undefined && remaining > 0 && (
            <> Retrying in <b>{Math.ceil(remaining / 1000)}s</b>…</>
          )}
          {toast.countdownMs !== undefined && remaining === 0 && <> Retrying now…</>}
        </span>
      </div>
      {toast.actionLabel && toast.onAction && (
        <button
          className="btn btn-small"
          onClick={() => {
            toast.onAction!();
            onDismiss();
          }}
        >
          {toast.actionLabel}
        </button>
      )}
      <button className="toast-close" onClick={onDismiss} aria-label="Dismiss">×</button>
    </div>
  );
}
