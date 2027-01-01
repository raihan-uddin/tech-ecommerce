import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import type { MedusaContainer } from "@medusajs/framework/types";
import { BigNumber } from "@medusajs/framework/utils";
import { settingsLanding } from "../../../admin/lib/permissions";
import { privateKeyFromUrl, requestPath, satisfies, stripCost, stripFiles } from "../guard";
import { maySelectBy } from "../answer-fields";
import { MATRIX } from "../matrix";
import { hiddenMenu, MENU_PAGES } from "../menu";
import { KEYS_WITHOUT_BACKEND_ROUTE } from "./keys-without-route";
import {
  fileNeed,
  findRule,
  matches,
  paramsOf,
  resolveNeed,
  ROUTE_TABLE,
  type Need,
  type ResolvedNeed,
} from "../route-table";

const ADMIN_API = join(__dirname, "../../../api/admin");
const CORE_ADMIN_API = join(dirname(require.resolve("@medusajs/medusa")), "api/admin");

/** Every route file under `root` as `METHOD /admin/path` (Medusa's file routing). */
function adminRoutes(root: string, file: RegExp, methodRe: RegExp, dir = root): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return adminRoutes(root, file, methodRe, full);
    if (!file.test(name)) return [];
    const path = ["/admin", ...relative(root, dir).split(sep).filter(Boolean)]
      .map((s) => s.replace(/^\[(.+)\]$/, ":$1"))
      .join("/");
    const methods = [...readFileSync(full, "utf8").matchAll(methodRe)].map((m) => m[1]);
    return [...new Set(methods)].map((m) => `${m} ${path}`);
  });
}

const ctx = (body: unknown = {}, params: Record<string, string> = {}) => ({
  body,
  params,
  scope: {} as MedusaContainer, // only the async order/view rules read the DB
});
const need = (m: string, p: string, body?: unknown) => resolveNeed(findRule(m, p)!.need, ctx(body));
const role = (r: string) => ({
  role: r,
  permissions: MATRIX.roles[r]!.permissions,
  disabled: false,
});

function describeNeed(n: Need | undefined): string {
  if (!n) return "OWNER (no rule)";
  if ("all" in n) return n.all.join(" + ");
  if ("any" in n) return n.any.join(" | ");
  if ("anyOf" in n) return n.anyOf.map((g) => g.join(" + ")).join(" | ");
  if ("signedIn" in n) return "signed in";
  if ("owner" in n) return "OWNER";
  if ("blocked" in n) return "BLOCKED";
  return "checked per request";
}

describe("admin route table (#284)", () => {
  it("CI check: every custom admin route has its own exact rule", () => {
    const routes = adminRoutes(
      ADMIN_API,
      /^route\.[jt]s$/,
      /export (?:async )?(?:function|const) (GET|POST|PUT|PATCH|DELETE)\b/g,
    );
    expect(routes.length).toBeGreaterThan(0);
    const unmapped = routes.filter((r) => {
      const [method, path] = r.split(" ") as [string, string];
      return !ROUTE_TABLE.some(
        (rule) =>
          rule.path === path && (rule.methods === "*" || rule.methods.includes(method as "GET")),
      );
    });
    expect(unmapped).toEqual([]);
  });

  // The shapes the file providers give the stored names (issue 1506): R2 adds a ULID after the
  // name, Medusa's local provider (dev, tests) puts `private-<ms>-` in front.
  const UUID = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";
  const ULID = "01JFQ8Z5K3M7N9P2R4T6V8X0YZ";

  it("contact ticket files need demand.view and customers.view, not the export key", async () => {
    const key = `private/contact-ticket-${UUID}-${ULID}.png`;
    expect(fileNeed(key)).toEqual({ all: ["demand.view", "customers.view"] });
    // Through the route, the id is decoded once (paramsOf), as the router hands it to Medusa.
    const uploadNeed = (id: string) =>
      resolveNeed(findRule("GET", `/admin/uploads/${id}`)!.need, {
        body: {},
        params: paramsOf("/admin/uploads/:id", `/admin/uploads/${id}`),
        scope: {} as MedusaContainer,
      });
    expect(await uploadNeed(encodeURIComponent(key))).toEqual({
      all: ["demand.view", "customers.view"],
    });
    // Encoded twice (issue 1561): decoded once it is the literal key "private%2fcontact-ticket-…",
    // which is what Medusa fetches. The file module sends only keys starting "private/" to the
    // private bucket, so that key is a (non-existent) public file: classified as one, not as the
    // contact-form attachment a second decode would have made of it.
    const twice = encodeURIComponent(encodeURIComponent(key));
    expect(twice).toContain("%252F");
    expect(await uploadNeed(twice)).toEqual({ all: ["catalogue.view"] });
    expect(fileNeed(encodeURIComponent(key))).toEqual({ all: ["catalogue.view"] });
    expect(fileNeed(`private-1766300000000-contact-ticket-${UUID}.pdf`)).toEqual({
      all: ["demand.view", "customers.view"],
    });
    expect(satisfies(role("accounts"), fileNeed(key))).toBe(false);
    expect(satisfies(role("warehouse_stock"), fileNeed(key))).toBe(false);
    expect(satisfies(role("content_seo"), fileNeed(key))).toBe(false);
    expect(satisfies(role("sales_showroom"), fileNeed(key))).toBe(true);
  });

  it("builder quotation PDFs need demand.view, not the export key (issue 607)", () => {
    const key = `private/builder-quotation-${UUID}-${ULID}.pdf`;
    expect(fileNeed(key)).toEqual({ all: ["demand.view"] });
    expect(fileNeed(`private-1766300000000-builder-quotation-${UUID}.pdf`)).toEqual({
      all: ["demand.view"],
    });
    expect(satisfies(role("accounts"), fileNeed(key))).toBe(false);
    expect(satisfies(role("writer"), fileNeed(key))).toBe(false);
    expect(satisfies(role("sales_showroom"), fileNeed(key))).toBe(true);
  });

  it("only the whole key shape lowers a private file to the demand keys (issue 1506)", () => {
    const exportKey = { all: ["customers.export"] };
    for (const id of [
      // the name inside another private file's key
      `private/customer-exports-builder-quotation-${UUID}-${ULID}.pdf`,
      `private/customer-exports-x.csv?builder-quotation-${UUID}-${ULID}.pdf`,
      `private/builder-quotation-${UUID}-${ULID}.pdf/../customer-exports-1.csv`,
      `private/x/builder-quotation-${UUID}-${ULID}.pdf`,
      `private/contact-ticket-${UUID}-${ULID}.png.csv`,
      // not a uuid, no ULID, a wrong extension, or something after the key
      `private/builder-quotation-abc-${ULID}.pdf`,
      `private/builder-quotation-${UUID}.pdf`,
      `private/builder-quotation-${UUID}-${ULID}.csv`,
      `private/builder-quotation-${UUID}-${ULID}.pdf.exe`,
      `private/contact-ticket-${UUID}-${ULID}.png `,
      `private-1766300000000-builder-quotation-${UUID}.pdf-exports`,
      // the local provider's prefix on any other private file (issue 1523)
      `private-1766300000000-builder-quotation-abc.pdf`,
      `private-1766300000000-notes.txt`,
    ]) {
      expect([id, fileNeed(id)]).toEqual([id, exportKey]);
    }
    // Without the private prefix it is not a stored private file at all: the media rule.
    for (const id of [`builder-quotation-${UUID}-${ULID}.pdf`, `contact-ticket-${UUID}.png`]) {
      expect([id, fileNeed(id)]).toEqual([id, { all: ["catalogue.view"] }]);
    }
  });

  it("core Medusa admin routes: mapped requirement or Owner only (snapshot, review on upgrade)", () => {
    const routes = adminRoutes(
      CORE_ADMIN_API,
      /^route\.js$/,
      /exports\.(GET|POST|PUT|PATCH|DELETE) =/g,
    ).sort();
    expect(routes.length).toBeGreaterThan(200);
    const table = Object.fromEntries(
      routes.map((r) => {
        const [method, path] = r.split(" ") as [string, string];
        return [r, describeNeed(findRule(method, path)?.need)];
      }),
    );
    expect(table).toMatchSnapshot();
  });

  it("unmapped routes have no rule (the guard then allows the Owner only)", () => {
    expect(findRule("GET", "/admin/api-keys")).toBeUndefined();
    expect(findRule("GET", "/admin/API-KEYS")).toBeUndefined();
    expect(findRule("POST", "/admin/promotions")).toBeUndefined();
    expect(findRule("GET", "/admin/workflows-executions/x")).toBeUndefined();
    expect(findRule("GET", "/admin/something-new")).toBeUndefined();
  });

  it("the workflow engine: every writing route in Medusa's files is refused for all; reads stay Owner only (issue 2246)", async () => {
    const routes = adminRoutes(
      join(CORE_ADMIN_API, "workflows-executions"),
      /^route\.js$/,
      /exports\.(GET|POST|PUT|PATCH|DELETE) =/g,
    ).map((r) => r.replace(" /admin", " /admin/workflows-executions"));
    const writes = routes.filter((r) => !r.startsWith("GET "));
    expect(writes.length).toBeGreaterThanOrEqual(5);
    expect(routes.length - writes.length).toBeGreaterThanOrEqual(1);
    for (const r of routes) {
      const [method, path] = r.split(" ") as [string, string];
      const got = findRule(method, path.replace(/:\w+/g, "x_1"))?.need;
      if (method === "GET") expect([r, got]).toEqual([r, undefined]);
      else expect([r, got]).toEqual([r, { blocked: expect.stringContaining("its own page") }]);
    }
    // Any writing method, also on a path Medusa may add later, and in any case.
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
      for (const p of [
        "/admin/workflows-executions",
        "/admin/Workflows-Executions/wf/new-action",
        "/admin/workflows-executions/wf/tx/steps/other/",
      ]) {
        expect([m, p, await need(m, p)]).toEqual([
          m,
          p,
          { blocked: expect.stringContaining("its own page") },
        ]);
      }
    }
  });

  it("maps core routes to the matrix keys, case-insensitively (security review C1)", async () => {
    expect(await need("GET", "/admin/products")).toEqual({ all: ["catalogue.view"] });
    expect(await need("GET", "/admin/products/prod_1/variants")).toEqual({
      all: ["catalogue.view"],
    });
    expect(await need("DELETE", "/admin/products/prod_1")).toEqual({ all: ["catalogue.edit"] });
    expect(await need("POST", "/admin/products/export")).toEqual({ all: ["catalogue.view"] });
    expect(await need("GET", "/admin/products/import-template")).toEqual(
      await need("POST", "/admin/products/imports"),
    );
    for (const p of [
      "/admin/customers/export",
      "/admin/customers/EXPORT",
      "/admin/Customers/Export",
    ]) {
      expect(await need("POST", p)).toEqual({ all: ["customers.export"] });
    }
    for (const p of ["/admin/payments/p_1/refund", "/admin/payments/p_1/REFUND"]) {
      expect(await need("POST", p)).toEqual({ all: ["refunds.create"] });
    }
    expect(await need("POST", "/admin/orders/o_1/CREDIT-LINES")).toEqual({
      all: ["refunds.create"],
    });
    // No location_id in the body: Medusa picks one, so it is unknown (issue 1548).
    expect(await need("POST", "/admin/orders/o_1/FULFILLMENTS")).toEqual({
      atLocations: [],
      unknown: true,
      need: { all: ["orders.fulfil"] },
    });
    expect(await need("POST", "/admin/payment-collections/pc_1/mark-as-paid")).toEqual({
      all: ["payments.mark_paid"],
    });
    // Nobody, and the Owner reads where to go instead (issue 2010).
    expect(await need("DELETE", "/admin/customers/c_1")).toEqual({
      blocked: expect.stringContaining("Tell the Owner"),
      ownerReads: expect.stringContaining("Erase customer"),
    });
    for (const p of ["/admin/tax-rates/t_1", "/admin/tax-regions/tr_1"]) {
      expect(await need("GET", p)).toEqual({ all: ["settings.view"] });
      for (const m of ["POST", "DELETE"]) {
        expect(await need(m, p)).toEqual({ blocked: "Tax is managed in Settings → Tax." });
      }
    }
    expect(satisfies(role("owner"), { blocked: "x" })).toBe(false);
    expect(await need("GET", "/admin/users/me")).toEqual({ signedIn: true });
    expect(await need("POST", "/admin/users/me")).toEqual({ all: ["staff.manage"] });
    expect(paramsOf("/admin/orders/:id/cancel", "/admin/orders/order_01AbC/CANCEL")).toEqual({
      id: "order_01AbC",
    });
  });

  it("product edits: text and media need edit_content; handle, status and other metadata need catalogue.edit (B2)", async () => {
    const p = "/admin/products/prod_1";
    const content = { any: ["catalogue.edit_content", "catalogue.edit"] };
    expect(await need("POST", p, { description: "x", title: "y" })).toEqual(content);
    for (const body of [
      // SEO and content text have their own checked routes (issues 304, 303).
      { metadata: { seo_title: "t", seo_description: "d" } },
      { handle: "new-slug" },
      { status: "published" },
      { description: "x", status: "published" },
      { metadata: { import_status: "published" } },
      { metadata: "x" },
      {},
    ]) {
      expect(await need("POST", p, body)).toEqual({ all: ["catalogue.edit"] });
    }
    const noindex = await need("POST", p, { metadata: { seo_noindex: true } });
    expect(satisfies(role("content_seo"), noindex)).toBe(true);
    expect(satisfies(role("writer"), noindex)).toBe(false);
    expect(satisfies(role("manager"), noindex)).toBe(true);
  });

  it("product edits: the stale-write precondition alone needs no catalogue.edit (issue 2325)", async () => {
    const p = "/admin/products/prod_1";
    const at = "2026-12-31T10:00:00.123Z";
    const writer = role("writer");
    // Only expected_updated_at, or an empty/null additional_data (no change): content-safe.
    for (const additional_data of [{ expected_updated_at: at }, {}, null]) {
      const n = await need("POST", p, { title: "y", additional_data });
      expect(n).toEqual({ any: ["catalogue.edit_content", "catalogue.edit"] });
      expect(satisfies(writer, n)).toBe(true);
    }
    // Any other key, the brand included, still needs catalogue.edit.
    for (const additional_data of [
      { brand_id: "brand_1", expected_updated_at: at },
      { brand_id: null },
      { description_approved: true },
      [at],
      "x",
    ]) {
      const n = await need("POST", p, { title: "y", additional_data });
      expect(n).toEqual({ all: ["catalogue.edit"] });
      expect(satisfies(writer, n)).toBe(false);
    }
  });

  it("product details: content roles edit the facts; the warranty needs catalogue.edit (issue 297)", async () => {
    const p = "/admin/products/prod_1/details";
    expect(await need("POST", p, { model_number: "X", features: ["a"] })).toEqual({
      any: ["catalogue.edit_content", "catalogue.edit"],
    });
    expect(await need("POST", p, { model_number: "X", warranty: 12 })).toEqual({
      all: ["catalogue.edit"],
    });
    expect(await need("POST", p, { warranty: "" })).toEqual({ all: ["catalogue.edit"] });
    // The home page's Featured switch (issue 1118): not a Writer's call, on or off.
    for (const featured of [true, false]) {
      const n = await need("POST", p, { model_number: "X", featured });
      expect(n).toEqual({ all: ["catalogue.edit"] });
      expect(satisfies(role("writer"), n)).toBe(false);
      expect(satisfies(role("content_seo"), n)).toBe(false);
      expect(satisfies(role("manager"), n)).toBe(true);
    }
  });

  it("GET /admin/couriers: orders.view or settings.view (Settings → Couriers card, #624)", async () => {
    const n = await need("GET", "/admin/couriers");
    const custom = (permissions: string[]) => ({ role: "custom", permissions, disabled: false });
    expect(satisfies(custom(["settings.view"]), n)).toBe(true);
    expect(satisfies(custom(["orders.view"]), n)).toBe(true);
    expect(satisfies(custom(["catalogue.view"]), n)).toBe(false);
    expect(satisfies(role("writer"), n)).toBe(false);
  });

  it("courier price and area look-ups: every default role that packs orders, nobody else", () => {
    for (const path of [
      "/admin/couriers/pathao/quote",
      "/admin/couriers/pathao/areas",
      "/admin/delivery-people",
    ]) {
      expect(findRule("GET", path)?.need).toEqual({ all: ["orders.fulfil"] });
    }
    const roles = Object.entries(MATRIX.roles)
      .filter(([, r]) => r.permissions.includes("orders.fulfil"))
      .map(([name]) => name);
    expect(roles.sort()).toEqual([
      "developer",
      "manager",
      "order_manager",
      "owner",
      "warehouse_stock",
    ]);
  });

  it("order money: a price in a draft order or order edit also needs prices.edit (B3)", async () => {
    expect(await need("POST", "/admin/draft-orders", { email: "a@b.c" })).toEqual({
      all: ["orders.create"],
    });
    expect(
      await need("POST", "/admin/draft-orders/d_1/edit/items", {
        items: [{ variant_id: "v", quantity: 1, unit_price: 1 }],
      }),
    ).toEqual({ all: ["orders.create", "prices.edit"] });
    expect(
      await need("POST", "/admin/draft-orders/d_1/edit/shipping-methods", { custom_amount: 0 }),
    ).toEqual({ all: ["orders.create", "prices.edit"] });
    expect(
      await need("POST", "/admin/order-edits/o_1/items/item/i_1", { is_custom_price: true }),
    ).toEqual({ all: ["orders.edit", "prices.edit"] });
    // The price of an item the edit has: `orderPriceTyped` asks for it when it changes (issue 2511).
    for (const [edit, base] of [
      ["/admin/draft-orders/o_1/edit", "orders.create"],
      ["/admin/order-edits/o_1", "orders.edit"],
    ]) {
      for (const step of ["items/item/i_1", "items/a_1", "ITEMS/item/i_1/"]) {
        const write = (body: object) => need("POST", `${edit}/${step}`, body);
        const sent = { quantity: 9, unit_price: 3900 };
        expect(await write(sent)).toEqual({ all: [base] });
        for (const other of [
          { compare_at_unit_price: 1 },
          { metadata: { unit_price: 1 } },
          { items: [{ unit_price: 1 }] },
        ]) {
          expect(await write({ ...sent, ...other })).toEqual({ all: [base, "prices.edit"] });
        }
        expect(await write({ ...sent, below_margin_reason: "x" })).toEqual({ owner: true });
      }
    }
    // G1: a shipping method amount (e.g. free delivery) is a price too.
    expect(
      await need("POST", "/admin/draft-orders/d_1/edit/shipping-methods", {
        shipping_option_id: "so_1",
        amount: 0,
      }),
    ).toEqual({ all: ["orders.create", "prices.edit"] });
  });

  it("G2: an order export needs customers.export (it holds every customer's contact data)", async () => {
    expect(await need("POST", "/admin/orders/export")).toEqual({
      all: ["orders.view", "customers.export"],
    });
    expect(await need("POST", "/admin/Orders/EXPORT")).toEqual({
      all: ["orders.view", "customers.export"],
    });
  });

  it("views: personal views for any staff, system defaults need settings.edit (L4)", async () => {
    expect(await need("POST", "/admin/views/products/configurations", { name: "Mine" })).toEqual({
      signedIn: true,
    });
    expect(
      await need("POST", "/admin/views/products/configurations", { is_system_default: true }),
    ).toEqual({ all: ["settings.edit"] });
  });
});

describe("export files (reviewer gap: uploads and notifications)", () => {
  const upload = (id: string) => {
    const path = `/admin/uploads/${id}`;
    const rule = findRule("GET", path)!;
    return resolveNeed(rule.need, ctx({}, paramsOf(rule.path, path)));
  };

  it("GET /admin/uploads/:id needs the export key of the file it returns", async () => {
    const exportKey = { all: ["customers.export"] };
    expect(await upload("1733-customer-exports-01J.csv")).toEqual(exportKey);
    expect(await upload("1733-ORDER-EXPORTS-01J.csv")).toEqual(exportKey);
    expect(await upload("private%2F1733-order-exports-01J.csv")).toEqual(exportKey);
    expect(await upload("private%2Fsomething.pdf")).toEqual(exportKey);
    // Product exports contain prices: prices.view (Writer has no prices.view).
    expect(await upload("1733-product-exports-01J.csv")).toEqual({ all: ["prices.view"] });
    expect(satisfies(role("writer"), await upload("1733-product-exports-01J.csv"))).toBe(false);
    expect(await upload("1733-inventory-item-exports.csv")).toEqual({ all: ["stock.view"] });
    expect(await upload("camera-01J.webp")).toEqual({ all: ["catalogue.view"] });
    const exp = await upload("1733-customer-exports-01J.csv");
    expect(satisfies(role("sales_showroom"), exp)).toBe(false);
    expect(satisfies(role("writer"), exp)).toBe(false);
    expect(satisfies(role("accounts"), exp)).toBe(true);
  });

  it("notification payloads lose export files the role may not download", () => {
    const body = {
      notifications: [
        {
          id: "n1",
          data: {
            title: "Customer export",
            file: { filename: "1-customer-exports.csv", url: "https://x/1" },
          },
        },
        {
          id: "n2",
          data: {
            title: "Product export",
            file: { filename: "1-product-exports.csv", url: "https://x/2" },
          },
        },
      ],
    };
    const sales = stripFiles(body, role("sales_showroom")) as typeof body;
    expect(sales.notifications[0]!.data).toEqual({ title: "Customer export" });
    expect(sales.notifications[1]!.data.file.url).toBe("https://x/2");
    const writer = JSON.stringify(stripFiles(body, role("writer")));
    expect(writer).not.toMatch(/customer-exports|product-exports|x\/1|x\/2/);
    expect(stripFiles(body, role("accounts"))).toEqual(body);
  });

  it("private file URLs in notifications become a stable, permission-checked link", () => {
    const key = "private/1733-customer-exports-01JABC.csv";
    for (const url of [
      `https://acc.r2.cloudflarestorage.com/shop-private/${key}?X-Amz-Expires=300&X-Amz-Signature=x`,
      `https://shop-private.acc.r2.cloudflarestorage.com/${key}?X-Amz-Signature=x`,
      `r2-private://shop-private/${key}`,
      `http://localhost:9000/static/${key}`,
    ]) {
      expect(privateKeyFromUrl(url)).toBe(key);
      const out = stripFiles(
        { notification: { data: { file: { filename: "1733-customer-exports.csv", url } } } },
        role("accounts"),
      ) as { notification: { data: { file: { url: string } } } };
      expect(out.notification.data.file.url).toBe(
        `/admin/files/download?id=${encodeURIComponent(key)}`,
      );
    }
    expect(privateKeyFromUrl("https://media.example/products/cam.jpg")).toBeNull();
    expect(privateKeyFromUrl("not a url")).toBeNull();
  });
});

describe("request paths: an encoded / only for reading a private file (#22)", () => {
  const path = (method: string, url: string) =>
    requestPath({ method, originalUrl: url, url } as never);

  it("accepts GET /admin/uploads/private%2F<safe name>", () => {
    for (const url of [
      "/admin/uploads/private%2F1733-customer-exports-01JABC.csv",
      "/admin/uploads/private%2f1733-order-exports-01JABC.csv",
    ]) {
      expect(path("GET", url)).toBe(url);
    }
  });

  it("still refuses %2F anywhere else, with any other method or unsafe names", () => {
    for (const [method, url] of [
      ["DELETE", "/admin/uploads/private%2F1733-customer-exports.csv"],
      ["POST", "/admin/uploads/private%2F1733-customer-exports.csv"],
      ["GET", "/admin/uploads/private%2F..%2Fsecret"],
      ["GET", "/admin/uploads/private%2F%2e%2e"],
      ["GET", "/admin/uploads/private%2F.hidden"],
      ["GET", "/admin/uploads/private%2Fa/b"],
      ["GET", "/admin/uploads/public%2Fa.csv"],
      ["GET", "/admin/customers%2Fexport"],
      ["GET", "/admin/uploads%2Fprivate%2Fa.csv"],
    ]) {
      expect([method, url, path(method!, url!)]).toEqual([method, url, null]);
    }
  });

  it("refuses a path the router could not decode; params are decoded once (security review of PR 1550)", () => {
    expect(path("DELETE", "/admin/inventory-items/iitem%E0%A4%A")).toBeNull();
    expect(path("DELETE", "/admin/inventory-items/iitem%5F01ABC")).toBe(
      "/admin/inventory-items/iitem%5F01ABC",
    );
    expect(paramsOf("/admin/inventory-items/:id", "/admin/inventory-items/iitem%5F01ABC")).toEqual({
      id: "iitem_01ABC",
    });
  });
});

describe("menu links hidden per role", () => {
  const scope = {} as MedusaContainer; // no listed page has a rule that reads the DB

  it("every admin extension screen has a menu entry, so its link is hidden from roles that cannot open it (issue 853)", () => {
    const routes = join(__dirname, "../../../admin/routes");
    const screens: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (name === "page.tsx")
          screens.push("/" + relative(routes, dir).split(sep).join("/"));
      }
    };
    walk(routes);
    expect(screens.length).toBeGreaterThan(0);
    expect(screens.filter((s) => !(s in MENU_PAGES))).toEqual([]);
  });
  it("the Owner sees every link; a role with no keys sees none of the listed ones", async () => {
    expect(await hiddenMenu(role("owner"), scope)).toEqual([]);
    expect(
      await hiddenMenu({ role: "sales_showroom", permissions: [], disabled: false }, scope),
    ).toEqual(Object.keys(MENU_PAGES));
  });

  it("Sales keeps orders, products and customers; loses promotions, staff and developer pages", async () => {
    const hidden = await hiddenMenu(role("sales_showroom"), scope);
    expect(hidden).toEqual(
      expect.arrayContaining([
        "/promotions",
        "/campaigns",
        "/settings/store",
        "/settings/users",
        "/settings/business",
        "/settings/staff-roles",
        "/settings/activity-log",
        "/settings/sign-in-log",
        "/settings/publishable-api-keys",
        "/settings/workflows",
      ]),
    );
    for (const open of ["/orders", "/products", "/customers"]) expect(hidden).not.toContain(open);
  });

  it("Campaign pages (issue 244): Content & SEO see the link; a role without content.view does not", async () => {
    expect(await hiddenMenu(role("content_seo"), scope)).not.toContain("/campaign-pages");
    expect(
      await hiddenMenu({ role: "sales_showroom", permissions: [], disabled: false }, scope),
    ).toContain("/campaign-pages");
  });

  it("every default role's Settings link leads to a page that role can open", async () => {
    const landings: Record<string, string> = {};
    for (const id of Object.keys(MATRIX.roles)) {
      const hidden = await hiddenMenu(role(id), scope);
      const landing = settingsLanding(hidden) ?? "/settings/store";
      expect(hidden).not.toContain(landing);
      landings[id] = landing;
    }
    expect(landings).toMatchObject({
      owner: "/settings/store",
      manager: "/settings/store",
      content_seo: "/settings/business",
      sales_showroom: "/settings/profile",
      support_readonly: "/settings/profile",
    });
  });

  it("a page that needs two requests is hidden when either is refused", async () => {
    // Draft orders open a customer picker: orders.view alone is not enough.
    const access = { role: "warehouse_stock", permissions: ["orders.view"], disabled: false };
    expect(await hiddenMenu(access, scope)).toContain("/draft-orders");
    expect(await hiddenMenu(access, scope)).not.toContain("/orders");
  });

  it("Business & legal follows its own rule: settings.view or content.publish", async () => {
    expect(await hiddenMenu(role("content_seo"), scope)).not.toContain("/settings/business");
    expect(await hiddenMenu(role("accounts"), scope)).not.toContain("/settings/business");
  });

  it("every listed page maps to a core or custom list route", () => {
    const known = new Set([
      ...adminRoutes(ADMIN_API, /^route\.ts$/, /export (?:async )?(?:function|const) (GET)\b/g),
      ...adminRoutes(CORE_ADMIN_API, /^route\.js$/, /exports\.(GET) =/g),
    ]);
    const routes = [...known].map((r) => r.slice("GET ".length));
    for (const api of Object.values(MENU_PAGES).flat())
      expect([api, routes.some((r) => matches(r, api))]).toEqual([api, true]);
  });
});

describe("cost filter (#285)", () => {
  it("removes cost and margin fields at any depth and keeps everything else", () => {
    const at = new Date();
    expect(
      stripCost({
        pricing: { amount: 5000, cost_amount: 4200, margin_pct: 16, at },
        list: [{ id: "v", variant_cost: { cost_amount: 1 }, margin: 2, title: "t" }],
      }),
    ).toEqual({ pricing: { amount: 5000, at }, list: [{ id: "v", title: "t" }] });
  });

  it("stripCost keeps BigNumber values as numbers, like the response would (#793)", () => {
    const out = stripCost({
      item: { quantity: new BigNumber(3), unit_price: new BigNumber("1250.5"), cost_amount: 9 },
      inventory: [{ available_quantity: new BigNumber(0) }],
    });
    expect(out).toEqual({
      item: { quantity: 3, unit_price: 1250.5 },
      inventory: [{ available_quantity: 0 }],
    });
    expect(JSON.stringify(out)).not.toMatch(/numeric_|raw_/);
  });
});

describe("matrix and route table agree, role by role (#296)", () => {
  // Route rules, plus the response filter in guard.ts (cost.view hides cost and margin).
  const source = ["../route-table.ts", "../guard.ts"]
    .map((f) => readFileSync(join(__dirname, f), "utf8"))
    .join("\n");
  const keysIn = (text: string) => new Set(MATRIX.keys.filter((k) => text.includes(`"${k}"`)));

  it("every matrix key is used by a route rule or the response filter, except the listed keys that have no route yet", () => {
    const used = keysIn(source);
    const none = new Set<string>(KEYS_WITHOUT_BACKEND_ROUTE);
    expect(MATRIX.keys.filter((k) => !used.has(k) && !none.has(k))).toEqual([]);
    expect(MATRIX.keys.filter((k) => used.has(k) && none.has(k))).toEqual([]);
  });

  // The same rule worked out from the matrix JSON alone, not through `satisfies`.
  const holds = (r: string, k: string) => r === "owner" || MATRIX.roles[r]!.permissions.includes(k);
  const expected = (r: string, n: Need): boolean | undefined => {
    if ("all" in n) return n.all.every((k) => holds(r, k));
    if ("any" in n) return n.any.some((k) => holds(r, k));
    if ("anyOf" in n) return n.anyOf.some((g) => g.every((k) => holds(r, k)));
    if ("signedIn" in n) return true;
    if ("owner" in n) return r === "owner";
    if ("blocked" in n) return false;
    return undefined; // decided per request: covered by the HTTP tests
  };

  it("every fixed rule lets exactly the roles in that the matrix says, for all ten roles", () => {
    const wrong: string[] = [];
    let cells = 0;
    for (const rule of ROUTE_TABLE) {
      for (const r of Object.keys(MATRIX.roles)) {
        const want = expected(r, rule.need);
        if (want === undefined) continue;
        cells++;
        if (satisfies(role(r), rule.need as ResolvedNeed) !== want) {
          wrong.push(`${r} ${String(rule.methods)} ${rule.path}`);
        }
      }
    }
    expect(cells).toBeGreaterThan(300);
    expect(wrong).toEqual([]);
  });

  it("every key is held by at least one role, and by the Owner", () => {
    for (const k of MATRIX.keys) {
      expect([k, holds("owner", k)]).toEqual([k, true]);
      expect([k, Object.keys(MATRIX.roles).some((r) => holds(r, k))]).toEqual([k, true]);
    }
  });
});

describe("Builder rules (issue 566)", () => {
  // With the path's params, so the `:key` rule sees which setting it is.
  const need = (method: string, path: string, body?: unknown) => {
    const rule = findRule(method, path)!;
    return resolveNeed(rule.need, ctx(body, paramsOf(rule.path, path)));
  };
  const can = async (r: string, method: string, path: string, body?: unknown) =>
    satisfies(role(r), await need(method, path, body));
  const custom = (...permissions: string[]) => ({ role: "custom", permissions, disabled: false });

  it("the builder setting has its own key: read with settings.view or builder.edit, saved with builder.edit (Owner and Developer)", async () => {
    expect(await need("GET", "/admin/settings/builder")).toEqual({
      any: ["settings.view", "builder.edit"],
    });
    expect(await need("POST", "/admin/settings/builder", { value: {} })).toEqual({
      all: ["builder.edit"],
    });
    expect(await need("POST", "/admin/settings/Builder", { value: {} })).toEqual({
      all: ["builder.edit"],
    });
    expect(await can("owner", "POST", "/admin/settings/builder")).toBe(true);
    expect(await can("developer", "POST", "/admin/settings/builder")).toBe(true);
    expect(await can("manager", "GET", "/admin/settings/builder")).toBe(true);
    for (const r of ["manager", "content_seo", "writer", "sales_showroom", "support_readonly"]) {
      expect([r, await can(r, "POST", "/admin/settings/builder")]).toEqual([r, false]);
    }
    for (const r of ["writer", "sales_showroom", "order_manager", "warehouse_stock"]) {
      expect([r, await can(r, "GET", "/admin/settings/builder")]).toEqual([r, false]);
    }
    // settings.edit alone no longer saves the builder rules; builder.edit alone does.
    const post = await need("POST", "/admin/settings/builder", { value: {} });
    expect(satisfies(custom("settings.view", "settings.edit"), post)).toBe(false);
    expect(satisfies(custom("builder.edit"), post)).toBe(true);
    // Other settings are unchanged: builder.edit does not save them.
    expect(satisfies(custom("builder.edit"), await need("POST", "/admin/settings/stock"))).toBe(
      false,
    );
  });

  it("the accessory pickers list the catalogue; status and Test a build are for readers", async () => {
    expect(await need("GET", "/admin/builder/variants")).toEqual({
      anyOf: [
        ["settings.view", "catalogue.view"],
        ["builder.edit", "catalogue.view"],
      ],
    });
    for (const [m, p] of [
      ["GET", "/admin/builder/status"],
      ["POST", "/admin/builder/cctv/run"],
      ["POST", "/admin/builder/security/run"],
    ] as const) {
      expect(await need(m, p)).toEqual({ any: ["settings.view", "builder.edit"] });
      expect(await can("manager", m, p)).toBe(true);
      expect(await can("accounts", m, p)).toBe(true);
      expect(await can("writer", m, p)).toBe(false);
      expect(await can("sales_showroom", m, p)).toBe(false);
    }
    expect(await can("manager", "GET", "/admin/builder/variants")).toBe(true);
    expect(await can("writer", "GET", "/admin/builder/variants")).toBe(false);
    expect(
      satisfies(
        custom("builder.edit", "catalogue.view"),
        await need("GET", "/admin/builder/variants"),
      ),
    ).toBe(true);
    // No other write route under /admin/builder.
    expect(findRule("POST", "/admin/builder/variants")).toBeUndefined();
  });

  it("the menu link is hidden from roles that cannot open the setting", async () => {
    const scope = {} as MedusaContainer;
    expect(await hiddenMenu(role("owner"), scope)).not.toContain("/builder-rules");
    expect(await hiddenMenu(role("manager"), scope)).not.toContain("/builder-rules");
    expect(await hiddenMenu(role("writer"), scope)).toContain("/builder-rules");
    expect(await hiddenMenu(role("sales_showroom"), scope)).toContain("/builder-rules");
  });
});

describe("Shop by need (issue 1271)", () => {
  // With the path's params, so the `:key` rule sees which setting it is.
  const need = (method: string, path: string, body?: unknown) => {
    const rule = findRule(method, path)!;
    return resolveNeed(rule.need, ctx(body, paramsOf(rule.path, path)));
  };
  const can = async (r: string, method: string, path: string, body?: unknown) =>
    satisfies(role(r), await need(method, path, body));

  it("follows Home banners: read with content.view or settings.view, save with content.publish or settings.edit", async () => {
    expect(await need("GET", "/admin/settings/shop_by_need")).toEqual({
      any: ["settings.view", "content.view"],
    });
    expect(await need("POST", "/admin/settings/shop_by_need", { value: {} })).toEqual({
      any: ["settings.edit", "content.publish"],
    });
    expect(await need("GET", "/admin/shop-by-need/defaults")).toEqual({ all: ["content.view"] });
    for (const r of ["owner", "content_seo"]) {
      expect([r, await can(r, "POST", "/admin/settings/shop_by_need")]).toEqual([r, true]);
    }
    expect(await can("writer", "GET", "/admin/settings/shop_by_need")).toBe(true);
    expect(await can("writer", "POST", "/admin/settings/shop_by_need")).toBe(false);
    expect(await can("warehouse_stock", "GET", "/admin/settings/shop_by_need")).toBe(false);
  });

  it("the menu link follows the page's defaults request", async () => {
    const scope = {} as MedusaContainer;
    expect(await hiddenMenu(role("content_seo"), scope)).not.toContain("/shop-by-need");
    expect(await hiddenMenu(role("warehouse_stock"), scope)).toContain("/shop-by-need");
  });
});

describe("Notifications (issue 368)", () => {
  let stored: unknown = null;
  const scope = {
    resolve: () => ({ getSetting: async () => stored }),
  } as unknown as MedusaContainer;
  const needFor = (method: string, path: string, body?: unknown) => {
    const rule = findRule(method, path)!;
    return resolveNeed(rule.need, { body, params: paramsOf(rule.path, path), scope });
  };
  const can = async (r: string, method: string, path: string, body?: unknown) =>
    satisfies(role(r), await needFor(method, path, body));

  it("is settings.view / settings.edit, not content.publish", async () => {
    expect(await needFor("GET", "/admin/settings/notifications")).toEqual({
      all: ["settings.view"],
    });
    expect(await needFor("POST", "/admin/settings/notifications", { value: {} })).toEqual({
      all: ["settings.edit"],
    });
    expect(await can("manager", "GET", "/admin/settings/notifications")).toBe(true);
    expect(await can("manager", "POST", "/admin/settings/notifications")).toBe(false);
    expect(await can("content_seo", "GET", "/admin/settings/notifications")).toBe(false);
    expect(await can("content_seo", "POST", "/admin/settings/notifications")).toBe(false);
    // Not part of the Developer role: the Owner can add it to one support access (issue 291).
    expect(await can("developer", "POST", "/admin/settings/notifications")).toBe(false);
    expect(await can("warehouse_stock", "GET", "/admin/settings/notifications")).toBe(false);
    expect(await can("order_manager", "GET", "/admin/settings/notifications")).toBe(false);
    const scope = {} as MedusaContainer;
    expect(await needFor("GET", "/admin/system-status")).toEqual({ all: ["settings.view"] });
    expect(await hiddenMenu(role("manager"), scope)).not.toContain("/settings/notifications");
    expect(await hiddenMenu(role("warehouse_stock"), scope)).toContain("/settings/notifications");
    expect(await hiddenMenu(role("order_manager"), scope)).toContain("/settings/notifications");
    expect(await hiddenMenu(role("content_seo"), scope)).toContain("/settings/notifications");
  });

  it("changing a password-reset or staff-invite template is Owner only (security review)", async () => {
    const reset = (body: string) => ({
      email: { enabled: true, subject: { en: "", bn: "" }, body: { en: body, bn: "" } },
    });
    const post = (templates: Record<string, unknown>) =>
      needFor("POST", "/admin/settings/notifications", { value: { templates } });
    stored = { templates: {} };
    for (const event of ["password_reset", "staff_password_reset", "staff_invite"]) {
      expect(await post({ [event]: reset("Open {reset_url}") })).toEqual({ owner: true });
      expect(
        await can("developer", "POST", "/admin/settings/notifications", {
          value: { templates: { [event]: reset("Open {reset_url}") } },
        }),
      ).toBe(false);
    }
    // Unchanged reset template, other events edited: settings.edit is enough.
    stored = { templates: { password_reset: reset("Open {reset_url}") } };
    expect(
      await post({ password_reset: reset("Open {reset_url}"), order_placed: reset("Hi") }),
    ).toEqual({ all: ["settings.edit"] });
    // Removing it is a change too.
    expect(await post({})).toEqual({ owner: true });
    stored = null;
  });
});

describe("Sale campaigns (issue 2391)", () => {
  const need = (method: string, path: string, body?: unknown) => {
    const rule = findRule(method, path)!;
    return resolveNeed(rule.need, ctx(body, paramsOf(rule.path, path)));
  };
  const can = async (r: string, method: string, path: string, body?: unknown) =>
    satisfies(role(r), await need(method, path, body));
  const fill = "/admin/price-lists/plist_1/campaign";

  it("previews with prices.view, fills with prices.edit, below the margin only as the Owner", async () => {
    expect(await need("POST", "/admin/price-campaigns/preview", {})).toEqual({
      all: ["prices.view", "cost.view"],
    });
    expect(await need("POST", fill, { campaign: {} })).toEqual({
      all: ["prices.edit", "cost.view"],
    });
    // Prices without costs: neither (order manager, showroom, stock, content, support).
    for (const r of [
      "order_manager",
      "sales_showroom",
      "warehouse_stock",
      "content_seo",
      "support_readonly",
    ]) {
      expect(await can(r, "POST", "/admin/price-campaigns/preview", {})).toBe(false);
    }
    for (const r of ["owner", "manager", "developer"]) {
      expect(await can(r, "POST", "/admin/price-campaigns/preview", {})).toBe(true);
      expect(await can(r, "POST", fill, { campaign: {} })).toBe(true);
    }
    expect(await can("accounts", "POST", fill, { campaign: {} })).toBe(false);
    expect(await can("manager", "POST", fill, { campaign: {} })).toBe(true);
    expect(await can("manager", "POST", fill, { below_margin_reason: "clear old stock" })).toBe(
      false,
    );
    expect(await can("owner", "POST", fill, { below_margin_reason: "clear old stock" })).toBe(true);
    expect(await can("writer", "POST", "/admin/price-campaigns/preview", {})).toBe(false);
    expect(await can("sales_showroom", "POST", fill, { campaign: {} })).toBe(false);
    // The preview of the Owner's override is Owner only too (review of #2393).
    const preview = "/admin/price-campaigns/preview";
    expect(await can("manager", "POST", preview, { include_below_margin: true })).toBe(false);
    expect(await can("manager", "POST", preview, { include_below_margin: false })).toBe(true);
    expect(await can("owner", "POST", preview, { include_below_margin: true })).toBe(true);
  });

  it("shortened log entries follow the same field rules", () => {
    const entry = { after: { _truncated: true, _size: 20000, head: '{"margin":{"below":4}' } };
    expect(stripCost(entry)).toEqual({ after: { _truncated: true, _size: 20000 } });
    // Text elsewhere is kept.
    expect(stripCost({ after: { head: "plain" } })).toEqual({ after: { head: "plain" } });
  });

  it("keeps a campaign's settings out of answers for roles without cost.view", () => {
    const list = { id: "plist_1", metadata: { flash_deal: true, price_campaign: { value: 10 } } };
    expect(stripCost({ price_list: list })).toEqual({
      price_list: { id: "plist_1", metadata: { flash_deal: true } },
    });
  });
});

describe("sorting by a cost field follows the role's cost.view", () => {
  it.each(Object.keys(MATRIX.roles))("%s", (r) => {
    const keys = MATRIX.roles[r]!.permissions;
    const may = (k: string) => r === "owner" || keys.includes(k);
    expect(maySelectBy("/admin/products", { order: "-cost_amount" }, may)).toBe(may("cost.view"));
  });
});

describe("Put on sale (issue 2390)", () => {
  const SALE = "/admin/variants/:id/sale";
  it("prices.view reads, prices.edit writes, a below-margin reason is the Owner's", async () => {
    const may = async (r: string, m: string, body?: unknown) =>
      satisfies(role(r), await need(m, SALE, body));
    expect(await may("sales_showroom", "GET")).toBe(true);
    expect(await may("writer", "GET")).toBe(false);
    for (const m of ["POST", "DELETE"]) {
      expect(await may("manager", m, { sale_amount: 1 })).toBe(true);
      expect(await may("sales_showroom", m, { sale_amount: 1 })).toBe(false);
    }
    // A save is checked against the margin: a role that may not see costs may not save one.
    const pricer = { role: "custom", permissions: ["prices.view", "prices.edit"], disabled: false };
    expect(satisfies(pricer, await need("POST", SALE, { sale_amount: 1 }))).toBe(false);
    expect(satisfies(pricer, await need("DELETE", SALE))).toBe(true);
    const reason = { sale_amount: 1, below_margin_reason: "Clearance" };
    expect(await may("manager", "POST", reason)).toBe(false);
    expect(await may("developer", "POST", reason)).toBe(false);
    expect(await may("owner", "POST", reason)).toBe(true);
  });
});

describe("A price below the minimum margin (issue 2435)", () => {
  it.each(["/admin/variants/:id/shop-price", "/admin/variants/:id/quantity-prices"])(
    "%s: with a reason only the Owner",
    async (path) => {
      const may = async (r: string, body: unknown) =>
        satisfies(role(r), await need("POST", path, body));
      expect(await may("manager", { amount: 1 })).toBe(true);
      expect(await may("accounts", { amount: 1 })).toBe(false);
      const reason = { amount: 1, below_margin_reason: "Clearance" };
      expect(await may("manager", reason)).toBe(false);
      expect(await may("developer", reason)).toBe(false);
      expect(await may("owner", reason)).toBe(true);
    },
  );
});
