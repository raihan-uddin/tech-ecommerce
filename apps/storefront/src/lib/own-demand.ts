// The signed-in customer's own stock alerts and quote requests (issue 925), as the backend's
// GET /store/demand/alerts and /store/demand/requests return them: no contact details.

export interface DemandProduct {
  title: string;
  handle: string;
  thumbnail: string | null;
}

export interface OwnAlert {
  id: string;
  /** Product and variant ids from GET /store/demand/alerts (used to look up live stock state). */
  product_id?: string | null;
  variant_id?: string;
  /** A stock alert ("Notify me") or a price alert (issue 905). */
  kind: "stock" | "price";
  /** Price alerts: the price the customer asked about, whole taka. */
  target_amount?: number;
  /** `active` waits; the others mean the product came back (emailed once `notified`). */
  status: "active" | "sending" | "notified" | "failed";
  created_at: string;
  notified_at: string | null;
  /** Null once the product is no longer published. */
  product: DemandProduct | null;
}

export interface OwnRequest {
  id: string;
  /** The shopper's own words when the product is not in the catalogue. */
  product_text: string | null;
  quantity: number;
  status: "open" | "called" | "fulfilled" | "closed";
  created_at: string;
  product: DemandProduct | null;
}

/** Alerts still waiting: the menu badge, and the ones that can be cancelled. */
export const waitingCount = (alerts: readonly OwnAlert[]) =>
  alerts.filter((a) => a.status === "active").length;

type AlertRecord = Omit<OwnAlert, "kind">;

/** Stock and price alerts as one list, newest first. */
export function ownAlerts(res: {
  alerts?: AlertRecord[] | null;
  price_alerts?: AlertRecord[] | null;
}): OwnAlert[] {
  return [
    ...(res.alerts ?? []).map((a): OwnAlert => ({ ...a, kind: "stock" })),
    ...(res.price_alerts ?? []).map((a): OwnAlert => ({ ...a, kind: "price" })),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** What was asked for: the product's name, else the shopper's own words. */
export const requestName = (r: OwnRequest) => r.product?.title ?? r.product_text;

/** Most alerts the account dashboard's panel shows; "View all" opens the alerts page. */
export const ALERTS_PANEL_LIMIT = 5;

/**
 * Where a cancel goes back to (issue 789): the dashboard when it was cancelled from its panel
 * (`return=dashboard`), else the alerts page. Any other value is the alerts page.
 */
export const alertCancelReturn = (value: unknown): "dashboard" | "alerts" =>
  value === "dashboard" ? "dashboard" : "alerts";
