import { refusedProducts } from "../category-handle";

it("looks up 1,000 products at once, and lets one keep the address it has", async () => {
  const graph = jest.fn(async ({ entity }: { entity: string }) => ({
    data: entity === "product" ? [{ id: "p1", handle: "cart" }] : [{ id: "c", handle: "cameras" }],
  }));
  const many = Array.from({ length: 1000 }, (_, i) => ({ id: `p${i}`, handle: `item-${i}` }));
  many[1]!.handle = "cart";
  many[2]!.handle = "cart";
  many[3]!.handle = "cameras";
  const refused = await refusedProducts({ resolve: () => ({ graph }) } as never, many);
  expect(refused.map(({ product, by }) => [product.id, by])).toEqual([
    ["p2", "page"],
    ["p3", "category"],
  ]);
  expect(graph).toHaveBeenCalledTimes(2);
});
