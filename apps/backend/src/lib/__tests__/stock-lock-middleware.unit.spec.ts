import type { MedusaRequest } from "@medusajs/framework/http";
import { MAX_LOCKED_ITEMS, stockWriteItems } from "../stock-lock-middleware";

const A = "iitem_01AAAAAAAAAAAAAAAAAAAAAAAA";
const B = "iitem_01BBBBBBBBBBBBBBBBBBBBBBBB";
const GHOST = "iitem_01ZZZZZZZZZZZZZZZZZZZZZZZZ"; // right shape, no such item

/** A request against an inventory that holds items A and B, and level `ilev_b` of B. */
function request(method: string, url: string, body?: unknown) {
  const asked: string[][] = [];
  const inventory = {
    listInventoryItems: async ({ id }: { id: string[] }) => {
      asked.push(id);
      return [A, B].filter((x) => id.includes(x)).map((x) => ({ id: x }));
    },
    listInventoryLevels: async ({ id }: { id: string[] }) =>
      id.includes("ilev_b") ? [{ inventory_item_id: B }] : [],
  };
  const req = { method, originalUrl: url, body, scope: { resolve: () => inventory } };
  return { req: req as unknown as MedusaRequest, asked };
}
const items = (method: string, url: string, body?: unknown) =>
  stockWriteItems(request(method, url, body).req);

describe("stockWriteItems: which items a core stock route locks (issue 1622)", () => {
  it("the level routes and the item delete lock the item in the path", async () => {
    expect(await items("POST", `/admin/inventory-items/${A}/location-levels/sloc_1`)).toEqual([A]);
    expect(await items("DELETE", `/admin/inventory-items/${A}/location-levels/sloc_1`)).toEqual([
      A,
    ]);
    expect(await items("POST", `/admin/inventory-items/${A}/location-levels`)).toEqual([A]);
    expect(await items("DELETE", `/admin/inventory-items/${A}?x=1`)).toEqual([A]);
  });

  it("requests that write no stock level lock nothing and look nothing up", async () => {
    for (const [method, url] of [
      ["GET", `/admin/inventory-items/${A}/location-levels`],
      ["POST", "/admin/inventory-items"],
      ["POST", `/admin/inventory-items/${A}`],
      ["POST", "/admin/inventory-items/export"],
      ["POST", `/admin/products/${A}`],
      ["POST", `/admin/inventory-items/${A}/other`],
    ] as const) {
      const { req, asked } = request(method, url);
      expect([url, await stockWriteItems(req)]).toEqual([url, []]);
      expect(asked).toEqual([]);
    }
  });

  it("a batch locks the items it names by id or by level id, each once, sorted", async () => {
    const body = {
      create: [{ inventory_item_id: B, location_id: "sloc_1" }],
      update: [
        { inventory_item_id: A, location_id: "sloc_1" },
        { inventory_item_id: A, location_id: "sloc_2" },
      ],
      delete: ["ilev_b", "ilev_none"],
    };
    expect(await items("POST", "/admin/inventory-items/location-levels/batch", body)).toEqual([
      A,
      B,
    ]);
    expect(
      await items("POST", `/admin/inventory-items/${A}/location-levels/batch`, {
        update: [{ id: "ilev_b", location_id: "sloc_1" }],
      }),
    ).toEqual([A, B]);
  });

  it("an item that does not exist is dropped: it takes no lock", async () => {
    expect(await items("DELETE", `/admin/inventory-items/${GHOST}`)).toEqual([]);
    expect(
      await items("POST", "/admin/inventory-items/location-levels/batch", {
        update: [{ inventory_item_id: GHOST }, { inventory_item_id: A }],
      }),
    ).toEqual([A]);
  });

  it("the key of another lock is never looked up, let alone locked", async () => {
    for (const key of [
      "staff-rbac:owners",
      "order-metadata:order_01",
      "cart_01ABC",
      "expected-restock",
    ]) {
      const path = request("DELETE", `/admin/inventory-items/${key}`);
      expect(await stockWriteItems(path.req)).toEqual([]);
      const body = request("POST", "/admin/inventory-items/location-levels/batch", {
        create: [{ inventory_item_id: key }, { inventory_item_id: [A] }, { inventory_item_id: 7 }],
      });
      expect(await stockWriteItems(body.req)).toEqual([]);
      expect([...path.asked, ...body.asked]).toEqual([]);
    }
  });

  it("more names than the cap: refused (400) before anything is looked up", async () => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        inventory_item_id: `iitem_${String(i).padStart(26, "0")}`,
      }));
    const over = request("POST", "/admin/inventory-items/location-levels/batch", {
      update: many(MAX_LOCKED_ITEMS + 1),
    });
    await expect(stockWriteItems(over.req)).rejects.toMatchObject({
      type: "invalid_data",
      message: expect.stringContaining(String(MAX_LOCKED_ITEMS)),
    });
    expect(over.asked).toEqual([]);
    // Level ids count too; the same id many times is one name.
    await expect(
      items("POST", "/admin/inventory-items/location-levels/batch", {
        delete: Array.from({ length: MAX_LOCKED_ITEMS + 1 }, (_, i) => `ilev_${i}`),
      }),
    ).rejects.toMatchObject({ type: "invalid_data" });
    const same = Array.from({ length: MAX_LOCKED_ITEMS + 50 }, () => ({ inventory_item_id: A }));
    expect(
      await items("POST", "/admin/inventory-items/location-levels/batch", { update: same }),
    ).toEqual([A]);
    const atCap = request("POST", "/admin/inventory-items/location-levels/batch", {
      update: many(MAX_LOCKED_ITEMS),
    });
    expect(await stockWriteItems(atCap.req)).toEqual([]);
    expect(atCap.asked[0]).toHaveLength(MAX_LOCKED_ITEMS);
  });
});
