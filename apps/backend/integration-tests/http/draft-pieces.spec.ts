import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow, updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows";
import {
  FEWER_PIECES,
  MORE_PIECES,
  ORDER_NEEDS_COST_VIEW,
  orderBelowMarginMessage,
} from "../../src/lib/price-margin-text";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const ok = { validateStatus: () => true };
const SALES = ["sales_showroom", "order_manager"] as const;
type Role = (typeof SALES)[number] | "manager" | "owner";
const KINDS = ["a saved item of a draft", "a new item of a draft", "an item of an order"] as const;

// Issue 2511: Medusa's form on a draft sends the item's price along with the number of pieces. The
// camera: 1500, from 10 pieces 900; cost 800 and a minimum margin of 20%, so the lowest is 1000.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe.each(loadAllClients().map((c) => [c.id, c] as const))("%s", (_, client) => {
      let container: MedusaContainer;
      let seeded: SeedStoreResult;
      let camera: string;
      let staff: Record<Role, Record<string, string>>;

      const post = (path: string, body: object, role: Role) =>
        api.post(path, body, { headers: staff[role], ...ok });
      const answer = (r: { status: number; data: { message?: string } }) => [
        r.status,
        r.data.message,
      ];
      const SAVED = [200, undefined];
      const noRight = (role: Role) => [403, `Your role (${role}) does not allow this.`];

      beforeEach(async () => {
        container = getContainer();
        await seedRoles(container);
        seeded = await seedStore(container, client);
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Camera",
                status: ProductStatus.PUBLISHED,
                sales_channels: [{ id: seeded.salesChannelId }],
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    sku: "CAM",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [
                      { currency_code: "bdt", amount: 1500 },
                      { currency_code: "bdt", amount: 900, min_quantity: 10 },
                    ],
                  },
                ],
              },
            ],
          },
        });
        camera = result[0]!.variants[0]!.id;
        await container
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .createVariantCosts([{ variant_id: camera, cost_amount: 800, source: "manual" }]);
        await container
          .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
          .createShopSettings({ key: "pricing", value: { min_margin_pct: 20 } });
        staff = {} as typeof staff;
        for (const role of [...SALES, "manager", "owner"] as const) {
          staff[role] = (await staffUser(container, role)).headers;
        }
      });

      /** An open edit with `quantity` cameras at the shop's price, and the address of that item. */
      async function open(kind: (typeof KINDS)[number], quantity = 1) {
        const made = await post(
          "/admin/draft-orders",
          {
            region_id: seeded.regionId,
            sales_channel_id: seeded.salesChannelId,
            email: "buyer@example.test",
          },
          "owner",
        );
        const id = made.data.draft_order.id as string;
        const edit = `/admin/draft-orders/${id}/edit`;
        const expectSaved = async (path: string, body: object) =>
          expect(answer(await post(path, body, "owner"))).toEqual(SAVED);
        await expectSaved(edit, {});
        await expectSaved(`${edit}/items`, { items: [{ variant_id: camera, quantity }] });
        if (kind === "a new item of a draft") {
          const [item] = await preview(id);
          return { id, edit, item: `${edit}/items/${item!.actions[0]!.id}` };
        }
        await expectSaved(`${edit}/confirm`, {});
        const [line] = (
          await container.resolve(Modules.ORDER).retrieveOrder(id, { relations: ["items"] })
        ).items!;
        if (kind === "a saved item of a draft") {
          await expectSaved(edit, {});
          return { id, edit, item: `${edit}/items/item/${line!.id}` };
        }
        await container
          .resolve(Modules.ORDER)
          .updateOrders(id, { is_draft_order: false, status: "pending" } as never);
        await expectSaved("/admin/order-edits", { order_id: id });
        const change = `/admin/order-edits/${id}`;
        return { id, edit: change, item: `${change}/items/item/${line!.id}` };
      }
      type Shown = { quantity: number; unit_price: number; actions: { id: string }[] };
      const preview = async (id: string): Promise<Shown[]> =>
        (await api.get(`/admin/orders/${id}/preview`, { headers: staff.owner })).data.order.items;
      const shown = async (id: string) =>
        (await preview(id)).map((i) => [Number(i.quantity), Number(i.unit_price)]);

      it.each(KINDS)(
        "%s: the number of pieces changes, the price only with its right",
        async (kind) => {
          const { id, edit, item } = await open(kind);
          for (const [n, role] of [...SALES, "manager" as const].entries()) {
            const quantity = 3 + n;
            expect(answer(await post(item, { quantity, unit_price: 1500 }, role))).toEqual(SAVED);
            expect(await shown(id)).toEqual([[quantity, 1500]]);
          }
          for (const role of SALES) {
            for (const other of [
              { unit_price: 1499 },
              { unit_price: 1500.01 },
              { unit_price: 0 },
              { unit_price: -1500 },
              { unit_price: 1500, compare_at_unit_price: 1500 },
              { unit_price: 1500, metadata: { unit_price: 1 } },
            ]) {
              const res = await post(item, { quantity: 9, ...other }, role);
              expect(answer(res)).toEqual(noRight(role));
            }
            // Not a number: Medusa refuses it, or the right is missing.
            for (const unit_price of [null, "1500", "1500.0", " 1500", [1500], { value: 1500 }]) {
              const { status } = await post(item, { quantity: 9, unit_price }, role);
              expect([400, 403]).toContain(status);
            }
            // Written another way, the address has the same rule.
            for (const path of [`${item}/`, item.replace("/items/", "/Items/")]) {
              expect((await post(path, { quantity: 9, unit_price: 1400 }, role)).status).not.toBe(
                200,
              );
            }
            const added = { items: [{ variant_id: camera, quantity: 1, unit_price: 1500 }] };
            expect(answer(await post(`${edit}/items`, added, role))).toEqual(noRight(role));
          }
          expect(await shown(id)).toEqual([[5, 1500]]);
          expect(answer(await post(item, { quantity: 5, unit_price: 1400 }, "manager"))).toEqual(
            SAVED,
          );
          expect(await shown(id)).toEqual([[5, 1400]]);
        },
      );

      it("a saved item is taken out with its price sent along, and the draft is saved", async () => {
        const { id, edit, item } = await open("a saved item of a draft");
        const out = { quantity: 0, unit_price: 1500 };
        expect(answer(await post(item, out, "sales_showroom"))).toEqual(SAVED);
        const added = { items: [{ variant_id: camera, quantity: 2 }] };
        expect(answer(await post(`${edit}/items`, added, "sales_showroom"))).toEqual(SAVED);
        expect(answer(await post(`${edit}/confirm`, {}, "sales_showroom"))).toEqual(SAVED);
        const order = await container
          .resolve(Modules.ORDER)
          .retrieveOrder(id, { relations: ["items"] });
        const kept = order.items!.filter((i) => Number(i.quantity));
        expect(kept.map((i) => [Number(i.quantity), Number(i.unit_price)])).toEqual([[2, 1500]]);
      });

      it("the price of now counts: one changed in the same edit, also at the same moment", async () => {
        const { id, item } = await open("a saved item of a draft");
        const two = { quantity: 2, unit_price: 1400 };
        expect(answer(await post(item, two, "manager"))).toEqual(SAVED);
        const old = await post(item, { quantity: 3, unit_price: 1500 }, "sales_showroom");
        expect(answer(old)).toEqual(noRight("sales_showroom"));
        // Nor the price of the shop at that number.
        const bulk = await post(item, { quantity: 10, unit_price: 900 }, "sales_showroom");
        expect(answer(bulk)).toEqual(noRight("sales_showroom"));
        expect(await shown(id)).toEqual([[2, 1400]]);

        for (let n = 0; n < 3; n++) {
          const [from, to] = [1400 - n, 1399 - n];
          const [sales] = await Promise.all([
            post(item, { quantity: 1, unit_price: from }, "sales_showroom"),
            post(item, { quantity: 2, unit_price: to }, "manager"),
          ]);
          // First (200), after the other one (403), or the lock was busy.
          expect([200, 403, 409]).toContain(sales.status);
          expect(await shown(id)).toEqual([[2, to]]);
        }
      });

      it.each(KINDS)(
        "%s: the check of a low price answers as for the number alone",
        async (kind) => {
          const { id, item } = await open(kind, 10);
          expect(await shown(id)).toEqual([[10, 900]]);
          for (const [role, text] of [
            ["sales_showroom", ORDER_NEEDS_COST_VIEW],
            ["manager", orderBelowMarginMessage("Camera (CAM)")],
          ] as const) {
            for (const body of [{ quantity: 9 }, { quantity: 9, unit_price: 900 }]) {
              expect(answer(await post(item, body, role))).toEqual([
                409,
                `${text} ${FEWER_PIECES}`,
              ]);
            }
          }
          // A lower price typed with it is the cause then.
          const typed = await post(item, { quantity: 9, unit_price: 890 }, "manager");
          expect(answer(typed)).toEqual([409, orderBelowMarginMessage("Camera (CAM)")]);
          expect(await shown(id)).toEqual([[10, 900]]);
          const more = { quantity: 12, unit_price: 900 };
          expect(answer(await post(item, more, "sales_showroom"))).toEqual(SAVED);
          expect(await shown(id)).toEqual([[12, 900]]);
        },
      );

      it("the shop's price went up since: more pieces at the old one are refused either way", async () => {
        const { id, item } = await open("a saved item of a draft");
        await updateProductVariantsWorkflow(container).run({
          input: {
            selector: { id: camera },
            update: { prices: [{ currency_code: "bdt", amount: 1700 }] },
          },
        });
        for (const body of [{ quantity: 2 }, { quantity: 2, unit_price: 1500 }]) {
          expect(answer(await post(item, body, "sales_showroom"))).toEqual([
            409,
            `${ORDER_NEEDS_COST_VIEW} ${MORE_PIECES}`,
          ]);
        }
        expect(await shown(id)).toEqual([[1, 1500]]);
      });
    });
  },
});
