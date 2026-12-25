import type { EventEmitter } from "node:events";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { searchGathered } from "../../src/lib/search/gather";
import { flushRevalidation } from "../../src/lib/storefront-revalidate";

/**
 * Product and stock writes tell the storefront later: a subscriber runs after the write returns and
 * marks the product, the gatherer writes the search index a moment later (issue 2105) and then
 * queues a call for REVALIDATE_DELAY_MS. `settle()` waits until the calls of all earlier writes
 * have been answered, so a test can clear its record without one landing in a later step, and can
 * count calls knowing that none is still on its way.
 *
 * Call it in `beforeAll` (subscribers are registered by then) and `restore()` in `afterAll`.
 * Not covered: work a route starts by itself without waiting (`void refreshStockStates` after a
 * stock settings save).
 */
export function trackRevalidations(container: MedusaContainer, timeoutMs = 15_000) {
  const bus = container.resolve(Modules.EVENT_BUS) as unknown as { eventEmitter_: EventEmitter };
  const running = new Map<Promise<unknown>, string>();
  for (const name of bus.eventEmitter_.eventNames()) {
    for (const listener of bus.eventEmitter_.listeners(name)) {
      bus.eventEmitter_.off(name, listener as () => void);
      bus.eventEmitter_.on(name, (...args) => {
        const run = Promise.resolve(listener(...args)).finally(() => running.delete(run));
        running.set(run, String(name));
      });
    }
  }
  const fetches = jest.spyOn(globalThis, "fetch");

  async function settle() {
    let waitingFor = () => "";
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`settle: still waiting for ${waitingFor()} after ${timeoutMs} ms`)),
        timeoutMs,
      );
    });
    const steps = async () => {
      await new Promise((r) => setImmediate(r)); // the bus emits a released event on the next tick
      waitingFor = () => `the subscribers of ${[...new Set(running.values())].join(", ")}`;
      while (running.size) await Promise.all(running.keys());
      // Only waits: the gatherer has to run by itself, as in the shop.
      waitingFor = () => "the search gatherer (products are still marked)";
      while (!(await searchGathered())) await new Promise((r) => setTimeout(r, 20));
      waitingFor = () => "the flush of the queued revalidations";
      await flushRevalidation();
      waitingFor = () => "the answers to calls already sent";
      await Promise.allSettled(fetches.mock.results.map((r) => r.value));
    };
    try {
      await Promise.race([steps(), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }
  return { settle, restore: () => fetches.mockRestore() };
}
