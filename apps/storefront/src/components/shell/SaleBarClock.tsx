"use client";

import { timeLeft, twoDigits } from "../../lib/catalog/flash-deal.ts";
import { useSecond } from "../home/FlashCountdown.tsx";

/**
 * The sale bar's time left, "01d : 14h : 37m" (Figma 140:4610). Decorative for assistive
 * technology (the bar says the end date in words); "--" until the browser knows the time, as the
 * HTML may come from a cache. Latin digits on both locales. `template` has {d}, {h} and {m}.
 */
export function SaleBarClock({ endsAt, template }: { endsAt: string; template: string }) {
  const now = useSecond();
  const left = now === null ? null : timeLeft(Date.parse(endsAt), now * 1000);
  const part = (n: number | undefined) => (n === undefined ? "--" : twoDigits(n));
  const text = template
    .replace("{d}", part(left ? Math.floor(left.hours / 24) : undefined))
    .replace("{h}", part(left ? left.hours % 24 : undefined))
    .replace("{m}", part(left?.minutes));
  return (
    <span aria-hidden="true" data-testid="sale-bar-clock" className="tabular-nums">
      {text}
    </span>
  );
}
