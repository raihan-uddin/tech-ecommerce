import http from "node:http";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { MASK, recordAudit } from "../../src/lib/audit/record";
import { Migration20261203100008 } from "../../src/modules/audit-log/migrations/Migration20261203100008";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { waitForAuditEntries } from "../helpers/audit";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();

type Entry = {
  action: string;
  entity_type: string;
  entity_id: string | null;
  actor_user_id: string | null;
  actor_email: string | null;
  actor_role: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

/** Core writes are audited just after the response: wait for the entry. */
async function waitForEntry(
  container: MedusaContainer,
  filters: Record<string, unknown>,
  timeoutMs = 5000,
): Promise<Entry> {
  const [entry] = await waitForAuditEntries(container, filters, 1, timeoutMs);
  return entry as unknown as Entry;
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("audit log (#294)", () => {
      let productId: string;
      let variantId: string;
      let regionId: string;
      let audit: AuditLogModuleService;
      const post = (path: string, body: object, headers: object) =>
        api.post(path, body, { headers, validateStatus: () => true });

      beforeEach(async () => {
        const container = getContainer();
        audit = container.resolve(AUDIT_LOG_MODULE);
        regionId = (await seedStore(container, client!)).regionId;
        await seedRoles(container);
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Audit camera",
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
        productId = result[0]!.id;
        variantId = result[0]!.variants[0]!.id;
      });

      it("role change, disable and enable: who, before → after (fail-closed workflow)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const staff = await staffUser(container, "sales_showroom");
        await post(
          `/admin/users/${staff.user.id}/role`,
          { role: "warehouse_stock" },
          owner.headers,
        );
        await post(`/admin/users/${staff.user.id}/disable`, {}, owner.headers);
        await post(`/admin/users/${staff.user.id}/enable`, {}, owner.headers);

        const entries = (await audit.listAuditEntries(
          { entity_id: staff.user.id },
          { order: { created_at: "ASC" } },
        )) as unknown as Entry[];
        expect(entries.map((e) => [e.action, e.before, e.after])).toEqual([
          ["role.change", { role: "sales_showroom" }, { role: "warehouse_stock" }],
          ["user.disable", { disabled: false }, { disabled: true }],
          ["user.enable", { disabled: true }, { disabled: false }],
        ]);
        expect(entries[0]).toMatchObject({
          actor_user_id: owner.user.id,
          actor_email: owner.user.email,
          actor_role: "owner",
        });
      });

      it("cost change is audited; if the entry cannot be written the change is rolled back", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const pricing = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
        await pricing.createVariantCosts({
          variant_id: variantId,
          cost_amount: 4000,
          source: "erp_import",
        });

        const ok = await post(
          `/admin/variants/${variantId}/cost`,
          { cost_amount: 4200 },
          owner.headers,
        );
        expect(ok.status).toBe(200);
        const entry = await waitForEntry(container, { action: "cost.update" });
        expect(entry).toMatchObject({
          entity_id: variantId,
          before: { cost_amount: 4000 },
          after: { cost_amount: 4200 },
        });

        // Fail-closed: the audit write fails → the cost stays 4200.
        const spy = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValueOnce(new Error("db down"));
        const failed = await post(
          `/admin/variants/${variantId}/cost`,
          { cost_amount: 1 },
          owner.headers,
        );
        spy.mockRestore();
        expect(failed.status).toBeGreaterThanOrEqual(400);
        const [cost] = await pricing.listVariantCosts({ variant_id: variantId });
        expect(Number(cost!.cost_amount)).toBe(4200);

        // Validation and permission.
        expect(
          (await post(`/admin/variants/${variantId}/cost`, { cost_amount: -1 }, owner.headers))
            .status,
        ).toBe(400);
        const manager = await staffUser(container, "manager");
        expect(
          (await post(`/admin/variants/${variantId}/cost`, { cost_amount: 5 }, manager.headers))
            .status,
        ).toBe(403);
      });

      it("core price change: price.update with before → after", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const res = await post(
          `/admin/products/${productId}/variants/${variantId}`,
          { prices: [{ currency_code: "bdt", amount: 5500 }] },
          manager.headers,
        );
        expect(res.status).toBe(200);
        const entry = await waitForEntry(container, { action: "price.update" });
        expect(entry).toMatchObject({
          entity_id: variantId,
          actor_user_id: manager.user.id,
          actor_role: "manager",
        });
        const amounts = (e: Record<string, unknown> | null) =>
          (e!.prices as { amount: number }[]).map((p) => p.amount);
        expect(amounts(entry.before)).toEqual([5000]);
        expect(amounts(entry.after)).toEqual([5500]);
      });

      it("core stock change: stock.adjust with before → after", async () => {
        const container = getContainer();
        const inventory = container.resolve(Modules.INVENTORY);
        const [location] = await container.resolve(Modules.STOCK_LOCATION).listStockLocations({});
        const item = await inventory.createInventoryItems({ sku: "AUDIT-1" });
        await inventory.createInventoryLevels({
          inventory_item_id: item.id,
          location_id: location!.id,
          stocked_quantity: 3,
        });
        const warehouse = await staffUser(container, "warehouse_stock");
        const res = await post(
          `/admin/inventory-items/${item.id}/location-levels/${location!.id}`,
          { stocked_quantity: 7 },
          warehouse.headers,
        );
        expect(res.status).toBe(200);
        const entry = await waitForEntry(container, { action: "stock.adjust" });
        expect(entry.before).toMatchObject({ stocked_quantity: 3 });
        expect(entry.after).toMatchObject({ stocked_quantity: 7 });
        expect(entry.actor_role).toBe("warehouse_stock");
      });

      it("tax (settings) change: settings.tax.update 0 → 7.5; core tax-rate writes are blocked", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        await seedSettings(container, client!);
        const [rate] = await container.resolve(Modules.TAX).listTaxRates({ code: "vat" });
        expect(
          (await post(`/admin/tax-rates/${rate!.id}`, { rate: 7.5 }, owner.headers)).status,
        ).toBe(403);
        const res = await post(
          "/admin/settings/tax",
          { value: { vat_rate_pct: 7.5, prices_include_tax: true } },
          owner.headers,
        );
        expect(res.status).toBe(200);
        const entry = await waitForEntry(container, { action: "settings.tax.update" });
        expect(entry.before).toMatchObject({ vat_rate_pct: 0 });
        expect(entry.after).toMatchObject({ vat_rate_pct: 7.5 });
      });

      it("order status change: order.cancel with status before → after", async () => {
        const container = getContainer();
        const order = await container.resolve(Modules.ORDER).createOrders({
          currency_code: "bdt",
          email: "buyer@example.test",
          items: [{ title: "Camera", quantity: 1, unit_price: 5000 }],
        });
        const orders = await staffUser(container, "order_manager");
        const res = await post(`/admin/orders/${order.id}/cancel`, {}, orders.headers);
        expect(res.status).toBe(200);
        const entry = await waitForEntry(container, { action: "order.cancel" });
        expect(entry).toMatchObject({ entity_type: "order", entity_id: order.id });
        expect(entry.before).toMatchObject({ status: "pending" });
        expect(entry.after).toMatchObject({ status: "canceled" });
      });

      it("other core writes record the request body, secrets masked; failed requests are not logged", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        await post("/admin/product-categories", { name: "Audited" }, owner.headers);
        const entry = await waitForEntry(container, { action: "product-categories.create" });
        expect(entry.after).toMatchObject({ name: "Audited" }); // the validated body

        await post("/admin/product-categories", { nope: true }, owner.headers); // 400
        await new Promise((r) => setTimeout(r, 300));
        expect(await audit.listAuditEntries({ action: "product-categories.create" })).toHaveLength(
          1,
        );

        const written = await recordAudit(container, {
          actor: { user_id: null, role: null },
          action: "integration.update",
          entity_type: "integration",
          after: { api_key: "sk_live_123", password: "p", name: "email" },
        });
        expect(written.after).toEqual({ api_key: MASK, password: MASK, name: "email" });
      });

      it("a core write still succeeds when the audit write fails, and an alert is logged", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
        const errors = jest.spyOn(logger, "error");
        const spy = jest.spyOn(audit, "createAuditEntries").mockRejectedValue(new Error("db down"));
        const res = await post("/admin/product-categories", { name: "Still saved" }, owner.headers);
        expect(res.status).toBe(200);
        const end = Date.now() + 10_000;
        while (
          !errors.mock.calls.some((c) => String(c[0]).includes("[audit] ALERT")) &&
          Date.now() < end
        ) {
          await new Promise((r) => setTimeout(r, 200));
        }
        const attempts = spy.mock.calls.length;
        const alert = errors.mock.calls
          .map((c) => String(c[0]))
          .find((m) => m.includes("[audit] ALERT"));
        spy.mockRestore();
        errors.mockRestore();
        expect(attempts).toBe(5); // first try + 3 retries + the minimal entry
        // The whole line: the action and the record id, no values and nobody's name or id.
        expect(alert).toBe(
          "[audit] ALERT: entry lost after 5 attempts: action=product-categories.create id=none entries=1",
        );
        const [category] = await container
          .resolve(Modules.PRODUCT)
          .listProductCategories({ name: "Still saved" });
        expect(category).toBeDefined();
      });

      it("H2: when the full entry cannot be stored, a minimal entry is written instead", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const spy = jest.spyOn(audit, "createAuditEntries");
        for (let i = 0; i < 4; i++) spy.mockRejectedValueOnce(new Error("invalid input"));
        await post("/admin/product-categories", { name: "Minimal" }, owner.headers);
        const entry = await waitForEntry(
          container,
          { action: "product-categories.create" },
          10_000,
        );
        spy.mockRestore();
        expect(entry.after).toEqual({ _unstorable: true });
        expect(entry.actor_user_id).toBe(owner.user.id);
      });

      it("H1: the entry is written even when the client drops the connection", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const url = new URL("/admin/product-categories", api.defaults.baseURL);
        const body = JSON.stringify({ name: "Dropped" });
        await new Promise<void>((resolve) => {
          const req = http.request(url, {
            method: "POST",
            headers: {
              ...owner.headers,
              "content-type": "application/json",
              "content-length": Buffer.byteLength(body),
            },
          });
          req.on("error", () => resolve());
          req.end(body, () => setTimeout(() => (req.destroy(), resolve()), 5));
        });
        const entry = await waitForEntry(
          container,
          { action: "product-categories.create" },
          10_000,
        );
        expect(entry.after).toMatchObject({ name: "Dropped" });
      });

      it("stock.batch (go-live count): before → after per level, request kept", async () => {
        const container = getContainer();
        const inventory = container.resolve(Modules.INVENTORY);
        const [location] = await container.resolve(Modules.STOCK_LOCATION).listStockLocations({});
        const item = await inventory.createInventoryItems({ sku: "COUNT-1" });
        await inventory.createInventoryLevels({
          inventory_item_id: item.id,
          location_id: location!.id,
          stocked_quantity: 3,
        });
        const warehouse = await staffUser(container, "warehouse_stock");
        const res = await post(
          "/admin/inventory-items/location-levels/batch",
          {
            update: [
              { inventory_item_id: item.id, location_id: location!.id, stocked_quantity: 9 },
            ],
          },
          warehouse.headers,
        );
        expect(res.status).toBe(200);
        const entry = await waitForEntry(container, { action: "stock.batch" });
        const key = `${item.id}:${location!.id}`;
        expect((entry.before as Record<string, { stocked_quantity: number }>)[key]).toMatchObject({
          stocked_quantity: 3,
        });
        const after = entry.after as { state: Record<string, unknown>; request: unknown };
        expect(after.state[key]).toMatchObject({ stocked_quantity: 9 });
        expect(after.request).toMatchObject({ update: [{ stocked_quantity: 9 }] });
      });

      it("price.batch on variants; order.update without a verb; customers keep field names only", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        await post(
          `/admin/products/${productId}/variants/batch`,
          { update: [{ id: variantId, prices: [{ currency_code: "bdt", amount: 6000 }] }] },
          manager.headers,
        );
        const batch = await waitForEntry(container, { action: "price.batch" });
        const amountOf = (state: unknown) =>
          (state as Record<string, { prices: { amount: number }[] }>)[variantId]!.prices[0]!.amount;
        expect(amountOf(batch.before)).toBe(5000);
        expect(amountOf((batch.after as { state: unknown }).state)).toBe(6000);

        const order = await container.resolve(Modules.ORDER).createOrders({
          currency_code: "bdt",
          email: "buyer@example.test",
          items: [{ title: "Camera", quantity: 1, unit_price: 5000 }],
        });
        await post(`/admin/orders/${order.id}`, { email: "new@example.test" }, manager.headers);
        const orderEntry = await waitForEntry(container, { action: "order.update" });
        expect(orderEntry.entity_id).toBe(order.id);

        const sales = await staffUser(container, "sales_showroom");
        const created = await post(
          "/admin/customers",
          { email: "secret.person@example.test", first_name: "Rahim", phone: "01700000000" },
          sales.headers,
        );
        expect(created.status).toBe(200);
        const customer = await waitForEntry(container, { action: "customers.create" });
        expect(customer.after).toEqual({ fields: expect.arrayContaining(["email", "phone"]) });
        expect(JSON.stringify(customer)).not.toMatch(/secret\.person|Rahim|01700000000/);
      });

      it("draft orders (phone/showroom orders) keep field names only (#663 A2)", async () => {
        const container = getContainer();
        const sales = await staffUser(container, "sales_showroom");
        const res = await post(
          "/admin/draft-orders",
          {
            email: "walkin.buyer@example.test",
            region_id: regionId,
            shipping_address: {
              first_name: "Karim",
              phone: "01811111111",
              address_1: "House 9, Road 2",
              country_code: "bd",
            },
          },
          sales.headers,
        );
        expect(res.status).toBe(200);
        const entry = await waitForEntry(container, { action: "draft-orders.create" });
        expect(entry.after).toEqual({
          fields: expect.arrayContaining(["email", "shipping_address.phone"]),
        });
        expect(JSON.stringify(entry)).not.toMatch(/walkin|Karim|01811111111|House 9/);
      });

      it("deep paging through customers is audit-logged", async () => {
        const container = getContainer();
        const accounts = await staffUser(container, "accounts");
        await api.get("/admin/customers?offset=500&limit=50", { headers: accounts.headers });
        const entry = await waitForEntry(container, { action: "customers.list_deep" });
        expect(entry.after).toEqual({ offset: 500, limit: 50 });
      });

      it("store bodies over 16 KB are cut and flagged", async () => {
        const written = await recordAudit(getContainer(), {
          actor: { user_id: null, role: null },
          action: "test.big",
          entity_type: "test",
          after: { text: "x".repeat(20_000) },
        });
        expect(written.after).toMatchObject({ _truncated: true });
        expect(JSON.stringify(written.after).length).toBeLessThan(17 * 1024);
      });

      it("TRUNCATE is refused without the test-only session switch; down() keeps a non-empty log", async () => {
        const container = getContainer();
        await recordAudit(container, {
          actor: { user_id: null, role: null },
          action: "test.keep",
          entity_type: "test",
        });
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        await expect(
          pg.transaction(async (trx) => {
            await trx.raw(`set local technova.audit_allow_truncate = 'off'`);
            await trx.raw(`truncate "audit_entry"`);
          }),
        ).rejects.toThrow(/append-only/);

        const sql: string[] = [];
        const migration = Object.create(Migration20261203100008.prototype) as {
          addSql: (q: string) => void;
          down: () => Promise<void>;
        };
        migration.addSql = (q) => sql.push(q);
        await migration.down();
        await expect(pg.raw(sql[0]!)).rejects.toThrow(/refusing to drop the audit log/);
        expect(await audit.listAuditEntries({ action: "test.keep" })).toHaveLength(1);
      });

      it("append-only: no route or service call can change or delete an entry", async () => {
        const container = getContainer();
        const entry = await recordAudit(container, {
          actor: { user_id: null, role: null },
          action: "test.entry",
          entity_type: "test",
        });
        await expect(audit.updateAuditEntries({ id: entry.id, action: "x" })).rejects.toThrow(
          /append-only/,
        );
        await expect(audit.deleteAuditEntries(entry.id)).rejects.toThrow(/append-only/);
        await expect(audit.softDeleteAuditEntries(entry.id)).rejects.toThrow(/append-only/);

        const owner = await staffUser(container, "owner");
        const opts = { headers: owner.headers, validateStatus: () => true };
        expect((await api.post("/admin/audit", { action: "x" }, opts)).status).toBe(404);
        expect((await api.post(`/admin/audit/${entry.id}`, { action: "x" }, opts)).status).toBe(
          404,
        );
        expect((await api.delete(`/admin/audit/${entry.id}`, opts)).status).toBe(404);
        expect((await audit.listAuditEntries({ id: entry.id }))[0]!.action).toBe("test.entry");
      });

      it("read API: filters, newest first; audit.view only", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        for (const amount of [5100, 5200]) {
          await post(
            `/admin/products/${productId}/variants/${variantId}`,
            { prices: [{ currency_code: "bdt", amount }] },
            manager.headers,
          );
        }
        await waitForEntry(container, { action: "price.update", after: { $ne: null } });
        const end = Date.now() + 5000;
        while (
          (await audit.listAuditEntries({ action: "price.update" })).length < 2 &&
          Date.now() < end
        ) {
          await new Promise((r) => setTimeout(r, 100));
        }

        const accounts = await staffUser(container, "accounts");
        const res = await api.get(`/admin/audit?action=price.&entity_id=${variantId}`, {
          headers: accounts.headers,
        });
        expect(res.data.count).toBe(2);
        const amountsOf = (e: Entry) => (e.after!.prices as { amount: number }[])[0]!.amount;
        expect(res.data.entries.map(amountsOf)).toEqual([5200, 5100]); // newest first

        const bad = await api.get("/admin/audit?limit=999", {
          headers: accounts.headers,
          validateStatus: () => true,
        });
        expect(bad.status).toBe(400);
        const sales = await staffUser(container, "sales_showroom");
        expect(
          (await api.get("/admin/audit", { headers: sales.headers, validateStatus: () => true }))
            .status,
        ).toBe(403);
      });

      it("CSV export (#732): matches filtered view, neutralises formulas, audits export, enforces audit.export", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const accounts = await staffUser(container, "accounts");
        const manager = await staffUser(container, "manager");
        const sales = await staffUser(container, "sales_showroom");

        // Write two distinct entries: one matching our filter (with formula text) and one outside it.
        await recordAudit(container, {
          actor: { user_id: owner.user.id, role: "owner" },
          action: "price.update",
          entity_type: "product_variant",
          entity_id: variantId,
          before: { price: 5000 },
          after: { price: 5500, note: "=SUM(A1:A2)" },
        });
        await recordAudit(container, {
          actor: { user_id: owner.user.id, role: "owner" },
          action: "order.cancel",
          entity_type: "order",
          entity_id: "order_other",
          after: { status: "canceled" },
        });

        const filterQs = `action=price.&entity_id=${variantId}`;

        // Roles without audit.export (Manager has audit.view only; Sales has neither) get 403.
        expect(
          (
            await api.get(`/admin/audit/export?${filterQs}`, {
              headers: manager.headers,
              validateStatus: () => true,
            })
          ).status,
        ).toBe(403);
        expect(
          (
            await api.get(`/admin/audit/export?${filterQs}`, {
              headers: sales.headers,
              validateStatus: () => true,
            })
          ).status,
        ).toBe(403);
        // Widget data route (GET /admin/audit) refuses roles without audit.view.
        expect(
          (
            await api.get(`/admin/audit?entity_id=${variantId}&limit=20`, {
              headers: sales.headers,
              validateStatus: () => true,
            })
          ).status,
        ).toBe(403);

        // Accounts holds audit.export: export matches the filtered view.
        const view = await api.get(`/admin/audit?${filterQs}`, { headers: accounts.headers });
        const exported = await api.get(`/admin/audit/export?${filterQs}`, {
          headers: accounts.headers,
          // Raw bytes: axios decodes text and drops a UTF-8 byte order mark.
          responseType: "arraybuffer",
        });
        expect(exported.status).toBe(200);
        expect(exported.headers["content-type"]).toContain("text/csv");
        expect(exported.headers["content-disposition"]).toContain("activity-log.csv");
        expect(exported.headers["cache-control"]).toBe("private, no-store");

        const bytes = Buffer.from(exported.data as ArrayBuffer);
        // The server sends a UTF-8 byte order mark so spreadsheets open Bangla text correctly.
        expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
        const csv = bytes.subarray(3).toString("utf8");
        const lines = csv.trim().split("\r\n");
        expect(lines).toHaveLength(1 + view.data.entries.length); // header + matching rows only
        expect(csv).toContain("price.update");
        expect(csv).toContain(variantId);
        expect(csv).not.toContain("order_other");
        expect(csv).not.toContain("audit.export"); // does not include its own export entry

        // The export itself wrote an audit.export entry with who + filters.
        const [exportAudit] = await audit.listAuditEntries({ action: "audit.export" });
        expect(exportAudit).toMatchObject({
          actor_user_id: accounts.user.id,
          actor_role: "accounts",
          entity_type: "audit_log",
          after: {
            filters: { action: "price.", entity_id: variantId },
            exported_rows: view.data.entries.length,
          },
        });

        // Formula-leading actor/entity value is neutralised with a leading quote.
        await recordAudit(container, {
          actor: { user_id: null, role: "=HYPERLINK(1)" },
          action: "test.formula",
          entity_type: "test",
          entity_id: "+1234",
        });
        const formulaCsv = await api.get("/admin/audit/export?action=test.formula", {
          headers: owner.headers,
          responseType: "text",
        });
        expect(String(formulaCsv.data)).toContain("'=HYPERLINK(1)");
        expect(String(formulaCsv.data)).toContain("'+1234");
      });

      it("an export's row count is exact, and a later export holds the earlier export's entry (#732)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const get = async () => {
          const res = await api.get("/admin/audit/export?action=audit.", {
            headers: owner.headers,
            responseType: "arraybuffer",
          });
          const csv = Buffer.from(res.data as ArrayBuffer)
            .subarray(3)
            .toString("utf8");
          return csv.trim().split("\r\n").length - 1; // rows without the header
        };
        expect(await get()).toBe(0); // its own entry is not in the file
        expect(await get()).toBe(1); // the first export's entry is
        const entries = await audit.listAuditEntries(
          { action: "audit.export" },
          { order: { created_at: "ASC" } },
        );
        expect(entries.map((e) => (e.after as { exported_rows: number }).exported_rows)).toEqual([
          0, 1,
        ]);
      });

      it("History widget query (#732): entity_id_prefix returns item and level stock entries", async () => {
        const container = getContainer();
        const accounts = await staffUser(container, "accounts");
        await recordAudit(container, {
          actor: { user_id: accounts.user.id, role: "accounts" },
          action: "stock.adjust",
          entity_type: "inventory_level",
          entity_id: "iitem_hist:sloc_1",
        });
        await recordAudit(container, {
          actor: { user_id: accounts.user.id, role: "accounts" },
          action: "inventory-items.update",
          entity_type: "inventory-items",
          entity_id: "iitem_hist",
        });
        const res = await api.get("/admin/audit?entity_id_prefix=iitem_hist&limit=20", {
          headers: accounts.headers,
        });
        expect(res.status).toBe(200);
        expect(res.data.count).toBe(2);
        expect(res.data.entries.map((e: Entry) => e.action).sort()).toEqual([
          "inventory-items.update",
          "stock.adjust",
        ]);
      });

      describe("product_id: a product's own entries and those of its variants and stock (#2437)", () => {
        let itemId: string;
        let locationId: string;
        const entriesFor = async (headers: object, more = "") => {
          const res = await api.get(`/admin/audit?product_id=${productId}${more}`, { headers });
          expect(res.status).toBe(200);
          return res.data as { entries: Entry[]; count: number };
        };
        const actionsOf = (d: { entries: Entry[] }) => d.entries.map((e) => e.action);
        /** An entry as a workflow would write it. */
        const entry = (input: Omit<Parameters<typeof recordAudit>[1], "actor">) =>
          recordAudit(getContainer(), { actor: { user_id: null, role: null }, ...input });
        /** Staff of a role that may see the log but not cost prices (the Owner can make one). */
        const withoutCost = async () => {
          const rbac = getContainer().resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
          const key = "custom_auditor";
          const role = await rbac.createRoles({
            key,
            name: { en: key, bn: key },
            description: { en: "", bn: "" },
            base_role_key: "support_readonly",
          });
          for (const permission_key of ["catalogue.view", "prices.view", "audit.view"]) {
            await rbac.createRolePermissions({ role_id: role.id, permission_key });
          }
          return (await staffUser(getContainer(), key)).headers;
        };

        beforeEach(async () => {
          const container = getContainer();
          const inventory = container.resolve(Modules.INVENTORY);
          const [location] = await container.resolve(Modules.STOCK_LOCATION).listStockLocations({});
          locationId = location!.id;
          itemId = (await inventory.createInventoryItems({ sku: "ACT-1" })).id;
          await inventory.createInventoryLevels({
            inventory_item_id: itemId,
            location_id: locationId,
            stocked_quantity: 3,
          });
          await container.resolve(ContainerRegistrationKeys.LINK).create({
            [Modules.PRODUCT]: { variant_id: variantId },
            [Modules.INVENTORY]: { inventory_item_id: itemId },
          });
        });

        it("price, sale and stock changes show, newest first; other products' do not", async () => {
          const container = getContainer();
          const owner = await staffUser(container, "owner");
          const ok = async (path: string, body: object, action: string) => {
            expect((await post(path, body, owner.headers)).status).toBe(200);
            await waitForEntry(container, { action });
          };
          await ok(`/admin/products/${productId}`, { title: "Audit camera 2" }, "products.update");
          await ok(`/admin/variants/${variantId}/shop-price`, { amount: 5200 }, "price.update");
          const starts_at = new Date(Date.now() - 3_600_000).toISOString();
          const ends_at = new Date(Date.now() + 86_400_000).toISOString();
          const sale = { sale_amount: 5000, starts_at, ends_at };
          await ok(`/admin/variants/${variantId}/sale`, sale, "price.sale.update");
          await ok(
            `/admin/inventory-items/${itemId}/location-levels/${locationId}`,
            { stocked_quantity: 7 },
            "stock.adjust",
          );
          // A count upload and a delivery are recorded under their own id, with the stock item inside.
          const counted = { inventory_item_id: itemId, stocked_quantity: 9 };
          await entry({
            action: "stock.count",
            entity_type: "stock_count",
            entity_id: "batch_1",
            before: { stocked_quantity: 7 },
            after: counted,
          });
          // Nothing of this product: another item's count, and ids that only begin the same.
          await entry({
            action: "stock.count",
            entity_type: "stock_count",
            entity_id: "batch_1",
            after: { ...counted, inventory_item_id: "iitem_other" },
          });
          await entry({
            action: "price.update",
            entity_type: "product_variant",
            entity_id: `${variantId}X`,
          });
          await entry({
            action: "stock.adjust",
            entity_type: "inventory_level",
            entity_id: `iitem_other:${locationId}`,
          });

          const all = await entriesFor(owner.headers);
          expect(actionsOf(all)).toEqual([
            "stock.count",
            "stock.adjust",
            "price.sale.update",
            "price.update",
            "products.update",
          ]);
          expect(all.count).toBe(5);
          expect(all.entries[1]).toMatchObject({
            entity_id: `${itemId}:${locationId}`,
            before: { stocked_quantity: 3 },
            after: { stocked_quantity: 7 },
          });
          // With the other filters, and a page at a time.
          expect(actionsOf(await entriesFor(owner.headers, "&action=price."))).toEqual([
            "price.sale.update",
            "price.update",
          ]);
          const page = await entriesFor(owner.headers, "&limit=2&offset=2");
          expect(actionsOf(page)).toEqual(["price.sale.update", "price.update"]);
          expect(page.count).toBe(5);
        });

        it("a role without cost.view learns nothing about cost, margin or the Owner's reason", async () => {
          const container = getContainer();
          const owner = await staffUser(container, "owner");
          const reader = await withoutCost();
          await container
            .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
            .createShopSettings({ key: "pricing", value: { min_margin_pct: 10 } });
          expect(
            (await post(`/admin/variants/${variantId}/cost`, { cost_amount: 4871 }, owner.headers))
              .status,
          ).toBe(200);
          const low = { amount: 4000, below_margin_reason: "Cost us 4871, clearing" };
          expect(
            (await post(`/admin/variants/${variantId}/shop-price`, low, owner.headers)).status,
          ).toBe(200);

          const seen = await entriesFor(owner.headers);
          expect(actionsOf(seen)).toEqual(["price.update", "cost.update"]);
          expect(seen.entries[0]!.after).toHaveProperty("below_margin_reason");

          const hidden = await entriesFor(reader);
          expect(actionsOf(hidden)).toEqual(["price.update"]);
          expect(hidden.count).toBe(1);
          expect(JSON.stringify(hidden)).not.toMatch(/cost|margin|4871|clearing/i);
          // Asking for the cost entries by name does not show that there are any.
          expect((await entriesFor(reader, "&action=cost.")).count).toBe(0);
          expect((await entriesFor(owner.headers, "&action=cost.")).count).toBe(1);
        });

        it("the whole log and the export follow cost.view too, also for old entries", async () => {
          const container = getContainer();
          const owner = await staffUser(container, "owner");
          const accounts = await staffUser(container, "accounts"); // cost.view
          const reader = await withoutCost();
          await entry({
            action: "cost.update",
            entity_type: "product_variant",
            entity_id: variantId,
            after: { cost_amount: 4871 },
          });
          await entry({
            action: "price_list.campaign.update",
            entity_type: "price_list",
            entity_id: "plist_1",
            after: { reason: "Clearing old stock", products: 3 },
          });
          await entry({
            action: "promotions.activate",
            entity_type: "promotion",
            entity_id: "promo_1",
            after: { code: "EID", reason: "Launch under cost" },
          });
          await entry({
            action: "user.mfa_reset",
            entity_type: "user",
            entity_id: "user_1",
            after: { reason: "lost phone" },
          });
          const read = async (path: string, headers: object) =>
            api.get(path, { headers, responseType: "text", transformResponse: (d: unknown) => d });
          const hidden = /4871|cost\.update|Clearing old stock|Launch under cost/;
          const log = "/admin/audit?limit=200";
          const file = "/admin/audit/export";
          const all = async (path: string, headers: object) => {
            const seen = String((await read(path, headers)).data);
            for (const text of ["4871", "Clearing old stock", "Launch under cost"]) {
              expect(seen).toContain(text);
            }
          };
          const some = async (path: string, headers: object) => {
            const seen = String((await read(path, headers)).data);
            expect(seen).not.toMatch(hidden);
            for (const left of ["price_list.campaign.update", "EID", "lost phone"]) {
              expect(seen).toContain(left);
            }
          };
          for (const staff of [owner, accounts]) {
            await all(log, staff.headers);
            await all(file, staff.headers);
          }
          await some(log, reader);
          // A made role never exports; a default one can lose the cost price.
          const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
          const [role] = await rbac.listRoles({ key: "accounts" });
          const [cost_view] = await rbac.listRolePermissions({
            role_id: role!.id,
            permission_key: "cost.view",
          });
          await rbac.deleteRolePermissions(cost_view!.id);
          await some(log, accounts.headers);
          await some(file, accounts.headers);
          // By the record's id and by the action's name as well.
          const cost = async (query: string, headers: object) =>
            (await api.get(`/admin/audit?${query}`, { headers })).data.count;
          for (const query of [`entity_id=${variantId}`, "action=cost.update"]) {
            expect(await cost(query, reader)).toBe(0);
            expect(await cost(query, owner.headers)).toBe(1);
          }
        });

        it("an empty product_id is refused, never the whole log", async () => {
          const owner = await staffUser(getContainer(), "owner");
          for (const value of ["", "x".repeat(101)]) {
            const res = await api.get(`/admin/audit?product_id=${value}`, {
              headers: owner.headers,
              validateStatus: () => true,
            });
            expect(res.status).toBe(400);
          }
        });

        it("the export has the same entries as the product's log (issue 2443)", async () => {
          const owner = await staffUser(getContainer(), "owner");
          const kept = { entity_type: "product_variant", entity_id: variantId };
          await entry({ action: "price.update", ...kept });
          await entry({ action: "cost.update", ...kept, after: { cost_amount: 4871 } });
          await entry({ action: "price.update", ...kept, entity_id: "variant_other" });
          const read = (value: string, headers = owner.headers) =>
            api.get(`/admin/audit/export?product_id=${value}`, {
              headers,
              validateStatus: () => true,
            });
          const file = await read(productId);
          expect(file.status).toBe(200);
          expect(String(file.data).match(new RegExp(variantId, "g"))).toHaveLength(2);
          expect(String(file.data)).not.toContain("variant_other");
          // An empty one is refused, never the whole log; a role without the right gets nothing.
          expect((await read("")).status).toBe(400);
          expect((await read(productId, await withoutCost())).status).toBe(403);
          const [note] = await audit.listAuditEntries({ action: "audit.export" });
          expect(note!.after).toMatchObject({
            filters: { product_id: productId },
            exported_rows: 2,
          });
        });

        describe("a batch save of several products or stock items (issue 2443)", () => {
          const secondProduct = async () => {
            const { result } = await createProductsWorkflow(getContainer()).run({
              input: {
                products: [
                  {
                    title: "Second camera",
                    options: [{ title: "Default", values: ["Default"] }],
                    variants: [
                      {
                        title: "Default",
                        options: { Default: "Default" },
                        manage_inventory: false,
                        prices: [{ currency_code: "bdt", amount: 2000 }],
                      },
                    ],
                  },
                ],
              },
            });
            return result[0]!;
          };
          const batches = async (action: string, many: number) => {
            let found: Entry[] = [];
            for (let i = 0; i < 50 && found.length < many; i++) {
              await new Promise((r) => setTimeout(r, 50));
              found = (await audit.listAuditEntries({ action })) as unknown as Entry[];
            }
            expect(found).toHaveLength(many);
            return found;
          };

          it("of products: each product's log has its own part only", async () => {
            const owner = await staffUser(getContainer(), "owner");
            const second = await secondProduct();
            const other = second.variants[0]!.id;
            const bdt = (amount: number) => [{ currency_code: "bdt", amount }];
            const saved = await post(
              "/admin/products/batch",
              {
                create: [{ title: "New", options: [{ title: "Default", values: ["Default"] }] }],
                update: [
                  { id: productId, variants: [{ id: variantId, prices: bdt(5100) }] },
                  { id: second.id, title: "2nd", variants: [{ id: other, prices: bdt(2100) }] },
                ],
              },
              owner.headers,
            );
            expect(saved.status).toBe(200);
            await batches("price.batch", 3);
            const mine = await entriesFor(owner.headers);
            expect(mine.count).toBe(1);
            expect(mine.entries[0]).toMatchObject({
              action: "price.batch",
              entity_id: productId,
              before: { [variantId]: { prices: [{ amount: 5000 }] } },
              after: {
                state: { [variantId]: { prices: [{ amount: 5100 }] } },
                request: { update: [{ id: productId }] },
              },
            });
            expect(JSON.stringify(mine)).not.toContain(other);
            expect(JSON.stringify(mine)).not.toContain("2nd");

            // Deleted in a batch: that is in its log too.
            await post("/admin/products/batch", { delete: [second.id] }, owner.headers);
            await batches("price.batch", 4);
            const theirs = await api.get(`/admin/audit?product_id=${second.id}`, {
              headers: owner.headers,
            });
            expect(theirs.data.entries.map((e: Entry) => e.after)).toEqual([
              { state: {}, request: { delete: [second.id] } },
              expect.objectContaining({ request: { update: [expect.anything()] } }),
            ]);
          });

          it("of stock: changed, started and removed levels, each with its item", async () => {
            const container = getContainer();
            const owner = await staffUser(container, "owner");
            const inventory = container.resolve(Modules.INVENTORY);
            const other = (await inventory.createInventoryItems({ sku: "ACT-2" })).id;
            const path = "/admin/inventory-items/location-levels/batch";
            const line = (inventory_item_id: string, stocked_quantity: number) => ({
              inventory_item_id,
              location_id: locationId,
              stocked_quantity,
            });
            const at = (item: string) => `${item}:${locationId}`;
            const body = { create: [line(other, 4)], update: [line(itemId, 8)] };
            expect((await post(path, body, owner.headers)).status).toBe(200);
            await batches("stock.batch", 2);
            const [mine] = (await entriesFor(owner.headers)).entries;
            expect(mine).toMatchObject({
              action: "stock.batch",
              entity_id: itemId,
              before: { [at(itemId)]: { stocked_quantity: 3 } },
              after: { state: { [at(itemId)]: { stocked_quantity: 8 } } },
            });
            expect(JSON.stringify(mine)).not.toContain(other);

            // Medusa's page names a level that goes by the level's own id.
            const [level] = await inventory.listInventoryLevels({ inventory_item_id: itemId });
            const gone = await post(path, { delete: [level!.id], force: true }, owner.headers);
            expect(gone.status).toBe(200);
            await batches("stock.batch", 3);
            expect((await entriesFor(owner.headers)).entries[0]).toMatchObject({
              action: "stock.batch",
              before: { [at(itemId)]: { stocked_quantity: 8 } },
              after: { state: { [at(itemId)]: null } },
            });
          });

          it("only products that were there have an entry of their own; the rest is in one", async () => {
            const owner = await staffUser(getContainer(), "owner");
            const second = await secondProduct();
            const long = `prod_${Array.from({ length: 12_000 }, (_, i) => (i * 7919) % 10).join("")}`;
            const save = async (body: object, many: number) => {
              const res = await post("/admin/products/batch", body, owner.headers);
              expect(res.status).toBe(200);
              const all = await batches("price.batch", many);
              return all.filter((e) => e.entity_id === null).map((e) => e.after);
            };
            const change = { id: productId, title: "Audit camera 2" };
            // An id that is not there, too long to store as one.
            const rest = await save({ update: [change], delete: [long] }, 2);
            expect(rest).toEqual([{ state: {}, request: { delete: [long] } }]);
            expect((await entriesFor(owner.headers)).count).toBe(1);
            // The same one many times, and a variant's id: nothing of that product was deleted.
            const same = Array.from({ length: 1000 }, () => "x");
            const more = await save({ delete: [...same, second.variants[0]!.id] }, 3);
            expect(more).toHaveLength(2);
            const theirs = await api.get(`/admin/audit?product_id=${second.id}`, {
              headers: owner.headers,
            });
            expect(theirs.data.count).toBe(0);
            // Changed and deleted at once, named twice: one entry.
            await save({ update: [change], delete: [productId, productId] }, 4);
            expect((await entriesFor(owner.headers)).entries[0]!.after).toEqual({
              state: {},
              request: { update: [change], delete: [productId] },
            });
          });

          it("text the database cannot store as it is: the values are kept", async () => {
            const owner = await staffUser(getContainer(), "owner");
            const half = "\ud800";
            const save = async (body: object, many: number) => {
              const res = await post("/admin/products/batch", body, owner.headers);
              expect(res.status).toBe(200);
              await batches("price.batch", many);
              return (await entriesFor(owner.headers)).entries[0]!;
            };
            // In an id that is not there, beside a change of a price.
            const prices = [{ currency_code: "bdt", amount: 5100 }];
            const priced = { id: productId, variants: [{ id: variantId, prices }] };
            const price = await save({ update: [priced], delete: [`prod_${half}`] }, 2);
            expect(price).toMatchObject({
              before: { [variantId]: { prices: [{ amount: 5000 }] } },
              after: { state: { [variantId]: { prices: [{ amount: 5100 }] } } },
            });
            const [rest] = await audit.listAuditEntries({ action: "price.batch", entity_id: null });
            expect(rest!.after).toMatchObject({ request: { delete: ["prod_\ufffd"] } });
            // In a description.
            const text = await save({ update: [{ id: productId, description: half }] }, 3);
            expect(text.after).toMatchObject({ request: { update: [{ description: "\ufffd" }] } });
            // Cut in the middle of an emoji: with one letter more or less, one of the two is.
            for (const [i, start] of ["", "a"].entries()) {
              const description = start + "\ud83d\ude00".repeat(9000);
              const long = await save({ update: [{ id: productId, description }] }, 4 + i);
              expect(long.after).toMatchObject({
                _truncated: true,
                head: expect.stringContaining("\ud83d\ude00"),
              });
            }
          });

          it("of stock: a level that is not there is in the rest", async () => {
            const owner = await staffUser(getContainer(), "owner");
            const long = `ilev_${Array.from({ length: 12_000 }, (_, i) => (i * 7919) % 10).join("")}`;
            const update = [
              { inventory_item_id: itemId, location_id: locationId, stocked_quantity: 8 },
            ];
            const path = "/admin/inventory-items/location-levels/batch";
            const res = await post(path, { update, delete: [long, "x", "x"] }, owner.headers);
            expect(res.status).toBe(200);
            const all = await batches("stock.batch", 2);
            expect(all.find((e) => e.entity_id === null)!.after).toEqual({
              state: {},
              request: { delete: [long, "x", "x"] },
            });
            expect(all.find((e) => e.entity_id === itemId)!.after).toMatchObject({
              state: { [`${itemId}:${locationId}`]: { stocked_quantity: 8 } },
              request: { update },
            });
          });

          it("pages of one batch neither repeat nor skip an entry", async () => {
            const owner = await staffUser(getContainer(), "owner");
            const second = await secondProduct();
            const update = [
              { id: productId, title: "A" },
              { id: second.id, title: "B" },
            ];
            await post("/admin/products/batch", { update }, owner.headers);
            await batches("price.batch", 2);
            const page = async (offset: number) =>
              (
                await api.get(`/admin/audit?action=price.batch&limit=1&offset=${offset}`, {
                  headers: owner.headers,
                })
              ).data.entries[0].entity_id;
            expect([await page(0), await page(1)].sort()).toEqual([productId, second.id].sort());
          });
        });

        it("reorder levels and expected deliveries of its variants show (review)", async () => {
          const owner = await staffUser(getContainer(), "owner");
          const ok = async (path: string, body: object, status = 200) =>
            expect((await post(path, body, owner.headers)).status).toBe(status);
          await getContainer()
            .resolve(Modules.PRODUCT)
            .updateProductVariants(variantId, { manage_inventory: true });
          const level = { variant_id: variantId, quantity: 4 };
          await ok("/admin/reorder-points", { ...level, location_id: locationId });
          await ok("/admin/reorder-points", { ...level, location_id: null });
          const created = await post(
            "/admin/expected-restocks",
            { variant_id: variantId, quantity: 5, expected_date: "2099-01-20" },
            owner.headers,
          );
          expect(created.status).toBeLessThan(300);
          const path = `/admin/expected-restocks/${created.data.expected_restock.id}`;
          await ok(path, { quantity: 6 });
          await ok(`${path}/receive`, { location_id: locationId });
          await entry({
            action: "expected_restock.cancel",
            entity_type: "expected_restock",
            entity_id: "other",
            after: { variant_id: "variant_other" },
          });
          expect(actionsOf(await entriesFor(owner.headers))).toEqual([
            "expected_restock.receive",
            "expected_restock.update",
            "expected_restock.create",
            "reorder_point.set",
            "reorder_point.set",
          ]);
        });

        it("the history of a deleted variant and its stock stays; an item given away goes (review)", async () => {
          const container = getContainer();
          const owner = await staffUser(container, "owner");
          await entry({
            action: "price.update",
            entity_type: "product_variant",
            entity_id: variantId,
          });
          await entry({
            action: "stock.adjust",
            entity_type: "inventory_level",
            entity_id: `${itemId}:${locationId}`,
          });
          const gone = await api.delete(`/admin/products/${productId}/variants/${variantId}`, {
            headers: owner.headers,
          });
          expect(gone.status).toBe(200);
          const kept = actionsOf(await entriesFor(owner.headers));
          expect(kept).toEqual(expect.arrayContaining(["price.update", "stock.adjust"]));
          // Another product's variant sells from the item now: its stock is that product's.
          await container.resolve(ContainerRegistrationKeys.LINK).create({
            [Modules.PRODUCT]: { variant_id: "variant_other" },
            [Modules.INVENTORY]: { inventory_item_id: itemId },
          });
          const now = actionsOf(await entriesFor(owner.headers));
          expect(now).toContain("price.update");
          expect(now).not.toContain("stock.adjust");
        });

        it("needs audit.view, and an unknown product has no entries", async () => {
          const sales = await staffUser(getContainer(), "sales_showroom");
          const res = await api.get(`/admin/audit?product_id=${productId}`, {
            headers: sales.headers,
            validateStatus: () => true,
          });
          expect(res.status).toBe(403);
          const owner = await staffUser(getContainer(), "owner");
          const none = await api.get("/admin/audit?product_id=prod_none", {
            headers: owner.headers,
          });
          expect(none.data).toMatchObject({ entries: [], count: 0 });
        });
      });
    });
  },
});
