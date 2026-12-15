"use client";

import { cx } from "@technova/ui";
import { timeLeft, twoDigits } from "../../lib/catalog/flash-deal.ts";
import { useSecond } from "../home/FlashCountdown.tsx";

/**
 * Days, hours, minutes and seconds left (F-53 252:61884 hero, F-08 252:43475 banner, M30
 * 137:2009). Decorative for assistive technology, like the flash deal's: the page says the end
 * date in words. "--" until the browser knows the time (the HTML may come from a cache). Latin
 * digits on both locales.
 */
export function CampaignCountdown({
  endsAt,
  labels,
  tone,
  className,
}: {
  endsAt: string;
  labels: { days: string; hours: string; minutes: string; seconds: string };
  /** On the dark campaign hero, or on the coloured offers banner (white boxes). */
  tone: "dark" | "banner";
  className?: string;
}) {
  const now = useSecond();
  const left = now === null ? null : timeLeft(Date.parse(endsAt), now * 1000);
  const parts: [number | undefined, string][] = [
    [left ? Math.floor(left.hours / 24) : undefined, labels.days],
    [left ? left.hours % 24 : undefined, labels.hours],
    [left?.minutes, labels.minutes],
    [left?.seconds, labels.seconds],
  ];
  return (
    <span
      aria-hidden="true"
      data-testid="campaign-countdown"
      className={cx("flex items-center gap-2", className)}
    >
      {parts.map(([value, label]) => (
        <span
          key={label}
          className={cx(
            "flex min-w-14 flex-col items-center rounded-lg px-2 py-1.5 md:min-w-16",
            tone === "dark"
              ? "bg-fg-inverse/10 text-fg-inverse"
              : "bg-surface-card text-fg-primary",
          )}
        >
          <span className="text-h2 tabular-nums">
            {typeof value === "number" ? twoDigits(value) : "--"}
          </span>
          <span
            className={cx(
              "text-caption",
              tone === "dark" ? "text-fg-inverse-muted" : "text-fg-secondary",
            )}
          >
            {label}
          </span>
        </span>
      ))}
    </span>
  );
}
