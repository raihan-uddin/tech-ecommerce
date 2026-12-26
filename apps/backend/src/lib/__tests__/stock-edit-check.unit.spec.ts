import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { FetchError } from "@medusajs/js-sdk";
import { errorText, stockNow } from "../../admin/lib/sdk";
import { ambiguousLocationMessage } from "../stock-count";
import {
  checkStockEdit,
  StockChangedError,
  stockChangedMessage,
  STOCK_QUANTITY_MESSAGE,
} from "../stock-edit-check";

const LEVEL = "/admin/inventory-items/iitem_1/location-levels/sloc_1";

/** What the check passes on, for a stock of 7 at `sloc_1` and no level elsewhere. */
async function run(url: string, body: unknown, method = "POST") {
  const inventory = {
    listInventoryLevels: async (at: { location_id: string }) =>
      at.location_id === "sloc_1" ? [{ stocked_quantity: 7 }] : [],
  };
  const req = { method, originalUrl: url, body, scope: { resolve: () => inventory } };
  const passed: unknown[] = [];
  await checkStockEdit(
    req as unknown as MedusaRequest,
    {} as MedusaResponse,
    ((err?: unknown) => passed.push(err)) as never,
  );
  expect(passed).toHaveLength(1);
  return passed[0] as { message: string; status?: number } | undefined;
}

describe("checkStockEdit (issue 1813)", () => {
  it("a quantity is a whole number from 0 to 1,000,000, alone or in a list", async () => {
    for (const ok of [0, 12, 1_000_000]) {
      expect(await run(LEVEL, { stocked_quantity: ok })).toBeUndefined();
    }
    for (const bad of [-1, 2.5, 1_000_001, "5", null]) {
      const list = [{ location_id: "sloc_1", stocked_quantity: bad }];
      for (const [url, body] of [
        [LEVEL, { stocked_quantity: bad }],
        ["/admin/inventory-items/iitem_1/location-levels", list[0]],
        ["/admin/inventory-items/iitem_1/location-levels/batch", { create: list }],
        ["/admin/inventory-items/location-levels/batch", { update: list }],
        ["/admin/inventory-items", { location_levels: list }],
      ] as const) {
        expect([url, bad, (await run(url, body))?.message]).toEqual([
          url,
          bad,
          STOCK_QUANTITY_MESSAGE,
        ]);
      }
    }
  });

  it("the figure that was shown: the same writes, another is a 409 with the stock there is now", async () => {
    const same = { stocked_quantity: 3, expected_quantity: 7 };
    expect(await run(LEVEL, same)).toBeUndefined();
    // Medusa's own check of the body refuses fields it does not know.
    expect(same).toEqual({ stocked_quantity: 3 });
    expect(await run(LEVEL, { stocked_quantity: 3, expected_quantity: 10 })).toMatchObject({
      status: 409,
      message: stockChangedMessage(7),
    });
    expect(await run(LEVEL, { stocked_quantity: 3, expected_quantity: "7" })).toMatchObject({
      message: expect.stringContaining("expected_quantity must be a number"),
    });
    // No level there: Medusa answers.
    const other = LEVEL.replace("sloc_1", "sloc_2");
    expect(await run(other, { stocked_quantity: 3, expected_quantity: 7 })).toBeUndefined();
  });

  it("leaves other requests alone", async () => {
    expect(await run("/admin/reservations", { stocked_quantity: -1 })).toBeUndefined();
    expect(await run(LEVEL, undefined)).toBeUndefined();
    expect(await run(LEVEL, { stocked_quantity: -1 }, "GET")).toBeUndefined();
  });
});

describe("the admin knows these messages (issue 1813)", () => {
  it("has them in বাংলা, and reads the new figure from the 409", () => {
    const changed = new FetchError(new StockChangedError(7).message, "Conflict", 409);
    expect(stockNow(changed)).toBe(7);
    expect(errorText(changed).bn).toContain("এখন 7টি আছে");
    // Only that refusal: another 409, or the same words with another status, is not a new figure.
    expect(stockNow(new FetchError("Try again in a moment.", "Conflict", 409))).toBeNull();
    expect(stockNow(new FetchError(stockChangedMessage(7), "Bad Request", 400))).toBeNull();

    const twice = new FetchError(ambiguousLocationMessage(4, "Show room"), "Bad Request", 400);
    expect(errorText(twice).bn).toMatch(/^লাইন 4: "Show room" নামে একাধিক লোকেশন আছে/);
    const quantity = new FetchError(STOCK_QUANTITY_MESSAGE, "Bad Request", 400);
    expect(errorText(quantity).bn).toMatch(/পূর্ণ সংখ্যা/);
  });
});
