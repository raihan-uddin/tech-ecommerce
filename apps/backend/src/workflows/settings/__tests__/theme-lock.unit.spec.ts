import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError } from "@medusajs/framework/utils";
import { THEME_LOCK_BUSY } from "../../../lib/theme-history";
import { withThemeLock } from "../theme-history";

// Issue 1420: the theme lock is tried, not waited on, so a waiting caller never holds a pool
// connection; it gives up with CONFLICT (409) after the wait.

/** A fake PG_CONNECTION whose try-lock answers from `answers` (then true). */
function fakePg(answers: boolean[]) {
  const calls = { transactions: 0, open: 0, maxOpen: 0 };
  const pg = {
    async transaction<T>(fn: (trx: unknown) => Promise<T>) {
      calls.transactions++;
      calls.open++;
      calls.maxOpen = Math.max(calls.maxOpen, calls.open);
      try {
        return await fn({
          raw: async (sql: string) => {
            expect(sql).toMatch(/pg_try_advisory_xact_lock/);
            return { rows: [{ locked: answers.length ? answers.shift() : true }] };
          },
        });
      } finally {
        calls.open--;
      }
    },
  };
  const container = { resolve: () => pg } as unknown as MedusaContainer;
  return { container, calls };
}

describe("withThemeLock", () => {
  it("runs the work once the lock is free, releasing the connection between tries", async () => {
    const { container, calls } = fakePg([false, false]);
    const work = jest.fn(async () => "done");
    expect(await withThemeLock(container, work, 5_000)).toBe("done");
    expect(work).toHaveBeenCalledTimes(1);
    expect(calls.transactions).toBe(3);
    expect(calls.maxOpen).toBe(1);
  });

  it("answers CONFLICT without running the work when the lock stays taken", async () => {
    const { container } = fakePg(Array(1000).fill(false));
    const work = jest.fn(async () => "done");
    const started = Date.now();
    const error = await withThemeLock(container, work, 300).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MedusaError);
    expect((error as MedusaError).type).toBe(MedusaError.Types.CONFLICT);
    expect((error as MedusaError).message).toBe(THEME_LOCK_BUSY);
    expect(work).not.toHaveBeenCalled();
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("passes the work's error through (the transaction rolls back and frees the lock)", async () => {
    const { container, calls } = fakePg([]);
    await expect(
      withThemeLock(container, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(calls.open).toBe(0);
  });
});
