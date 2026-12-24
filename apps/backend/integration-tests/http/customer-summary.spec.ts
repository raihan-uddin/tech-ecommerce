import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { BUILDER_ACCOUNT_MODULE } from "../../src/modules/builder-account";
import type BuilderAccountModuleService from "../../src/modules/builder-account/service";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { REVIEWS_MODULE } from "../../src/modules/reviews";
import type ReviewsModuleService from "../../src/modules/reviews/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { WISHLIST_MODULE } from "../../src/modules/wishlist";
import type WishlistModuleService from "../../src/modules/wishlist/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);
const ok = { validateStatus: () => true };
const DAY = 86_400_000;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("GET /admin/customers/:id/summary (issue 334)", () => {
      let amina: string;
      let babul: string;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      const summaryOf = (id: string, headers: object = owner.headers) =>
        api.get(`/admin/customers/${id}/summary`, { headers, ...ok });

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        owner = await staffUser(container, "owner");
        const customers = await container.resolve(Modules.CUSTOMER).createCustomers([
          // Saved in international form: leads keep 01XXXXXXXXX.
          { email: "amina@example.test", phone: "+8801712345678" },
          { email: "babul@example.test", phone: "01812345678" },
          { email: "new@example.test" },
        ]);
        amina = customers.find((c) => c.email === "amina@example.test")!.id;
        babul = customers.find((c) => c.email === "babul@example.test")!.id;

        const orders = container.resolve(Modules.ORDER);
        const line = (unit_price: number, quantity = 1) => ({
          currency_code: "bdt",
          items: [{ title: "Camera", quantity, unit_price }],
        });
        // `is_draft_order` is not in the create type; the module stores it (as rbac.spec does).
        const placed = [
          { ...line(100, 2), customer_id: amina },
          { ...line(350), customer_id: amina },
          // Not in the money: a cancelled order and a draft.
          { ...line(999), customer_id: amina, status: "canceled" as const },
          { ...line(5000), customer_id: amina, status: "draft" as const, is_draft_order: true },
          // Somebody else's.
          { ...line(777), customer_id: babul },
        ];
        // One at a time: a batch does not come back in the order it was given.
        const made: { id: string }[] = [];
        for (const order of placed) made.push(...(await orders.createOrders([order])));
        const [first, second, , , theirs] = made;
        // Amina paid the first order and got 50 back.
        await orders.addOrderTransactions([
          { order_id: first!.id, amount: 200, currency_code: "bdt" },
          { order_id: first!.id, amount: -50, currency_code: "bdt" },
        ]);
        // One return each.
        for (const order_id of [second!.id, theirs!.id]) {
          const res = await api.post(
            "/admin/returns",
            { order_id },
            { headers: owner.headers, ...ok },
          );
          expect([res.status, res.data.message]).toEqual([200, undefined]);
        }

        const variant = { variant_id: "variant_1", product_id: "prod_1" };
        const reviews = container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
        await reviews.createProductReviews([
          { product_id: "prod_1", customer_id: amina, rating: 5, text: "Clear at night." },
          { product_id: "prod_2", customer_id: amina, rating: 4, text: "Good." },
          { product_id: "prod_1", customer_id: babul, rating: 1, text: "Late." },
        ]);
        await container.resolve<WishlistModuleService>(WISHLIST_MODULE).createWishlistItems([
          { ...variant, customer_id: amina, added_amount: 1 },
          { ...variant, customer_id: babul, added_amount: 1 },
        ]);
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        await demand.createStockAlerts([
          { ...variant, customer_id: amina, email: "amina@example.test" },
          // Ended, and a guest's with the same email: neither is counted.
          {
            variant_id: "variant_2",
            product_id: "prod_2",
            customer_id: amina,
            email: "amina@example.test",
            status: "notified",
          },
          { variant_id: "variant_3", product_id: "prod_3", email: "amina@example.test" },
          { ...variant, customer_id: babul, email: "babul@example.test" },
        ]);
        await demand.createPriceAlerts({
          ...variant,
          customer_id: amina,
          email: "amina@example.test",
          target_amount: 100,
        });
        const lead = { kind: "site_survey" as const, name: "A", area: "Mirpur" };
        await demand.createBuilderLeads([
          { ...lead, lead_number: await demand.nextLeadNumber(), phone: "01712345678" },
          { ...lead, lead_number: "R-2026-90001", phone: "01712345678", status: "closed" },
          { ...lead, lead_number: "R-2026-90002", phone: "01812345678" },
        ]);
        const quote = {
          title: "Shop kit",
          lines: [] as unknown as Record<string, unknown>,
          subtotal: 9000,
          total: 9000,
          quoted_at: new Date(),
          expires_at: new Date(Date.now() + DAY),
        };
        await container
          .resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE)
          .createQuotations([
            { ...quote, number: "Q-2026-00001", customer_id: amina },
            // Expired, accepted, and another customer's.
            {
              ...quote,
              number: "Q-2026-00002",
              customer_id: amina,
              expires_at: new Date(Date.now() - DAY),
            },
            { ...quote, number: "Q-2026-00003", customer_id: amina, status: "accepted" },
            { ...quote, number: "Q-2026-00004", customer_id: babul },
          ]);
      });

      it("figures are this customer's own and match their orders", async () => {
        const res = await summaryOf(amina);
        expect(res.status).toBe(200);
        expect(res.data.summary).toEqual({
          customer_id: amina,
          reviews_count: 2,
          wishlist_count: 1,
          orders: {
            count: 3,
            cancelled_count: 1,
            last_order_at: expect.any(String),
            returns_count: 1,
            total_spent: 550,
            paid_total: 150,
            average_order_value: 275,
            currency_code: "bdt",
          },
          demand: {
            open_quotations: 1,
            open_leads: 1,
            active_alerts: 2,
            deletion_requested_at: null,
          },
        });

        // The same sum from Medusa's own order list (what the order pages show).
        const list = await api.get(
          `/admin/orders?customer_id=${amina}&fields=total,status,created_at&limit=50`,
          { headers: owner.headers },
        );
        const placed = list.data.orders as { total: number; status: string; created_at: string }[];
        expect(placed).toHaveLength(3); // the draft is not an order
        const live = placed.filter((o) => o.status !== "canceled");
        expect(res.data.summary.orders.total_spent).toBe(live.reduce((s, o) => s + o.total, 0));
        expect(Date.parse(res.data.summary.orders.last_order_at)).toBe(
          Math.max(...placed.map((o) => Date.parse(o.created_at))),
        );

        expect((await summaryOf(babul)).data.summary).toMatchObject({
          reviews_count: 1,
          wishlist_count: 1,
          orders: { count: 1, cancelled_count: 0, returns_count: 1, total_spent: 777 },
          demand: { open_quotations: 1, open_leads: 1, active_alerts: 1 },
        });
      });

      it("a customer with nothing yet: zeros, no average, no date", async () => {
        const [fresh] = await getContainer()
          .resolve(Modules.CUSTOMER)
          .listCustomers({ email: "new@example.test" });
        expect((await summaryOf(fresh!.id)).data.summary).toEqual({
          customer_id: fresh!.id,
          reviews_count: 0,
          wishlist_count: 0,
          orders: {
            count: 0,
            cancelled_count: 0,
            last_order_at: null,
            returns_count: 0,
            total_spent: 0,
            paid_total: 0,
            average_order_value: null,
            currency_code: "bdt",
          },
          demand: {
            open_quotations: 0,
            open_leads: 0,
            active_alerts: 0,
            deletion_requested_at: null,
          },
        });
      });

      it("needs customers.view; order figures need orders.view, demand figures demand.view", async () => {
        const container = getContainer();
        // Content & SEO and Warehouse have no customers.view; nor does a signed-out visitor.
        for (const role of ["content_seo", "warehouse_stock", "writer"]) {
          const res = await summaryOf(amina, (await staffUser(container, role)).headers);
          expect(res.status).toBe(403);
          expect(JSON.stringify(res.data)).not.toContain("total_spent");
        }
        expect((await summaryOf(amina, {})).status).toBe(401);

        // Accounts: customers and orders, not the demand board.
        const accounts = await summaryOf(amina, (await staffUser(container, "accounts")).headers);
        expect(accounts.status).toBe(200);
        expect(accounts.data.summary.orders.total_spent).toBe(550);
        expect(accounts.data.summary.demand).toBeNull();

        // A custom role with customers.view only: no order count, date or money.
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const custom = await rbac.createRoles({
          key: "custom_1",
          name: { en: "Custom", bn: "কাস্টম" },
          description: { en: "", bn: "" },
          base_role_key: "support_readonly",
        });
        await rbac.createRolePermissions({ role_id: custom.id, permission_key: "customers.view" });
        const limited = await summaryOf(amina, (await staffUser(container, "custom_1")).headers);
        expect(limited.status).toBe(200);
        expect(limited.data.summary).toEqual({
          customer_id: amina,
          reviews_count: 2,
          wishlist_count: 1,
          orders: null,
          demand: null,
        });
      });

      it("unknown or deleted customer: 404", async () => {
        expect((await summaryOf("cus_nobody")).status).toBe(404);
        await getContainer().resolve(Modules.CUSTOMER).softDeleteCustomers([babul]);
        expect((await summaryOf(babul)).status).toBe(404);
        // A quote in the id is a value, not SQL.
        expect((await summaryOf(encodeURIComponent("x' or '1'='1"))).status).toBe(404);
      });
    });
  },
});
