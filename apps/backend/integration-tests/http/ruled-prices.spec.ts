import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";

jest.setTimeout(120 * 1000);

type Row = {
  amount: number;
  rules_count: number;
  price_rules: { attribute: string; operator: string; value: string }[];
};

// patches/@medusajs__pricing: saves prices for one group or region again through each way of
// Medusa's pricing module.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ getContainer }) => {
    it("a price for one group or region keeps its row and its rule when it is saved again", async () => {
      const pricing = getContainer().resolve(Modules.PRICING);

      // Without the patch the saves below do not end, so this comes first.
      const { normalizePrices } = pricing as unknown as {
        normalizePrices(data: object[], stored: object[], list?: string): object[];
      };
      const stored = { currency_code: "bdt", price_list_id: "l", price_rules: [] };
      expect(
        normalizePrices(
          [{ currency_code: "bdt" }, { currency_code: "bdt", id: "own" }],
          [{ ...stored, id: "stored" }],
          "l",
        ),
      ).toEqual([
        { currency_code: "bdt", price_list_id: "l", id: "stored" },
        { currency_code: "bdt", price_list_id: "l", id: "own" },
      ]);

      // Medusa finds the stored price by all of these, so each is given.
      const from5 = { currency_code: "bdt", min_quantity: 5, max_quantity: null };
      const own = { currency_code: "bdt", min_quantity: null, max_quantity: null };
      const group = { "customer.groups.id": "cusgroup_1" };
      const region = { region_id: "reg_1" };
      const set = await pricing.createPriceSets({
        prices: [{ ...own, amount: 3000, rules: region } as never],
      });
      const line = { ...from5, price_set_id: set.id };
      const [list] = await pricing.createPriceLists([
        {
          title: "List",
          description: "",
          prices: [
            { ...line, amount: 2800 },
            { ...line, amount: 500, rules: group },
            { ...line, amount: 700, rules: region },
          ],
        },
      ]);
      const inList = { price_list_id: [list!.id] };
      const read = async (filter: object = inList) =>
        ((await pricing.listPrices(filter, { relations: ["price_rules"] })) as unknown as Row[])
          .map((p) => {
            const rules = p.price_rules.map((r) => `${r.attribute} ${r.operator} ${r.value}`);
            return [Number(p.amount), p.rules_count, ...rules].join(" ");
          })
          .sort();
      const rows = (everyone: number, forGroup: number, forRegion: number) =>
        [
          `${everyone} 0`,
          `${forGroup} 1 customer.groups.id eq cusgroup_1`,
          `${forRegion} 1 region_id eq reg_1`,
        ].sort();
      const ids = new Map(
        (await pricing.listPrices(inList)).map((p) => [Number(p.amount), p.id] as const),
      );
      const update = (...prices: object[]) =>
        pricing.updatePriceListPrices([{ price_list_id: list!.id, prices } as never]);

      // Two at the same quantities, without their rules.
      await update(
        { ...line, id: ids.get(2800), amount: 2700 },
        { ...line, id: ids.get(500), amount: 1200 },
      );
      expect(await read()).toEqual(rows(2700, 1200, 700));
      // One with its rule.
      await update({ ...line, id: ids.get(700), amount: 750, rules: region });
      expect(await read()).toEqual(rows(2700, 1200, 750));
      // Added again.
      await pricing.addPriceListPrices([
        { price_list_id: list!.id, prices: [{ ...line, amount: 1300, rules: group }] },
      ]);
      expect(await read()).toEqual(rows(2700, 1300, 750));
      await pricing.addPrices({
        priceSetId: set.id,
        prices: [{ ...own, amount: 3100, rules: region } as never],
      });
      expect(await read({ price_set_id: [set.id], price_list_id: null })).toEqual([
        "3100 1 region_id eq reg_1",
      ]);
    });
  },
});
