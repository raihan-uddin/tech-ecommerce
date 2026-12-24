// The signed-in customer's own stock alerts and quote requests (issue 925), as the backend serves
// them (apps/backend src/api/store/demand): GET /store/demand/alerts and /store/demand/requests
// list only the caller's rows (401 without a session, no contact details), and
// DELETE /store/demand/alerts/:id cancels the caller's own waiting alert (404 for anything else).
// Price alerts (issue 905) work the same way: POST /store/demand/price-alerts, listed as
// `price_alerts` by GET /store/demand/alerts, cancelled with DELETE /store/demand/price-alerts/:id;
// asking again replaces the waiting alert's price.
// Rows come from the demand forms (`recordDemand`). Like the backend (issue 1095), a signed-in
// customer waits once per variant and account, even when a guest waits with the same email; a
// guest waits once per variant and email (an email that already waits adds nothing).
import type { IncomingMessage, ServerResponse } from "node:http";
import { customerFor } from "./auth.ts";
import { products } from "./fixtures.ts";

type Json = Record<string, unknown>;
type Row = Json & { id: string; customer: string | null; status: string; created_at: string };

const alerts: Row[] = [];
const priceAlerts: Row[] = [];
const requests: Row[] = [];
let seq = 0;

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

function productRecordOf(variantId: unknown) {
  return products.find((x) => x.variants.some((v) => v.id === variantId)) ?? null;
}

function productOf(variantId: unknown) {
  const p = productRecordOf(variantId);
  return p ? { title: p.title, handle: p.handle, thumbnail: p.thumbnail ?? null } : null;
}

/** The row without its owner or contact details: what the API returns. */
const view = (row: Row) =>
  Object.fromEntries(Object.entries(row).filter(([k]) => k !== "customer" && k !== "email"));

/** A valid demand form POST. A guest's row has no customer, so no account lists it. */
export function recordDemand(req: IncomingMessage, path: string, body: Json): void {
  const account = customerFor(req);
  const customer = account?.id ?? null;
  // As the backend (issue 1718): a signed-in customer's alert goes to the account's own email.
  const email = (account?.email ?? String(body.email ?? "")).toLowerCase();
  const base = { customer, created_at: new Date().toISOString() };
  if (path === "/store/demand/alerts") {
    const waiting = alerts.find(
      (a) =>
        a.variant_id === body.variant_id &&
        a.status === "active" &&
        (customer ? a.customer === customer : a.email === email),
    );
    if (waiting) {
      // A customer's own alert takes the account's address; a guest's is never changed.
      if (customer) waiting.email = email;
      return;
    }
    alerts.unshift({
      ...base,
      id: `salert_${++seq}`,
      variant_id: body.variant_id,
      product_id: productRecordOf(body.variant_id)?.id ?? null,
      email,
      status: "active",
      notified_at: null,
      product: productOf(body.variant_id),
    });
  } else if (path === "/store/demand/price-alerts") {
    const waiting = priceAlerts.find(
      (a) =>
        a.variant_id === body.variant_id &&
        a.status === "active" &&
        (customer ? a.customer === customer : a.email === email),
    );
    if (waiting) {
      waiting.target_amount = body.target_amount;
      if (customer) waiting.email = email;
      return;
    }
    priceAlerts.unshift({
      ...base,
      id: `palert_${++seq}`,
      variant_id: body.variant_id,
      product_id: productRecordOf(body.variant_id)?.id ?? null,
      email,
      target_amount: body.target_amount,
      status: "active",
      notified_at: null,
      product: productOf(body.variant_id),
    });
  } else if (path === "/store/demand/requests") {
    requests.unshift({
      ...base,
      id: `preq_${++seq}`,
      product_text: body.product_text ?? null,
      quantity: body.quantity ?? 1,
      status: "open",
      product: productOf(body.variant_id),
    });
  }
}

export function handleOwnDemand(req: IncomingMessage, res: ServerResponse, url: URL): boolean {
  const path = url.pathname;
  // Test hook: what staff or the stock event does. POST /__mock/demand/<alert or request id>
  // ?status=notified|called|…
  const hook = /^\/__mock\/demand\/([^/]+)$/.exec(path);
  if (hook && req.method === "POST") {
    const row = [...alerts, ...priceAlerts, ...requests].find((r) => r.id === hook[1]);
    if (!row) return (json(res, 404, { type: "not_found", message: "not found" }), true);
    row.status = url.searchParams.get("status") ?? row.status;
    if (row.status === "notified") row.notified_at = new Date().toISOString();
    return (json(res, 200, { ok: true }), true);
  }
  // Test hook: the addresses the waiting alerts would be sent to (the API never shows them).
  if (path === "/__mock/demand-emails") {
    const all = [...alerts, ...priceAlerts].filter((r) => r.status === "active");
    return (json(res, 200, { emails: all.map((r) => r.email) }), true);
  }
  const one = /^\/store\/demand\/(price-)?alerts\/([^/]+)$/.exec(path);
  const list =
    req.method === "GET" && (path === "/store/demand/alerts" || path === "/store/demand/requests");
  if (!list && !(one && req.method === "DELETE")) return false;

  const customer = customerFor(req)?.id;
  if (!customer) return (json(res, 401, { type: "unauthorized", message: "Unauthorized" }), true);
  if (one) {
    const row = (one[1] ? priceAlerts : alerts).find(
      (a) => a.id === one[2] && a.customer === customer && a.status === "active",
    );
    if (!row) return (json(res, 404, { type: "not_found", message: "Alert not found" }), true);
    row.status = "cancelled";
    const object = one[1] ? "price_alert" : "stock_alert";
    return (json(res, 200, { id: row.id, object, deleted: true }), true);
  }
  const mine = (rows: Row[]) => rows.filter((r) => r.customer === customer).map(view);
  if (path === "/store/demand/alerts") {
    const shown = (rows: Row[]) => mine(rows).filter((a) => a.status !== "cancelled");
    json(res, 200, { alerts: shown(alerts), price_alerts: shown(priceAlerts) });
  } else {
    json(res, 200, { requests: mine(requests) });
  }
  return true;
}
