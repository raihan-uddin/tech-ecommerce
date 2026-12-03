jest.mock("../stock-state", () => ({ getStockState: jest.fn() }));

import { addStoreStock } from "../store-stock";
import { getStockState } from "../stock-state";

function run(body: unknown) {
  const logger = { error: jest.fn(), warn: jest.fn() };
  const req = { scope: { resolve: () => logger } } as never;
  const sent: { status: number; body: unknown }[] = [];
  let status = 200;
  const res = {
    status(code: number) {
      status = code;
      return res;
    },
    json(b: unknown) {
      sent.push({ status, body: b });
      return res;
    },
  };
  addStoreStock(req, res as never, () => undefined);
  res.json(body);
  return { sent, logger };
}

const flush = () => new Promise((r) => setImmediate(r));

describe("store stock middleware (#182)", () => {
  it("adds stock_state and strips inventory_quantity", async () => {
    (getStockState as jest.Mock).mockResolvedValue({
      p1: { stock_state: "in", variants: { v1: { stock_state: "in" } } },
    });
    const { sent } = run({
      product: { id: "p1", variants: [{ id: "v1", inventory_quantity: 9 }] },
    });
    await flush();
    expect(sent).toEqual([
      {
        status: 200,
        body: {
          product: { id: "p1", stock_state: "in", variants: [{ id: "v1", stock_state: "in" }] },
        },
      },
    ]);
  });

  it("responds 503 (never a list without stock states) when the lookup fails", async () => {
    (getStockState as jest.Mock).mockRejectedValue(new Error("db down"));
    const { sent, logger } = run({ products: [{ id: "p1", variants: [] }] });
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.status).toBe(503);
    expect(JSON.stringify(sent[0]!.body)).not.toContain("p1");
    expect(logger.error).toHaveBeenCalled();
  });
});
