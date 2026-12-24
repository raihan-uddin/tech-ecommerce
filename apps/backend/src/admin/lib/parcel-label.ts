import type { Lang } from "./i18n";

// Parcel labels (issue 495): a GET route behind the staff session, opened in a new tab like the
// invoices, where staff print the file.

/** Most orders in one print, as the server allows (src/api/admin/parcel-labels/route.ts). */
export const MAX_LABEL_ORDERS = 50;

export const LABEL_SIZES = ["100x150", "a4"] as const;
export type LabelSize = (typeof LABEL_SIZES)[number];

/** Only a packed parcel has a label: orders in these statuses have one. */
export const LABEL_STATUSES: readonly string[] = ["packed", "shipped"];

/** One PDF with the orders' parcel labels, or null when there are none or too many orders. */
export function labelsUrl(orderIds: string[], size: LabelSize, lang: Lang): string | null {
  if (!orderIds.length || orderIds.length > MAX_LABEL_ORDERS) return null;
  return `/admin/parcel-labels?size=${size}&locale=${lang}&order_ids=${orderIds.map(encodeURIComponent).join(",")}`;
}
