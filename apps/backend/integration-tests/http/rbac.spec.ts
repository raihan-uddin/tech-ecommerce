import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { MATRIX } from "../../src/lib/rbac/matrix";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ROLES = Object.keys(MATRIX.roles);
const has = (role: string, key: string) =>
  role === "owner" || MATRIX.roles[role]!.permissions.includes(key);

type Ids = { productId: string; variantId: string; targetUserId: string };
type Probe = { key: string; method: "get" | "post"; path: (ids: Ids) => string; body?: object };

/** One request per permission key with a route at launch; allowed ⇔ the role has the key. */
const PROBES: Probe[] = [
  { key: "catalogue.view", method: "get", path: () => "/admin/products" },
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
  { key: "settings.edit", method: "post", path: () => "/admin/tax-regions", body: {} },
  {
    key: "staff.manage",
    method: "post",
    path: (i) => `/admin/users/${i.targetUserId}/disable`,
  },
];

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

      it.each(ROLES)(
        "%s: each probe is allowed exactly when the matrix grants it",
        async (role) => {
          const { headers } = await staffUser(getContainer(), role);
          const wrong: string[] = [];
          for (const p of PROBES) {
            const res = await call(p.method, p.path(ids), headers, p.body);
            const allowed = res.status !== 403;
            if (allowed !== has(role, p.key)) wrong.push(`${p.key}: ${res.status}`);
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
            expect(body).not.toMatch(/cost|margin|4200/);
          }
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

        // Developer: created disabled, refused everywhere until the Owner enables it.
        const dev = await staffUser(container);
        expect((await assign(owner.headers, dev.user.id, "developer")).status).toBe(200);
        expect((await call("get", "/admin/products", dev.headers)).status).toBe(403);
        expect(
          (await call("post", `/admin/users/${dev.user.id}/enable`, owner.headers)).status,
        ).toBe(200);
        expect((await call("get", "/admin/products", dev.headers)).status).toBe(200);
        expect(
          (await call("post", `/admin/users/${dev.user.id}/disable`, owner.headers)).status,
        ).toBe(200);
        expect((await call("get", "/admin/products", dev.headers)).status).toBe(403);

        // The last Owner keeps the role; nobody switches off their own account.
        expect((await assign(owner.headers, owner.user.id, "manager")).status).toBe(400);
        expect(
          (await call("post", `/admin/users/${owner.user.id}/disable`, owner.headers)).status,
        ).toBe(400);
      });

      it("me/permissions and roles list", async () => {
        const sales = await staffUser(getContainer(), "sales_showroom");
        const me = await call("get", "/admin/me/permissions", sales.headers);
        expect(me.data).toEqual({
          role: "sales_showroom",
          permissions: [...MATRIX.roles.sales_showroom!.permissions].sort(),
        });
        expect((await call("get", "/admin/roles", sales.headers)).status).toBe(403);
        const owner = await staffUser(getContainer(), "owner");
        const roles = await call("get", "/admin/roles", owner.headers);
        expect(roles.data.roles).toHaveLength(10);
        expect(
          (await call("get", "/admin/me/permissions", owner.headers)).data.permissions,
        ).toEqual(MATRIX.keys);
      });
    });
  },
});
