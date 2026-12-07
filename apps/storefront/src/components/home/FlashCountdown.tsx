"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { timeLeft, twoDigits } from "../../lib/catalog/flash-deal.ts";

// One clock for every countdown on the page: the current second, or null on the server and
// during hydration (the page is cached, so the server cannot know how much time is left).
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  timer ??= setInterval(() => listeners.forEach((l) => l()), 1000);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}
const second = () => Math.floor(Date.now() / 1000);
const useSecond = () => useSyncExternalStore(subscribe, second, () => null);

/**
 * Hides the deal the moment its end is reached (issue 1073), in case the shopper keeps the page
 * open or got a copy cached just before the end. The server stops rendering it at the same time.
 */
export function FlashDealGate({
  endsAt,
  children,
  fallback = null,
}: {
  endsAt: string;
  children: ReactNode;
  /** Shown instead once the end is reached (the deals page's "no deal" text). */
  fallback?: ReactNode;
}) {
  const now = useSecond();
  return now !== null && now * 1000 >= new Date(endsAt).getTime() ? fallback : children;
}

/**
 * The time left (T-01 198:148 boxes; TM-01 198:10596 "02:14:37"). Decorative for assistive
 * technology: the section says when the deal ends in words, so nothing here is announced each
 * second. Hours are not capped at 24. Digits are Latin on both locales.
 */
export function FlashCountdown({
  endsAt,
  variant,
  labels,
  className,
}: {
  endsAt: string;
  variant: "boxes" | "inline";
  labels: { endsIn: string; hours: string; minutes: string; seconds: string };
  className?: string;
}) {
  const now = useSecond();
  const left = now === null ? null : timeLeft(new Date(endsAt).getTime(), now * 1000);
  const parts = [
    [left?.hours, labels.hours],
    [left?.minutes, labels.minutes],
    [left?.seconds, labels.seconds],
  ].map(([value, label]) => ({
    value: typeof value === "number" ? twoDigits(value) : "--",
    label: label as string,
  }));
  if (variant === "inline") {
    return (
      <span aria-hidden="true" data-testid="flash-countdown" className={className}>
        {" · "}
        <span className="tabular-nums">{parts.map((p) => p.value).join(":")}</span>
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      data-testid="flash-countdown"
      className={["flex shrink-0 items-center gap-1.5", className].filter(Boolean).join(" ")}
    >
      <span className="text-body font-medium text-fg-secondary">{labels.endsIn}</span>
      {parts.map((p) => (
        <span
          key={p.label}
          className="flex flex-col items-center rounded-sm bg-surface-dark px-2.5 py-1"
        >
          <span className="text-h3 text-fg-inverse tabular-nums">{p.value}</span>
          <span className="text-caption text-fg-inverse-muted">{p.label}</span>
        </span>
      ))}
    </span>
  );
}
