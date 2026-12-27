import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { CreatePromotionDTO } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { placeOrder, recordAdvance } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// One of several parallel saves is refused by the database (issues 2108, 2118): staff get an answer
// within seconds, no transaction stays open, and nothing is half saved. Test data only.

type Pg = { raw(sql: string): Promise<{ rows: Record<string, unknown>[] }> };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("a refused save", () => {
      let owner: Awaited<ReturnType<typeof staffUser>>;
      const unheard: unknown[] = [];
      const listen = (reason: unknown) => void unheard.push(reason);
      const pg = () =>
        getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

      beforeEach(async () => {
        await seedRoles(getContainer());
        owner = await staffUser(getContainer(), "owner");
        unheard.length = 0;
        process.on("unhandledRejection", listen);
      });
      afterEach(() => void process.off("unhandledRejection", listen));

      const post = async (path: string, body: object = {}) => {
        const res = await api
          .post(path, body, {
            headers: owner.headers,
            validateStatus: () => true,
            timeout: 20_000,
          })
          .catch((e: Error) => ({ status: 0, data: { message: e.message } as never }));
        return { status: res.status, message: res.data.message as string, data: res.data };
      };
      const good = async (path: string, body: object = {}) => {
        const res = await post(path, body);
        expect([path, res.status, res.message]).toEqual([path, 200, undefined]);
        return res.data;
      };
      /** The database refuses a new row in `table` until the returned function is called. */
      const refuse = async (table: string) => {
        await pg().raw(`
          create or replace function refuse_row() returns trigger language plpgsql as
            $$ begin raise exception 'refused by the test'; end $$;
          create trigger refuse_row before insert on "${table}"
            for each row execute function refuse_row();`);
        return () => pg().raw(`drop trigger refuse_row on "${table}"`);
      };
      const openTransactions = async () =>
        (
          await pg().raw(
            `select query from pg_stat_activity where datname = current_database()
             and pid <> pg_backend_pid() and state like 'idle in transaction%'
             and now() - state_change > interval '1 second'`,
          )
        ).rows;
      const nothingLeft = async () => {
        await new Promise((r) => setTimeout(r, 1500));
        expect(await openTransactions()).toEqual([]);
        expect(unheard).toEqual([]);
      };

      const query = () => getContainer().resolve(ContainerRegistrationKeys.QUERY);
      const readOrder = async (id: string) =>
        (
          await query().graph({
            entity: "order",
            fields: [
              "version",
              "region_id",
              "sales_channel_id",
              "items.variant_id",
              "items.quantity",
              "shipping_methods.shipping_option_id",
              "shipping_methods.adjustments.code",
            ],
            filters: { id },
          })
        ).data[0]!;
      const cashOrder = async () =>
        (await placeOrder(api, getContainer(), { option: DELIVERY_DHAKA, provider: COD_PROVIDER }))
          .order.id as string;
      const promotion = (code: string, value: number, over: object = {}) =>
        getContainer()
          .resolve(Modules.PROMOTION)
          .createPromotions({
            code,
            type: "standard",
            status: "active",
            application_method: {
              type: "percentage",
              target_type: "shipping_methods",
              allocation: "each",
              max_quantity: 1,
              value,
              currency_code: "bdt",
            },
            ...over,
          } as CreatePromotionDTO);
      /** A staff order with an item and a delivery, still being edited. */
      const draft = async () => {
        const placed = await readOrder(await cashOrder());
        const { draft_order } = await good("/admin/draft-orders", {
          region_id: placed.region_id,
          sales_channel_id: placed.sales_channel_id,
          email: "s@example.test",
        });
        const id = draft_order.id as string;
        const edit = `/admin/draft-orders/${id}/edit`;
        const items = [{ variant_id: placed.items![0]!.variant_id, quantity: 1 }];
        await good(edit);
        await good(`${edit}/items`, { items });
        await good(`${edit}/shipping-methods`, {
          shipping_option_id: placed.shipping_methods![0]!.shipping_option_id,
        });
        return { id, edit, addItem: () => good(`${edit}/items`, { items }) };
      };

      it.each(["order_shipping_method_adjustment", "order_summary"])(
        "Confirm on a staff order: %s",
        async (table) => {
          const { id, edit } = await draft();
          await promotion("CODE20", 20);
          await good(`${edit}/promotions`, { promo_codes: ["CODE20"] });
          const before = await readOrder(id);
          const allow = await refuse(table);
          expect((await post(`${edit}/confirm`)).status).toBe(500);
          await allow();
          expect(await readOrder(id)).toEqual(before);
          await good(`${edit}/confirm`);
          expect(await readOrder(id)).toMatchObject({
            version: 2,
            items: [{ quantity: 1 }],
            shipping_methods: [{ adjustments: [{ code: "CODE20" }] }],
          });
          await nothingLeft();
        },
      );

      it("two discounts on the delivery of a staff order: Confirm says what to do", async () => {
        const { id, edit, addItem } = await draft();
        const codes = (promo_codes: string[]) => good(`${edit}/promotions`, { promo_codes });
        const drop = async (promo_codes: string[]) => {
          const res = await api.delete(`${edit}/promotions`, {
            headers: owner.headers,
            data: { promo_codes },
          });
          expect(res.status).toBe(200);
        };
        const confirm = async () => {
          const { status, message } = await post(`${edit}/confirm`);
          return [status, message];
        };
        await promotion("CODE20", 20);
        await codes(["CODE20"]);
        await promotion("AUTO50", 50, { is_automatic: true });
        await addItem();
        expect(await confirm()).toEqual([
          400,
          "AUTO50 already reduces the delivery charge of this order, and an order can have only one delivery discount. Remove the code CODE20.",
        ]);

        // Two automatic ones, counted because the order has a code for the goods.
        await drop(["CODE20"]);
        const other = await promotion("AUTO30", 30, { is_automatic: true });
        await promotion("GOODS10", 10, {
          application_method: {
            type: "percentage",
            target_type: "order",
            allocation: "across",
            value: 10,
            currency_code: "bdt",
          },
        });
        await codes(["GOODS10"]);
        expect(await confirm()).toEqual([
          400,
          "AUTO50 and AUTO30 both reduce the delivery charge, but an order can have only one delivery discount. Remove the promotion code from this order. To keep the code, first ask the Owner to set one of them to Inactive, then add it again.",
        ]);
        await getContainer()
          .resolve(Modules.PROMOTION)
          .updatePromotions({ id: other.id, status: "inactive" });
        await drop(["GOODS10"]);
        await codes(["GOODS10"]);
        expect(await confirm()).toEqual([200, undefined]);
        expect(await readOrder(id)).toMatchObject({
          shipping_methods: [{ adjustments: [{ code: "AUTO50" }] }],
        });

        // Without the code too, since Medusa 2.25.4: the Owner switches one off.
        await getContainer()
          .resolve(Modules.PROMOTION)
          .updatePromotions({ id: other.id, status: "active" });
        await good(edit);
        await addItem();
        expect((await confirm())[0]).toBe(400);
        await drop(["GOODS10"]);
        expect(await confirm()).toEqual([
          400,
          "AUTO50 and AUTO30 both reduce the delivery charge, but an order can have only one delivery discount. Ask the Owner to set one of them to Inactive, then cancel this edit and start it again.",
        ]);
        await getContainer()
          .resolve(Modules.PROMOTION)
          .updatePromotions({ id: other.id, status: "inactive" });
        // The open edit keeps both: it is started again.
        expect((await api.delete(edit, { headers: owner.headers })).status).toBe(200);
        await good(edit);
        await addItem();
        expect(await confirm()).toEqual([200, undefined]);
        expect((await readOrder(id)).version).toBe(3);
        await nothingLeft();
      });

      it.each(["order_credit_line", "order_change", "order_change_action"])(
        "a cash refund: %s",
        async (table) => {
          const id = await cashOrder();
          const read = async () => {
            const o = (
              await query().graph({
                entity: "order",
                fields: [
                  "version",
                  "summary.*",
                  "credit_lines.amount",
                  "transactions.amount",
                  "payment_collections.payments.id",
                  "payment_collections.payments.refunds.amount",
                ],
                filters: { id },
              })
            ).data[0]!;
            return {
              payment: o.payment_collections![0]!.payments![0]!.id,
              version: o.version,
              owed: o.summary!.pending_difference,
              credit: o.credit_lines!.length,
              transactions: o.transactions!.length,
              refunds: o.payment_collections![0]!.payments![0]!.refunds!.length,
            };
          };
          const { payment } = await read();
          expect((await recordAdvance(api, id, owner)).status).toBe(200);
          const before = await read();
          const allow = await refuse(table);
          const refused = await post(`/admin/payments/${payment}/refund`, { amount: 500 });
          await allow();
          expect(refused.status).toBe(500);
          // The refund itself stays saved: money may have moved. Finishing it is issue 2118.
          expect(await read()).toEqual({ ...before, refunds: 1 });
          await nothingLeft();
        },
      );
    });
  },
});
