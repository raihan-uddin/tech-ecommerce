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
import { createPortal } from "react-dom";
import { cx } from "./cx.ts";
import { AlertIcon, alertTone, type AlertVariant } from "./feedback.tsx";
import { IconX } from "./icons/generated.tsx";

export interface ToastOptions {
  variant: AlertVariant;
  message: ReactNode;
  /** Optional action, e.g. an "Undo" button. Receives a dismiss callback when a function is passed. */
  action?: ReactNode | ((dismiss: () => void) => ReactNode);
  /**
   * Visual surface: `alert` (light tinted, with the status icon; the default) or `dark` (Figma
   * 252:45158 bottom-left bar, for confirmations such as "Added to cart"). Errors always use
   * `alert`, so a failure never looks like a success.
   */
  tone?: "dark" | "alert";
  /** Auto-dismiss after ms (paused on hover/focus). Errors and toasts with an action stay until closed. Default 5000. */
  duration?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
}

type ShowToast = (t: ToastOptions) => () => void;

const ToastContext = createContext<ShowToast | null>(null);

/** Show a toast from any client component under <ToastProvider>. Returns a dismiss function. */
export function useToast(): ShowToast {
  const show = useContext(ToastContext);
  if (!show) throw new Error("useToast needs <ToastProvider> above it");
  return show;
}

/** Optional variant of `useToast` that returns null outside a <ToastProvider>. */
export function useOptionalToast(): ShowToast | null {
  return useContext(ToastContext);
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
  const dark = t.tone === "dark" && t.variant !== "error";
  const dismiss = () => onClose(t.id);
  const actionNode = typeof t.action === "function" ? t.action(dismiss) : t.action;
  return (
    <li
      data-testid="toast"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={cx(
        "pointer-events-auto flex min-h-11 w-full items-center gap-4 rounded-lg px-4 py-2.5 text-body shadow-overlay large-text:flex-wrap md:min-w-84.5",
        dark
          ? "bg-surface-dark text-fg-inverse focus-inverse"
          : cx("border bg-surface-card text-fg-primary", alertTone[t.variant].box),
      )}
    >
      {dark ? null : <AlertIcon variant={t.variant} />}
      <div className="min-w-0 flex-1 truncate large-text:basis-full">{t.message}</div>
      {actionNode ? <div className="shrink-0">{actionNode}</div> : null}
      <button
        type="button"
        aria-label={closeLabel}
        onClick={dismiss}
        className={cx(
          "tap-target -m-1 inline-flex size-8 shrink-0 items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-focus-ring",
          dark
            ? "text-fg-inverse-muted hover:text-fg-inverse"
            : "text-fg-secondary hover:text-fg-primary",
        )}
      >
        <IconX size={16} />
      </button>
    </li>
  );
}

/**
 * Toast queue (Alert/Toast 47:19518; dark bottom-left toast 252:45158 / #901). Polite live region
 * for success/info/warning, assertive for errors; errors and action toasts never auto-dismiss.
 * Portaled to <body> with `data-toast-region` so open dialogs do not mark it inert.
 */
export function ToastProvider({ children, regionLabel, closeLabel }: ToastProviderProps) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const [mounted, setMounted] = useState(false);
  const next = useRef(1);
  useEffect(() => setMounted(true), []);
  const close = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const show = useCallback<ShowToast>(
    (t) => {
      const id = next.current++;
      setItems((xs) => [...xs, { ...t, id }]);
      return () => close(id);
    },
    [close],
  );
  const polite = useMemo(() => items.filter((t) => t.variant !== "error"), [items]);
  const assertive = useMemo(() => items.filter((t) => t.variant === "error"), [items]);
  const region = (
    <section
      data-toast-region=""
      aria-label={regionLabel}
      className={cx(
        "pointer-events-none fixed inset-x-4 bottom-20 z-60 flex flex-col gap-2 md:inset-x-auto md:bottom-6 md:left-6 md:w-auto md:max-w-105",
        // Above the sticky bars, never under them (review of #962): the product page's phone bar
        // (72 px plus the home indicator), its tablet/desktop bar (h-18) and the tablet
        // out-of-stock bar (86 px), and the cart's phone total bar (84 px, data-cart-sticky).
        "max-md:[body:has([data-sticky-cta])_&]:bottom-[calc(--spacing(20)+env(safe-area-inset-bottom))]",
        "md:[body:has([data-sticky-buy])_&]:bottom-20",
        "md:max-lg:[body:has([data-sticky-oos])_&]:bottom-23.5",
        "max-lg:[body:has([data-cart-sticky])_&]:bottom-23",
        // Text at 200 % on a phone: these bars are higher (the room globals.css keeps for them).
        "large-text:[body:has([data-sticky-cta],[data-cart-sticky])_&]:bottom-[calc(--spacing(16)+4rem+env(safe-area-inset-bottom))]!",
        // Listings: above the docked compare tray (storefront CompareTray, issue 152) at its
        // tallest (four chips and the mixed-types line): phones 80 + 192, tablets 24 + 172,
        // desktop 24 + 96, plus a gap.
        "max-md:[body:has([data-compare-tray])_&]:bottom-72",
        "md:max-lg:[body:has([data-compare-tray])_&]:bottom-52",
        "lg:[body:has([data-compare-tray])_&]:bottom-34",
        // Admin (apps/admin, review of #2374): above the phone bottom bar (72 px plus the home
        // indicator) and right of the desktop rail (16 + 88 + 20 px).
        "max-md:[body:has([data-admin-phone-bar])_&]:bottom-[calc(--spacing(21)+env(safe-area-inset-bottom))]",
        "md:[body:has([data-admin-rail])_&]:left-31",
        // Below lg a drawer or dialog fills the screen, and its header and footer hold Close and
        // Checkout: while one is open the toasts are announced but not drawn, and show again,
        // Undo and all (action toasts stay until closed), when it closes (review of #1003).
        "max-lg:[body:has([role=dialog])_&]:sr-only",
      )}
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
  );
  return (
    <ToastContext.Provider value={show}>
      {children}
      {mounted ? createPortal(region, document.body) : null}
    </ToastContext.Provider>
  );
}
