// The signed-in customer's own stock alerts and quote requests (issue 925), as the backend's
// GET /store/demand/alerts and /store/demand/requests return them: no contact details.

export interface DemandProduct {
  title: string;
  handle: string;
  thumbnail: string | null;
}

export interface OwnAlert {
  id: string;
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

/** Alerts still waiting for stock: the menu badge, and the ones that can be cancelled. */
export const waitingCount = (alerts: readonly OwnAlert[]) =>
  alerts.filter((a) => a.status === "active").length;

/** What was asked for: the product's name, else the shopper's own words. */
export const requestName = (r: OwnRequest) => r.product?.title ?? r.product_text;
