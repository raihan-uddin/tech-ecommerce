import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { MATRIX } from "../../src/lib/rbac/matrix";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { staffHeaders, staffUser } from "../helpers/staff";
import { KEYS_WITHOUT_BACKEND_ROUTE } from "../../src/lib/rbac/__tests__/keys-without-route";

jest.setTimeout(180 * 1000);

const ROLES = Object.keys(MATRIX.roles);
const has = (role: string, key: string) =>
  role === "owner" || MATRIX.roles[role]!.permissions.includes(key);

type Ids = { productId: string; variantId: string; targetUserId: string };
type Has = (key: string) => boolean;
type Probe = {
  key: string;
  method: "get" | "post";
  path: (ids: Ids) => string;
  body?: object;
  /** For a route that opens on more than one key: when the matrix lets the role in. */
  allowed?: (has: Has) => boolean;
};

/** One request per permission key with a route at launch; allowed ⇔ the role has the key. */
const PROBES: Probe[] = [
  { key: "catalogue.view", method: "get", path: () => "/admin/products" },
  { key: "content.view", method: "get", path: () => "/admin/redirects" },
  {
    key: "catalogue.edit",
    method: "post",
    path: () => "/admin/product-categories",
    body: { name: "Probe" },
  },
  {
    key: "catalogue.edit_content",
    method: "post",
    path: (i) => `/admin/products/${i.productId}`,
    body: { description: "Probe" },
  },
  { key: "prices.view", method: "get", path: (i) => `/admin/variants/${i.variantId}/pricing` },
  { key: "prices.edit", method: "post", path: () => "/admin/price-lists", body: {} },
  { key: "stock.view", method: "get", path: () => "/admin/inventory-items" },
  { key: "stock.edit", method: "post", path: () => "/admin/reservations", body: {} },
  { key: "orders.view", method: "get", path: () => "/admin/orders" },
  { key: "orders.create", method: "post", path: () => "/admin/draft-orders", body: {} },
  { key: "orders.edit", method: "post", path: () => "/admin/orders/order_missing/cancel" },
  { key: "orders.fulfil", method: "post", path: () => "/admin/fulfillments", body: {} },
  { key: "refunds.create", method: "post", path: () => "/admin/payments/pay_missing/refund" },
  { key: "customers.view", method: "get", path: () => "/admin/customers" },
  { key: "settings.view", method: "get", path: () => "/admin/tax-regions" },
  { key: "settings.edit", method: "post", path: () => "/admin/shipping-profiles", body: {} },
  { key: "theme.view", method: "get", path: () => "/admin/theme/options" },
  { key: "reports.view", method: "get", path: () => "/admin/insights/sales" },
  // Saving the theme publishes it: both keys (an empty body is refused with 400 after the guard).
  {
    key: "theme.edit",
    method: "post",
    path: () => "/admin/settings/theme",
    body: {},
    allowed: (has) => has("theme.edit") && has("theme.publish"),
  },
  {
    key: "theme.publish",
    method: "post",
    path: () => "/admin/settings/theme",
    body: {},
    allowed: (has) => has("theme.edit") && has("theme.publish"),
  },
  {
    key: "payments.mark_paid",
    method: "post",
    path: () => "/admin/payment-collections/paycol_missing/mark-as-paid",
    body: {},
  },
  {
    key: "staff.manage",
    method: "post",
    path: (i) => `/admin/users/${i.targetUserId}/disable`,
  },
  // The keys the first 17 probes leave out (#296).
  {
    key: "cost.edit",
    method: "post",
    path: (i) => `/admin/variants/${i.variantId}/cost`,
    body: { cost_amount: 100 },
  },
  { key: "audit.view", method: "get", path: () => "/admin/audit" },
  { key: "audit.export", method: "get", path: () => "/admin/audit/export" },
  // Builder rules (issue 566): an empty body is refused with 400 after the guard.
  { key: "builder.edit", method: "post", path: () => "/admin/settings/builder", body: {} },
  { key: "customers.export", method: "post", path: () => "/admin/customers/export", body: {} },
  { key: "demand.view", method: "get", path: () => "/admin/demand/summary" },
  { key: "reviews.moderate", method: "get", path: () => "/admin/reviews" },
  { key: "media.view", method: "get", path: () => "/admin/media" },
  {
    key: "media.edit",
    method: "post",
    path: () => "/admin/media/media_missing",
    body: { tags: ["x"] },
  },
  {
    key: "demand.edit",
    method: "post",
    path: () => "/admin/demand/alerts/alert_missing",
    body: { status: "cancelled" },
  },
  { key: "integrations.keys.view_status", method: "get", path: () => "/admin/integrations" },
  {
    key: "integrations.keys.edit",
    method: "post",
    path: () => "/admin/integrations/ga4",
    body: { values: {} },
  },
  // Manager invites with `staff.invite_limited`; the Owner has `staff.manage`. Either opens it.
  {
    key: "staff.invite_limited",
    method: "get",
    path: () => "/admin/roles",
    allowed: (has) => has("staff.manage") || has("staff.invite_limited"),
  },
  // Publishing: hiding a product from search engines needs catalogue.edit, or content
  // editing together with content.publish. Business highlights open to content.publish too.
  {
    key: "content.publish",
    method: "post",
    path: (i) => `/admin/products/${i.productId}`,
    body: { metadata: { seo_noindex: true } },
    allowed: (has) =>
      has("catalogue.edit") || (has("catalogue.edit_content") && has("content.publish")),
  },
  {
    key: "content.publish",
    method: "get",
    path: () => "/admin/settings/business",
    allowed: (has) => has("settings.view") || has("content.publish"),
  },
];

/** Keys proved by their own test below, not by a probe. */
const DEDICATED_TESTS = ["cost.view"];

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("staff roles and permissions (#281, #282, #284, #285)", () => {
      let ids: Ids;
      let rbac: StaffRbacModuleService;
      const call = (method: "get" | "post", path: string, headers: object, body?: object) =>
        method === "get"
          ? api.get(path, { headers, validateStatus: () => true })
          : api.post(path, body ?? {}, { headers, validateStatus: () => true });

      beforeEach(async () => {
        const container = getContainer();
        rbac = container.resolve(STAFF_RBAC_MODULE);
        await seedRoles(container);
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Probe camera",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 5000 }],
                  },
                ],
              },
            ],
          },
        });
        const variantId = result[0]!.variants[0]!.id;
        await container
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .createVariantCosts({ variant_id: variantId, cost_amount: 4200, source: "manual" });
        const target = await staffUser(container, "support_readonly");
        ids = { productId: result[0]!.id, variantId, targetUserId: target.user.id };
      });

      it("seed: ten default roles, the first admin is Owner; re-runs keep custom roles", async () => {
        const container = getContainer();
        expect((await rbac.listRoles({})).map((r) => r.key).sort()).toEqual([...ROLES].sort());
        // Nothing changes on a re-run; the first user already has a role (Support), so no Owner.
        const again = await seedRoles(container);
        expect(again).toMatchObject({ created: [], updated: [] });
        expect(again.ownerAssigned).toBeNull(); // the first user already has a role (support)

        // A drifted default role is brought back; a custom role is left alone.
        const [manager] = await rbac.listRoles({ key: "manager" }, { relations: ["permissions"] });
        await rbac.deleteRolePermissions(manager!.permissions.map((p) => p.id));
        const custom = await rbac.createRoles({
          key: "custom_1",
          name: { en: "Custom", bn: "কাস্টম" },
          description: { en: "", bn: "" },
          base_role_key: "sales_showroom",
        });
        await rbac.createRolePermissions({ role_id: custom.id, permission_key: "orders.view" });
        expect((await seedRoles(container)).updated).toEqual(["manager"]);
        expect(
          (
            await rbac.getAccess((await staffUser(container, "manager")).user.id)
          ).permissions.sort(),
        ).toEqual([...MATRIX.roles.manager!.permissions].sort());
        const [after] = await rbac.listRoles({ key: "custom_1" }, { relations: ["permissions"] });
        expect(after!.permissions.map((p) => p.permission_key)).toEqual(["orders.view"]);
      });

      it("seed: on a fresh install the first admin user becomes Owner", async () => {
        const container = getContainer();
        await rbac.deleteUserRoles((await rbac.listUserRoles({})).map((r) => r.id));
        const result = await seedRoles(container);
        const [first] = await container
          .resolve(Modules.USER)
          .listUsers({}, { order: { created_at: "ASC" }, take: 1 });
        expect(result.ownerAssigned).toBe(first!.email);
        expect((await rbac.getAccess(first!.id)).role).toBe("owner");
      });

      it("every matrix key has a probe, its own test, or is listed as having no backend route yet", () => {
        const probed = new Set([...PROBES.map((p) => p.key), ...DEDICATED_TESTS]);
        const none = new Set<string>(KEYS_WITHOUT_BACKEND_ROUTE);
        expect(MATRIX.keys.filter((k) => !probed.has(k) && !none.has(k))).toEqual([]);
        // A key with a probe is not also "without a route": the list shrinks when routes arrive.
        expect(MATRIX.keys.filter((k) => probed.has(k) && none.has(k))).toEqual([]);
        expect([...probed, ...none].filter((k) => !MATRIX.keys.includes(k))).toEqual([]);
      });

      it.each(ROLES)(
        "%s: each probe is allowed exactly when the matrix grants it",
        async (role) => {
          const { headers } = await staffUser(getContainer(), role);
          const wrong: string[] = [];
          for (const p of PROBES) {
            const res = await call(p.method, p.path(ids), headers, p.body);
            const allowed = res.status !== 403;
            const expected = p.allowed ? p.allowed((k) => has(role, k)) : has(role, p.key);
            if (allowed !== expected)
              wrong.push(`${p.method} ${p.path(ids)} (${p.key}): ${res.status}`);
          }
          // Unmapped routes are Owner only.
          const unmapped = await call("get", "/admin/api-keys", headers);
          if ((unmapped.status !== 403) !== (role === "owner"))
            wrong.push(`unmapped: ${unmapped.status}`);
          expect(wrong).toEqual([]);
        },
      );

      it("cost and margin reach only roles with cost.view (Sales/Showroom never)", async () => {
        for (const role of ROLES) {
          const { headers } = await staffUser(getContainer(), role);
          const res = await call("get", `/admin/variants/${ids.variantId}/pricing`, headers);
          if (!has(role, "prices.view")) continue;
          const body = JSON.stringify(res.data);
          if (has(role, "cost.view")) {
            expect(res.data.pricing).toMatchObject({
              amount: 5000,
              cost_amount: 4200,
              margin_pct: 16,
            });
          } else {
            expect(res.data.pricing.amount).toBe(5000);
            expect(body).not.toMatch(/cost|margin|\b4200\b/);
          }
        }
      });

      it("price lists are sorted by a whole metadata object only with cost.view", async () => {
        for (const role of ROLES) {
          if (!has(role, "prices.view")) continue;
          const { headers } = await staffUser(getContainer(), role);
          for (const order of ["metadata", "-metadata"]) {
            const res = await call("get", `/admin/price-lists?order=${order}`, headers);
            expect([role, order, res.status]).toEqual([
              role,
              order,
              has(role, "cost.view") ? 200 : 403,
            ]);
          }
          const plain = await call("get", "/admin/price-lists?order=-created_at", headers);
          expect([role, plain.status]).toEqual([role, 200]);
        }
      });

      it("customers list is capped for roles without customers.export", async () => {
        const sales = await staffUser(getContainer(), "sales_showroom");
        const res = await call("get", "/admin/customers?limit=500", sales.headers);
        expect(res.status).toBe(200);
        expect(res.data.limit).toBe(50);
        const accounts = await staffUser(getContainer(), "accounts");
        expect((await call("get", "/admin/customers?limit=500", accounts.headers)).data.limit).toBe(
          500,
        );
      });

      it("core tax-rate and tax-region writes are blocked for everyone, the Owner too: use Settings → Tax", async () => {
        const owner = await staffUser(getContainer(), "owner");
        for (const path of ["/admin/tax-rates", "/admin/tax-regions"]) {
          expect((await call("get", path, owner.headers)).status).toBe(200);
        }
        const rate = await call("post", "/admin/tax-rates", owner.headers, {
          name: "VAT",
          code: "vat2",
          rate: 5,
        });
        const region = await call("post", "/admin/tax-regions", owner.headers, {
          country_code: "in",
        });
        for (const res of [rate, region]) {
          expect(res.status).toBe(403);
          expect(res.data.message).toBe("Tax is managed in Settings → Tax.");
        }
      });

      it("no role, disabled accounts and core /rbac routes are refused; public routes still work", async () => {
        const none = await staffUser(getContainer());
        const res = await call("get", "/admin/products", none.headers);
        expect(res.status).toBe(403);
        expect(res.data.message).toMatch(/no role/);

        const owner = await staffUser(getContainer(), "owner");
        expect((await call("get", "/rbac/me", owner.headers)).status).toBe(404);
        // Accepting an invite is public in Medusa: the guard leaves it to Medusa (401, not 403).
        const accept = await api.post(
          "/admin/invites/accept?token=bad",
          {},
          { validateStatus: () => true },
        );
        expect(accept.status).not.toBe(403);
      });

      it("role assignment: Owner any role, Manager only Sales/Warehouse; Developer starts disabled", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager");
        const newbie = await staffUser(container);
        const assign = (headers: object, userId: string, role: string) =>
          call("post", `/admin/users/${userId}/role`, headers, { role });

        expect((await assign(manager.headers, newbie.user.id, "sales_showroom")).status).toBe(200);
        expect((await rbac.getAccess(newbie.user.id)).role).toBe("sales_showroom");
        expect((await assign(manager.headers, newbie.user.id, "manager")).status).toBe(403);
        const accounts = await staffUser(container, "accounts");
        expect((await assign(manager.headers, accounts.user.id, "sales_showroom")).status).toBe(
          403,
        );
        expect((await assign(owner.headers, newbie.user.id, "nope")).status).toBe(400);
        expect((await assign(owner.headers, newbie.user.id, "")).status).toBe(400);

        // Developer: created disabled, refused everywhere until the Owner gives support access.
        const dev = await staffUser(container);
        expect((await assign(owner.headers, dev.user.id, "developer")).status).toBe(200);
        expect((await call("get", "/admin/products", dev.headers)).status).toBe(403);
        expect(
          (await call("post", `/admin/users/${dev.user.id}/enable`, owner.headers)).status,
        ).toBe(400);
        expect(
          (
            await call("post", `/admin/users/${dev.user.id}/support-access`, owner.headers, {
              duration: "1h",
              reason: "Checking the product import",
            })
          ).status,
        ).toBe(200);
        // Switching off ended the earlier sessions (#290): the Developer signs in again, after
        // the second of the switch-off.
        await new Promise((r) => setTimeout(r, 1000 - (Date.now() % 1000) + 20));
        const signedIn = await staffHeaders(container, dev.user.id);
        expect((await call("get", "/admin/products", signedIn)).status).toBe(200);
        expect(
          (await call("post", `/admin/users/${dev.user.id}/disable`, owner.headers)).status,
        ).toBe(200);
        expect((await call("get", "/admin/products", signedIn)).status).toBe(403);

        // The last Owner keeps the role; nobody switches off their own account.
        expect((await assign(owner.headers, owner.user.id, "manager")).status).toBe(400);
        expect(
          (await call("post", `/admin/users/${owner.user.id}/disable`, owner.headers)).status,
        ).toBe(400);
      });

      describe("security review regressions (#659)", () => {
        it("C1: upper-case and odd paths cannot skip the guard", async () => {
          const sales = await staffUser(getContainer(), "sales_showroom");
          for (const [method, path] of [
            ["post", "/admin/customers/EXPORT"],
            ["post", "/admin/Customers/Export"],
            ["post", "/admin/payments/pay_x/REFUND"],
            ["post", "/admin/orders/order_x/CREDIT-LINES"],
            ["post", "/admin/orders/order_x/FULFILLMENTS"],
            ["get", "/admin/API-KEYS"],
          ] as const) {
            expect([path, (await call(method, path, sales.headers)).status]).toEqual([path, 403]);
          }
          for (const path of [
            "/admin/customers%2Fexport",
            "/admin/customers/%2e%2e/export",
            "/admin//customers/export",
            "/admin/customers/export;x",
          ]) {
            // Refused (400 malformed, 403, or 404 when the router itself rejects it); never run.
            const status = (await call("post", path, sales.headers)).status;
            expect([path, status >= 400]).toEqual([path, true]);
          }
        });

        it("export files: only roles with the export key get a download URL", async () => {
          const files = getContainer().resolve(Modules.FILE);
          const [file] = await files.createFiles([
            {
              filename: `${Date.now()}-customer-exports.csv`,
              mimeType: "text/csv",
              content: Buffer.from("email\na@b.c").toString("base64"),
            },
          ]);
          const path = `/admin/uploads/${file!.id}`;
          for (const r of ["sales_showroom", "writer"]) {
            const u = await staffUser(getContainer(), r);
            expect([r, (await call("get", path, u.headers)).status]).toEqual([r, 403]);
          }
          const accounts = await staffUser(getContainer(), "accounts");
          const ok = await call("get", path, accounts.headers);
          expect(ok.status).toBe(200);
          expect(ok.data.file.url).toBeTruthy();
        });

        it("private files: GET /admin/uploads/private%2F… works, authorised by export key", async () => {
          const files = getContainer().resolve(Modules.FILE);
          const [file] = await files.createFiles([
            {
              filename: `private/${Date.now()}-customer-exports.csv`,
              mimeType: "text/csv",
              content: Buffer.from("email\na@b.c").toString("base64"),
            },
          ]);
          expect(file!.id.startsWith("private/")).toBe(true);
          const path = `/admin/uploads/${encodeURIComponent(file!.id)}`;
          const sales = await staffUser(getContainer(), "sales_showroom");
          expect((await call("get", path, sales.headers)).status).toBe(403);
          const accounts = await staffUser(getContainer(), "accounts");
          const ok = await call("get", path, accounts.headers);
          expect(ok.status).toBe(200);
          expect(ok.data.file.id).toBe(file!.id);
          // DELETE with an encoded slash is still refused.
          expect(
            (await api.delete(path, { headers: accounts.headers, validateStatus: () => true }))
              .status,
          ).toBe(400);
        });

        it("export download link: export key checked, then a fresh URL (302)", async () => {
          const files = getContainer().resolve(Modules.FILE);
          const [file] = await files.createFiles([
            {
              filename: `private/${Date.now()}-order-exports.csv`,
              mimeType: "text/csv",
              content: Buffer.from("email\na@b.c").toString("base64"),
            },
          ]);
          const link = `/admin/files/download?id=${encodeURIComponent(file!.id)}`;
          const get = (headers: object, path = link) =>
            api.get(path, { headers, maxRedirects: 0, validateStatus: () => true });
          const sales = await staffUser(getContainer(), "sales_showroom");
          const denied = await get(sales.headers);
          expect(denied.status).toBe(403);
          expect(denied.data.required).toEqual(["customers.export"]);
          const accounts = await staffUser(getContainer(), "accounts");
          const ok = await get(accounts.headers);
          expect(ok.status).toBe(302);
          expect(ok.headers.location).toContain(file!.id.replace("private/", ""));
          for (const bad of ["products/cam.jpg", "private/../x", "private/a/b", ""]) {
            const res = await get(
              accounts.headers,
              `/admin/files/download?id=${encodeURIComponent(bad)}`,
            );
            expect([bad, res.status]).toEqual([bad, 400]);
          }
          expect((await get({}, link)).status).toBe(401);
        });

        it("notifications: other channels (customer emails) need customers.view + orders.view", async () => {
          // An order email as #688 stores it (no email provider in tests: insert the row).
          const email = { id: `noti_test_${Date.now()}` };
          await getContainer()
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .table("notification")
            .insert({
              id: email.id,
              to: "buyer@example.test",
              channel: "email",
              template: "order-placed",
              data: JSON.stringify({ phone: "01700000000" }),
              status: "success",
            });
          const writer = await staffUser(getContainer(), "writer");
          const owner = await staffUser(getContainer(), "owner");
          expect(
            (await call("get", "/admin/notifications?channel=email", writer.headers)).status,
          ).toBe(403);
          expect(
            (await call("get", "/admin/notifications?$or[0][channel]=email", writer.headers))
              .status,
          ).toBe(403);
          // No channel: filtered to the writer's own feed.
          const mine = await call("get", "/admin/notifications", writer.headers);
          expect(mine.status).toBe(200);
          expect(JSON.stringify(mine.data)).not.toMatch(/buyer@example|01700000000/);
          expect(
            (await call("get", "/admin/notifications?channel=email", owner.headers)).status,
          ).toBe(200);
          const ownerList = await call("get", "/admin/notifications?channel=email", owner.headers);
          expect(ownerList.data.notifications.map((n: { id: string }) => n.id)).toContain(email.id);
          const one = `/admin/notifications/${email.id}`;
          expect((await call("get", one, writer.headers)).status).toBe(403);
          expect((await call("get", one, owner.headers)).status).toBe(200);
        });

        it("every denial logs one [rbac] denied line, without bodies or query strings", async () => {
          const logger = getContainer().resolve(ContainerRegistrationKeys.LOGGER);
          const warn = jest.spyOn(logger, "warn");
          const sales = await staffUser(getContainer(), "sales_showroom");
          await call("post", "/admin/customers/export?email=x@y.z", sales.headers, {
            secret_note: "do-not-log",
          });
          const lines = warn.mock.calls
            .map((c) => String(c[0]))
            .filter((l) => l.includes("[rbac]"));
          warn.mockRestore();
          expect(lines).toEqual([
            `[rbac] denied user=${sales.user.id} role=sales_showroom POST /admin/customers/export required=customers.export status=403`,
          ]);
          expect(lines.join("")).not.toMatch(/do-not-log|x@y\.z/);
        });

        it("#739: the admin shell a Settings page loads never 403s, so the admin never retries", async () => {
          const writer = await staffUser(getContainer(), "writer");
          // What the 2.23.1 dashboard loads on a Settings page (QA probe), in one pass.
          const shell = [
            "/admin/users/me",
            "/admin/stores",
            "/admin/feature-flags",
            "/admin/modules",
            "/admin/me/permissions",
            "/admin/notifications",
            "/admin/layouts/configurations",
            "/admin/layouts/settings.sidebar/configuration",
            "/admin/layouts/topbar/configuration",
            "/admin/search-indexes",
            "/admin/cloud/announcements",
          ];
          expect(shell.length).toBeLessThan(30);
          for (const path of shell) {
            const status = (await call("get", path, writer.headers)).status;
            // 200, or 404 where an optional module is absent: anything but a 403 retry.
            expect([path, status === 403]).toEqual([path, false]);
          }
          // Writes on the same routes stay Owner only.
          for (const [method, path] of [
            ["post", "/admin/layouts/topbar/configuration"],
            ["post", "/admin/search-indexes/products/reindex"],
          ] as const) {
            expect([path, (await call(method, path, writer.headers)).status]).toEqual([path, 403]);
          }
          const del = await api.delete("/admin/layouts/topbar/configuration", {
            headers: writer.headers,
            validateStatus: () => true,
          });
          expect(del.status).toBe(403);
        });

        it("fallback: unmapped routes are Owner only, in any case", async () => {
          const manager = await staffUser(getContainer(), "manager");
          const owner = await staffUser(getContainer(), "owner");
          for (const path of ["/admin/api-keys", "/admin/promotions", "/admin/Promotions"]) {
            expect((await call("get", path, manager.headers)).status).toBe(403);
            expect((await call("get", path, owner.headers)).status).toBe(200);
          }
        });

        it("a customer's groups change only for the Owner, from both sides", async () => {
          const container = getContainer();
          const customers = container.resolve(Modules.CUSTOMER);
          const customer = await customers.createCustomers({ email: "groups@shop.test" });
          const group = await customers.createCustomerGroups({ name: "Dealers" });
          const own = await rbac.createRoles({
            key: "custom_phone_orders",
            name: { en: "Phone orders", bn: "ফোন অর্ডার" },
            description: { en: "", bn: "" },
            base_role_key: "sales_showroom",
          });
          await rbac.createRolePermissions(
            ["customers.view", "orders.create"].map((permission_key) => ({
              role_id: own.id,
              permission_key,
            })),
          );
          const custom = await staffUser(container, "sales_showroom");
          await rbac.setUserRole(custom.user.id, own.key);
          const manager = await staffUser(container, "manager");
          const owner = await staffUser(container, "owner");
          const groupsOf = async () =>
            (await customers.retrieveCustomer(customer.id, { relations: ["groups"] })).groups.map(
              (g) => g.id,
            );
          const sides = [
            [`/admin/customers/${customer.id}/customer-groups`, group.id],
            [`/admin/customer-groups/${group.id}/customers`, customer.id],
          ] as const;

          for (const { headers } of [manager, custom]) {
            for (const [path, id] of sides) {
              expect((await call("post", path, headers, { add: [id] })).status).toBe(403);
            }
            // The rest of the customer stays theirs to edit.
            const edit = await call("post", `/admin/customers/${customer.id}`, headers, {
              company_name: "Rahim Traders",
            });
            expect(edit.status).toBe(200);
          }
          expect(await groupsOf()).toEqual([]);
          for (const [path, id] of sides) {
            expect((await call("post", path, owner.headers, { add: [id] })).status).toBe(200);
            expect(await groupsOf()).toEqual([group.id]);
            for (const { headers } of [manager, custom]) {
              expect((await call("post", path, headers, { remove: [id] })).status).toBe(403);
            }
            expect(await groupsOf()).toEqual([group.id]);
            expect((await call("post", path, owner.headers, { remove: [id] })).status).toBe(200);
            expect(await groupsOf()).toEqual([]);
          }
        });

        it("an API key is revoked at once: a time for later is refused", async () => {
          const owner = await staffUser(getContainer(), "owner");
          const made = await call("post", "/admin/api-keys", owner.headers, {
            title: "Old shop",
            type: "publishable",
          });
          const path = `/admin/api-keys/${made.data.api_key.id}`;
          for (const revoke_in of [0, 3600]) {
            const res = await call("post", `${path}/revoke`, owner.headers, { revoke_in });
            expect(res.status).toBe(400);
            expect(res.data.message).toContain("revoke_in");
          }
          const state = async () =>
            (await call("get", path, owner.headers)).data.api_key.revoked_at as string | null;
          expect(await state()).toBeNull();
          expect((await call("post", `${path}/revoke`, owner.headers)).status).toBe(200);
          expect(Date.parse((await state())!)).toBeLessThanOrEqual(Date.now());
        });

        it("H1: a deleted user's token stops working and their role is removed", async () => {
          const container = getContainer();
          await staffUser(container, "owner"); // a second Owner, so deleting is allowed
          const owner = await staffUser(container, "owner");
          const leaver = await staffUser(container, "manager");
          expect((await call("get", "/admin/products", leaver.headers)).status).toBe(200);
          const del = await api.delete(`/admin/users/${leaver.user.id}`, {
            headers: owner.headers,
            validateStatus: () => true,
          });
          expect(del.status).toBe(200);
          const res = await call("get", "/admin/products", leaver.headers);
          expect(res.status).toBe(403);
          expect(res.data.message).toMatch(/no longer exists/);
          for (const end = Date.now() + 5000; Date.now() < end;) {
            if ((await rbac.getAccess(leaver.user.id)).disabled) break;
            await new Promise((r) => setTimeout(r, 100));
          }
          expect(await rbac.getAccess(leaver.user.id)).toMatchObject({
            role: null,
            disabled: true,
          });
        });

        it("M1: the last active Owner cannot be demoted, disabled or deleted", async () => {
          const container = getContainer();
          const a = await staffUser(container, "owner");
          const b = await staffUser(container, "owner");
          // Two active Owners: B may be switched off.
          expect((await call("post", `/admin/users/${b.user.id}/disable`, a.headers)).status).toBe(
            200,
          );
          // Now A is the only active Owner (B still holds the role, but is off).
          const demote = await call("post", `/admin/users/${a.user.id}/role`, a.headers, {
            role: "manager",
          });
          expect(demote.status).toBe(400);
          const del = await api.delete(`/admin/users/${a.user.id}`, {
            headers: a.headers,
            validateStatus: () => true,
          });
          expect(del.status).toBe(400);
          expect((await rbac.getAccess(a.user.id)).role).toBe("owner");
          // A third Owner who is switched on lets A step down.
          const c = await staffUser(container, "owner");
          expect(
            (await call("post", `/admin/users/${a.user.id}/role`, c.headers, { role: "manager" }))
              .status,
          ).toBe(200);
        });

        it("#659 P1: a failed Developer assignment never leaves an active Developer", async () => {
          const container = getContainer();
          const owner = await staffUser(container, "owner");
          const toDev = (id: string) =>
            call("post", `/admin/users/${id}/role`, owner.headers, { role: "developer" });

          // Switching off fails: the role is not changed.
          const a = await staffUser(container, "support_readonly");
          const off = jest
            .spyOn(rbac, "setUserDisabled")
            .mockRejectedValueOnce(new Error("forced"));
          expect((await toDev(a.user.id)).status).toBeGreaterThanOrEqual(400);
          off.mockRestore();
          expect(await rbac.getAccess(a.user.id)).toMatchObject({
            role: "support_readonly",
            disabled: false,
          });

          // Setting the role fails after the switch-off: the switch is put back, role unchanged.
          const b = await staffUser(container, "support_readonly");
          const set = jest.spyOn(rbac, "setUserRole").mockRejectedValueOnce(new Error("forced"));
          expect((await toDev(b.user.id)).status).toBeGreaterThanOrEqual(400);
          set.mockRestore();
          expect(await rbac.getAccess(b.user.id)).toMatchObject({
            role: "support_readonly",
            disabled: false,
          });

          // The happy path still gives a switched-off Developer.
          expect((await toDev(b.user.id)).status).toBe(200);
          expect(await rbac.getAccess(b.user.id)).toMatchObject({
            role: "developer",
            disabled: true,
          });
        });

        it("#659 P1: two parallel deletes of the last two Owners: exactly one succeeds", async () => {
          const container = getContainer();
          const a = await staffUser(container, "owner");
          const b = await staffUser(container, "owner");
          // Slow the core delete down, so both requests overlap between check and delete.
          const users = container.resolve(Modules.USER);
          const original = users.softDeleteUsers.bind(users);
          const slow = jest
            .spyOn(users, "softDeleteUsers")
            .mockImplementation(async (...args: Parameters<typeof original>) => {
              await new Promise((r) => setTimeout(r, 500));
              return original(...args);
            });
          const del = (target: string, headers: object) =>
            api.delete(`/admin/users/${target}`, { headers, validateStatus: () => true });
          const results = await Promise.all([del(b.user.id, a.headers), del(a.user.id, b.headers)]);
          slow.mockRestore();
          expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
          const left = await users.listUsers({ id: [a.user.id, b.user.id] });
          expect(left).toHaveLength(1);
        });

        it("#659: a failed core delete releases the Owner lock at once", async () => {
          const container = getContainer();
          const owner = await staffUser(container, "owner");
          const other = await staffUser(container, "support_readonly");
          // Medusa answers 200 for an unknown id, so force the core delete itself to fail
          // (its workflow soft-deletes the user).
          const users = container.resolve(Modules.USER);
          const broken = jest
            .spyOn(users, "softDeleteUsers")
            .mockRejectedValueOnce(new Error("forced"));
          const del = await api.delete(`/admin/users/${other.user.id}`, {
            headers: owner.headers,
            validateStatus: () => true,
          });
          broken.mockRestore();
          expect(del.status).toBeGreaterThanOrEqual(400);
          expect(await users.listUsers({ id: other.user.id })).toHaveLength(1);
          const started = Date.now();
          const res = await call("post", `/admin/users/${other.user.id}/role`, owner.headers, {
            role: "manager",
          });
          expect(res.status).toBe(200);
          expect(Date.now() - started).toBeLessThan(2000);
        });

        it("#659: a rollback that would leave no active Owner keeps the change and logs it", async () => {
          const container = getContainer();
          const a = await staffUser(container, "owner");
          const x = await staffUser(container, "manager");
          const warn = jest.spyOn(container.resolve(ContainerRegistrationKeys.LOGGER), "warn");
          // While X is being made Owner, A is switched off; then the audit write fails.
          const fail = jest
            .spyOn(container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE), "createAuditEntries")
            .mockImplementationOnce(async () => {
              await rbac.setUserDisabled(a.user.id, true);
              throw new Error("audit down");
            });
          const res = await call("post", `/admin/users/${x.user.id}/role`, a.headers, {
            role: "owner",
          });
          fail.mockRestore();
          expect(res.status).toBeGreaterThanOrEqual(400);
          expect((await rbac.getAccess(x.user.id)).role).toBe("owner");
          expect(warn.mock.calls.flat().join(" ")).toMatch(/rollback of role\.change .* skipped/);
          warn.mockRestore();

          // With another active Owner, the same failure is rolled back as usual.
          const y = await staffUser(container, "manager");
          const fail2 = jest
            .spyOn(container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE), "createAuditEntries")
            .mockRejectedValueOnce(new Error("audit down"));
          const res2 = await call("post", `/admin/users/${y.user.id}/role`, x.headers, {
            role: "owner",
          });
          fail2.mockRestore();
          expect(res2.status).toBeGreaterThanOrEqual(400);
          expect((await rbac.getAccess(y.user.id)).role).toBe("manager");
        });

        it("#659 P1: list caps hold at the layer the core handler reads (rows, not just metadata)", async () => {
          const container = getContainer();
          const sales = await staffUser(container, "sales_showroom");
          const accounts = await staffUser(container, "accounts");
          await container
            .resolve(Modules.CUSTOMER)
            .createCustomers(
              Array.from({ length: 60 }, (_, n) => ({ email: `cap${n}@example.test` })),
            );
          await container.resolve(Modules.ORDER).createOrders(
            Array.from({ length: 60 }, (_, n) => ({
              currency_code: "bdt",
              email: `cap${n}@example.test`,
              items: [{ title: "Camera", quantity: 1, unit_price: 100 }],
            })),
          );
          await container.resolve(Modules.ORDER).createOrders(
            Array.from({ length: 60 }, (_, n) => ({
              currency_code: "bdt",
              email: `draft${n}@example.test`,
              status: "draft" as const,
              is_draft_order: true,
              items: [{ title: "Camera", quantity: 1, unit_price: 100 }],
            })),
          );
          for (const [list, rows] of [
            ["/admin/customers", "customers"],
            ["/admin/orders", "orders"],
            ["/admin/draft-orders", "draft_orders"],
          ] as const) {
            for (const q of ["limit=1000", "limit=1000&limit=1000", "limit=-1", "limit=0"]) {
              const res = await call("get", `${list}?${q}`, sales.headers);
              expect([list, q, res.status]).toEqual([list, q, 200]);
              expect(res.data[rows].length).toBeLessThanOrEqual(50);
              expect(res.data[rows].length).toBeGreaterThan(0);
            }
            for (const q of ["offset=500", "offset=200", "offset=0&offset=500", "offset=-1"]) {
              expect([list, q, (await call("get", `${list}?${q}`, sales.headers)).status]).toEqual([
                list,
                q,
                403,
              ]);
            }
            const all = await call("get", `${list}?limit=1000`, accounts.headers);
            expect(all.data[rows].length).toBeGreaterThanOrEqual(60);
          }
        });

        it("B2: Writer edits text and SEO title only; not status, handle or noindex", async () => {
          const writer = await staffUser(getContainer(), "writer");
          const seo = await staffUser(getContainer(), "content_seo");
          const edit = (headers: object, body: object) =>
            call("post", `/admin/products/${ids.productId}`, headers, body);
          expect((await edit(writer.headers, { description: "New text" })).status).toBe(200);
          // SEO text goes through its own checked route (issue 304), not raw metadata.
          expect((await edit(writer.headers, { metadata: { seo_title: "T" } })).status).toBe(403);
          expect(
            (
              await call("post", `/admin/products/${ids.productId}/seo`, writer.headers, {
                seo_title: "T",
              })
            ).status,
          ).toBe(200);
          expect((await edit(writer.headers, { status: "draft" })).status).toBe(403);
          expect((await edit(writer.headers, { handle: "new-slug" })).status).toBe(403);
          expect((await edit(writer.headers, { metadata: { seo_noindex: true } })).status).toBe(
            403,
          );
          expect((await edit(writer.headers, { metadata: { import_status: "x" } })).status).toBe(
            403,
          );
          expect((await edit(seo.headers, { metadata: { seo_noindex: true } })).status).toBe(200);
        });

        it("B3: prices in draft orders need prices.edit; cancelling a paid order needs refunds.create", async () => {
          const container = getContainer();
          const orderManager = await staffUser(container, "order_manager");
          const manager = await staffUser(container, "manager");
          const priced = { email: "a@b.c", items: [{ title: "X", quantity: 1, unit_price: 1 }] };
          expect(
            (await call("post", "/admin/draft-orders", orderManager.headers, priced)).status,
          ).toBe(403);
          expect(
            (await call("post", "/admin/draft-orders", manager.headers, priced)).status,
          ).not.toBe(403);

          const order = await container.resolve(Modules.ORDER).createOrders({
            currency_code: "bdt",
            email: "buyer@example.test",
            items: [{ title: "Camera", quantity: 1, unit_price: 5000 }],
          });
          const payment = container.resolve(Modules.PAYMENT);
          const [collection] = await payment.createPaymentCollections([
            { currency_code: "bdt", amount: 5000 },
          ]);
          await payment.updatePaymentCollections(collection!.id, {
            captured_amount: 5000,
          } as never);
          await container.resolve(ContainerRegistrationKeys.LINK).create({
            [Modules.ORDER]: { order_id: order.id },
            [Modules.PAYMENT]: { payment_collection_id: collection!.id },
          });
          const cancel = await call(
            "post",
            `/admin/orders/${order.id}/cancel`,
            orderManager.headers,
          );
          expect(cancel.status).toBe(403);
          expect(cancel.data.required).toEqual(["orders.edit", "refunds.create"]);

          // G1: free delivery on a draft order is a price change too.
          const sales = await staffUser(container, "sales_showroom");
          const shipping = await call(
            "post",
            "/admin/draft-orders/order_x/edit/shipping-methods",
            sales.headers,
            { shipping_option_id: "so_x", amount: 0 },
          );
          expect(shipping.status).toBe(403);
          expect(shipping.data.required).toEqual(["orders.create", "prices.edit"]);
        });

        it("G2: only roles with customers.export may export orders", async () => {
          const container = getContainer();
          for (const role of [
            "warehouse_stock",
            "support_readonly",
            "sales_showroom",
            "order_manager",
          ]) {
            const user = await staffUser(container, role);
            expect([
              role,
              (await call("post", "/admin/orders/export", user.headers)).status,
            ]).toEqual([role, 403]);
          }
          const accounts = await staffUser(container, "accounts");
          expect((await call("post", "/admin/orders/export", accounts.headers)).status).not.toBe(
            403,
          );
        });

        it("M2: roles without customers.export see the first 200 customers and orders only", async () => {
          const sales = await staffUser(getContainer(), "sales_showroom");
          const accounts = await staffUser(getContainer(), "accounts");
          for (const list of ["/admin/customers", "/admin/orders", "/admin/draft-orders"]) {
            expect((await call("get", `${list}?offset=150&limit=50`, sales.headers)).status).toBe(
              200,
            );
            expect((await call("get", `${list}?offset=180&limit=50`, sales.headers)).status).toBe(
              403,
            );
            expect((await call("get", `${list}?offset=190`, sales.headers)).status).toBe(403);
            const capped = await call("get", `${list}?limit=500`, sales.headers);
            expect(capped.data.limit).toBe(50);
            expect((await call("get", `${list}?offset=500`, accounts.headers)).status).toBe(200);
          }
        });

        it("L1: secret API keys are refused on the admin API", async () => {
          const key = await getContainer()
            .resolve(Modules.API_KEY)
            .createApiKeys({ title: "Probe", type: "secret", created_by: "test" });
          const res = await call("get", "/admin/products", {
            authorization: `Basic ${Buffer.from(`${key.token}:`).toString("base64")}`,
          });
          expect(res.status).toBe(403);
        });

        it("L2 / L4: public admin routes stay public; system-default views need settings.edit", async () => {
          expect(
            (await api.get("/admin/feature-flags", { validateStatus: () => true })).status,
          ).toBe(200);
          // The login page's shop name and logos (light and dark: public storefront files), read
          // before sign-in, and the shortest password of the invite page: only those four fields.
          const brand = await api.get("/admin/login-brand", { validateStatus: () => true });
          expect(brand.status).toBe(200);
          expect(Object.keys(brand.data).sort()).toEqual([
            "logo_dark_url",
            "logo_url",
            "name",
            "password_min_length",
          ]);
          // Anything else under /admin still needs a sign-in.
          expect(
            (await api.get("/admin/login-brands", { validateStatus: () => true })).status,
          ).toBeGreaterThanOrEqual(400);
          const sales = await staffUser(getContainer(), "sales_showroom");
          const owner = await staffUser(getContainer(), "owner");
          const view = { name: "Everyone", is_system_default: true, configuration: {} };
          expect(
            (await call("post", "/admin/views/products/configurations", sales.headers, view))
              .status,
          ).toBe(403);
          expect(
            (await call("post", "/admin/views/products/configurations", owner.headers, view))
              .status,
          ).not.toBe(403);
        });
      });

      it("me/permissions and roles list", async () => {
        const sales = await staffUser(getContainer(), "sales_showroom");
        const me = await call("get", "/admin/me/permissions", sales.headers);
        expect(me.data).toMatchObject({
          role: "sales_showroom",
          permissions: [...MATRIX.roles.sales_showroom!.permissions].sort(),
        });
        // Every hidden link really is refused, and an open one is not hidden.
        expect(me.data.hidden_menu).toEqual(
          expect.arrayContaining(["/promotions", "/settings/users", "/settings/secret-api-keys"]),
        );
        expect(me.data.hidden_menu).not.toContain("/orders");
        expect((await call("get", "/admin/promotions", sales.headers)).status).toBe(403);
        expect((await call("get", "/admin/roles", sales.headers)).status).toBe(403);
        const owner = await staffUser(getContainer(), "owner");
        const roles = await call("get", "/admin/roles", owner.headers);
        expect(roles.data.roles).toHaveLength(10);
        expect(
          (await call("get", "/admin/me/permissions", owner.headers)).data.permissions,
        ).toEqual(MATRIX.keys);
        expect(
          (await call("get", "/admin/me/permissions", owner.headers)).data.hidden_menu,
        ).toEqual([]);
      });
    });
  },
});
