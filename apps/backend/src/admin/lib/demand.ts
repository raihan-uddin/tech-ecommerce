// Display rules for the Demand board (#320, #322, #323). Statuses are stored by the demand module
// (data-model §2.6); staff see plain words. Lead decision 3 Dec: open = New, called = Called back,
// fulfilled / closed = Done.

import type { Text } from "./i18n";

export type RequestStatus = "open" | "called" | "fulfilled" | "closed";
export type AlertStatus = "active" | "sending" | "notified" | "failed" | "cancelled";
export type Stage = "new" | "called" | "done";

export const STAGES: { stage: Stage; label: Text; color: "orange" | "blue" | "green" }[] = [
  { stage: "new", label: { en: "New", bn: "নতুন" }, color: "orange" },
  { stage: "called", label: { en: "Called back", bn: "কল করা হয়েছে" }, color: "blue" },
  { stage: "done", label: { en: "Done", bn: "হয়ে গেছে" }, color: "green" },
];

export function stageOf(status: RequestStatus): Stage {
  if (status === "open") return "new";
  if (status === "called") return "called";
  return "done";
}

/** The status saved when staff move a request to a stage. */
export function statusFor(stage: Stage): RequestStatus {
  return stage === "new" ? "open" : stage === "called" ? "called" : "fulfilled";
}

/**
 * `status` filter for the requests list. Done covers both done statuses (`fulfilled,closed`: the
 * demand API takes a comma list), so closed requests show under Done too.
 */
export function requestStatusFilter(stage: Stage | "all"): string | undefined {
  if (stage === "all") return undefined;
  return stage === "done" ? "fulfilled,closed" : statusFor(stage);
}

export const ALERT_STATUS: Record<
  AlertStatus,
  { label: Text; color: "orange" | "green" | "red" | "grey" }
> = {
  active: { label: { en: "Waiting", bn: "অপেক্ষায়" }, color: "orange" },
  sending: { label: { en: "Sending", bn: "পাঠানো হচ্ছে" }, color: "orange" },
  notified: { label: { en: "Notified", bn: "জানানো হয়েছে" }, color: "green" },
  failed: { label: { en: "Email failed", bn: "ইমেইল যায়নি" }, color: "red" },
  cancelled: { label: { en: "Cancelled", bn: "বাতিল" }, color: "grey" },
};

/** Staff may re-arm a sent or failed alert: it waits again and gets a new email (issue 857). */
export const canRearm = (status: AlertStatus) => status === "notified" || status === "failed";

/** Phone, email and name are customer data: only with `customers.view` (the server strips too). */
export function showContacts(permissions: string[] | undefined): boolean {
  return !!permissions?.includes("customers.view");
}

/** Admin link to the product, or null for a free-text request ("a product we don't list"). */
export function productHref(productId: string | null | undefined): string | null {
  return productId ? `/products/${productId}` : null;
}
