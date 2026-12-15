import type { Text } from "./i18n";

/** Reasons for a data check, as the backend's `CHECK_REASONS` (lib/product-checks.ts). */
export const CHECK_REASONS = [
  "product_unclear",
  "unit_unclear",
  "no_price",
  "duplicate",
  "other",
] as const;
export type CheckReason = (typeof CHECK_REASONS)[number];

export const REASON_LABEL: Record<CheckReason, Text> = {
  product_unclear: { en: "Product unclear", bn: "পণ্যটি স্পষ্ট নয়" },
  unit_unclear: { en: "Unit unclear", bn: "একক স্পষ্ট নয়" },
  no_price: { en: "No price", bn: "দাম নেই" },
  duplicate: { en: "Listed twice", bn: "দুইবার আছে" },
  other: { en: "Other", bn: "অন্যান্য" },
};

export const NOTE_MAX = 500;

export type CheckInfo = {
  reasons: string[];
  note: string | null;
};
export type TwinInfo = { id: string; title: string; handle: string };

/** Label of a reason code; an unknown code is shown as it is. */
export function reasonLabel(code: string): Text {
  return REASON_LABEL[code as CheckReason] ?? { en: code, bn: code };
}
