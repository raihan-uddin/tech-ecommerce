// Saved builder packages and quotations of the signed-in customer (issue 925; the backend's
// contract: apps/backend src/api/store/customers/me/{packages,quotations}, issues 225 and 607).
// In memory, priced by builder.ts like the cart's packages. Like the backend:
// - every route is the session customer's own (401 without one; another customer's id: 404);
// - at most 50 saved packages per customer (400 not_allowed);
// - the package routes answer 404 while the builder is off; quotations stay readable;
// - a list prices each package again (`current`, `delta` since saved);
// - a quote needs an `ok` package (409 package_not_ready); the same package at the same total in
//   the same language gets its open quotation back (200);
// - "expired" is never stored: a quoted quotation past `expires_at` shows as expired;
// - Accept fills the customer's own cart (another cart: 404) through POST /store/carts/:id/packages,
//   and answers 409 price_changed with both totals until `accept_total` confirms today's.
// Test hooks:
//   POST /__mock/builder-account/fail {mode: "error" | "timeout" | null}  (the two list reads)
//   POST /__mock/quotations/:id {status?: "cancelled", expired?: true, today_total?: number}
//   POST /__mock/packages/:id {total_at_save: number}  (a price change since saved)
//   POST /__mock/security-package {view} (bearer: the customer): a saved Security package, listed as
//     sent (issue 609; the mock has no such engine)
//   POST /__mock/quotations/:id {builder, requested}: a Security quotation with a lock on request;
//     Accept then answers 409 contact_needed until `contact` is sent
//   POST /__mock/staff-quotation {title, variant_id, quantity} (bearer: the customer): a staff
//     quote (backend PR 2), which Accept adds as plain lines even while the builder is off
import type { IncomingMessage, ServerResponse } from "node:http";
import { customerFor } from "./auth.ts";
import { packageForCart } from "./builder.ts";

type Json = Record<string, unknown>;
type Line = {
  role: string;
  variant_id: string;
  product_id: string;
  title: string;
  quantity: number;
  unit_price: number;
  total: number;
  mount?: string;
};
type Request = { answers: Json; picks?: Json };
type SavedPackage = {
  id: string;
  customer_id: string;
  name: string;
  request: Request;
  created_at: string;
  updated_at: string;
  total_at_save: number;
  lines_at_save: Line[];
  status_at_save: string;
};
type Quotation = {
  id: string;
  customer_id: string;
  number: string;
  title: string;
  saved_package_id: string | null;
  lines: Line[];
  total: number;
  locale: "en" | "bn";
  quoted_at: string;
  expires_at: string;
  accepted_at: string | null;
  status: "quoted" | "accepted" | "cancelled";
  source: "builder" | "staff";
  /** Mock-only: the package priced again at Accept (null for a staff quote), and a total that differs. */
  _request: Request | null;
  _today_total?: number;
  builder?: string;
  requested?: { variant_id: string; title: string; quantity: number }[] | null;
  /** Mock-only: who to call, as Accept sent it. */
  _contact?: unknown;
};

const packages = new Map<string, SavedPackage>();
const quotations = new Map<string, Quotation>();
const securityPackages = new Map<string, Json[]>();
let seq = 0;
let failMode: "error" | "timeout" | null = null;
const DAY = 86_400_000;

function price(request: Request) {
  const r = packageForCart({ kind: "evaluate", request }) as unknown as {
    status: string;
    lines: Line[];
    totals: { total: number };
  } | null;
  if (!r) return null;
  const lines = r.lines.map(
    ({ role, variant_id, product_id, title, quantity, unit_price, total, mount }) => ({
      role,
      variant_id,
      product_id,
      title,
      quantity,
      unit_price,
      total,
      ...(mount ? { mount } : {}),
    }),
  );
  return { status: r.status, lines, total: r.totals.total };
}

const shownStatus = (q: Quotation) =>
  q.status === "quoted" && Date.parse(q.expires_at) < Date.now() ? "expired" : q.status;

function quotationView(q: Quotation) {
  const { _request, _today_total, _contact, customer_id, ...rest } = q;
  void _contact;
  void _request;
  void _today_total;
  void customer_id;
  return {
    ...rest,
    status: shownStatus(q),
    installation: null,
    subtotal: q.total,
    currency_code: "bdt",
    has_pdf: true,
  };
}

function packageView(p: SavedPackage) {
  const now = price(p.request) ?? {
    status: p.status_at_save,
    lines: p.lines_at_save,
    total: p.total_at_save,
  };
  const quote = [...quotations.values()]
    .filter((q) => q.saved_package_id === p.id)
    .sort((a, b) => b.quoted_at.localeCompare(a.quoted_at))
    .map(quotationView)
    .find((q) => q.status === "quoted" || q.status === "accepted");
  return {
    id: p.id,
    name: p.name,
    builder: "cctv",
    request: p.request,
    created_at: p.created_at,
    updated_at: p.updated_at,
    saved: { total: p.total_at_save, status: p.status_at_save, lines: p.lines_at_save },
    current: {
      total: now.total,
      status: now.status,
      delta: now.total - p.total_at_save,
      lines: now.lines,
      checks: [],
    },
    state: quote ? "quoted" : "draft",
    quotation: quote
      ? { id: quote.id, number: quote.number, status: quote.status, expires_at: quote.expires_at }
      : null,
  };
}

const NAME = (v: unknown) =>
  typeof v === "string" && v.trim().length >= 1 && v.trim().length <= 80 ? v.trim() : null;

/** True when it answered. `on`: the published theme's builder switch. */
export function handleBuilderAccount(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  on: boolean,
  json: (res: ServerResponse, status: number, body: unknown) => void,
  readJson: () => Promise<Json>,
): boolean {
  const path = url.pathname;
  const method = req.method ?? "GET";

  if (path === "/__mock/builder-account/fail" && method === "POST") {
    void readJson().then((b) => {
      failMode = b.mode === "error" || b.mode === "timeout" ? b.mode : null;
      json(res, 200, { mode: failMode });
    });
    return true;
  }
  if (path === "/__mock/security-package" && method === "POST") {
    const who = customerFor(req);
    void readJson().then((b) => {
      if (!who) return json(res, 401, { type: "unauthorized" });
      securityPackages.set(who.id, [...(securityPackages.get(who.id) ?? []), b.view as Json]);
      json(res, 201, { ok: true });
    });
    return true;
  }
  if (path === "/__mock/staff-quotation" && method === "POST") {
    const who = customerFor(req);
    void readJson().then((b) => {
      if (!who) return json(res, 401, { type: "unauthorized" });
      const at = new Date();
      const quantity = Number(b.quantity ?? 1);
      const line: Line = {
        role: "product",
        variant_id: String(b.variant_id),
        product_id: String(b.variant_id).replace("variant_", "prod_"),
        title: String(b.title ?? "Product"),
        quantity,
        unit_price: 1000,
        total: 1000 * quantity,
      };
      const q: Quotation = {
        id: `quot_${(++seq).toString().padStart(4, "0")}`,
        customer_id: who.id,
        number: `Q-${at.getUTCFullYear()}-${String(seq).padStart(5, "0")}`,
        title: String(b.title ?? "Product"),
        saved_package_id: null,
        lines: [line],
        total: line.total,
        locale: "en",
        quoted_at: at.toISOString(),
        expires_at: new Date(at.getTime() + 7 * DAY).toISOString(),
        accepted_at: null,
        status: "quoted",
        source: "staff",
        _request: null,
      };
      quotations.set(q.id, q);
      json(res, 201, { quotation: quotationView(q) });
    });
    return true;
  }
  const pkgHook = /^\/__mock\/packages\/([^/]+)$/.exec(path);
  if (pkgHook && method === "POST") {
    void readJson().then((b) => {
      const p = packages.get(pkgHook[1]!);
      if (!p) return json(res, 404, { type: "not_found" });
      if (typeof b.total_at_save === "number") p.total_at_save = b.total_at_save;
      json(res, 200, { ok: true });
    });
    return true;
  }
  const hook = /^\/__mock\/quotations\/([^/]+)$/.exec(path);
  if (hook && method === "POST") {
    void readJson().then((b) => {
      const q = quotations.get(hook[1]!);
      if (!q) return json(res, 404, { type: "not_found" });
      if (b.status === "cancelled") q.status = "cancelled";
      if (b.expired === true) q.expires_at = new Date(Date.now() - DAY).toISOString();
      if (typeof b.today_total === "number") q._today_total = b.today_total;
      if (typeof b.builder === "string") q.builder = b.builder;
      if (Array.isArray(b.requested)) q.requested = b.requested as never;
      // The contact last sent, for the test to read.
      if (b.read_contact) return json(res, 200, { contact: q._contact ?? null });
      json(res, 200, { ok: true });
    });
    return true;
  }

  const pkgMatch = /^\/store\/customers\/me\/packages(?:\/([^/]+)(\/quote)?)?$/.exec(path);
  const quoteMatch = /^\/store\/customers\/me\/quotations(?:\/([^/]+)(\/pdf|\/accept)?)?$/.exec(
    path,
  );
  if (!pkgMatch && !quoteMatch) return false;
  const customer = customerFor(req);
  if (!customer) return (json(res, 401, { type: "unauthorized", message: "Unauthorized" }), true);

  // The two list reads can fail or stall, so the pages' fallbacks can be tested.
  const list = (pkgMatch && !pkgMatch[1]) || (quoteMatch && !quoteMatch[1]);
  if (list && method === "GET" && failMode) {
    if (failMode === "error")
      return (json(res, 500, { type: "unknown_error", message: "boom" }), true);
    setTimeout(() => json(res, 200, { packages: [], quotations: [] }), 8000);
    return true;
  }

  if (pkgMatch) {
    if (!on) return (json(res, 404, { type: "not_found", message: "Not found" }), true);
    const [, id, quote] = pkgMatch;
    const own = id ? packages.get(id) : undefined;
    if (id && own?.customer_id !== customer.id) {
      return (json(res, 404, { type: "not_found", message: "Package not found" }), true);
    }
    if (!id && method === "GET") {
      const rows = [...packages.values()]
        .filter((p) => p.customer_id === customer.id)
        // Newest first; two saved in the same millisecond keep their order (ids count up).
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
      return (
        json(res, 200, {
          packages: [...(securityPackages.get(customer.id) ?? []), ...rows.map(packageView)],
        }),
        true
      );
    }
    if (!id && method === "POST") {
      void readJson().then((b) => {
        const name = NAME(b.name);
        const request = b.request as Request | undefined;
        const priced = request ? price(request) : null;
        if (!name || !priced) return json(res, 400, { type: "invalid_data", message: "Invalid" });
        // Like the backend: at most 50 saved packages (MedusaError NOT_ALLOWED → 400).
        const owned = [...packages.values()].filter((p) => p.customer_id === customer.id).length;
        if (owned >= 50) {
          return json(res, 400, {
            type: "not_allowed",
            message: "You can save up to 50 packages. Delete one first.",
          });
        }
        const at = new Date().toISOString();
        const row: SavedPackage = {
          id: `savpkg_${(++seq).toString().padStart(4, "0")}`,
          customer_id: customer.id,
          name,
          request: { answers: request!.answers, picks: request!.picks ?? {} },
          created_at: at,
          updated_at: at,
          total_at_save: priced.total,
          lines_at_save: priced.lines,
          status_at_save: priced.status,
        };
        packages.set(row.id, row);
        json(res, 201, { package: packageView(row) });
      });
      return true;
    }
    if (own && !quote && method === "GET")
      return (json(res, 200, { package: packageView(own) }), true);
    if (own && !quote && method === "POST") {
      void readJson().then((b) => {
        const name = NAME(b.name);
        if (!name)
          return json(res, 400, { type: "invalid_data", message: "Send a new name or package." });
        own.name = name;
        own.updated_at = new Date().toISOString();
        json(res, 200, { package: packageView(own) });
      });
      return true;
    }
    if (own && !quote && method === "DELETE") {
      packages.delete(own.id);
      return (json(res, 200, { id: own.id, object: "saved_package", deleted: true }), true);
    }
    if (own && quote && method === "POST") {
      void readJson().then((b) => {
        const locale = b.locale === "bn" ? "bn" : "en";
        const priced = price(own.request);
        if (!priced || priced.status !== "ok") {
          return json(res, 409, {
            type: "not_allowed",
            code: "package_not_ready",
            status: priced?.status,
            checks: [],
          });
        }
        const open = [...quotations.values()].find(
          (q) =>
            q.saved_package_id === own.id &&
            shownStatus(q) === "quoted" &&
            q.total === priced.total &&
            q.locale === locale,
        );
        if (open) return json(res, 200, { quotation: quotationView(open) });
        const at = new Date();
        const q: Quotation = {
          id: `quot_${(++seq).toString().padStart(4, "0")}`,
          customer_id: customer.id,
          number: `Q-${at.getUTCFullYear()}-${String(seq).padStart(5, "0")}`,
          title: own.name,
          saved_package_id: own.id,
          lines: priced.lines,
          total: priced.total,
          locale,
          quoted_at: at.toISOString(),
          expires_at: new Date(at.getTime() + 7 * DAY).toISOString(),
          accepted_at: null,
          status: "quoted",
          source: "builder",
          _request: own.request,
        };
        quotations.set(q.id, q);
        json(res, 201, { quotation: quotationView(q) });
      });
      return true;
    }
    return (json(res, 404, { type: "not_found", message: "Not found" }), true);
  }

  // Quotations: readable while the builder is off; Accept checks the switch itself.
  const [, id, sub] = quoteMatch!;
  const q = id ? quotations.get(id) : undefined;
  if (id && q?.customer_id !== customer.id) {
    return (json(res, 404, { type: "not_found", message: "Quotation not found" }), true);
  }
  if (!id && method === "GET") {
    const rows = [...quotations.values()]
      .filter((r) => r.customer_id === customer.id)
      .sort((a, b) => b.quoted_at.localeCompare(a.quoted_at));
    return (json(res, 200, { quotations: rows.map(quotationView) }), true);
  }
  if (q && !sub && method === "GET") return (json(res, 200, { quotation: quotationView(q) }), true);
  if (q && sub === "/pdf" && method === "GET") {
    res.writeHead(200, {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${q.number}.pdf"`,
      "cache-control": "no-store",
    });
    res.end(`%PDF-1.4\n% quotation ${q.number} total=${q.total}\n%%EOF\n`);
    return true;
  }
  if (q && sub === "/accept" && method === "POST") {
    void readJson().then(async (b) => {
      // Like the backend: a builder quotation while the builder is off is a 404.
      if (!on && q.source === "builder") {
        return json(res, 404, { type: "not_found", message: "Not found" });
      }
      const refused =
        shownStatus(q) === "expired"
          ? "quotation_expired"
          : q.status === "accepted"
            ? "quotation_accepted"
            : q.status === "cancelled"
              ? "quotation_cancelled"
              : null;
      if (refused) return json(res, 409, { type: "not_allowed", code: refused, message: refused });
      const cartId = typeof b.cart_id === "string" ? b.cart_id : "";
      const base = `http://${req.headers.host}`;
      // The cart is the customer's: only their own session opens it.
      const session = { authorization: req.headers.authorization ?? "" };
      const cart = await fetch(`${base}/store/carts/${encodeURIComponent(cartId)}`, {
        headers: session,
      }).then((r) =>
        r.ok
          ? (r.json() as Promise<{
              cart: { customer_id: string | null; completed_at?: string | null };
            }>)
          : null,
      );
      if (!cart || cart.cart.customer_id !== customer.id || cart.cart.completed_at) {
        return json(res, 404, { type: "not_found", message: "Cart not found" });
      }
      // Like the backend: a lock on request needs somebody to call.
      if (q.requested?.length && !b.contact) {
        return json(res, 409, {
          type: "not_allowed",
          code: "contact_needed",
          requested: q.requested,
        });
      }
      q._contact = b.contact;
      const today = q._today_total ?? q.total;
      if (today !== q.total && b.accept_total !== today) {
        return json(res, 409, {
          type: "not_allowed",
          code: "price_changed",
          message:
            "Prices or parts have changed since the quote. Confirm today's total to continue.",
          quoted_total: q.total,
          total: today,
          changes: [
            {
              role: q.lines[0]?.role ?? "camera",
              variant_id: q.lines[0]?.variant_id ?? "",
              title: q.lines[0]?.title ?? "",
            },
          ],
        });
      }
      // A builder quote goes in as one package; a staff quote as its plain lines.
      let package_id: string | null = null;
      if (q._request) {
        const added = await fetch(`${base}/store/carts/${encodeURIComponent(cartId)}/packages`, {
          method: "POST",
          headers: { ...session, "content-type": "application/json" },
          body: JSON.stringify({ source: { kind: "evaluate", request: q._request } }),
        });
        if (!added.ok) {
          return json(res, 409, {
            type: "not_allowed",
            code: "lines_unavailable",
            variant_ids: [],
          });
        }
        package_id = ((await added.json()) as { package_id: string }).package_id;
      } else {
        for (const l of q.lines) {
          const added = await fetch(
            `${base}/store/carts/${encodeURIComponent(cartId)}/line-items`,
            {
              method: "POST",
              headers: { ...session, "content-type": "application/json" },
              body: JSON.stringify({ variant_id: l.variant_id, quantity: l.quantity }),
            },
          );
          if (!added.ok) {
            return json(res, 409, {
              type: "not_allowed",
              code: "lines_unavailable",
              variant_ids: [l.variant_id],
            });
          }
        }
      }
      q.status = "accepted";
      q.accepted_at = new Date().toISOString();
      json(res, 200, { quotation: quotationView(q), cart_id: cartId, package_id });
    });
    return true;
  }
  return (json(res, 404, { type: "not_found", message: "Not found" }), true);
}
