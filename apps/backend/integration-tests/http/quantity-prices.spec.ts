import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  batchPriceListPricesWorkflow,
  createPriceListsWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { seedStore } from "../../src/lib/seed-store";
import { RESTRICTED_PRICES } from "../../src/lib/price-margin-text";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { PRICES_BUSY_MESSAGE } from "../../src/lib/variant-price-lock";
import { loadAllClients } from "../helpers/clients";
import { newCustomer } from "../helpers/customer";
import { holdPriceLock } from "../helpers/price-lock";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// A client that sells with bulk prices (features.quantityPrices), and one that does not.
type WithFlag = { features?: { quantityPrices?: boolean } };
const flag = (c: unknown) => (c as WithFlag).features?.quantityPrices === true;
const clients = loadAllClients();
const client = clients.find(flag)!;
const without = clients.find((c) => !flag(c))!;
process.env.CLIENT = client.id;
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("bulk (quantity) prices (issue 905)", () => {
      let seed: { regionId: string; salesChannelId: string; storeHeaders: Record<string, string> };
      let productId: string;
      let variantId: string;

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        const seeded = await seedStore(container, client);
        seed = { ...seeded, storeHeaders: { "x-publishable-api-key": seeded.publishableKey } };
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Dome camera 2MP",
                status: ProductStatus.PUBLISHED,
                sales_channels: [{ id: seed.salesChannelId }],
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 2850 }],
                  },
                ],
              },
            ],
          },
        });
        productId = result[0]!.id;
        variantId = result[0]!.variants[0]!.id;
      });

      const admin = () => `/admin/variants/${variantId}/quantity-prices`;
      const post = (body: object, h: object) => api.post(admin(), body, { headers: h, ...ok });
      const store = () =>
        api.get(`/store/products/${productId}/quantity-prices`, {
          headers: seed.storeHeaders,
          ...ok,
        });
      const TIERS = [
        { min_quantity: 5, amount: 2800 },
        { min_quantity: 10, amount: 2750 },
      ];

      async function cartWith(quantity: number, region = seed.regionId, customer: object = {}) {
        const cart = await api.post(
          "/store/carts",
          { region_id: region, sales_channel_id: seed.salesChannelId },
          { headers: { ...seed.storeHeaders, ...customer } },
        );
        const res = await api.post(
          `/store/carts/${cart.data.cart.id}/line-items`,
          { variant_id: variantId, quantity },
          { headers: { ...seed.storeHeaders, ...customer }, ...ok },
        );
        expect(res.status).toBe(200);
        return res.data.cart;
      }

      describe("a row saved again at the same quantities stays (issue 2436)", () => {
        const row = (min_quantity: number, amount: number) => ({ min_quantity, amount });
        /** Every price in the bulk list, with its upper limit. */
        const stored = async () => {
          const prices = await getContainer()
            .resolve(Modules.PRICING)
            .listPrices(
              {},
              { select: ["amount", "min_quantity", "max_quantity", "price_list_id"] },
            );
          return prices
            .filter((p) => (p as { price_list_id?: string | null }).price_list_id)
            .map((p) =>
              [p.min_quantity, p.max_quantity, p.amount].map((n) =>
                n === null ? null : Number(n),
              ),
            )
            .sort((a, b) => Number(a[0]) - Number(b[0]));
        };
        const START = [
          [5, 9, 2800],
          [10, null, 2750],
        ];

        it.each([
          ["the same rows, saved twice more", [TIERS, TIERS], START],
          [
            "only the amounts",
            [[row(5, 2790), row(10, 2700)]],
            [
              [5, 9, 2790],
              [10, null, 2700],
            ],
          ],
          [
            "one row of two",
            [[row(5, 2800), row(10, 2700)]],
            [
              [5, 9, 2800],
              [10, null, 2700],
            ],
          ],
          ["the last row removed", [[row(5, 2800)]], [[5, null, 2800]]],
          ["the first row removed", [[row(10, 2750)]], [[10, null, 2750]]],
          [
            "a row added between two",
            [[row(5, 2800), row(8, 2770), row(10, 2750)]],
            [
              [5, 7, 2800],
              [8, 9, 2770],
              [10, null, 2750],
            ],
          ],
        ])("%s", async (_, saves, expected) => {
          const { headers } = await staffUser(getContainer(), "manager");
          expect((await post({ tiers: TIERS }, headers)).status).toBe(200);
          for (const tiers of saves) {
            const res = await post({ tiers }, headers);
            expect(res.status).toBe(200);
            expect(res.data.quantity_prices.tiers).toEqual(tiers);
          }
          expect(await stored()).toEqual(expected);
          const last = saves.at(-1)!.at(-1)!;
          const cart = await cartWith(last.min_quantity);
          expect(cart.items[0].unit_price).toBe(last.amount);
        });

        // One row changed, one removed, one added: every kind of write has to be undone.
        const MIXED = { tiers: [row(5, 2600), row(20, 2500)] };

        it.each([
          ["every kind of change", MIXED],
          ["only an amount", { tiers: [row(5, 2800), row(10, 2700)] }],
        ])("a failed activity log entry puts the old rows back: %s", async (_, body) => {
          const { headers } = await staffUser(getContainer(), "manager");
          await post({ tiers: TIERS }, headers);
          const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
          const spy = jest
            .spyOn(audit, "createAuditEntries")
            .mockRejectedValueOnce(new Error("db down"));
          try {
            expect((await post(body, headers)).status).toBeGreaterThanOrEqual(500);
          } finally {
            spy.mockRestore();
          }
          expect(await stored()).toEqual(START);
        });

        it("the old rows come back also when the normal price went below them meanwhile", async () => {
          const { headers } = await staffUser(getContainer(), "manager");
          await post({ tiers: TIERS }, headers);
          const pricing = getContainer().resolve(Modules.PRICING);
          const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
          const spy = jest.spyOn(audit, "createAuditEntries").mockImplementationOnce(async () => {
            const own = (
              await pricing.listPrices({}, { select: ["id", "price_list_id"], take: null })
            ).filter((p) => !(p as { price_list_id?: string | null }).price_list_id);
            await (
              pricing as unknown as { updatePrices(p: object[]): Promise<unknown> }
            ).updatePrices(own.map((p) => ({ id: p.id, amount: 100 })));
            throw new Error("db down");
          });
          try {
            expect((await post(MIXED, headers)).status).toBeGreaterThanOrEqual(500);
          } finally {
            spy.mockRestore();
          }
          expect(await stored()).toEqual(START);
        });

        it.each(["addPriceListPrices", "updatePriceListPrices", "softDeletePrices"] as const)(
          "a failed price write (%s) keeps the old rows",
          async (method) => {
            const { headers } = await staffUser(getContainer(), "manager");
            await post({ tiers: TIERS }, headers);
            const pricing = getContainer().resolve(Modules.PRICING);
            const spy = jest.spyOn(pricing, method).mockRejectedValueOnce(new Error("db down"));
            try {
              expect((await post(MIXED, headers)).status).toBeGreaterThanOrEqual(500);
              expect(spy).toHaveBeenCalled();
            } finally {
              spy.mockRestore();
            }
            expect(await stored()).toEqual(START);
          },
        );
      });

      describe("one bulk price list (issue 2440)", () => {
        type Row = {
          id: string;
          amount: number;
          min_quantity: number | null;
          max_quantity: number | null;
          price_list_id: string | null;
          price_rules: { attribute: string; operator: string; value: string }[];
        };
        const pricing = () => getContainer().resolve(Modules.PRICING);
        /** Every price in the lists, with its list and rules, in a fixed order. */
        const rows = async () =>
          (
            (await pricing().listPrices(
              {},
              { relations: ["price_rules"], take: null },
            )) as unknown as Row[]
          )
            .filter((p) => p.price_list_id)
            .map((p) => ({
              id: p.id,
              list: p.price_list_id,
              from: Number(p.min_quantity),
              to: p.max_quantity === null ? null : Number(p.max_quantity),
              amount: Number(p.amount),
              rules: p.price_rules.map((r) => `${r.attribute} ${r.operator} ${r.value}`),
            }))
            .sort((a, b) => a.id.localeCompare(b.id));
        const lists = async () =>
          (await pricing().listPriceLists({}, { take: null })).map((l) => l.id).sort();
        const logged = (action: string) =>
          getContainer()
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action });

        const tier = (variant_id: string, min: number, max: number | null, amount: number) => ({
          variant_id,
          currency_code: "bdt",
          min_quantity: min,
          max_quantity: max,
          amount,
        });
        /** A bulk list as an earlier save (or a race of two) left it. Ids rise in the order made. */
        async function bulkList(prices: object[], over: object = {}) {
          const { result } = await createPriceListsWorkflow(getContainer()).run({
            input: {
              price_lists_data: [
                {
                  title: "Bulk pricing",
                  description: "",
                  type: "sale",
                  status: "active",
                  metadata: { bulk_pricing: true },
                  prices,
                  ...over,
                } as never,
              ],
            },
          });
          return result[0]!.id;
        }

        async function otherVariant() {
          const { result } = await createProductsWorkflow(getContainer()).run({
            input: {
              products: [
                {
                  title: "Dome camera 5MP",
                  status: ProductStatus.PUBLISHED,
                  sales_channels: [{ id: seed.salesChannelId }],
                  options: [{ title: "Default", values: ["Default"] }],
                  variants: [
                    {
                      title: "Default",
                      options: { Default: "Default" },
                      manage_inventory: false,
                      prices: [{ currency_code: "bdt", amount: 2850 }],
                    },
                  ],
                },
              ],
            },
          });
          return { id: result[0]!.variants[0]!.id, product_id: result[0]!.id };
        }
        const levels = async (product: string) =>
          (
            await api.get(`/store/products/${product}/quantity-prices`, {
              headers: seed.storeHeaders,
            })
          ).data.quantity_prices[0]?.tiers;

        it("two first saves at once leave one list, with both prices in it", async () => {
          const other = await otherVariant();
          const { headers } = await staffUser(getContainer(), "manager");
          const service = pricing();
          const create = service.createPriceLists.bind(service);
          // Both saves have read "no list yet" before the first one is there.
          const spy = jest.spyOn(service, "createPriceLists").mockImplementation((async (
            ...args: Parameters<typeof create>
          ) => {
            await new Promise((r) => setTimeout(r, 300));
            return create(...args);
          }) as never);
          try {
            const saves = await Promise.all([
              post({ tiers: TIERS }, headers),
              api.post(
                `/admin/variants/${other.id}/quantity-prices`,
                { tiers: TIERS },
                { headers, ...ok },
              ),
            ]);
            expect(saves.map((r) => r.status)).toEqual([200, 200]);
          } finally {
            spy.mockRestore();
          }
          expect(await lists()).toHaveLength(1);
          expect(await rows()).toHaveLength(4);
        });

        it("the list that sells to everyone is used, not an older one that is off or for some", async () => {
          const off = await bulkList([tier(variantId, 3, null, 2400)], { status: "draft" });
          const dated = await bulkList([tier(variantId, 7, null, 2700)], {
            ends_at: new Date(Date.now() + 86_400_000).toISOString(),
          });
          const on = await bulkList([tier(variantId, 5, null, 2800)]);
          const before = (await rows()).filter((r) => r.list !== on);
          const { headers } = await staffUser(getContainer(), "manager");
          const res = await post({ tiers: TIERS }, headers);
          expect(res.status).toBe(200);
          expect(res.data.quantity_prices.tiers).toEqual(TIERS);
          // The other lists sell differently: they stay as they are.
          expect((await rows()).filter((r) => r.list !== on)).toEqual(before);
          expect(await lists()).toEqual([off, dated, on].sort());
          expect(await logged("price_list.bulk.merged")).toEqual([]);
          expect((await rows()).filter((r) => r.list === on).map((r) => r.from)).toEqual(
            expect.arrayContaining([5, 10]),
          );
        });

        it("an extra list that sells the same is merged: no price lost or changed; in the log", async () => {
          const other = await otherVariant();
          const keep = await bulkList([tier(other.id, 5, null, 2800)]);
          // The same product in both: customers pay the lower one at each quantity, before and after.
          const extra = await bulkList([
            tier(other.id, 5, 9, 2790),
            tier(other.id, 10, null, 2810),
            { ...tier(other.id, 20, null, 2500), rules: { region_id: "reg_other" } },
            tier(variantId, 6, null, 2600),
          ]);
          const before = { levels: await levels(other.product_id), rows: await rows() };
          expect(before.levels).toHaveLength(3);
          const manager = await staffUser(getContainer(), "manager");
          const save = () => post({ tiers: TIERS }, manager.headers);

          // No entry in the activity log: nothing is merged.
          const knex = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          await knex.raw(
            "alter table audit_entry add constraint no_merge check (action <> 'price_list.bulk.merged')",
          );
          expect((await save()).status).toBeGreaterThanOrEqual(500);
          expect(await rows()).toEqual(before.rows);
          expect(await lists()).toEqual([keep, extra].sort());
          await knex.raw("alter table audit_entry drop constraint no_merge");

          expect((await save()).status).toBe(200);
          expect(await lists()).toEqual([keep]);
          const of = (all: typeof before.rows, skip: string[]) =>
            all.filter((r) => !skip.includes(r.id)).map((r) => ({ ...r, list: keep }));
          const mine = before.rows.filter((r) => r.from === 6).map((r) => r.id);
          const now = await rows();
          const saved = now.filter((r) => !before.rows.some((b) => b.id === r.id));
          expect(
            of(
              now,
              saved.map((r) => r.id),
            ),
          ).toEqual(of(before.rows, mine));
          expect(saved.map((r) => r.from).sort()).toEqual([10, 5]);
          expect(await levels(other.product_id)).toEqual(before.levels);
          expect(await logged("price_list.bulk.merged")).toEqual([
            expect.objectContaining({
              actor_user_id: manager.user.id,
              entity_id: keep,
              before: { price_lists: [{ id: extra, title: "Bulk pricing", prices: 4 }] },
            }),
          ]);
        });

        it.each([
          ["older", true],
          ["newer", false],
        ])("an extra list whose start has passed is merged too (%s)", async (_, startedFirst) => {
          const other = await otherVariant();
          const day = 86_400_000;
          const from = (ms: number) => ({ starts_at: new Date(Date.now() + ms).toISOString() });
          const started = () =>
            bulkList([tier(variantId, 5, null, 2500), tier(other.id, 5, null, 2500)], from(-day));
          const plain = () => bulkList([tier(variantId, 5, null, 2800)]);
          const first = await (startedFirst ? started() : plain());
          await (startedFirst ? plain() : started());
          const later = await bulkList([tier(variantId, 5, null, 2400)], from(day));
          const otherLevels = await levels(other.product_id);
          expect((await cartWith(5)).items[0].unit_price).toBe(2500);

          const { headers } = await staffUser(getContainer(), "manager");
          const shown = await api.get(admin(), { headers });
          expect(shown.data.quantity_prices.tiers[0]).toEqual({ min_quantity: 5, amount: 2500 });
          expect((await post({ tiers: TIERS }, headers)).status).toBe(200);
          // The card and the cart agree, and the other product costs what it did.
          expect((await cartWith(5)).items[0].unit_price).toBe(2800);
          expect(await levels(other.product_id)).toEqual(otherLevels);
          // One that starts later sells differently: left alone.
          expect(await lists()).toEqual([first, later].sort());
        });

        it.each(["customer group", "other region", "shop's region"])(
          "a bulk price for one %s only: no save changes it",
          async (who) => {
            const container = getContainer();
            const customer = await newCustomer(api, seed.storeHeaders, "dealer@example.test");
            const customers = container.resolve(Modules.CUSTOMER);
            const [group] = await customers.createCustomerGroups([{ name: "Dealers" }]);
            const [row] = await customers.listCustomers({ email: "dealer@example.test" });
            await customers.addCustomerToGroup({
              customer_id: row!.id,
              customer_group_id: group!.id,
            });
            const abroad = await container
              .resolve(Modules.REGION)
              .createRegions({ name: "Abroad", currency_code: "bdt", countries: ["us"] });
            await container
              .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
              .createVariantCosts([{ variant_id: variantId, cost_amount: 800, source: "manual" }]);
            await container
              .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
              .createShopSettings({ key: "pricing", value: { min_margin_pct: 20 } });
            const rules = {
              "customer group": { "customer.groups.id": group!.id },
              "other region": { region_id: abroad.id },
              "shop's region": { region_id: seed.regionId },
            }[who]!;
            await bulkList([{ ...tier(variantId, 5, null, 500), rules }]);
            const everyone = async () =>
              (
                await Promise.all([
                  cartWith(5),
                  cartWith(5, abroad.id),
                  cartWith(5, seed.regionId, customer.headers),
                ])
              ).map((c) => c.items[0].unit_price);
            const paid = await everyone();
            expect(paid).toEqual(
              {
                "customer group": [2850, 2850, 500],
                "other region": [2850, 500, 2850],
                "shop's region": [500, 2850, 500],
              }[who],
            );
            const before = await rows();

            for (const role of ["manager", "owner"]) {
              const { headers } = await staffUser(container, role);
              const shown = await api.get(admin(), { headers });
              expect(shown.data.quantity_prices).toMatchObject({
                restricted: true,
                tiers: [{ min_quantity: 5, amount: 500 }],
              });
              for (const tiers of [
                shown.data.quantity_prices.tiers, // unchanged
                [{ min_quantity: 5, amount: 2500 }],
                [{ min_quantity: 10, amount: 2500 }],
                [], // the card cleared
              ]) {
                const reason = role === "owner" ? { below_margin_reason: "agreed price" } : {};
                const res = await post({ tiers, ...reason }, headers);
                expect([res.status, res.data]).toEqual([
                  409,
                  { type: "not_allowed", code: "restricted_prices", message: RESTRICTED_PRICES },
                ]);
              }
            }
            expect(await rows()).toEqual(before);
            expect(await everyone()).toEqual(paid);
            expect(await logged("price.bulk.update")).toEqual([]);
          },
        );

        describe("the card tells about the price lists (issue 2442)", () => {
          const plain = { state: "on", starts_at: null, ends_at: null, groups: [], limited: false };
          const DAY = 86_400_000;
          const on = (days: number) => new Date(Date.now() + days * DAY).toISOString();
          const shown = async (role = "manager") => {
            const { headers } = await staffUser(getContainer(), role);
            const { list, other_lists } = (await api.get(admin(), { headers })).data
              .quantity_prices;
            return { list, other_lists };
          };

          it("no list yet, and its own list switched off or ended", async () => {
            expect(await shown()).toEqual({ list: null, other_lists: [] });
            const prices = [tier(variantId, 5, null, 2800)];
            const ended = { ends_at: on(-1), starts_at: on(-3) };
            await bulkList(prices, { ...ended, title: "Old bulk" });
            expect(await shown()).toEqual({
              list: { ...plain, title: "Old bulk", state: "ended", ends_at: ended.ends_at },
              other_lists: [],
            });
            expect((await cartWith(5)).items[0].unit_price).toBe(2850);
          });

          it("switched off and ended: both are said", async () => {
            const ends_at = on(-1);
            await bulkList([], { status: "draft", starts_at: on(-3), ends_at });
            const { list } = await shown();
            expect(list).toMatchObject({ state: "off_ended", ends_at });
          });

          it("switched off: said also when it has no price for this variant", async () => {
            await bulkList([], { status: "draft", title: "Bulk pricing" });
            expect(await shown()).toEqual({
              list: { ...plain, title: "Bulk pricing", state: "off" },
              other_lists: [],
            });
          });

          it.each(["before", "after"])(
            "switched off while a customer group's list, made %s it, is on: still its own",
            async (made) => {
              const [group] = await getContainer()
                .resolve(Modules.CUSTOMER)
                .createCustomerGroups([{ name: "Dealers" }]);
              const dealers = () =>
                bulkList([tier(variantId, 5, null, 2000)], {
                  title: "Dealer bulk",
                  rules: { "customer.groups.id": [group!.id] },
                });
              let forGroup = made === "before" ? await dealers() : "";
              const own = await bulkList([tier(variantId, 5, null, 2800)], {
                status: "draft",
                title: "Bulk pricing",
              });
              if (made === "after") forGroup = await dealers();
              expect(await shown()).toEqual({
                list: { ...plain, title: "Bulk pricing", state: "off" },
                other_lists: [{ ...plain, title: "Dealer bulk", groups: ["Dealers"] }],
              });

              // The card shows and saves its own prices, not the group's.
              const { headers } = await staffUser(getContainer(), "manager");
              const before = (await rows()).filter((r) => r.list === forGroup);
              const { tiers } = (await api.get(admin(), { headers })).data.quantity_prices;
              expect(tiers).toEqual([{ min_quantity: 5, amount: 2800 }]);
              expect((await post({ tiers: TIERS }, headers)).status).toBe(200);
              const after = await rows();
              expect(after.filter((r) => r.list === forGroup)).toEqual(before);
              expect(after.filter((r) => r.list === own)).toHaveLength(TIERS.length);
            },
          );

          it("other lists that sell this variant: until when, from when, for whom", async () => {
            const container = getContainer();
            const [group] = await container
              .resolve(Modules.CUSTOMER)
              .createCustomerGroups([{ name: "Dealers" }]);
            const other = await otherVariant();
            const prices = [tier(variantId, 5, null, 2700)];
            const ends_at = on(3);
            const starts_at = on(2);
            await bulkList([tier(variantId, 5, null, 2800)], { title: "Bulk pricing" });
            await bulkList(prices, { title: "Winter", ends_at });
            await bulkList(prices, { title: "Spring", starts_at });
            await bulkList(prices, {
              title: "Dealer bulk",
              rules: { "customer.groups.id": [group!.id] },
            });
            await bulkList([{ ...prices[0]!, rules: { region_id: seed.regionId } }] as never, {
              title: "One region",
              ends_at,
            });
            // These do not sell this variant: another product's, switched off, ended.
            await bulkList([tier(other.id, 5, null, 2700)], { title: "Other product", ends_at });
            await bulkList(prices, { title: "Off", status: "draft" });
            await bulkList(prices, { title: "Ended", ends_at: on(-1), starts_at: on(-2) });

            const byTitle = (l: { title: string }[]) =>
              [...l].sort((a, b) => a.title.localeCompare(b.title));
            const seen = await shown();
            expect(seen.list).toEqual({ ...plain, title: "Bulk pricing" });
            expect(byTitle(seen.other_lists)).toEqual([
              { ...plain, title: "Dealer bulk", groups: ["Dealers"] },
              { ...plain, title: "One region", ends_at, limited: true },
              { ...plain, title: "Spring", starts_at },
              { ...plain, title: "Winter", ends_at },
            ]);
            // A role that may not read customer groups: for some customers only, no name.
            const keys = ["catalogue.view", "prices.view"];
            const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
            const role = await rbac.createRoles({
              key: "custom_prices",
              name: { en: "Prices", bn: "Prices" },
              description: { en: "", bn: "" },
              base_role_key: "support_readonly",
            });
            for (const permission_key of keys) {
              await rbac.createRolePermissions({ role_id: role.id, permission_key });
            }
            const less = await shown("custom_prices");
            expect(JSON.stringify(less)).not.toContain("Dealers");
            expect(byTitle(less.other_lists)[0]).toEqual({
              ...plain,
              title: "Dealer bulk",
              limited: true,
            });
          });
        });

        it("a save waits for another save of the list, and reads the rows again then", async () => {
          const list = await bulkList([tier(variantId, 5, null, 2800)]);
          const { headers } = await staffUser(getContainer(), "manager");
          let lock = await holdPriceLock(getContainer(), list);
          const saving = post({ tiers: TIERS }, headers);
          await new Promise((r) => setTimeout(r, 500));
          expect(await rows()).toHaveLength(1);
          await batchPriceListPricesWorkflow(getContainer()).run({
            input: {
              data: {
                id: list,
                create: [tier(variantId, 20, null, 2000)],
                update: [],
                delete: [],
              },
            },
          });
          await lock.release();
          expect((await saving).status).toBe(200);
          expect((await rows()).map((r) => r.from).sort()).toEqual([10, 5]);
          const [entry] = await logged("price.bulk.update");
          expect(entry!.before).toEqual({
            tiers: [
              { min_quantity: 5, amount: 2800 },
              { min_quantity: 20, amount: 2000 },
            ],
          });

          const before = await rows();
          lock = await holdPriceLock(getContainer(), list);
          const busy = await post({ tiers: [] }, headers);
          expect([busy.status, busy.data.message]).toEqual([409, PRICES_BUSY_MESSAGE]);
          await lock.release();
          expect(await rows()).toEqual(before);
        });

        it("a save waits for another save of the variant's prices too", async () => {
          const { headers } = await staffUser(getContainer(), "manager");
          const lock = await holdPriceLock(getContainer(), variantId);
          const busy = await post({ tiers: TIERS }, headers);
          expect([busy.status, busy.data.message]).toEqual([409, PRICES_BUSY_MESSAGE]);
          await lock.release();
          expect(await rows()).toEqual([]);
        });

        it("a failed save puts old rows back exactly: the same quantity twice, limits", async () => {
          await bulkList([
            tier(variantId, 5, 9, 2800),
            tier(variantId, 5, 9, 2790),
            tier(variantId, 5, null, 2780),
            tier(variantId, 10, 12, 2750),
            tier(variantId, 20, null, 2700),
          ]);
          const before = await rows();
          const { headers } = await staffUser(getContainer(), "manager");
          const body = {
            tiers: [
              { min_quantity: 5, amount: 2600 },
              { min_quantity: 20, amount: 2500 },
              { min_quantity: 30, amount: 2400 },
            ],
          };
          const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
          for (const [target, method] of [
            [audit, "createAuditEntries"],
            [pricing(), "addPriceListPrices"],
            [pricing(), "updatePriceListPrices"],
          ] as const) {
            const spy = jest
              .spyOn(target as never, method as never)
              .mockRejectedValueOnce(new Error("db down") as never);
            try {
              expect((await post(body, headers)).status).toBeGreaterThanOrEqual(500);
              expect(spy).toHaveBeenCalled();
            } finally {
              spy.mockRestore();
            }
            expect([method, await rows()]).toEqual([method, before]);
          }
          // And a save that works leaves only its own rows, each once.
          expect((await post(body, headers)).status).toBe(200);
          const now = (await rows()).sort((a, b) => a.from - b.from);
          expect(now.map((r) => [r.from, r.to, r.amount, r.rules])).toEqual([
            [5, 19, 2600, []],
            [20, 29, 2500, []],
            [30, null, 2400, []],
          ]);
        });
      });

      it("the shop's region is the one the storefront sells in (issue 2440)", async () => {
        const container = getContainer();
        const { headers } = await staffUser(container, "manager");
        await post({ tiers: TIERS }, headers);
        const expected = (await store()).data.quantity_prices;
        expect(expected).toHaveLength(1);
        const abroad = await container
          .resolve(Modules.REGION)
          .createRegions({ name: "Abroad", currency_code: "usd", countries: ["us"] });
        const stores = container.resolve(Modules.STORE);
        const [shop] = await stores.listStores({});
        await stores.updateStores(shop!.id, { default_region_id: abroad.id });
        expect((await store()).data.quantity_prices).toEqual(expected);
      });

      it("staff set tiers; the store lists them; the cart charges them; audited", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const res = await post({ tiers: [...TIERS].reverse() }, manager.headers);
        expect(res.status).toBe(200);
        expect(res.data.quantity_prices).toEqual({
          enabled: true,
          amount: 2850,
          tiers: TIERS,
          restricted: false,
          list: {
            title: "Bulk pricing",
            state: "on",
            starts_at: null,
            ends_at: null,
            groups: [],
            limited: false,
          },
          other_lists: [],
        });

        // The variant's own price is untouched, and the pricing card still reads it.
        const pricing = await api.get(`/admin/variants/${variantId}/pricing`, {
          headers: manager.headers,
        });
        expect(pricing.data.pricing.amount).toBe(2850);

        const listed = await store();
        expect(listed.status).toBe(200);
        expect(listed.data.quantity_prices).toEqual([
          {
            variant_id: variantId,
            tiers: [
              { min_quantity: 1, max_quantity: 4, amount: 2850 },
              { min_quantity: 5, max_quantity: 9, amount: 2800 },
              { min_quantity: 10, max_quantity: null, amount: 2750 },
            ],
          },
        ]);

        expect((await cartWith(1)).items[0].unit_price).toBe(2850);
        expect((await cartWith(5)).items[0].unit_price).toBe(2800);
        const big = await cartWith(12);
        expect(big.items[0].unit_price).toBe(2750);
        expect(big.item_subtotal).toBe(12 * 2750);

        // Changing the quantity of a line re-prices it.
        const line = big.items[0];
        const fewer = await api.post(
          `/store/carts/${big.id}/line-items/${line.id}`,
          { quantity: 2 },
          { headers: seed.storeHeaders },
        );
        expect(fewer.data.cart.items[0].unit_price).toBe(2850);

        // Listings keep the single-unit price.
        const product = await api.get(
          `/store/products/${productId}?region_id=${seed.regionId}&fields=*variants.calculated_price`,
          { headers: seed.storeHeaders },
        );
        expect(product.data.product.variants[0].calculated_price.calculated_amount).toBe(2850);

        // Replacing and clearing.
        const one = await post({ tiers: [{ min_quantity: 20, amount: 2600 }] }, manager.headers);
        expect(one.data.quantity_prices.tiers).toEqual([{ min_quantity: 20, amount: 2600 }]);
        expect((await cartWith(12)).items[0].unit_price).toBe(2850);
        const none = await post({ tiers: [] }, manager.headers);
        expect(none.data.quantity_prices.tiers).toEqual([]);
        expect((await store()).data.quantity_prices).toEqual([]);

        // Ours only, not also the generic core-write entry.
        const entries = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ entity_id: variantId }, { order: { created_at: "ASC" } });
        expect(entries.map((e) => e.action)).toEqual(Array(3).fill("price.bulk.update"));
        expect(entries[1]).toMatchObject({
          actor_user_id: manager.user.id,
          before: { tiers: TIERS },
          after: { tiers: [{ min_quantity: 20, amount: 2600 }] },
        });
        // One bulk price list, reused.
        const lists = await container.resolve(Modules.PRICING).listPriceLists({});
        expect(lists).toHaveLength(1);
      });

      it("the price of 1 is what customers pay: the region's price when set (issue 2415)", async () => {
        const container = getContainer();
        const { headers } = await staffUser(container, "manager");
        const own = async (prices: object[]) => {
          const pricing = container.resolve(Modules.PRICING);
          const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
            entity: "product_variant_price_set",
            fields: ["price_set_id"],
            filters: { variant_id: variantId },
          });
          const priceSetId = (data[0] as { price_set_id: string }).price_set_id;
          const old = await pricing.listPrices({ price_set_id: [priceSetId] }, { take: null });
          await pricing.removePrices(
            old
              .filter((p) => !(p as { price_list_id?: string | null }).price_list_id)
              .map((p) => p.id),
          );
          for (const p of prices) {
            await pricing.addPrices({
              priceSetId,
              prices: [{ currency_code: "bdt", ...p }] as never,
            });
          }
        };
        const shop = { amount: 2850 };
        const region = { amount: 2780, rules: { region_id: seed.regionId } };
        const group = { amount: 2000, rules: { "customer.groups.id": "cusgroup_dealers" } };
        const both = { amount: 1900, rules: { ...region.rules, ...group.rules } };
        // Whatever order the prices were made in.
        for (const prices of [
          [shop, region, group, both],
          [both, group, region, shop],
        ]) {
          await own(prices);
          expect((await cartWith(1)).items[0].unit_price).toBe(2780);
          const card = await api.get(admin(), { headers });
          expect(card.data.quantity_prices.amount).toBe(2780);
          // Between the two: no customer would ever pay it.
          const never = await post({ tiers: [{ min_quantity: 5, amount: 2800 }] }, headers);
          expect([never.status, never.data.message]).toEqual([
            400,
            "Each bulk price must be lower than the one before it (2780); got 2800.",
          ]);
          const saved = await post({ tiers: [{ min_quantity: 5, amount: 2700 }] }, headers);
          expect(saved.status).toBe(200);
          expect((await cartWith(5)).items[0].unit_price).toBe(2700);
        }

        // A region price above the shop price is what customers pay as well.
        await own([shop, { ...region, amount: 3000 }]);
        expect((await cartWith(1)).items[0].unit_price).toBe(3000);
        expect((await post({ tiers: [{ min_quantity: 5, amount: 2900 }] }, headers)).status).toBe(
          200,
        );
        expect((await cartWith(5)).items[0].unit_price).toBe(2900);

        // A customer group's price alone is nobody else's normal price.
        await own([group]);
        expect((await api.get(admin(), { headers })).data.quantity_prices.amount).toBeNull();
      });

      it("two saves at once: one whole set of rows is left, no overlap (issue 2417)", async () => {
        const { headers } = await staffUser(getContainer(), "manager");
        // The list exists, so nothing but the locks keeps the two apart.
        expect((await post({ tiers: TIERS }, headers)).status).toBe(200);
        const sets = [
          [
            { min_quantity: 3, amount: 2840 },
            { min_quantity: 8, amount: 2700 },
          ],
          [
            { min_quantity: 4, amount: 2830 },
            { min_quantity: 6, amount: 2810 },
            { min_quantity: 12, amount: 2600 },
          ],
        ];
        for (let round = 0; round < 4; round++) {
          const saves = await Promise.all(sets.map((tiers) => post({ tiers }, headers)));
          expect(saves.map((r) => r.status)).toEqual([200, 200]);
          const prices = (await getContainer()
            .resolve(Modules.PRICING)
            .listPrices({}, { take: null })) as unknown as {
            price_list_id: string | null;
            min_quantity: number | null;
            max_quantity: number | null;
            amount: number;
          }[];
          const rows = prices
            .filter((p) => p.price_list_id)
            .map((p) => [
              Number(p.min_quantity),
              p.max_quantity === null ? null : Number(p.max_quantity),
              Number(p.amount),
            ])
            .sort((a, b) => a[0]! - b[0]!);
          expect([
            [
              [3, 7, 2840],
              [8, null, 2700],
            ],
            [
              [4, 5, 2830],
              [6, 11, 2810],
              [12, null, 2600],
            ],
          ]).toContainEqual(rows);
        }
      });

      it("prices.edit required; validation; unknown variant", async () => {
        const container = getContainer();
        const orders = await staffUser(container, "order_manager"); // prices.view only
        expect((await post({ tiers: TIERS }, orders.headers)).status).toBe(403);
        expect((await api.get(admin(), { headers: orders.headers, ...ok })).status).toBe(200);
        expect((await api.get(admin(), ok)).status).toBe(401);

        const owner = await staffUser(container, "owner");
        for (const body of [
          {},
          { tiers: [{ min_quantity: 1, amount: 2800 }] },
          { tiers: [{ min_quantity: 5, amount: 0 }] },
          { tiers: [{ min_quantity: 5.5, amount: 2800 }] },
          { tiers: [{ min_quantity: 5, amount: 2800, max_quantity: 9 }] },
          { tiers: [{ min_quantity: 5, amount: 2850 }] }, // not lower than the normal price
          {
            tiers: [
              { min_quantity: 5, amount: 2800 },
              { min_quantity: 10, amount: 2800 },
            ],
          },
          {
            tiers: [
              { min_quantity: 5, amount: 2800 },
              { min_quantity: 5, amount: 2700 },
            ],
          },
          { tiers: [2, 3, 4, 5, 6].map((q) => ({ min_quantity: q, amount: 2850 - q })) }, // five
        ]) {
          expect((await post(body, owner.headers)).status).toBe(400);
        }
        expect(
          (
            await api.post(
              "/admin/variants/variant_missing/quantity-prices",
              { tiers: TIERS },
              { headers: owner.headers, ...ok },
            )
          ).status,
        ).toBe(404);
        expect((await store()).data.quantity_prices).toEqual([]);
      });

      it("tiers count metres on a variant sold by the metre, and a coupon applies to the tier price", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const unit = await api.post(
          `/admin/variants/${variantId}/sale-unit`,
          { sold_by: "metre", metre_min: 5, metre_step: 5 },
          { headers: owner.headers },
        );
        expect(unit.status).toBe(200);
        await post({ tiers: [{ min_quantity: 50, amount: 2500 }] }, owner.headers);
        const cart = await cartWith(50);
        expect(cart.items[0].unit_price).toBe(2500);
        // The metre step still applies.
        const off = await api.post(
          `/store/carts/${cart.id}/line-items`,
          { variant_id: variantId, quantity: 7 },
          { headers: seed.storeHeaders, ...ok },
        );
        expect(off.status).toBe(400);

        await container.resolve(Modules.PROMOTION).createPromotions([
          {
            code: "BULK10",
            type: "standard",
            status: "active",
            application_method: {
              type: "percentage",
              target_type: "items",
              allocation: "across",
              value: 10,
              currency_code: "bdt",
            },
          } as never,
        ]);
        // Coupons reach a cart only through our rate-limited route (issue 912).
        const applied = await api.post(
          `/store/carts/${cart.id}/coupon`,
          { code: "BULK10" },
          { headers: seed.storeHeaders, ...ok },
        );
        expect(applied.status).toBe(200);
        const promo = await api.get(`/store/carts/${cart.id}`, {
          headers: seed.storeHeaders,
          ...ok,
        });
        expect(promo.data.cart.items[0].unit_price).toBe(2500);
        expect(promo.data.cart.discount_total).toBe(50 * 2500 * 0.1);
      });

      it("is off for a client without features.quantityPrices", async () => {
        const owner = await staffUser(getContainer(), "owner");
        await post({ tiers: TIERS }, owner.headers);
        process.env.CLIENT = without.id;
        try {
          expect((await store()).data.quantity_prices).toEqual([]);
          const read = await api.get(admin(), { headers: owner.headers });
          expect(read.data.quantity_prices.enabled).toBe(false);
          expect((await post({ tiers: [] }, owner.headers)).status).toBe(400);
        } finally {
          process.env.CLIENT = client.id;
        }
      });

      it("a cheaper flash-deal price wins over a tier, a dearer one loses", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        await post({ tiers: TIERS }, owner.headers);
        const { result } = await createPriceListsWorkflow(container).run({
          input: {
            price_lists_data: [
              {
                title: "Deal",
                description: "Deal",
                type: "sale",
                status: "active",
                prices: [{ variant_id: variantId, currency_code: "bdt", amount: 2780 }],
              } as never,
            ],
          },
        });
        expect((await cartWith(1)).items[0].unit_price).toBe(2780);
        expect((await cartWith(5)).items[0].unit_price).toBe(2780); // deal beats the 2800 tier
        expect((await cartWith(10)).items[0].unit_price).toBe(2750); // tier beats the deal
        expect((await store()).data.quantity_prices[0].tiers).toEqual([
          { min_quantity: 1, max_quantity: 9, amount: 2780 },
          { min_quantity: 10, max_quantity: null, amount: 2750 },
        ]);
        // Tiers staff add with Medusa's own price-list quantity pricing are listed too.
        await batchPriceListPricesWorkflow(container).run({
          input: {
            data: {
              id: result[0]!.id,
              create: [
                { variant_id: variantId, currency_code: "bdt", amount: 2500, min_quantity: 50 },
              ] as never,
              update: [],
              delete: [],
            },
          },
        });
        expect((await store()).data.quantity_prices[0].tiers.at(-1)).toEqual({
          min_quantity: 50,
          max_quantity: null,
          amount: 2500,
        });
      });
    });
  },
});
