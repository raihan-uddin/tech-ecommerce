import type { PaymentMark } from "../../lib/data/settings.ts";

/**
 * Online payment marks (232:812): brand names, not translated, as text until official mark files
 * exist. Colours are the marks' own from Figma (3:277-3:288), the same for every client.
 */
export const MARKS: Record<PaymentMark, [name: string, look: string]> = {
  bkash: ["bKash", "bg-surface-card text-body-sm font-extrabold text-[#e2136e]"], // tn-allow-hardcoded: Figma 3:278
  nagad: ["Nagad", "bg-surface-card text-body-sm font-extrabold text-[#ec1c24]"], // tn-allow-hardcoded: Figma 3:280
  rocket: ["Rocket", "bg-surface-card text-body-sm font-extrabold text-[#8c3494]"], // tn-allow-hardcoded: Figma 3:282
  visa: ["VISA", "bg-surface-card text-body-sm font-extrabold italic text-[#1a1f71]"], // tn-allow-hardcoded: Figma 3:284
  mastercard: ["Mastercard", "bg-surface-card text-caption font-extrabold text-fg-primary"],
  amex: ["AMEX", "bg-[#2e77bc] text-caption font-black text-fg-inverse"], // tn-allow-hardcoded: Figma 3:287
};

/** Card payments: the "secured by" line (232:815) shows with these. */
export const CARD_MARKS: ReadonlySet<PaymentMark> = new Set(["visa", "mastercard", "amex"]);

/** The methods from settings that have a mark; any other name (a gateway added later) is dropped. */
export function knownMarks(list: readonly string[]): PaymentMark[] {
  return list.filter((k): k is PaymentMark => Object.hasOwn(MARKS, k));
}
