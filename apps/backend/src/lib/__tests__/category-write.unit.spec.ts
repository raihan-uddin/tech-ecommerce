import { refreshShopAfterCategory } from "../category-write";
import { revalidateStorefront } from "../settings/revalidate";
import { revalidateCategory } from "../storefront-revalidate";

jest.mock("../storefront-revalidate", () => ({ revalidateCategory: jest.fn() }));
jest.mock("../settings/revalidate", () => ({ revalidateStorefront: jest.fn() }));

const TREE = [
  { id: "pcat_1", handle: "cameras", parent_category_id: null, rank: 0 },
  { id: "pcat_2", handle: "dome", parent_category_id: "pcat_1", rank: 0 },
];
async function answered(method: string, id: string | undefined, body: object, statusCode = 200) {
  const scope = { resolve: () => ({ graph: async () => ({ data: TREE }) }) };
  const res = { statusCode, json: jest.fn() };
  const next = jest.fn();
  await refreshShopAfterCategory({ method, params: { id }, scope } as never, res as never, next);
  expect(next).toHaveBeenCalledWith();
  const json = res.json as unknown as (body: object) => void;
  json(body);
}

describe("the shop after a change of a category (issue 391)", () => {
  beforeEach(() => jest.clearAllMocks());

  it("follows a new and a changed one", async () => {
    const product_category = { id: "pcat_2", handle: "dome" };
    await answered("POST", undefined, { product_category });
    await answered("POST", "pcat_2", { product_category });
    expect(jest.mocked(revalidateCategory).mock.calls.map((c) => c.slice(1))).toEqual([
      [product_category, ["listing"]],
      [product_category, ["listing"]],
    ]);
  });

  it("follows a deleted one, by the address it had", async () => {
    await answered("DELETE", "pcat_2", { id: "pcat_2", deleted: true });
    expect(jest.mocked(revalidateStorefront).mock.calls[0]![0]).toEqual({
      tags: ["listing", "category:dome"],
      paths: ["/cameras/dome"],
    });
  });

  it("leaves it alone when the save was refused", async () => {
    await answered("POST", "pcat_2", { message: "no" }, 400);
    await answered("DELETE", "pcat_2", { message: "no" }, 400);
    expect(revalidateCategory).not.toHaveBeenCalled();
    expect(revalidateStorefront).not.toHaveBeenCalled();
  });
});
