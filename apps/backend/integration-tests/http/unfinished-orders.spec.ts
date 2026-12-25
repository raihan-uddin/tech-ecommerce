import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { asValue } from "@medusajs/framework/awilix";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import runJob, { announceUnfinished } from "../../src/jobs/unfinished-orders";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, SHOWROOM_PROVIDER, STORE_PICKUP } from "../../src/lib/seed-store";
import {
  isUnfinished,
  REPAIR_BATCH,
  tidyUpUnfinished,
  unfinishedBetween,
} from "../../src/lib/unfinished-orders";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { configureEmail, mockBrevo } from "../helpers/email";
import { gatewayCart, orderPayments } from "../helpers/gateway-cart";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const STAFF = "owner@example.test";
const later = (min = 20) => new Date(Date.now() + min * 60_000);
type Fault = "stock" | "order" | "cart" | "link";

// What an order that was not finished leaves behind, and what is done about it (issue 1976).
medusaIntegrationTestRunner({
  env: { STOREFRONT_URL: "https://www.shop.example.test" }, // the admin link is built from it
  testSuite: ({ api, getContainer }) => {
    describe("unfinished orders (issue 1976)", () => {
      let container: MedusaContainer;
      let realSettings: unknown;
      let brevo: ReturnType<typeof mockBrevo>;

      beforeEach(async () => {
        container = getContainer();
        await seedRoles(container);
        brevo = mockBrevo();
        realSettings ??= container.resolve("shop_settings");
        container.register(
          "shop_settings",
          asValue({
            getSetting: async (key: string) =>
              key === "order_alerts" ? { emails: [STAFF] } : null,
          }),
        );
        await configureEmail(container);
      });
      afterEach(() => {
        jest.restoreAllMocks();
        getContainer().register("shop_settings", asValue(realSettings));
      });

      const rows = async (sql: string, ...bindings: (string | number)[]) =>
        (await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(sql, bindings)).rows;

      /** A cart with a started payment and a product with 5 pieces in stock. */
      async function cartWithStock(provider = COD_PROVIDER, option?: string) {
        const cart = await gatewayCart(api, container, option);
        const inventory = container.resolve(Modules.INVENTORY);
        const [item] = await inventory.createInventoryItems([{ sku: `FIVE-${cart.cartId}` }]);
        await inventory.createInventoryLevels([
          { inventory_item_id: item!.id, location_id: cart.locationId, stocked_quantity: 5 },
        ]);
        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.PRODUCT]: { variant_id: cart.variantId },
          [Modules.INVENTORY]: { inventory_item_id: item!.id },
          data: { required_quantity: 1 },
        });
        await container
          .resolve(Modules.PRODUCT)
          .updateProductVariants(cart.variantId, { manage_inventory: true });
        expect((await cart.startPayment(provider)).status).toBe(200);
        return {
          ...cart,
          itemId: item!.id,
          held: async () => {
            const [level] = await inventory.listInventoryLevels({ inventory_item_id: item!.id });
            return Number(level!.reserved_quantity);
          },
          orders: async () => (await rows(`select id from "order"`)).length,
        };
      }

      /** Its first try fails at the payment, and what is named in `faults` is not undone. */
      async function broken(...faults: Fault[]) {
        const cart = await cartWithStock();
        let undoing = false;
        const failOnce = (target: object, method: string) => {
          const t = target as Record<string, (...a: unknown[]) => Promise<unknown>>;
          const real = t[method]!.bind(target);
          let done = false;
          jest.spyOn(t, method).mockImplementation(async (...a: unknown[]) => {
            if (!undoing || done) return real(...a);
            done = true;
            throw new Error("database away");
          });
        };
        const payments = container.resolve(Modules.PAYMENT);
        const authorize = payments.authorizePaymentSession.bind(payments);
        jest.spyOn(payments, "authorizePaymentSession").mockImplementation((async (
          ...a: Parameters<typeof authorize>
        ) => {
          if (undoing) return authorize(...a);
          undoing = true;
          throw new Error("database away");
        }) as never);
        const at = {
          stock: () => failOnce(container.resolve(Modules.INVENTORY), "deleteReservationItems"),
          order: () => failOnce(container.resolve(Modules.ORDER), "deleteOrders"),
          cart: () => failOnce(container.resolve(Modules.CART), "updateCarts"),
          link: () => failOnce(container.resolve(ContainerRegistrationKeys.LINK), "dismiss"),
        };
        for (const f of faults) at[f]();
        expect((await cart.complete()).type).toBe("refused");
        return cart;
      }

      /** While `run` runs, the database refuses every new row in `table`. */
      async function refusing(table: string, run: () => Promise<void>) {
        await rows(
          `create function refuse_insert() returns trigger language plpgsql as
           $$ begin raise exception 'refused by the test'; end $$`,
        );
        try {
          await rows(
            `create trigger refuse_insert before insert on ${table}
             for each row execute function refuse_insert()`,
          );
          await run();
        } finally {
          await rows(`drop function refuse_insert() cascade`);
        }
      }

      /** What the shop learns about the order of a cart (POST /store/orders/placed). */
      const asked = async (cart: { cartId: string; headers: object }, phone = "01700000000") => {
        const { status, data } = await api.post(
          "/store/orders/placed",
          { cart_id: cart.cartId, phone },
          { headers: cart.headers, validateStatus: () => true },
        );
        return status === 200 ? (data as object) : status;
      };
      const PLACED = { order_id: expect.any(String), order_token: expect.any(String) };

      const unfinished = async () =>
        (await unfinishedBetween(container, new Date(0).toISOString(), later().toISOString(), 50))
          .count;
      const audited = async () =>
        (
          await container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: ["cart.order_link_removed", "stock.hold_released"] })
        ).map(({ action, entity_id, before, actor_user_id }) => ({
          action,
          entity_id,
          before,
          actor_user_id,
        }));
      const NOTHING = { carts: 0, holds: 0 };

      it("everything undone: nothing to do", async () => {
        const cart = await broken();
        expect(await cart.held()).toBe(0);
        expect(await tidyUpUnfinished(container, later())).toEqual(NOTHING);
        expect(await unfinished()).toBe(0);
        expect((await cart.complete()).type).toBe("order");
        expect(await unfinished()).toBe(0);
      });

      it("stock held for no order is released once, also with two workers; the order keeps its own", async () => {
        const cart = await broken("stock");
        expect((await cart.complete()).type).toBe("order");
        expect(await cart.held()).toBe(2);
        // A checkout may still be under way.
        expect(await tidyUpUnfinished(container)).toEqual(NOTHING);
        const both = await Promise.all([
          tidyUpUnfinished(container, later()),
          tidyUpUnfinished(container, later()),
        ]);
        expect(both.map((r) => r.holds).sort()).toEqual([0, 1]);
        expect(await cart.held()).toBe(1);
        expect(await audited()).toEqual([
          {
            action: "stock.hold_released",
            entity_id: cart.itemId,
            before: {
              reservation_id: expect.any(String),
              location_id: cart.locationId,
              line_item_id: expect.any(String),
              quantity: "1",
            },
            actor_user_id: null,
          },
        ]);
        expect(await tidyUpUnfinished(container, later())).toEqual(NOTHING);
      });

      it("no activity log entry, no release", async () => {
        const cart = await broken("stock");
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        jest.spyOn(audit, "createAuditEntries").mockRejectedValue(new Error("database away"));
        expect(await tidyUpUnfinished(container, later())).toEqual(NOTHING);
        expect(await cart.held()).toBe(1);
      });

      it("stock that staff hold without an order stays held", async () => {
        const cart = await cartWithStock();
        await container
          .resolve(Modules.INVENTORY)
          .createReservationItems([
            { inventory_item_id: cart.itemId, location_id: cart.locationId, quantity: 2 },
          ]);
        expect(await tidyUpUnfinished(container, later())).toEqual(NOTHING);
        expect(await cart.held()).toBe(2);
      });

      it.each([
        ["a cart", ""],
        ["only the payment of a cart", "update order_cart set deleted_at = now()"],
      ])("%s that points to no order can be ordered again", async (_name, alsoGone) => {
        const cart = await broken("link");
        if (alsoGone) await rows(alsoGone);
        expect(await tidyUpUnfinished(container)).toEqual(NOTHING);
        const both = await Promise.all([
          tidyUpUnfinished(container, later()),
          tidyUpUnfinished(container, later()),
        ]);
        expect(both.map((r) => r.carts).sort()).toEqual([0, 1]);
        expect(await audited()).toEqual([
          {
            action: "cart.order_link_removed",
            entity_id: cart.cartId,
            before: { order_id: expect.any(String) },
            actor_user_id: null,
          },
        ]);
        expect((await cart.complete()).order?.id).toEqual(expect.any(String));
        expect(await cart.orders()).toBe(1);
        expect(await tidyUpUnfinished(container, later())).toEqual(NOTHING);
      });

      it.each([["order_cart"], ["order_payment_collection"]])(
        "the database refused to write %s: the next press places one order, with its payment (issue 2119)",
        async (table) => {
          const cart = await cartWithStock();
          await refusing(table, async () => {
            expect((await cart.complete()).type).toBe("refused");
          });
          const { order } = await cart.complete();
          expect(order?.id).toEqual(expect.any(String));
          expect(await cart.orders()).toBe(1);
          expect(await orderPayments(container, order!.id)).toHaveLength(1);
          expect(await cart.held()).toBe(1);
          expect(await asked(cart)).toMatchObject(PLACED);
          expect(await audited()).toEqual([
            {
              action: "cart.order_link_removed",
              entity_id: cart.cartId,
              before: { order_id: expect.any(String) },
              actor_user_id: null,
            },
          ]);
          // Pressed once more: the same order, and nothing is repaired again.
          expect((await cart.complete()).order?.id).toBe(order!.id);
          expect(await audited()).toHaveLength(1);
        },
      );

      it("such a cart is open again: its prices are checked before the next order", async () => {
        const cart = await broken("cart", "link");
        const open = async () =>
          (await rows(`select completed_at from cart where id = ?`, cart.cartId))[0]
            .completed_at === null;
        expect(await open()).toBe(false);
        expect(await tidyUpUnfinished(container, later())).toEqual({ carts: 1, holds: 0 });
        expect(await open()).toBe(true);
        expect((await cart.complete()).type).toBe("order");
        expect(await open()).toBe(false);
        expect(await cart.orders()).toBe(1);
      });

      it("no activity log entry, no repair: the shopper is not told that an order was placed", async () => {
        const cart = await broken("link");
        await refusing("audit_entry", async () => {
          const { data } = await api.post(
            `/store/carts/${cart.cartId}/complete`,
            {},
            { headers: cart.headers, validateStatus: () => true },
          );
          expect(data).toEqual({ type: "order", order_progress: "unfinished" });
        });
        expect(await cart.orders()).toBe(0);
      });

      it("such a cart is left alone while somebody may be paying, or while it is in use", async () => {
        const cart = await broken("link");
        await rows(`update payment_session set provider_id = 'pp_sslcommerz_default'`);
        await cart.complete();
        expect(await audited()).toEqual([]);
        expect(await tidyUpUnfinished(container, later())).toEqual(NOTHING);
        await rows(`update payment_session set created_at = now() - interval '25 hours'`);
        const locking = container.resolve(Modules.LOCKING);
        await locking.acquire(cart.cartId, { ownerId: "checkout", expire: 60 });
        expect(await tidyUpUnfinished(container, later())).toEqual(NOTHING);
        await locking.release(cart.cartId, { ownerId: "checkout" });
        expect(await tidyUpUnfinished(container, later())).toEqual({ carts: 1, holds: 0 });
      });

      it("the shopper's own browser: not placed until the order has its payment record", async () => {
        const cart = await broken("stock", "order", "cart", "link");
        // Undoing it failed: the cart is closed and its order has no payment record.
        expect(await asked(cart)).toEqual({ status: "running" });
        expect(await asked(cart, "01700000001")).toBe(404);
        // Pressed again: Medusa answers with that order.
        const again = async () =>
          (
            await api.post(
              `/store/carts/${cart.cartId}/complete`,
              {},
              { headers: cart.headers, validateStatus: () => true },
            )
          ).data;
        expect(await again()).toMatchObject({ type: "order", order_progress: "running" });
        await rows(`update "order" set created_at = now() - interval '11 minutes'`);
        expect(await asked(cart)).toEqual({ status: "unfinished" });
        expect(await again()).toMatchObject({ type: "order", order_progress: "unfinished" });
        // Cancelled by staff, it is still not a placed order.
        await rows(`update "order" set status = 'canceled'`);
        expect(await asked(cart)).toEqual({ status: "unfinished" });
        await rows(`update "order" set created_at = now() - interval '25 hours'`);
        expect(await asked(cart)).toBe(404);
      });

      it("a closed cart without an order is not placed either; an open cart says nothing", async () => {
        const cart = await broken("cart");
        expect(await cart.orders()).toBe(0);
        expect(await asked(cart)).toEqual({ status: "running" });
        expect(await asked(cart, "01700000001")).toBe(404);
        await rows(`update cart set completed_at = now() - interval '11 minutes'`);
        expect(await asked(cart)).toEqual({ status: "unfinished" });
        await rows(`update cart set completed_at = null`);
        expect(await asked(cart)).toBe(404);
      });

      it("one run repairs a limited number", async () => {
        await rows(
          `insert into order_cart (id, order_id, cart_id, created_at)
           select 'ordercart_' || n, 'order_none_' || n, 'cart_none_' || n, now() - interval '1 day'
             from generate_series(1, ?::int) n`,
          REPAIR_BATCH + 1,
        );
        expect((await tidyUpUnfinished(container)).carts).toBe(REPAIR_BATCH);
        expect((await tidyUpUnfinished(container)).carts).toBe(1);
      });

      it.each([
        ["the order", ["order"], 0],
        ["anything", ["stock", "order", "cart", "link"], 1],
      ] as [string, Fault[], number][])(
        "an order left because %s was not undone: staff see it, nothing is changed",
        async (_name, faults, held) => {
          const cart = await broken(...faults);
          expect(await cart.orders()).toBe(1);
          expect(await cart.held()).toBe(held);
          expect(await tidyUpUnfinished(container, later())).toEqual(NOTHING);
          expect(await cart.held()).toBe(held);
          expect(await unfinished()).toBe(1);

          const [{ id, display_id }] = await rows(`select id, display_id from "order"`);
          const seen = async (role: string) => {
            const { headers } = await staffUser(container, role);
            return api.get(`/admin/orders/${id}/unfinished`, {
              headers,
              validateStatus: () => true,
            });
          };
          // Just placed: it may be a checkout under way.
          expect((await seen("manager")).data).toEqual({ unfinished: false });
          await rows(`update "order" set created_at = now() - interval '1 hour'`);
          expect((await seen("owner")).data).toEqual({ unfinished: true });

          expect(await announceUnfinished(container)).toBe(1);
          expect(brevo.sent).toHaveLength(1);
          const [mail] = brevo.sent;
          expect(mail).toMatchObject({ to: STAFF, subject: "1 order was not finished" });
          expect(mail!.text).toContain(`#${display_id}`);
          expect(mail!.text).toContain(`/orders/${id}`);
          expect(mail!.text).not.toMatch(/Shopper|shopper@|01700000000/);
          // Told once.
          expect(await announceUnfinished(container, later())).toBe(0);
          expect(brevo.sent).toHaveLength(1);

          // Settled by staff.
          await rows(`update "order" set status = 'canceled'`);
          expect(await isUnfinished(container, id)).toBe(false);
        },
      );

      it("only staff who may see orders are told whether one was finished", async () => {
        const { headers } = await staffUser(container, "writer");
        const res = await api.get("/admin/orders/order_none/unfinished", {
          headers,
          validateStatus: () => true,
        });
        expect(res.status).toBe(403);
      });

      it("the server stopped in the middle: the order is shown to staff", async () => {
        const cart = await cartWithStock();
        const payments = container.resolve(Modules.PAYMENT);
        const authorize = payments.authorizePaymentSession.bind(payments);
        let reached!: () => void;
        let go!: () => void;
        const waiting = new Promise<void>((r) => (reached = r));
        const wait = new Promise<void>((r) => (go = r));
        jest.spyOn(payments, "authorizePaymentSession").mockImplementationOnce((async (
          ...a: Parameters<typeof authorize>
        ) => {
          reached();
          await wait;
          return authorize(...a);
        }) as never);
        const first = cart.complete();
        await waiting;
        expect(await tidyUpUnfinished(container, later())).toEqual(NOTHING);
        expect(await cart.held()).toBe(1);
        expect(await unfinished()).toBe(1);
        expect(await asked(cart)).toEqual({ status: "running" });
        go();
        const done = await first;
        expect(done.type).toBe("order");
        expect(done).not.toHaveProperty("order_progress");
        expect(await unfinished()).toBe(0);
        expect(await asked(cart)).toMatchObject(PLACED);
      });

      it.each([
        ["cash on delivery", COD_PROVIDER, undefined],
        ["store pickup", SHOWROOM_PROVIDER, STORE_PICKUP],
      ])(
        "a finished order (%s) is never listed, nor one of 0 taka",
        async (_n, provider, option) => {
          const cart = await cartWithStock(provider, option);
          expect((await cart.complete()).type).toBe("order");
          expect(await unfinished()).toBe(0);
          expect(await asked(cart)).toMatchObject(PLACED);
          await rows(`update payment set deleted_at = now()`);
          expect(await unfinished()).toBe(1);
          await rows(
            `update order_summary set totals = jsonb_set(totals, '{original_order_total}', '0')`,
          );
          expect(await unfinished()).toBe(0);
          expect(await asked(cart)).toMatchObject(PLACED);
        },
      );

      it("the job does all of it, one run at a time", async () => {
        const cart = await broken("stock", "order");
        await rows(`update "order" set created_at = now() - interval '1 hour'`);
        await rows(`update reservation_item set created_at = now() - interval '1 hour'`);
        await Promise.all([runJob(container), runJob(container)]);
        expect(await cart.held()).toBe(1); // its order is there: staff decide
        expect(brevo.sent).toHaveLength(1);
      });
    });
  },
});
