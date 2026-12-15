import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("staff data checks on products", () => {
      let owner: Record<string, string>;
      let manager: Record<string, string>;
      let writer: Record<string, string>;
      let reader: Record<string, string>;
      let publishableKey: string;
      let ids: Record<string, string>;

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        publishableKey = seeded.publishableKey;
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        manager = (await staffUser(container, "manager")).headers;
        writer = (await staffUser(container, "writer")).headers;
        reader = (await staffUser(container, "support_readonly")).headers;

        const product = (title: string, handle: string, sku: string) => ({
          title,
          handle,
          status: ProductStatus.PUBLISHED,
          options: [{ title: "Default", values: ["Default"] }],
          sales_channels: [{ id: seeded.salesChannelId }],
          variants: [
            {
              title: "Default",
              sku,
              options: { Default: "Default" },
              manage_inventory: false,
              prices: [{ currency_code: "bdt", amount: 3000 }],
            },
          ],
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              product("Hikvision DS-1LN6UU/CCA Cat6 cable", "cable-cca", "CCA-1"),
              product("Hikvision DS-1LN6UU/CCA Cat6 cable", "cable-cca-2", "CCA-2"),
              product("Dome camera 2MP", "dome-2mp", "DOME-2"),
            ],
          },
        });
        ids = Object.fromEntries(result.map((p) => [p.handle, p.id]));
      });

      const post = (path: string, body: unknown, headers: Record<string, string>) =>
        api.post(path, body, { headers, ...ok });
      const flag = (handle: string, body: unknown, headers = owner) =>
        post(`/admin/products/${ids[handle]}/check`, body, headers);
      const read = (handle: string, headers = owner) =>
        api.get(`/admin/product-checks?product_id=${ids[handle]}`, { headers, ...ok });

      it("flag, read, resolve and audit; flagging again reopens", async () => {
        const res = await flag("dome-2mp", {
          reasons: ["unit_unclear", "other"],
          note: "Per roll?",
        });
        expect(res.status).toBe(200);
        expect(res.data.check).toMatchObject({
          product_id: ids["dome-2mp"],
          reasons: ["unit_unclear", "other"],
          note: "Per roll?",
          status: "open",
        });
        expect((await read("dome-2mp")).data.check).toMatchObject({ status: "open" });
        expect(
          (await api.get("/admin/product-checks", { headers: owner })).data.checks,
        ).toHaveLength(1);

        const done = await post(`/admin/products/${ids["dome-2mp"]}/check/resolve`, {}, owner);
        expect(done.status).toBe(200);
        expect(done.data.check.status).toBe("checked");
        expect(done.data.check.checked_at).toBeTruthy();
        expect((await api.get("/admin/product-checks", { headers: owner })).data.checks).toEqual(
          [],
        );
        // Nothing open any more.
        expect(
          (await post(`/admin/products/${ids["dome-2mp"]}/check/resolve`, {}, owner)).status,
        ).toBe(404);

        await flag("dome-2mp", { reasons: ["no_price"] });
        expect((await read("dome-2mp")).data.check).toMatchObject({
          status: "open",
          reasons: ["no_price"],
          note: null,
          checked_at: null,
        });

        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const actions = (
          await audit.listAuditEntries(
            { entity_id: ids["dome-2mp"] },
            { order: { created_at: "ASC" } },
          )
        ).map((e) => e.action);
        expect(actions).toEqual([
          "product.check.flag",
          "product.check.resolve",
          "product.check.flag",
        ]);
      });

      it("draft: true sets the product to draft and is audited; without it the status stays", async () => {
        await flag("dome-2mp", { reasons: ["other"] });
        expect(
          (await api.get(`/admin/products/${ids["dome-2mp"]}`, { headers: owner })).data.product
            .status,
        ).toBe("published");
        const res = await flag("dome-2mp", { reasons: ["product_unclear"], draft: true });
        expect(res.status).toBe(200);
        expect(
          (await api.get(`/admin/products/${ids["dome-2mp"]}`, { headers: owner })).data.product
            .status,
        ).toBe("draft");
        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const [last] = await audit.listAuditEntries(
          { entity_id: ids["dome-2mp"], action: "product.check.flag" },
          { order: { created_at: "DESC" }, take: 1 },
        );
        expect(last!.after).toMatchObject({ set_to_draft: true });
      });

      it("a failed audit write rolls back the check and the draft status (fail-closed)", async () => {
        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const status = async () =>
          (await api.get(`/admin/products/${ids["dome-2mp"]}`, { headers: owner })).data.product
            .status;

        const spy = jest.spyOn(audit, "createAuditEntries").mockRejectedValue(new Error("db down"));
        try {
          expect((await flag("dome-2mp", { reasons: ["no_price"], draft: true })).status).toBe(500);
        } finally {
          spy.mockRestore();
        }
        expect(await status()).toBe("published");
        expect((await read("dome-2mp")).data.check).toBeNull();

        // A check that exists is put back as it was when resolving cannot be audited.
        await flag("dome-2mp", { reasons: ["other"], note: "keep" });
        const spy2 = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValue(new Error("db down"));
        try {
          expect(
            (await post(`/admin/products/${ids["dome-2mp"]}/check/resolve`, {}, owner)).status,
          ).toBe(500);
          expect((await flag("dome-2mp", { reasons: ["duplicate"] })).status).toBe(500);
        } finally {
          spy2.mockRestore();
        }
        expect((await read("dome-2mp")).data.check).toMatchObject({
          status: "open",
          reasons: ["other"],
          note: "keep",
        });
      });

      it("validates the body and the product", async () => {
        expect((await flag("dome-2mp", { reasons: [] })).status).toBe(400);
        expect((await flag("dome-2mp", { reasons: ["nope"] })).status).toBe(400);
        expect((await flag("dome-2mp", { reasons: ["other"], note: "x".repeat(501) })).status).toBe(
          400,
        );
        expect((await flag("dome-2mp", { reasons: ["other"], extra: 1 })).status).toBe(400);
        expect(
          (await post("/admin/products/prod_missing/check", { reasons: ["other"] }, owner)).status,
        ).toBe(404);
      });

      it("possible duplicates are computed, not stored", async () => {
        const a = await read("cable-cca");
        expect(a.data.check).toBeNull();
        expect(a.data.twins).toEqual([
          {
            id: ids["cable-cca-2"],
            title: "Hikvision DS-1LN6UU/CCA Cat6 cable",
            handle: "cable-cca-2",
          },
        ]);
        expect((await read("dome-2mp")).data.twins).toEqual([]);
      });

      it("the overview has the Needs check and Possible duplicates tabs", async () => {
        await flag("dome-2mp", { reasons: ["no_price"], note: "Price?" });
        const all = await api.get("/admin/products-overview", { headers: owner });
        expect(all.data.counts).toMatchObject({ needs_check: 1, possible_duplicates: 2 });
        const needs = await api.get("/admin/products-overview?tab=needs_check", { headers: owner });
        expect(needs.data.products).toHaveLength(1);
        expect(needs.data.products[0]).toMatchObject({
          handle: "dome-2mp",
          check: { reasons: ["no_price"], note: "Price?" },
        });
        const dup = await api.get("/admin/products-overview?tab=possible_duplicates", {
          headers: owner,
        });
        // Both products are created in the same instant, so the list order is not fixed.
        type Dup = { handle: string; twins: { handle: string }[] };
        const dups = dup.data.products as Dup[];
        expect(dups.map((p) => p.handle).sort()).toEqual(["cable-cca", "cable-cca-2"]);
        expect(dups.find((p) => p.handle === "cable-cca")?.twins[0]).toMatchObject({
          handle: "cable-cca-2",
        });
      });

      it("roles: a writer flags but cannot draft; read-only staff cannot write", async () => {
        expect((await flag("dome-2mp", { reasons: ["other"] }, writer)).status).toBe(200);
        expect((await flag("dome-2mp", { reasons: ["other"], draft: true }, writer)).status).toBe(
          403,
        );
        expect((await read("dome-2mp", writer)).status).toBe(200);
        expect(
          (await post(`/admin/products/${ids["dome-2mp"]}/check/resolve`, {}, writer)).status,
        ).toBe(200);
        expect((await flag("dome-2mp", { reasons: ["other"], draft: true }, manager)).status).toBe(
          200,
        );

        expect((await flag("dome-2mp", { reasons: ["other"] }, reader)).status).toBe(403);
        expect(
          (await post(`/admin/products/${ids["dome-2mp"]}/check/resolve`, {}, reader)).status,
        ).toBe(403);
        const none = (await staffUser(getContainer())).headers;
        expect((await read("dome-2mp", none)).status).toBe(403);
        expect((await api.get("/admin/product-checks", ok)).status).toBe(401);
      });

      it("the store routes do not expose checks", async () => {
        await flag("dome-2mp", { reasons: ["no_price"], note: "secret staff note" });
        const headers = { "x-publishable-api-key": publishableKey };
        const list = await api.get("/store/products?fields=*&limit=50", { headers, ...ok });
        expect(list.status).toBe(200);
        expect(JSON.stringify(list.data)).not.toMatch(
          /secret staff note|product_check|needs_check/,
        );
        const byHandle = await api.get("/store/products?handle=dome-2mp&fields=*", {
          headers,
          ...ok,
        });
        expect(JSON.stringify(byHandle.data)).not.toContain("secret staff note");
        expect((await api.get("/store/product-checks", { headers, ...ok })).status).toBe(404);
        expect(
          (await api.get(`/store/products/${ids["dome-2mp"]}/check`, { headers, ...ok })).status,
        ).toBe(404);
      });
    });
  },
});
