import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { dhakaToday } from "../../src/lib/builder-lead";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { BUILDER_ACCOUNT_MODULE } from "../../src/modules/builder-account";
import type BuilderAccountModuleService from "../../src/modules/builder-account/service";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { setPackageBuilderSwitch } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Builder insights (issue 569): the anonymous daily counter behind POST /store/builder/metrics
// and the panel's GET /admin/builder/insights, with the builder on (as in builder-leads.spec.ts).
jest.mock("../../src/lib/client", () => {
  const actual = jest.requireActual("../../src/lib/client");
  const [first] = jest.requireActual("../helpers/clients").loadAllClients();
  return {
    ...actual,
    loadClient: async (id?: string) => {
      const c = await actual.loadClient(id || first.id);
      return { ...c, features: { ...c.features, packageBuilder: true } };
    },
  };
});

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("builder insights (issue 569)", () => {
      let store: Record<string, string>;
      let n = 0;

      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
        const { publishableKey } = await seedStore(getContainer(), client!);
        store = { "x-publishable-api-key": publishableKey };
      });

      /** Each ping from its own address unless one is given, so the rate limit is not in the way. */
      const ping = (body: unknown, ip = `198.51.100.${(n++ % 250) + 1}`) =>
        api.post("/store/builder/metrics", body, {
          headers: { ...store, "x-forwarded-for": ip },
          ...ok,
        });
      const pg = () =>
        getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          raw: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
        };
      const rows = async () =>
        (await pg().raw("select day, kind, event, count from builder_metric order by kind, event"))
          .rows;
      const insights = (headers: object, query = "") =>
        api.get(`/admin/builder/insights${query}`, { headers, ...ok });

      it("counts a listed event per Dhaka day and keeps nothing else", async () => {
        const res = await ping({ kind: "cctv", event: "start" });
        expect(res.status).toBe(204);
        expect(res.data).toBe("");
        await ping({ kind: "cctv", event: "start" });
        await ping({ kind: "quick_quote", event: "complete" });
        expect(await rows()).toEqual([
          { day: dhakaToday(), kind: "cctv", event: "start", count: 2 },
          { day: dhakaToday(), kind: "quick_quote", event: "complete", count: 1 },
        ]);
        // The table has a count and its key, nothing about the request.
        const columns = await pg().raw(
          "select column_name from information_schema.columns where table_name = 'builder_metric' order by 1",
        );
        expect(columns.rows.map((r) => r.column_name)).toEqual([
          "count",
          "created_at",
          "day",
          "deleted_at",
          "event",
          "id",
          "kind",
          "updated_at",
        ]);
      });

      it("ignores what is not on the list, with the same empty answer", async () => {
        for (const body of [
          { kind: "cctv", event: "step_1" },
          { kind: "cctv", event: "step_99" },
          { kind: "cctv", event: "complete" },
          { kind: "quick_quote", event: "step_2" },
          { kind: "pc", event: "start" },
          { kind: "cctv", event: "x".repeat(5000) },
          { kind: "cctv", event: "start", day: "2020-01-01" },
          { kind: "cctv", event: "start", count: 1000 },
          { kind: ["cctv"], event: { $ne: "" } },
          {},
          [],
        ]) {
          const res = await ping(body);
          expect([body, res.status, res.data]).toEqual([body, 204, ""]);
        }
        expect(await rows()).toEqual([]);
      });

      it("counts nothing while the builder is switched off, with the same answer", async () => {
        // The shop's own switch (Theme & layout) wins over the client's default.
        await setPackageBuilderSwitch(getContainer(), false);
        const res = await ping({ kind: "cctv", event: "start" });
        expect([res.status, res.data]).toEqual([204, ""]);
        expect(await rows()).toEqual([]);
      });

      it("adds up pings that arrive together", async () => {
        const all = await Promise.all([
          ...Array.from({ length: 25 }, () => ping({ kind: "cctv", event: "start" })),
          ...Array.from({ length: 15 }, () => ping({ kind: "cctv", event: "step_2" })),
        ]);
        expect(all.every((r) => r.status === 204)).toBe(true);
        expect(await rows()).toEqual([
          { day: dhakaToday(), kind: "cctv", event: "start", count: 25 },
          { day: dhakaToday(), kind: "cctv", event: "step_2", count: 15 },
        ]);
      });

      it("is rate limited per visitor address, junk included", async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 62; i++) {
          statuses.push(
            (await ping(i % 2 ? { kind: "cctv", event: "start" } : { junk: i }, "203.0.113.9"))
              .status,
          );
        }
        expect(statuses.slice(0, 60).every((s) => s === 204)).toBe(true);
        expect(statuses.slice(60)).toEqual([429, 429]);
        expect((await rows())[0]!.count).toBe(30);
        // Another visitor is not affected.
        expect((await ping({ kind: "cctv", event: "start" }, "203.0.113.10")).status).toBe(204);
      });

      it("the panel's route needs a signed-in member of staff who may read the rules", async () => {
        expect((await api.get("/admin/builder/insights", ok)).status).toBe(401);
        for (const role of [
          "sales_showroom",
          "warehouse_stock",
          "content_seo",
          "support_readonly",
        ]) {
          const staff = await staffUser(getContainer(), role);
          expect([role, (await insights(staff.headers)).status]).toEqual([role, 403]);
        }
        expect((await insights((await staffUser(getContainer())).headers)).status).toBe(403);
        for (const role of ["owner", "developer", "manager", "accounts"]) {
          const staff = await staffUser(getContainer(), role);
          expect([role, (await insights(staff.headers)).status]).toEqual([role, 200]);
        }
      });

      it("is honest when there is no data yet", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const res = await insights(owner.headers);
        expect(res.status).toBe(200);
        expect(res.data.to).toBe(dhakaToday());
        expect(res.data.cctv).toMatchObject({
          started: 0,
          completed: 0,
          quote_pdfs: 0,
          drop_off_step: null,
        });
        expect(res.data.cctv.steps).toHaveLength(7);
        expect(res.data.quick_quote).toEqual({ started: 0, completed: 0 });
        expect(res.data.records).toEqual({
          saved_packages: 0,
          quotations: 0,
          quotations_accepted: 0,
          shared_links: 0,
          site_surveys: 0,
          engineer_requests: 0,
          packages_in_carts: 0,
        });
        // No orders: no average, not a zero.
        expect(res.data.orders).toEqual({
          total: 0,
          with_package: 0,
          with_installation: 0,
          package_aov: null,
          other_aov: null,
        });
        expect(res.data.quote_to_order).toEqual({ quotations: 0, ordered_within_7_days: 0 });
        expect(res.data.notify_me).toEqual({ notified: 0, notified_with_account: 0, purchased: 0 });
      });

      it("shows real counts after test sessions, with the drop-off step", async () => {
        // Ten sessions start; 8 reach step 2, 7 step 3, 2 step 4, and 1 goes on to Review.
        const sessions = [10, 8, 7, 2, 1, 1, 1];
        for (const [i, count] of sessions.entries()) {
          const event = i === 0 ? "start" : `step_${i + 1}`;
          for (let s = 0; s < count; s++) await ping({ kind: "cctv", event });
        }
        await ping({ kind: "cctv", event: "quote_pdf" });
        for (let s = 0; s < 3; s++) await ping({ kind: "quick_quote", event: "start" });
        await ping({ kind: "quick_quote", event: "complete" });

        // What the shop already stores: two packages in carts, a saved package, a quotation
        // (accepted and ordered) and a staff one (not counted), a shared link, two leads.
        const container = getContainer();
        const pkg = (id: string, role: string, install = "self"): Record<string, unknown> => ({
          package: { id, role, install },
        });
        const line = (title: string, unit_price: number, metadata: Record<string, unknown>) => ({
          title,
          quantity: 1,
          unit_price,
          metadata,
        });
        const [cart, otherCart] = await container.resolve(Modules.CART).createCarts([
          {
            currency_code: "bdt",
            items: [
              line("Camera", 3000, pkg("pkg_aaaaaaaaaaaaaaaa", "camera")),
              line("Recorder", 6000, pkg("pkg_aaaaaaaaaaaaaaaa", "recorder")),
              line("Mouse", 500, {}),
            ],
          },
          {
            currency_code: "bdt",
            items: [line("Camera", 3000, pkg("pkg_bbbbbbbbbbbbbbbb", "camera"))],
          },
        ]);
        // Orders: a package with installation (9,000), a package the customer installs (3,000),
        // two without a package (500 and 1,500; the second holds the product of a "notify me"
        // alert), and a cancelled package order and a draft order that count nowhere.
        const order = async (items: object[], customer_id?: string) =>
          (
            await container
              .resolve(Modules.ORDER)
              .createOrders([{ currency_code: "bdt", customer_id, items: items as never }])
          )[0]!;
        const ordered = await order([
          line("Camera", 3000, pkg("pkg_aaaaaaaaaaaaaaaa", "camera", "band")),
          line("Recorder", 6000, pkg("pkg_aaaaaaaaaaaaaaaa", "recorder", "band")),
        ]);
        await order([line("Camera", 3000, pkg("pkg_cccccccccccccccc", "camera"))]);
        await order([line("Mouse", 500, {})]);
        const restocked = await order(
          [{ ...line("Router", 1500, {}), variant_id: "variant_router" }],
          "cus_waiting",
        );
        const cancelled = await order([
          line("Camera", 90000, pkg("pkg_dddddddddddddddd", "camera", "band")),
        ]);
        await container.resolve(Modules.ORDER).cancel(cancelled.id);
        // The draft (issue 1637): staff drafted the alerted product for the customer who did not
        // order it, from the cart of the quotation that was never ordered.
        const draft = await order(
          [{ ...line("Router", 1500, {}), variant_id: "variant_router" }],
          "cus_other",
        );
        await pg().raw(`update "order" set is_draft_order = true where id = '${draft.id}'`);
        await container.resolve(ContainerRegistrationKeys.LINK).create([
          { [Modules.ORDER]: { order_id: ordered.id }, [Modules.CART]: { cart_id: cart!.id } },
          { [Modules.ORDER]: { order_id: draft.id }, [Modules.CART]: { cart_id: otherCart!.id } },
        ]);
        const account = container.resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);
        await account.createSavedPackages({
          customer_id: "cus_test",
          name: "Shop kit",
          request: {},
          total_at_save: 9000,
          lines_at_save: [] as unknown as Record<string, unknown>,
          status_at_save: "ok",
        });
        const quote = {
          customer_id: "cus_test",
          title: "Shop kit",
          lines: [] as unknown as Record<string, unknown>,
          subtotal: 9000,
          total: 9000,
          quoted_at: new Date(),
          expires_at: new Date(Date.now() + 86_400_000),
        };
        await account.createQuotations([
          {
            ...quote,
            number: "Q-2026-00001",
            status: "accepted",
            accepted_at: new Date(),
            cart_id: cart!.id,
          },
          { ...quote, number: "Q-2026-00002", source: "staff" },
          // Quoted and never ordered: its cart only became a draft order.
          { ...quote, number: "Q-2026-00003", cart_id: otherCart!.id },
        ]);
        await account.createSharedPackages({
          code: "S".repeat(22),
          fingerprint: "test-569",
          request: {},
          total_at_share: 9000,
          lines_at_share: [] as never,
        });
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        for (const kind of ["site_survey", "engineer"] as const) {
          await demand.createBuilderLeads({
            lead_number: await demand.nextLeadNumber(),
            kind,
            name: "Test Person",
            phone: "01700000000",
            area: "Mirpur 10",
          });
        }

        // "Notify me" emails sent an hour ago: a customer who then ordered that product, a
        // customer who did not, and a guest (who cannot be followed to an order).
        const alert = {
          variant_id: "variant_router",
          product_id: "prod_router",
          status: "notified" as const,
          notified_at: new Date(Date.now() - 3_600_000),
        };
        await demand.createStockAlerts([
          { ...alert, email: "waiting@example.test", customer_id: restocked.customer_id },
          { ...alert, email: "other@example.test", customer_id: "cus_other" },
          { ...alert, email: "guest@example.test" },
        ]);

        const manager = await staffUser(container, "manager");
        const res = await insights(manager.headers);
        expect(res.status).toBe(200);
        expect(res.data.cctv.started).toBe(10);
        expect(res.data.cctv.steps.map((s: { reached: number }) => s.reached)).toEqual(sessions);
        expect(res.data.cctv.steps.map((s: { lost: number }) => s.lost)).toEqual([
          2, 1, 5, 1, 0, 0, 0,
        ]);
        expect(res.data.cctv.steps[1].from_previous).toBeCloseTo(0.8);
        // Step 3 (Cameras) lost the most: 5 of its 7 never reached step 4.
        expect(res.data.cctv.drop_off_step).toBe(3);
        expect(res.data.cctv.completed).toBe(1);
        expect(res.data.cctv.quote_pdfs).toBe(1);
        expect(res.data.quick_quote).toEqual({ started: 3, completed: 1 });
        expect(res.data.records).toEqual({
          saved_packages: 1,
          quotations: 2,
          quotations_accepted: 1,
          shared_links: 1,
          site_surveys: 1,
          engineer_requests: 1,
          packages_in_carts: 2,
        });
        // Package orders average (9,000 + 3,000) / 2, the others (500 + 1,500) / 2; one of the
        // four orders has installation.
        expect(res.data.orders).toEqual({
          total: 4,
          with_package: 2,
          with_installation: 1,
          package_aov: 6000,
          other_aov: 1000,
        });
        expect(res.data.quote_to_order).toEqual({ quotations: 2, ordered_within_7_days: 1 });
        expect(res.data.notify_me).toEqual({ notified: 3, notified_with_account: 2, purchased: 1 });

        // A role that may read the rules but not see orders (issue 1637) gets the same numbers
        // without the order figures: no order total, average or installation share.
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const role = await rbac.createRoles({
          key: "builder_only",
          name: { en: "Builder only", bn: "Builder only" },
          description: { en: "", bn: "" },
          base_role_key: "support_readonly",
        });
        await rbac.createRolePermissions({ role_id: role.id, permission_key: "settings.view" });
        const limited = await insights((await staffUser(container, "builder_only")).headers);
        expect(limited.status).toBe(200);
        expect(limited.data).toEqual({ ...res.data, orders: undefined });
        expect(limited.data).not.toHaveProperty("orders");

        // Another range has none of it; a bad range is refused.
        const before = await insights(manager.headers, "?from=2020-01-01&to=2020-01-31");
        expect(before.data.cctv.started).toBe(0);
        expect(before.data.orders.total).toBe(0);
        expect(before.data.records.shared_links).toBe(0);
        const today = await insights(manager.headers, `?from=${dhakaToday()}&to=${dhakaToday()}`);
        expect(today.data.cctv.started).toBe(10);
        expect(today.data.records.packages_in_carts).toBe(2);
        for (const query of ["?from=2026-12-10&to=2026-12-01", "?from=x", "?to=2026-02-30"]) {
          expect([query, (await insights(manager.headers, query)).status]).toEqual([query, 400]);
        }
      });
    });
  },
});
