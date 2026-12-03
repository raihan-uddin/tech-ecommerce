"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cx } from "./cx.ts";
import { AlertIcon, alertTone, type AlertVariant } from "./feedback.tsx";
import { IconX } from "./icons/generated.tsx";

export interface ToastOptions {
  variant: AlertVariant;
  message: ReactNode;
  /** Optional action, e.g. a "View cart" link. */
  action?: ReactNode;
  /** Auto-dismiss after ms (paused on hover/focus). Errors and toasts with an action stay until closed. Default 5000. */
  duration?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
}

const ToastContext = createContext<((t: ToastOptions) => void) | null>(null);

/** Show a toast from any client component under <ToastProvider>. */
export function useToast() {
  const show = useContext(ToastContext);
  if (!show) throw new Error("useToast needs <ToastProvider> above it");
  return show;
}

export interface ToastProviderProps {
  children: ReactNode;
  /** Accessible name of the notification region ("Notifications" / "বিজ্ঞপ্তি"). */
  regionLabel: string;
  /** Close button name ("Dismiss" / "বন্ধ করুন"). */
  closeLabel: string;
}

function ToastView({
  t,
  closeLabel,
  onClose,
}: {
  t: ToastItem;
  closeLabel: string;
  onClose: (id: number) => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [paused, setPaused] = useState(false);
  // Errors and toasts with an action stay until closed (WCAG 2.2.1); others
  // auto-dismiss, paused while hovered or focused.
  const autoDismiss = t.variant !== "error" && !t.action;
  useEffect(() => {
    if (!autoDismiss || paused) return;
    timer.current = setTimeout(() => onClose(t.id), t.duration ?? 5000);
    return () => clearTimeout(timer.current);
  }, [t, onClose, autoDismiss, paused]);
  return (
    <li
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={cx(
        "pointer-events-auto flex w-full items-start gap-2.5 rounded-lg border bg-surface-card px-4 py-3 text-body text-fg-primary shadow-overlay",
        alertTone[t.variant].box,
      )}
    >
      <AlertIcon variant={t.variant} />
      <div className="min-w-0 flex-1">{t.message}</div>
      {t.action ? <div className="shrink-0">{t.action}</div> : null}
      <button
        type="button"
        aria-label={closeLabel}
        onClick={() => onClose(t.id)}
        className="tap-target -m-1 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-fg-secondary hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        <IconX size={16} />
      </button>
    </li>
  );
}

/**
 * Toast queue (Alert/Toast 47:19518). Polite live region for success/info/
 * warning, assertive for errors; errors never auto-dismiss. Client component.
 */
export function ToastProvider({ children, regionLabel, closeLabel }: ToastProviderProps) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const show = useCallback(
    (t: ToastOptions) => setItems((xs) => [...xs, { ...t, id: next.current++ }]),
    [],
  );
  const close = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const polite = useMemo(() => items.filter((t) => t.variant !== "error"), [items]);
  const assertive = useMemo(() => items.filter((t) => t.variant === "error"), [items]);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <section
        aria-label={regionLabel}
        className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col gap-2 md:left-auto md:w-90"
      >
        <ol aria-live="assertive" aria-relevant="additions" className="flex flex-col gap-2">
          {assertive.map((t) => (
            <ToastView key={t.id} t={t} closeLabel={closeLabel} onClose={close} />
          ))}
        </ol>
        <ol aria-live="polite" aria-relevant="additions" className="flex flex-col gap-2">
          {polite.map((t) => (
            <ToastView key={t.id} t={t} closeLabel={closeLabel} onClose={close} />
          ))}
        </ol>
      </section>
    </ToastContext.Provider>
  );
}
