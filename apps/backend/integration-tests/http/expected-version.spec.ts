import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { syncFlashDealSoldOutWorkflow } from "../../src/workflows/pricing/sync-flash-deal-sold-out";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 2429: two people save the same coupon or price list (lib/record-version.ts).
const ok = { validateStatus: () => true };
const [client] = loadAllClients();
type Answer = { status: number; data: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("a write from an older version", () => {
      let container: MedusaContainer;
      let owner: Record<string, string>;
      let manager: Record<string, string>;

      const get = (path: string, headers = owner): Promise<Answer> =>
        api.get(`/admin/${path}`, { headers, ...ok });
      const post = (path: string, body: object, headers = owner): Promise<Answer> =>
        api.post(`/admin/${path}`, body, { headers, ...ok });
      const from = (expected_version: string, body: object = {}) => ({ ...body, expected_version });
      const versionOf = async (path: string) => {
        const { data } = await get(path);
        expect(data.version).toMatch(/^[0-9a-f]{32}(\.[0-9a-f]{32})?$/);
        return data.version as string;
      };
      const pg = () =>
        container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          raw: (sql: string, values: unknown[]) => Promise<unknown>;
        };
      /** What of these answers was saved, and what was refused. */
      const outcomes = (answers: Answer[]) =>
        answers
          .map((a) => a.data.code ?? a.status)
          .sort((a, b) => (String(a) < String(b) ? -1 : 1));

      beforeEach(async () => {
        container = getContainer();
        await seedStore(container, client!);
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        manager = (await staffUser(container, "manager")).headers;
      });

      describe("coupons", () => {
        let id: string;
        let coupon: string;
        let campaign: string;
        const saved = async () => (await get(coupon)).data.promotion;

        beforeEach(async () => {
          const made = await post("promotions", {
            code: "EID10",
            type: "standard",
            status: "draft",
            is_automatic: false,
            application_method: {
              type: "percentage",
              target_type: "order",
              allocation: "across",
              value: 10,
              currency_code: "bdt",
            },
            campaign: {
              name: "EID10",
              campaign_identifier: "eid10",
              starts_at: null,
              ends_at: "2099-01-01T00:00:00.000Z",
            },
          });
          expect(made.status).toBe(200);
          id = made.data.promotion.id;
          coupon = `promotions/${id}`;
          campaign = `campaigns/${made.data.promotion.campaign.id}`;
        });

        it("of two saves at the same moment one is kept, the other gets 409", async () => {
          const version = await versionOf(coupon);
          const answers = await Promise.all(
            [20, 30].map((value) => post(coupon, from(version, { application_method: { value } }))),
          );
          expect(outcomes(answers)).toEqual([200, "promotion_changed"]);
          const won = answers.find((a) => a.status === 200)!;
          expect((await saved()).application_method.value).toBe(
            won.data.promotion.application_method.value,
          );
        });

        it("one person's save of several steps goes on from each answer; anybody else's is refused", async () => {
          const opened = await versionOf(coupon);
          let version = opened;
          const rule = { attribute: "original_item_total", operator: "gte", values: ["2000"] };
          for (const [path, body] of [
            [`${coupon}/rules/batch`, { create: [rule] }],
            [coupon, { code: "EID11", metadata: { show_on_offers: true } }],
            [campaign, { ends_at: "2099-02-01T00:00:00.000Z" }],
            [coupon, { status: "active" }],
          ] as const) {
            const answer = await post(path, from(version, body));
            expect([path, answer.status]).toEqual([path, 200]);
            expect(answer.data.version).not.toBe(version);
            version = answer.data.version;
            expect(await versionOf(coupon)).toBe(version);
          }
          for (const [path, body] of [
            [`${coupon}/rules/batch`, { create: [{ ...rule, values: ["1"] }] }],
            [`${coupon}/target-rules/batch`, { create: [] }],
            [`${coupon}/buy-rules/batch`, { create: [] }],
            [coupon, { code: "EID12" }],
            [campaign, { ends_at: null }],
            [`${coupon}/activate`, { reason: "Launch day" }],
          ] as const) {
            const answer = await post(path, from(opened, body));
            expect([path, answer.status, answer.data.code]).toEqual([
              path,
              409,
              "promotion_changed",
            ]);
          }
          expect(await versionOf(coupon)).toBe(version);
          expect((await saved()).rules).toHaveLength(1);
        });

        it("switched on below the margin from the version as read", async () => {
          const version = await versionOf(coupon);
          const reason = "Launch day";
          expect((await post(`${coupon}/activate`, from("0", { reason }))).status).toBe(409);
          const on = await post(`${coupon}/activate`, from(version, { reason }));
          expect([on.status, on.data.version]).toEqual([200, await versionOf(coupon)]);
          expect((await saved()).status).toBe("active");
        });

        it("a use of the coupon is no change", async () => {
          const version = await versionOf(coupon);
          await pg().raw("update promotion set used = 5, updated_at = now() where id = ?", [id]);
          expect(await versionOf(coupon)).toBe(version);
          expect((await post(coupon, from(version, { code: "EID13" }))).status).toBe(200);
        });

        it("another name of its campaign is a change", async () => {
          const version = await versionOf(coupon);
          expect((await post(campaign, { name: "Eid offers" })).status).toBe(200);
          expect(await versionOf(coupon)).not.toBe(version);
          const answer = await post(coupon, from(version, { code: "EID16" }));
          expect([answer.status, answer.data.code]).toEqual([409, "promotion_changed"]);
        });

        it("another coupon that got the same dates is a change", async () => {
          const version = await versionOf(coupon);
          const other = await post("promotions", {
            code: "OTHER",
            type: "standard",
            is_automatic: false,
            application_method: {
              type: "percentage",
              target_type: "order",
              allocation: "across",
              value: 5,
              currency_code: "bdt",
            },
          });
          const add = { add: [other.data.promotion.id] };
          expect((await post(`${campaign}/promotions`, add)).status).toBe(200);
          const answer = await post(campaign, from(version, { ends_at: null }));
          expect([answer.status, answer.data.code]).toEqual([409, "promotion_changed"]);
        });

        it("without a version a write works as before, and its answer has none", async () => {
          for (const code of ["EID14", "EID15"]) {
            const answer = await post(coupon, { code });
            expect([answer.status, Object.keys(answer.data)]).toEqual([200, ["promotion"]]);
          }
          expect((await post(campaign, { ends_at: null })).status).toBe(200);
          expect((await post("promotions/promo_none", from("x", { code: "N" }))).status).toBe(404);
          for (const bad of [1, "", null]) {
            expect((await post(coupon, { code: "N", expected_version: bad })).status).toBe(400);
          }
          expect((await post(coupon, from("x"), manager)).status).toBe(403);
        });
      });

      describe("price lists", () => {
        let id: string;
        let list: string;
        const products: string[] = [];
        const variants: string[] = [];
        const rows = async () =>
          container.resolve(Modules.PRICING).listPrices({ price_list_id: [id] }, { take: null });
        const campaign = () => ({
          campaign: {
            brand_ids: [],
            category_ids: [],
            product_ids: products,
            type: "percentage",
            value: 10,
          },
        });

        beforeEach(async () => {
          const { result } = await createProductsWorkflow(container).run({
            input: {
              products: ["One", "Two"].map((title) => ({
                title,
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 1000 }],
                  },
                ],
              })),
            },
          });
          products.splice(0, 2, ...result.map((p) => p.id));
          variants.splice(0, 2, ...result.map((p) => p.variants[0]!.id));
          const made = await post("price-lists", {
            title: "Eid",
            description: "Eid",
            type: "sale",
            status: "draft",
            starts_at: "2026-12-01T00:00:00.000Z",
            ends_at: "2099-01-01T00:00:00.000Z",
          });
          id = made.data.price_list.id;
          list = `price-lists/${id}`;
        });

        it("of two saves at the same moment one is kept, the other gets 409", async () => {
          const version = await versionOf(list);
          const answers = await Promise.all([
            post(list, from(version, { title: "Mine" })),
            post(list, from(version, { title: "Theirs" })),
            post(`${list}/campaign`, from(version, campaign())),
          ]);
          expect(outcomes(answers)).toEqual([200, "price_list_changed", "price_list_changed"]);
        });

        it("one person's save of several steps goes on from each answer; anybody else's is refused", async () => {
          const opened = await versionOf(list);
          let version = opened;
          const step = async (path: string, body: object) => {
            const answer = await post(path, from(version, body));
            expect([path, answer.status]).toEqual([path, 200]);
            expect(answer.data.version).not.toBe(version);
            version = answer.data.version;
            expect(await versionOf(list)).toBe(version);
          };
          await step(list, { title: "Eid sale", description: "Eid sale" });
          await step(`${list}/campaign`, campaign());
          await step(`${list}/flash-deal`, { flash_deal: true, quantities: { [products[0]!]: 5 } });
          await step(list, { status: "active" });
          const row = (await rows())[0]!;
          await step(`${list}/prices/batch`, { delete: [row.id] });
          const left = (await rows())[0]!;
          for (const [path, body] of [
            [list, { title: "Old" }],
            [`${list}/campaign`, campaign()],
            [`${list}/flash-deal`, { flash_deal: false }],
            // A price that is gone by now: told as a change, not as a wrong price.
            [`${list}/prices/batch`, { delete: [row.id] }],
            [`${list}/prices/batch`, { delete: [left.id] }],
            [`${list}/products`, { remove: products }],
          ] as const) {
            const answer = await post(path, from(opened, body));
            expect([path, answer.status, answer.data.code]).toEqual([
              path,
              409,
              "price_list_changed",
            ]);
          }
          expect(await versionOf(list)).toBe(version);
          await step(`${list}/products`, { remove: products });
          expect(await rows()).toHaveLength(0);
        });

        it("a price changed elsewhere is a change; the sold-out check and the key of its making are none", async () => {
          expect((await post(`${list}/campaign`, campaign())).status).toBe(200);
          const flash = { flash_deal: true, quantities: { [products[0]!]: 1 } };
          expect((await post(`${list}/flash-deal`, flash)).status).toBe(200);
          const version = await versionOf(list);
          const pricing = container.resolve(Modules.PRICING);
          const [sold] = (await rows()).filter((p) => Number(p.amount) === 900);
          const sync = () =>
            syncFlashDealSoldOutWorkflow(container).run({
              input: { price_list_id: id, actor: { user_id: null, role: null } },
            });
          // Sold out, as the check leaves it: the prices of one product are kept aside.
          await pricing.updatePriceLists([
            {
              id,
              metadata: {
                create_key: "made-here",
                flash_sold_out: {
                  [products[0]!]: [
                    {
                      variant_id: variants[0]!,
                      amount: 900,
                      currency_code: "bdt",
                      min_quantity: null,
                      max_quantity: null,
                    },
                  ],
                },
              },
            } as never,
          ]);
          const { data } = await get(`${list}?fields=prices.id,prices.price_set.variant.id`);
          const own = data.price_list.prices.find(
            (p: { price_set?: { variant?: { id: string } }; variant_id?: string; id: string }) =>
              (p.variant_id ?? p.price_set?.variant?.id) === variants[0],
          );
          await pricing.removePrices([(own ?? sold).id]);
          expect(await rows()).toHaveLength(1);
          expect(await versionOf(list)).toBe(version);
          // Nobody ordered it: the check puts them back.
          await sync();
          expect(await rows()).toHaveLength(2);
          expect(await versionOf(list)).toBe(version);

          const [row] = await rows();
          const price = { id: row!.id, currency_code: "bdt", amount: 950 };
          const two = await get(`${list}?fields=prices.id,prices.price_set.variant.id`);
          const line = two.data.price_list.prices.find((p: { id: string }) => p.id === row!.id);
          const variant_id = line.variant_id ?? line.price_set.variant.id;
          const elsewhere = { update: [{ ...price, variant_id }] };
          expect((await post(`${list}/prices/batch`, elsewhere)).status).toBe(200);
          const late = await post(`${list}/campaign`, from(version, campaign()));
          expect([late.status, late.data.code]).toEqual([409, "price_list_changed"]);
        });

        it("the second part of its version is of the prices alone", async () => {
          expect((await post(`${list}/campaign`, campaign())).status).toBe(200);
          const [fields, prices] = (await versionOf(list)).split(".");
          expect((await post(list, { title: "Renamed" })).status).toBe(200);
          const renamed = (await versionOf(list)).split(".");
          expect([renamed[0] === fields, renamed[1] === prices]).toEqual([false, true]);
          const [row] = await rows();
          expect((await post(`${list}/prices/batch`, { delete: [row!.id] })).status).toBe(200);
          const fewer = (await versionOf(list)).split(".");
          expect([fewer[0] === renamed[0], fewer[1] === prices]).toEqual([true, false]);
        });

        it("a version is only compared for a role that gets one", async () => {
          const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
          const role = await rbac.createRoles({
            key: "custom_prices_only",
            name: { en: "Prices only", bn: "Prices only" },
            description: { en: "", bn: "" },
            base_role_key: "support_readonly",
          });
          for (const permission_key of ["prices.view", "prices.edit"]) {
            await rbac.createRolePermissions({ role_id: role.id, permission_key });
          }
          const { headers } = await staffUser(container, "custom_prices_only");
          expect((await post(`${list}/campaign`, campaign())).status).toBe(200);
          const [row] = await rows();
          const version = await versionOf(list);
          expect("version" in (await get(list, headers)).data).toBe(false);
          const writes = [
            [list, { title: "C" }],
            [`${list}/flash-deal`, { flash_deal: true }],
            [`${list}/prices/batch`, { delete: [row!.id] }],
            [`${list}/products`, { remove: products }],
          ] as const;
          for (const [path, body] of writes) {
            const answers = [];
            for (const sent of [version, "0".repeat(32)]) {
              const answer = await post(path, from(sent, body), headers);
              expect([path, answer.status, answer.data.code]).toEqual([
                path,
                409,
                "price_list_changed",
              ]);
              answers.push(answer.data);
            }
            expect(answers[0]).toEqual(answers[1]);
          }
          expect(await versionOf(list)).toBe(version);
          // Without one it works as before.
          for (const [path, body] of writes) {
            const answer = await post(path, body, headers);
            expect([path, answer.status, "version" in answer.data]).toEqual([path, 200, false]);
          }
          expect(await rows()).toHaveLength(0);
        });

        it("without a version a write works as before; who may not see costs gets none", async () => {
          for (const title of ["A", "B"]) {
            const answer = await post(list, { title });
            expect([answer.status, Object.keys(answer.data)]).toEqual([200, ["price_list"]]);
          }
          expect((await get(list, manager)).data.version).toMatch(
            /^[0-9a-f]{32}(\.[0-9a-f]{32})?$/,
          );
          const showroom = (await staffUser(container, "sales_showroom")).headers;
          const seen = await get(list, showroom);
          expect([seen.status, "version" in seen.data]).toEqual([200, false]);
          expect((await post(list, from("x", { title: "C" }), showroom)).status).toBe(403);
          expect((await post("price-lists/plist_none", from("x", { title: "C" }))).status).toBe(
            404,
          );
          expect((await post(list, { title: "C", expected_version: 7 })).status).toBe(400);
        });
      });
    });
  },
});
