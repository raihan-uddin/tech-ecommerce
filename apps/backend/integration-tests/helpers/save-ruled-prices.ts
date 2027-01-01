import type { ExecArgs } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";

type Row = {
  amount: number;
  rules_count: number;
  price_rules: { attribute: string; operator: string; value: string }[];
};

/**
 * `medusa exec` script for ruled-prices.spec.ts: saves prices for one group or region again through
 * each way of Medusa's pricing module, and prints the prices after each.
 */
export default async function saveRuledPrices({ container }: ExecArgs) {
  const pricing = container.resolve(Modules.PRICING);
  // Medusa finds the stored price by all of these, so each is given.
  const from5 = { currency_code: "bdt", min_quantity: 5, max_quantity: null };
  const own = { currency_code: "bdt", min_quantity: null, max_quantity: null, price_list_id: null };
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
  const listRows = { price_list_id: [list!.id] };
  const read = async (filter: object) =>
    ((await pricing.listPrices(filter, { relations: ["price_rules"] })) as unknown as Row[])
      .map((p) => {
        const rules = p.price_rules.map((r) => `${r.attribute} ${r.operator} ${r.value}`);
        return `${Number(p.amount)} ${[p.rules_count, ...rules].join(" ")}`;
      })
      .sort();
  const say = async (name: string, filter: object = listRows) =>
    console.log(`ROWS ${JSON.stringify([name, await read(filter)])}`);
  const ids = new Map(
    (await pricing.listPrices(listRows)).map((p) => [Number(p.amount), p.id] as const),
  );
  const update = (...prices: object[]) =>
    pricing.updatePriceListPrices([{ price_list_id: list!.id, prices } as never]);

  await update(
    { ...line, id: ids.get(2800), amount: 2700 },
    { ...line, id: ids.get(500), amount: 1200 },
  );
  await say("two at the same quantities, without their rules");
  await update({ ...line, id: ids.get(700), amount: 750, rules: region });
  await say("one with its rule");
  await pricing.addPriceListPrices([
    { price_list_id: list!.id, prices: [{ ...line, amount: 1300, rules: group }] },
  ]);
  await say("added again");
  await pricing.addPrices({
    priceSetId: set.id,
    prices: [{ ...own, amount: 3100, rules: region } as never],
  });
  await say("its own price added again", { price_set_id: [set.id], price_list_id: null });
}
