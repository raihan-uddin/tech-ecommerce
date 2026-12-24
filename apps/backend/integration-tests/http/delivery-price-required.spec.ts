import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { NO_DELIVERY_PRICE } from "../../src/lib/delivery-prices";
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
