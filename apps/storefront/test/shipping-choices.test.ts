import { describe, expect, it, vi } from "vitest";

// What checkout offers when staff emptied the price of a delivery option (issues 2021 and 2136).

const listCartOptions = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("../src/lib/backend-headers.ts", () => ({ backendClientHeaders: async () => ({}) }));
vi.mock("../src/lib/medusa.ts", () => ({
  medusa: () => ({ store: { fulfillment: { listCartOptions } } }),
}));

const { listShippingChoices } = await import("../src/lib/checkout-data.ts");

const option = (code: string, amount?: number | null, calculated?: number | null) => ({
  id: `so_${code}`,
  name: code,
  amount,
  ...(calculated !== undefined && { calculated_price: { calculated_amount: calculated } }),
  type: { code },
  service_zone: { fulfillment_set: { type: code === "store-pickup" ? "pickup" : "shipping" } },
});

describe("listShippingChoices", () => {
  it.each([
    ["null", null, null],
    ["nothing", undefined, undefined],
  ])("an option whose price is %s is left out, never ৳0; the others stay", async (_, a, c) => {
    listCartOptions.mockResolvedValue({
      shipping_options: [
        option("delivery-dhaka", a, c),
        option("delivery-outside-dhaka", 130, 130),
        option("store-pickup", 0, 0),
      ],
    });
    const choices = await listShippingChoices("cart_1");
    expect(choices.map((o) => [o.code, o.amount])).toEqual([
      ["delivery-outside-dhaka", 130],
      ["store-pickup", 0],
    ]);
  });

  it("a real 0 stays: free delivery", async () => {
    listCartOptions.mockResolvedValue({ shipping_options: [option("delivery-dhaka", 70, 0)] });
    expect(await listShippingChoices("cart_1")).toEqual([
      expect.objectContaining({ code: "delivery-dhaka", pickup: false, amount: 0 }),
    ]);
  });
});
