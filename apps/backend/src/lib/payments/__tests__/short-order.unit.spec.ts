import type { MedusaContainer } from "@medusajs/framework/types";
import { GATEWAYS } from "../gateways";
import { ordersWithoutStock, refuseShortOrder } from "../short-order";

const cartWith = (provider_id: string) => {
  const session = { id: "payses_1", provider_id, status: "authorized", data: {} };
  const graph = async () => ({
    data: [{ payment_collection: { payment_sessions: [session] } }],
  });
  return { resolve: () => ({ graph }) } as unknown as MedusaContainer;
};

// Issue 1820. The two gateways themselves: integration-tests/http/online-payments-stock.spec.ts.
describe("too little stock for a cart that is paid online", () => {
  it("only a payment that cannot become the order is given to staff to send back", () => {
    expect(GATEWAYS.map((g) => [g.slug, ordersWithoutStock(g.slug)])).toEqual(
      expect.arrayContaining([
        ["sslcommerz", true],
        ["bkash", true],
        ["nagad", false],
      ]),
    );
  });

  it("a gateway nobody has decided about yet: refused", async () => {
    const list = GATEWAYS as unknown as { slug: string; provider_id: string }[];
    list.push({ slug: "new", provider_id: "pp_new_default" });
    try {
      expect(await refuseShortOrder(cartWith("pp_new_default"), "cart_1")).toMatchObject({
        code: "insufficient_inventory",
      });
      expect(await refuseShortOrder(cartWith("pp_sslcommerz_default"), "cart_1")).toBeUndefined();
    } finally {
      list.pop();
    }
  });
});
