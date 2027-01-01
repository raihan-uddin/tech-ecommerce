import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { COUPON_USES, countDraftUses, takeBackDraftUses } from "../../src/lib/draft-coupon-uses";
import { buildOrderEmailData } from "../../src/lib/email/order-emails";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  seedStore,
  type SeedStoreResult,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
} from "../../src/lib/seed-store";
import { waitForAuditEntries } from "../helpers/audit";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

// How a phone or showroom order made by staff is paid (issue 1934). Test data only.

const PRICE = 5000;
const [client] = loadAllClients();
const DELIVERY = client!.seed.delivery.insideDhaka;

type Order = {
  is_draft_order: boolean;
  status: string;
  metadata: Record<string, unknown> | null;
  summary: { pending_difference: number };
  payment_collections: {
    id: string;
    status: string;
    amount: number;
    payments: {
      id: string;
      provider_id: string;
      amount: number;
      canceled_at: string | null;
      captures: unknown[];
    }[];
  }[];
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("the payment of a draft order", () => {
      let seeded: SeedStoreResult;
      let variantId: string;
      let options: Record<string, { id: string; name: string }>;
      let sales: Awaited<ReturnType<typeof staffUser>>;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      let listening = false;
      /** Which providers the order's payments had when each `order.placed` arrived. */
      let placed: { id: string; providers: string[] }[];

      const post = (path: string, body: object = {}, by = sales) =>
        api.post(path, body, { headers: by.headers, validateStatus: () => true });
      const good = async (path: string, body: object = {}, by = sales) => {
        const res = await post(path, body, by);
        expect([path, res.status, res.status === 200 ? "" : res.data]).toEqual([path, 200, ""]);
        return res.data;
      };
      const read = async (id: string) =>
        (
          await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({
              entity: "order",
              fields: [
                "is_draft_order",
                "status",
                "metadata",
                "summary.*",
                "payment_collections.*",
                "payment_collections.payments.*",
                "payment_collections.payments.captures.id",
              ],
              filters: { id },
            })
        ).data[0] as unknown as Order;
      const openPayments = async (id: string) =>
        (await read(id)).payment_collections
          .flatMap((c) => c.payments ?? [])
          .filter((p) => !p.canceled_at)
          .map((p) => [p.provider_id, Number(p.amount), p.captures.length]);

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        seeded = await seedStore(container, client!);
        sales = await staffUser(container, "sales_showroom");
        owner = await staffUser(container, "owner");
        const fulfillment = container.resolve(Modules.FULFILLMENT);
        const [profile] = await fulfillment.listShippingProfiles({ type: "default" });
        options = Object.fromEntries(
          (await fulfillment.listShippingOptions({}, { relations: ["type"] })).map((o) => [
            o.type.code,
            { id: o.id, name: o.name },
          ]),
        );
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Phone order camera",
                status: ProductStatus.PUBLISHED,
                shipping_profile_id: profile!.id,
                sales_channels: [{ id: seeded.salesChannelId }],
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: PRICE }],
                  },
                ],
              },
            ],
          },
        });
        variantId = result[0]!.variants[0]!.id;
        placed = [];
        // The event bus lives as long as the file: one listener for all tests.
        if (listening) return;
        listening = true;
        container
          .resolve(Modules.EVENT_BUS)
          .subscribe("order.placed", async ({ data }: { data: unknown }) => {
            const { id } = data as { id: string };
            const order = await read(id);
            const providers = order.payment_collections.flatMap((c) =>
              (c.payments ?? []).map((p) => p.provider_id),
            );
            placed.push({ id, providers });
          });
      });
      afterEach(() => jest.restoreAllMocks());

      type Line = { variant_id: string } | { title: string; unit_price: number };
      const draft = async (
        option: string | null,
        metadata: object = {},
        lines: Line[] = [{ variant_id: variantId }],
      ) => {
        const { draft_order } = await good(
          "/admin/draft-orders",
          {
            region_id: seeded.regionId,
            sales_channel_id: seeded.salesChannelId,
            email: "phone.buyer@example.test",
            shipping_address: { first_name: "Test", city: "Dhaka", country_code: "bd" },
            items: lines.map((l) => ({ ...l, quantity: 1 })),
            metadata,
          },
          owner,
        );
        const id = draft_order.id as string;
        if (option) await deliver(id, option);
        return id;
      };
      const deliver = async (id: string, option: string) => {
        const edit = `/admin/draft-orders/${id}/edit`;
        await good(edit);
        await good(`${edit}/shipping-methods`, { shipping_option_id: options[option]!.id });
        await good(`${edit}/confirm`);
      };
      const choose = (id: string, payment_method: string) =>
        post(`/admin/draft-orders/${id}/payment-method`, { payment_method });
      const convert = (id: string) => post(`/admin/draft-orders/${id}/convert-to-order`);

      it.each([
        ["cod", DELIVERY_DHAKA, COD_PROVIDER, PRICE + DELIVERY],
        ["showroom", STORE_PICKUP, SHOWROOM_PROVIDER, PRICE],
      ])(
        "%s: the order has one open payment, like the same order from the shop",
        async (choice, option, provider, total) => {
          const id = await draft(option, { channel: "phone" });
          expect((await choose(id, choice)).status).toBe(200);
          expect((await read(id)).metadata).toEqual({ channel: "phone", payment_method: choice });

          const converted = await convert(id);
          expect([converted.status, converted.data.order?.id]).toEqual([200, id]);
          const order = await read(id);
          expect(order).toMatchObject({ is_draft_order: false, status: "pending" });
          expect(order.metadata).toEqual({ channel: "phone" });
          expect(await openPayments(id)).toEqual([[provider, total, 0]]);
          expect(order.payment_collections.map((c) => [c.status, Number(c.amount)])).toEqual([
            ["authorized", total],
          ]);
          expect(Number(order.summary.pending_difference)).toBe(total);

          // The emails are made on this event: the payment is there already.
          for (const end = Date.now() + 5000; !placed.length && Date.now() < end;) {
            await new Promise((r) => setTimeout(r, 50));
          }
          expect(placed).toEqual([{ id, providers: [provider] }]);
          const email = await buildOrderEmailData(getContainer(), id);
          expect(email?.order.payment).toBe(choice);

          const [chosen] = await waitForAuditEntries(getContainer(), {
            action: "draft-orders.payment-method",
          });
          expect(chosen).toMatchObject({
            entity_id: id,
            actor_user_id: sales.user.id,
            before: { payment_method: null },
            after: { payment_method: choice },
          });
          const entries = await waitForAuditEntries(getContainer(), {
            action: "draft-orders.convert-to-order",
          });
          expect(entries).toHaveLength(1);
          expect(entries[0]).toMatchObject({
            entity_id: id,
            actor_user_id: sales.user.id,
            after: { payment_method: choice, amount: total },
          });
        },
      );

      it("no choice, an unknown one or one that does not fit the delivery: 409, still a draft", async () => {
        const pickup = options[STORE_PICKUP]!.name;
        const cases: [string | null, object, string, string][] = [
          [DELIVERY_DHAKA, {}, "payment_method_missing", "First choose how the customer pays"],
          [DELIVERY_DHAKA, { payment_method: "bkash" }, "payment_method_missing", "First choose"],
          [DELIVERY_DHAKA, { payment_method: "toString" }, "payment_method_missing", "First"],
          [DELIVERY_DHAKA, { payment_method: "showroom" }, "payment_method_shipping", "must be"],
          [STORE_PICKUP, { payment_method: "cod" }, "payment_method_shipping", `“${pickup}”`],
          [null, { payment_method: "cod" }, "shipping_option_missing", "Add a shipping option"],
          [
            null,
            { payment_method: "showroom" },
            "shipping_option_missing",
            "Add a shipping option",
          ],
        ];
        for (const [option, metadata, code, text] of cases) {
          const id = await draft(option, metadata);
          const res = await convert(id);
          expect([metadata, res.status, res.data.code]).toEqual([metadata, 409, code]);
          expect(res.data.message).toContain(text);
          expect(await read(id)).toMatchObject({ is_draft_order: true, status: "draft" });
          expect(await openPayments(id)).toEqual([]);
        }
        expect(placed).toEqual([]);
      });

      it("a service that needs no delivery is converted without a shipping option", async () => {
        for (const [choice, provider] of [
          ["cod", COD_PROVIDER],
          ["showroom", SHOWROOM_PROVIDER],
        ]) {
          const id = await draft(null, { payment_method: choice }, [
            { title: "Installation", unit_price: 1500 },
          ]);
          expect((await convert(id)).status).toBe(200);
          expect(await openPayments(id)).toEqual([[provider, 1500, 0]]);
        }
      });

      it("an order that owes nothing has no payment", async () => {
        const id = await draft(null, { payment_method: "cod" }, [
          { title: "Free check", unit_price: 0 },
        ]);
        expect((await convert(id)).status).toBe(200);
        expect(await openPayments(id)).toEqual([]);
      });

      it("the choice can be changed until the conversion, not after", async () => {
        const id = await draft(DELIVERY_DHAKA);
        expect((await choose(id, "showroom")).status).toBe(200);
        expect((await choose(id, "nagad")).status).toBe(400);
        expect((await choose(id, "cod")).status).toBe(200);
        expect((await convert(id)).status).toBe(200);
        const late = await choose(id, "showroom");
        expect([late.status, late.data.code]).toEqual([409, "not_a_draft"]);
        expect((await read(id)).metadata?.payment_method).toBeUndefined();
        expect(await openPayments(id)).toEqual([[COD_PROVIDER, PRICE + DELIVERY, 0]]);
      });

      it("two clicks at the same moment make one order with one payment", async () => {
        const id = await draft(DELIVERY_DHAKA, { payment_method: "cod" });
        const statuses = (await Promise.all([convert(id), convert(id)])).map((r) => r.status);
        expect(statuses.sort()).toEqual([200, 400]);
        expect(await openPayments(id)).toEqual([[COD_PROVIDER, PRICE + DELIVERY, 0]]);
        expect(placed).toHaveLength(1);
      });

      it("a payment that cannot be opened leaves the draft as it was, and a second try works", async () => {
        const id = await draft(DELIVERY_DHAKA, { payment_method: "cod" });
        const payments = getContainer().resolve(Modules.PAYMENT);
        const spy = jest
          .spyOn(payments, "authorizePaymentSession")
          .mockRejectedValue(new Error("payment is down"));
        expect((await convert(id)).status).toBe(500);
        expect(spy).toHaveBeenCalled();
        spy.mockRestore();
        expect(await read(id)).toMatchObject({
          is_draft_order: true,
          status: "draft",
          metadata: { payment_method: "cod" },
        });
        expect(await openPayments(id)).toEqual([]);
        expect(placed).toEqual([]);

        expect((await convert(id)).status).toBe(200);
        expect(await openPayments(id)).toEqual([[COD_PROVIDER, PRICE + DELIVERY, 0]]);
        const waiting = (await read(id)).payment_collections.filter((c) => c.status === "not_paid");
        expect(waiting).toEqual([]);
      });

      it("no role marks a draft as paid", async () => {
        const id = await draft(DELIVERY_DHAKA, { payment_method: "cod" });
        const [collection] = (await read(id)).payment_collections;
        const res = await post(
          `/admin/payment-collections/${collection!.id}/mark-as-paid`,
          { order_id: id },
          owner,
        );
        expect([res.status, res.data.code]).toEqual([409, "draft_order"]);
        expect(await openPayments(id)).toEqual([]);
      });

      it.each(["accounts", "support_readonly"])(
        "%s, a role that sees orders but may not create them: 403, the draft stays as it was",
        async (role) => {
          const other = await staffUser(getContainer(), role);
          const created = await post(
            "/admin/draft-orders",
            { region_id: seeded.regionId, email: "phone.buyer@example.test" },
            other,
          );
          expect(created.status).toBe(403);

          const id = await draft(DELIVERY_DHAKA);
          expect(
            (
              await post(
                `/admin/draft-orders/${id}/payment-method`,
                { payment_method: "cod" },
                other,
              )
            ).status,
          ).toBe(403);
          expect((await read(id)).metadata?.payment_method).toBeUndefined();

          await good(`/admin/draft-orders/${id}/payment-method`, { payment_method: "cod" });
          expect((await post(`/admin/draft-orders/${id}/convert-to-order`, {}, other)).status).toBe(
            403,
          );
          expect(await read(id)).toMatchObject({ is_draft_order: true, status: "draft" });
          expect(await openPayments(id)).toEqual([]);
          expect(placed).toEqual([]);
        },
      );

      it("money before the delivery is only an advance (issue 1921), also for a service without a parcel", async () => {
        const camera = await draft(DELIVERY_DHAKA, { payment_method: "cod" });
        const service = await draft(null, { payment_method: "cod" }, [
          { title: "Installation", unit_price: 1500 },
        ]);
        for (const [id, total, amount] of [
          [camera, PRICE + DELIVERY, 1000],
          [service, 1500, 1500],
        ] as const) {
          expect((await convert(id)).status).toBe(200);
          const [payment] = (await read(id)).payment_collections.flatMap((c) => c.payments);
          const capture = await post(`/admin/payments/${payment!.id}/capture`, {}, owner);
          expect([capture.status, capture.data.code]).toEqual([409, "not_delivered"]);
          expect(await openPayments(id)).toEqual([[COD_PROVIDER, total, 0]]);

          await good(`/admin/orders/${id}/advance`, { amount, open: total }, owner);
          expect(Number((await read(id)).summary.pending_difference)).toBe(total - amount);
          expect(await openPayments(id)).toEqual([[COD_PROVIDER, total, 1]]);
        }
      });

      describe("coupons with a limit (issue 2049)", () => {
        const promotions = () => getContainer().resolve(Modules.PROMOTION);
        type Budget = { type: string; limit: number; attribute?: string };
        const coupon = async (
          code: string,
          { limit, budget, on = "items" }: { limit?: number; budget?: Budget; on?: string } = {},
        ) => {
          const [made] = (await promotions().createPromotions([
            {
              code,
              type: "standard",
              status: "active",
              ...(limit && { limit }),
              ...(budget && {
                campaign: {
                  name: code,
                  campaign_identifier: code,
                  budget: { ...budget, currency_code: "bdt" },
                },
              }),
              application_method: {
                type: "fixed",
                target_type: on,
                allocation: "each",
                max_quantity: 1,
                value: 50,
                currency_code: "bdt",
              },
            },
          ] as unknown as Parameters<
            ReturnType<typeof promotions>["createPromotions"]
          >[0])) as unknown as { id: string }[];
          return made!.id;
        };
        const usedOf = async (id: string) => {
          const p = await promotions().retrievePromotion(id, {
            relations: ["campaign.budget.usages"],
          });
          const budget = p.campaign?.budget as unknown as
            { used: number; usages: { attribute_value: string; used: number }[] } | undefined;
          return {
            used: p.used ?? 0,
            ...(budget && {
              budget: Number(budget.used),
              people: budget.usages.map((u) => [u.attribute_value, Number(u.used)]),
            }),
          };
        };
        const withCode = async (code: string) => {
          const id = await draft(DELIVERY_DHAKA, { payment_method: "cod" });
          await codes(id, [code]);
          return id;
        };
        const codes = async (
          id: string,
          promo_codes: string[],
          method: "post" | "delete" = "post",
        ) => {
          const edit = `/admin/draft-orders/${id}/edit`;
          await good(edit, {}, owner);
          const res = await api.request({
            method,
            url: `${edit}/promotions`,
            data: { promo_codes },
            headers: owner.headers,
            validateStatus: () => true,
          });
          expect([res.status, res.status === 200 ? "" : res.data]).toEqual([200, ""]);
          await good(`${edit}/confirm`, {}, owner);
        };

        it("the last use goes to one order; the next draft stays a draft, and staff read why", async () => {
          const id = await coupon("ONCE50", { limit: 1 });
          const [first, second] = [await withCode("ONCE50"), await withCode("ONCE50")];
          // Edited once more: only the discount of the order's present version counts.
          await deliver(first, DELIVERY_DHAKA);
          expect(await usedOf(id)).toEqual({ used: 0 });
          expect((await convert(first)).status).toBe(200);
          expect(await usedOf(id)).toEqual({ used: 1 });
          expect((await convert(first)).status).toBe(400);

          const refused = await convert(second);
          expect(refused.status).toBe(400);
          expect(refused.data.message).toMatch(
            /ONCE50 has reached its limit.* \/ .*ONCE50 প্রমোশনের/,
          );
          expect(await read(second)).toMatchObject({ is_draft_order: true, status: "draft" });
          expect((await read(second)).metadata).toEqual({ payment_method: "cod" });
          expect(await usedOf(id)).toEqual({ used: 1 });
          expect(placed.map((p) => p.id)).toEqual([first]);

          await codes(second, ["ONCE50"], "delete");
          expect((await convert(second)).status).toBe(200);
          expect(await usedOf(id)).toEqual({ used: 1 });
        });

        it("two presses count once; two drafts at once share the last use", async () => {
          const id = await coupon("TWICE50", { limit: 2 });
          const [a, b, c] = [
            await withCode("TWICE50"),
            await withCode("TWICE50"),
            await withCode("TWICE50"),
          ];
          const same = await Promise.all([convert(a), convert(a)]);
          expect(same.map((r) => r.status).sort()).toEqual([200, 400]);
          expect(await usedOf(id)).toEqual({ used: 1 });
          const both = await Promise.all([convert(b), convert(c)]);
          expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
          expect(await usedOf(id)).toEqual({ used: 2 });
        });

        it.each([
          ["usage", { type: "usage", limit: 1 }, 1, []],
          ["spend", { type: "spend", limit: 60 }, 50, []],
          [
            "per customer",
            { type: "use_by_attribute", attribute: "customer_email", limit: 1 },
            1,
            [["phone.buyer@example.test", 1]],
          ],
        ])(
          "a campaign's budget (%s) counts too, also on the delivery",
          async (_n, budget, used, people) => {
            const id = await coupon("BUDGET50", { budget, on: "shipping_methods" });
            const [first, second] = [await withCode("BUDGET50"), await withCode("BUDGET50")];
            expect((await convert(first)).status).toBe(200);
            expect(await usedOf(id)).toEqual({ used: 0, budget: used, people });
            expect((await convert(second)).status).toBe(400);
            expect(await usedOf(id)).toEqual({ used: 0, budget: used, people });
          },
        );

        it("an order that fails later gives the use back, and the second try counts once", async () => {
          const id = await coupon("BACK50", {
            limit: 1,
            budget: { type: "use_by_attribute", attribute: "customer_email", limit: 1 },
          });
          const order = await withCode("BACK50");
          const spy = jest
            .spyOn(getContainer().resolve(Modules.PAYMENT), "authorizePaymentSession")
            .mockRejectedValue(new Error("payment is down"));
          expect((await convert(order)).status).toBe(500);
          spy.mockRestore();
          const buyer = "phone.buyer@example.test";
          expect(await usedOf(id)).toEqual({ used: 0, budget: 0, people: [[buyer, 0]] });
          expect((await read(order)).metadata).toEqual({ payment_method: "cod" });
          expect((await convert(order)).status).toBe(200);
          expect(await usedOf(id)).toEqual({ used: 1, budget: 1, people: [[buyer, 1]] });
        });

        it("a stop of the server after counting: the next try does not count twice", async () => {
          const [id, other] = [
            await coupon("STOP50", { limit: 1 }),
            await coupon("OTHER50", { limit: 1 }),
          ];
          const order = await withCode("STOP50");
          await countDraftUses(getContainer(), order);
          expect(await usedOf(id)).toEqual({ used: 1 });
          // Changed before the second try: the first coupon's use comes back.
          await codes(order, ["STOP50"], "delete");
          await codes(order, ["OTHER50"]);
          expect((await convert(order)).status).toBe(200);
          expect([await usedOf(id), await usedOf(other)]).toEqual([{ used: 0 }, { used: 1 }]);

          const again = await withCode("STOP50");
          await countDraftUses(getContainer(), again);
          expect((await convert(again)).status).toBe(200);
          expect(await usedOf(id)).toEqual({ used: 1 });
        });

        it("a coupon that others hold: still a draft, staff read why, and the next try works", async () => {
          const id = await coupon("BUSY50", { limit: 1 });
          const order = await withCode("BUSY50");
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          await pg.transaction(
            async (trx: { raw: (sql: string, b: string[]) => Promise<unknown> }) => {
              await trx.raw("select id from promotion where id = ? for update", [id]);
              const refused = await convert(order);
              expect(refused.status).toBe(400);
              expect(refused.data.message).toMatch(
                /^The order was not created.* \/ অর্ডারটি তৈরি হয়নি/,
              );
            },
          );
          expect((await read(order)).metadata).toEqual({ payment_method: "cod" });
          expect((await convert(order)).status).toBe(200);
          expect(await usedOf(id)).toEqual({ used: 1 });
          // An order by now: its use is never taken back.
          await takeBackDraftUses(getContainer(), order);
          expect(await usedOf(id)).toEqual({ used: 1 });
        });

        it("a coupon that ended since staff added it keeps its price; staff cannot write the note", async () => {
          const id = await coupon("ENDED50", { limit: 5 });
          const order = await withCode("ENDED50");
          await promotions().updatePromotions([{ id, status: "inactive" }]);
          const forged = { [COUPON_USES]: [{ promotion_id: id, limit: true }] };
          await good(`/admin/draft-orders/${order}`, { metadata: { ...forged, a: "b" } }, owner);
          expect((await read(order)).metadata).toEqual({ payment_method: "cod", a: "b" });
          expect((await convert(order)).status).toBe(200);
          expect(await usedOf(id)).toEqual({ used: 1 });
        });
      });

      it("the order route keeps the email of a draft in small letters too (issue 2050)", async () => {
        const id = await draft(DELIVERY_DHAKA);
        await good(`/admin/orders/${id}`, { email: "New.Buyer@Example.test" }, owner);
        const saved = await getContainer().resolve(Modules.ORDER).retrieveOrder(id);
        expect(saved.email).toBe("new.buyer@example.test");
      });

      it("an edit after the conversion keeps one open payment of what is owed (issue 1845)", async () => {
        const id = await draft(DELIVERY_DHAKA, { payment_method: "cod" });
        expect((await convert(id)).status).toBe(200);
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({ entity: "order", fields: ["items.id"], filters: { id } });
        const item = (data[0] as unknown as { items: { id: string }[] }).items[0]!.id;
        await good("/admin/order-edits", { order_id: id }, owner);
        await good(`/admin/order-edits/${id}/items/item/${item}`, { quantity: 2 }, owner);
        await good(`/admin/order-edits/${id}/confirm`, {}, owner);
        expect(await openPayments(id)).toEqual([[COD_PROVIDER, 2 * PRICE + DELIVERY, 0]]);
      });
    });
  },
});
