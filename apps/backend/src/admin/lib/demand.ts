// Display rules for the Demand board (#320, #322, #323). Statuses are stored by the demand module
// (data-model §2.6); staff see plain words. Lead decision 3 Dec: open = New, called = Called back,
// fulfilled / closed = Done.

export type Text = { en: string; bn: string };
export type RequestStatus = "open" | "called" | "fulfilled" | "closed";
export type AlertStatus = "active" | "sending" | "notified" | "cancelled";
export type Stage = "new" | "called" | "done";

export const STAGES: { stage: Stage; label: Text; color: "orange" | "blue" | "green" }[] = [
  { stage: "new", label: { en: "New", bn: "নতুন" }, color: "orange" },
  { stage: "called", label: { en: "Called back", bn: "কল করা হয়েছে" }, color: "blue" },
  { stage: "done", label: { en: "Done", bn: "সম্পন্ন" }, color: "green" },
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
 * `status` filter for the requests list (the API takes one status). Done = `fulfilled`, the only
 * done status this board saves; `closed` rows still show under "All statuses".
 */
export function requestStatusFilter(stage: Stage | "all"): RequestStatus | undefined {
  return stage === "all" ? undefined : statusFor(stage);
}

export const ALERT_STATUS: Record<
  AlertStatus,
  { label: Text; color: "orange" | "green" | "grey" }
> = {
  active: { label: { en: "Waiting", bn: "অপেক্ষায়" }, color: "orange" },
  sending: { label: { en: "Sending", bn: "পাঠানো হচ্ছে" }, color: "orange" },
  notified: { label: { en: "Notified", bn: "জানানো হয়েছে" }, color: "green" },
  cancelled: { label: { en: "Cancelled", bn: "বাতিল" }, color: "grey" },
};

/** Phone, email and name are customer data: only with `customers.view` (the server strips too). */
export function showContacts(permissions: string[] | undefined): boolean {
  return !!permissions?.includes("customers.view");
}

/** Admin link to the product, or null for a free-text request ("a product we don't list"). */
export function productHref(productId: string | null | undefined): string | null {
  return productId ? `/products/${productId}` : null;
}

/** "a few minutes ago"-free date for a table cell: 3 Dec 2026, 14:05 (Dhaka time). */
export function shortDate(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Dhaka",
  });
}
