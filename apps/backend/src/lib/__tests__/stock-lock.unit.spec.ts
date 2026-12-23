import type { MedusaContainer } from "@medusajs/framework/types";
import { STOCK_BUSY_MESSAGE, StockBusyError, withStockLock } from "../stock-lock";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A locking module with one key per `execute`, as withStockLock uses it: taking a key costs a
 * round trip (as with Redis), a taken key is waited for, and the wait gives up after `waitMs`.
 */
function fakeLocking(waitMs = 300) {
  const held = new Set<string>();
  const taken: string[] = [];
  const timeouts: number[] = [];
  const execute = async <T>(
    key: string,
    job: () => Promise<T>,
    args?: { timeout?: number },
  ): Promise<T> => {
    timeouts.push(args?.timeout ?? -1);
    const deadline = Date.now() + waitMs;
    for (;;) {
      await sleep(2);
      if (!held.has(key)) break;
      if (Date.now() > deadline) throw new Error("Timed-out acquiring lock.");
    }
    held.add(key);
    taken.push(key);
    try {
      return await job();
    } finally {
      held.delete(key);
    }
  };
  const container = { resolve: () => ({ execute }) } as unknown as MedusaContainer;
  return { container, held, taken, timeouts };
}

describe("withStockLock (issue 1622)", () => {
  it("takes each item once, in sorted order, and holds them all while the job runs", async () => {
    const { container, held, taken } = fakeLocking();
    const result = await withStockLock(container, ["iitem_b", "iitem_a", "iitem_b"], async () => {
      expect([...held].sort()).toEqual(["iitem_a", "iitem_b"]);
      return "done";
    });
    expect(result).toBe("done");
    expect(taken).toEqual(["iitem_a", "iitem_b"]);
    expect(held.size).toBe(0);
  });

  it("writes naming the same items in opposite order both finish, one after the other", async () => {
    const { container } = fakeLocking();
    let running = 0;
    const job = async () => {
      expect(++running).toBe(1);
      await sleep(20);
      running--;
      return true;
    };
    const done = await Promise.all([
      withStockLock(container, ["iitem_a", "iitem_b"], job),
      withStockLock(container, ["iitem_b", "iitem_a"], job),
    ]);
    expect(done).toEqual([true, true]);
  });

  it("an item that stays locked: StockBusyError (409, try again), the job never runs", async () => {
    const { container, held } = fakeLocking(30);
    held.add("iitem_b");
    const job = jest.fn(async () => true);
    const err = await withStockLock(container, ["iitem_a", "iitem_b"], job).catch((e) => e);
    expect(err).toBeInstanceOf(StockBusyError);
    expect(err).toMatchObject({ status: 409, statusCode: 409, expose: true });
    expect(err.message).toBe(STOCK_BUSY_MESSAGE);
    expect(job).not.toHaveBeenCalled();
    expect([...held]).toEqual(["iitem_b"]); // iitem_a was given back
  });

  it("an error of the job is passed on as it is, and the items are released", async () => {
    const { container, held } = fakeLocking();
    const boom = new Error("boom");
    await expect(
      withStockLock(container, ["iitem_a"], async () => {
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect(held.size).toBe(0);
  });

  it("the wait is for all items together: time spent on one is taken off the next", async () => {
    const { container, held, timeouts } = fakeLocking(5000);
    held.add("iitem_a");
    setTimeout(() => held.delete("iitem_a"), 1200);
    await withStockLock(container, ["iitem_a", "iitem_b", "iitem_c"], async () => true);
    // 3 s to begin with; about 1.2 s went on the first item; taking a free item costs nothing.
    expect(timeouts).toEqual([3, 2, 2]);
  });

  it("no items: the job runs without a lock", async () => {
    const { container, taken } = fakeLocking();
    expect(await withStockLock(container, [], async () => 1)).toBe(1);
    expect(taken).toEqual([]);
  });
});
