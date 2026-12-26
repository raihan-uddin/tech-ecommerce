import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { NEGATIVE_DELIVERY_PRICE, NO_DELIVERY_PRICE } from "../../src/lib/delivery-prices";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    // Medusa saved a delivery option with empty price boxes, and then nobody could order with it.
    it("a delivery option is not saved without a price (issue 2136); 0 is free delivery", async () => {
      const container = getContainer();
      const { regionId } = await seedStore(container, loadAllClients()[0]!);
      await seedRoles(container);
      const { headers } = await staffUser(container, "owner");
      const send = async (path: string, body: object) => {
        const res = await api.post(`/admin/shipping-options${path}`, body, {
          headers,
          validateStatus: () => true,
        });
        return res.status === 200 ? 200 : [res.status, res.data.message];
      };
      const REFUSED = [400, NO_DELIVERY_PRICE];
      const fulfillment = container.resolve(Modules.FULFILLMENT);
      const options = () =>
        fulfillment.listShippingOptions({}, { relations: ["type"], take: null });
      const dhaka = (await options()).find((o) => o.type.code === DELIVERY_DHAKA)!;
      const amounts = async () =>
        (
          await api.get(`/admin/shipping-options/${dhaka.id}?fields=id,*prices`, { headers })
        ).data.shipping_option.prices
          .map((p: { amount: number }) => p.amount)
          .sort();

      const before = await amounts();
      expect(before.length).toBeGreaterThan(0);
      const taka = { currency_code: "bdt", amount: 70 };
      const freeFrom = [{ attribute: "item_total", operator: "gte", value: 5000 }];
      for (const prices of [
        [],
        [{ currency_code: "bdt" }],
        [{ currency_code: "usd", amount: 1 }],
        [{ currency_code: "bdt", amount: 0, rules: freeFrom }],
      ]) {
        expect(await send(`/${dhaka.id}`, { prices })).toEqual(REFUSED);
      }
      // Below 0, also beside a good price and in a "free from" price.
      for (const wrong of [
        { currency_code: "bdt", amount: -1 },
        { region_id: regionId, amount: -70 },
        { currency_code: "bdt", amount: -1, rules: freeFrom },
      ]) {
        expect(await send(`/${dhaka.id}`, { prices: [taka, wrong] })).toEqual([
          400,
          NEGATIVE_DELIVERY_PRICE,
        ]);
      }
      expect(await amounts()).toEqual(before);

      // The name alone keeps the prices; one filled box is enough; 0 is a price.
      expect(await send(`/${dhaka.id}`, { name: "Inside Dhaka" })).toBe(200);
      expect(await amounts()).toEqual(before);
      expect(await send(`/${dhaka.id}`, { prices: [taka] })).toBe(200);
      expect(await amounts()).toEqual([70]);
      expect(await send(`/${dhaka.id}`, { prices: [{ region_id: regionId, amount: 0 }] })).toBe(
        200,
      );
      expect(await amounts()).toEqual([0]);

      // A price sent with only its id keeps its rules: the "free from" price alone is not enough.
      const free = { currency_code: "bdt", amount: 0, rules: freeFrom };
      expect(await send(`/${dhaka.id}`, { prices: [taka, free] })).toBe(200);
      const stored = async () =>
        (
          await api.get(
            `/admin/shipping-options/${dhaka.id}?fields=prices.id,prices.amount,prices.price_rules.attribute`,
            { headers },
          )
        ).data.shipping_option.prices.map(
          (p: { id: string; amount: number; price_rules: { attribute: string }[] }) => ({
            id: p.id,
            amount: p.amount,
            rules: p.price_rules.map((r) => r.attribute),
          }),
        ) as { id: string; amount: number; rules: string[] }[];
      const saved = await stored();
      const freeId = saved.find((p) => p.amount === 0)!.id;
      const plainId = saved.find((p) => p.amount === 70)!.id;
      for (const prices of [[{ id: freeId, amount: 0 }], [{ id: "price_none", amount: 70 }]]) {
        expect(await send(`/${dhaka.id}`, { prices })).toEqual(REFUSED);
      }
      expect(await amounts()).toEqual([0, 70]);
      const both = [
        { id: plainId, amount: 80 },
        { id: freeId, amount: 0 },
      ];
      expect(await send(`/${dhaka.id}`, { prices: both })).toBe(200);
      expect((await stored()).sort((a, b) => a.amount - b.amount)).toEqual([
        { id: freeId, amount: 0, rules: ["item_total"] },
        { id: plainId, amount: 80, rules: [] },
      ]);
      // With its currency and no rules, Medusa takes the rules away: a price for every cart.
      const forAll = [{ id: freeId, currency_code: "bdt", amount: 60 }];
      expect(await send(`/${dhaka.id}`, { prices: forAll })).toBe(200);
      expect(await stored()).toEqual([{ id: freeId, amount: 60, rules: [] }]);

      // A new option.
      const count = (await options()).length;
      const fresh = (prices: object[]) =>
        send("", {
          name: "Express",
          service_zone_id: dhaka.service_zone_id,
          shipping_profile_id: dhaka.shipping_profile_id,
          provider_id: dhaka.provider_id,
          price_type: "flat",
          type: { label: "Express", code: "express", description: "Test" },
          prices,
        });
      expect(await fresh([])).toEqual(REFUSED);
      expect(await fresh([{ ...taka, amount: -70 }])).toEqual([400, NEGATIVE_DELIVERY_PRICE]);
      expect(await options()).toHaveLength(count);
      expect(await fresh([taka])).toBe(200);
      expect(await options()).toHaveLength(count + 1);

      // Not ours to answer: an unknown option, and a price that the courier's provider calculates.
      expect(await send("/so_none", { prices: [] })).not.toEqual(REFUSED);
      const calculated = await send(`/${dhaka.id}`, { price_type: "calculated", prices: [] });
      expect(calculated).not.toEqual(REFUSED);
    });
  },
});
