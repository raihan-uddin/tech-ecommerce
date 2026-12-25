import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { DistributedTransaction, TransactionOrchestrator } from "@medusajs/framework/orchestration";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { checkRedis } from "./redis-check";

/**
 * Cart and checkout while Redis is not reachable (issue 1797). Carts and stock are changed under
 * locks in Redis, and an order is never placed without them. Medusa waits for a lost Redis for as
 * long as it is away and then goes on with the order, long after the shopper has left. Instead:
 *
 * 1. Before a cart request starts, Redis must answer. A short outage is waited out; after
 *    LIMIT_MS the shopper is told to try again and nothing was started.
 * 2. Lost before the request has the cart's lock: the same answer, and from that moment the
 *    request can take no lock, so it cannot go on later (src/modules/locking-redis).
 * 3. Lost while an order is being made: with the stock reserved the order is finished, and what
 *    only needs Redis for bookkeeping (events, workflow checkpoints, giving locks back) is done
 *    when Redis is back. Without the stock lock the order is undone and the shopper told so.
 */
const LIMIT_MS = 5000;
const POLL_MS = 500;
/** How long work left over from an outage is kept (the longest lock lasts two minutes). */
const KEEP_MS = 60 * 60_000;

/** `message` is a fallback in both languages: the storefront shows its own text for `code`. */
export const TRY_AGAIN = {
  type: "unexpected_state",
  code: "try_again",
  message: "Please try again in a moment. / একটু পরে আবার চেষ্টা করুন।",
};

export type ShopperRequest = {
  id: string;
  deadline: number;
  /** Redis stopped answering during this request; stays true. */
  lost: boolean;
  /** The shopper was told to try again. */
  gaveUp: boolean;
  /** Has held a cart lock; `holding`: the ones it holds now; `waiting`: asking for one now. */
  locked: boolean;
  holding: Set<string>;
  waiting: number;
  /** Keys this request has already worked under with `locking.execute` (stock). */
  executed: Set<string>;
  /** Resolves when `lost` becomes true. */
  whenLost: Promise<void>;
  /** The left-over work, one after another. */
  later: Promise<unknown>;
  warn: (message: string) => void;
};

const requests = new AsyncLocalStorage<ShopperRequest>();
/** The shopper's cart request this code runs for, if any. */
export const shopperRequest = () => requests.getStore();

const sleep = (ms: number) => new Promise<void>((resolve) => void setTimeout(resolve, ms).unref());

/** Whole seconds left before the shopper gets an answer, at least one. */
export const timeLeft = (shopper: ShopperRequest) =>
  Math.max(1, Math.ceil((shopper.deadline - Date.now()) / 1000));

/** Runs `work` when Redis is back, after everything this request left over before. */
function whenBack(shopper: ShopperRequest, work: () => Promise<unknown>) {
  const until = Date.now() + KEEP_MS;
  shopper.later = shopper.later
    .then(async () => {
      while ((await checkRedis()) === "down") {
        if (Date.now() > until) throw new Error("Redis stayed away");
        await sleep(POLL_MS / 2);
      }
      await work();
    })
    .catch((err: Error) => shopper.warn(`Not done after the Redis outage: ${err.message}`));
}

/**
 * Runs Redis work that a shopper's request need not wait for. While Redis answers: as usual. Once
 * it is lost: the request goes on without it (undefined) and the work is done when Redis is back.
 */
export async function afterRedisIfLost<T>(work: () => Promise<T>): Promise<T | undefined> {
  const shopper = requests.getStore();
  if (!shopper) return work();
  if (shopper.lost) return void whenBack(shopper, work);
  const running = work();
  const done = await Promise.race([
    running.then((value) => ({ value })),
    shopper.whenLost.then(() => undefined),
  ]);
  if (done) return done.value;
  // Already sent to Redis: it goes on by itself, or fails when the connection gives up.
  shopper.later = Promise.allSettled([shopper.later, running]);
  return undefined;
}

/**
 * For work that goes on after a failed step, leaving out what failed: during an outage the step
 * failed for want of Redis, not because of its content, so the whole request is to be tried again.
 * `note`: what to leave in the log first.
 */
export function stopIfRedisLost(note?: () => void) {
  if (requests.getStore()?.lost) {
    note?.();
    throw new MedusaError(MedusaError.Types.CONFLICT, "Redis stopped answering.");
  }
}

type Checkpoint = { flow: { state: string } };
type Storage = {
  save(key: string, data: Checkpoint, ...rest: unknown[]): Promise<Checkpoint>;
};
const FINISHED = new Set(["done", "failed", "reverted"]);
const wrapped = new WeakSet<Storage>();

/**
 * Medusa saves every step of placing an order in Redis, and stops in the middle, undoing nothing,
 * when that fails. The steps run in this process and need no saved copy, so a shopper's request
 * goes on without it; the last save, which clears the copy away, is done when Redis is back.
 */
function keepGoingWithoutCheckpoints() {
  const storage = (DistributedTransaction as unknown as { keyValueStore: Storage }).keyValueStore;
  if (wrapped.has(storage)) return;
  wrapped.add(storage);
  const save = storage.save.bind(storage);
  storage.save = async (key, data, ...rest) => {
    const shopper = requests.getStore();
    if (!shopper) return save(key, data, ...rest);
    if (!shopper.lost) {
      const saving = save(key, data, ...rest);
      const saved = await Promise.race([saving, shopper.whenLost.then(() => undefined)]);
      if (saved) return saved;
      saving.catch(() => undefined);
    }
    if (FINISHED.has(data.flow.state)) {
      whenBack(shopper, async () => {
        try {
          await save(key, data, ...rest);
        } catch (err) {
          // "Already finished": there was no copy to clear away.
          if (!TransactionOrchestrator.isExpectedError(err as Error)) throw err;
        }
      });
    }
    return data;
  };
}

/** On every request that changes a cart or places an order. */
export async function cartNeedsRedis(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (req.method === "GET" || !process.env.REDIS_URL) return next();
  const deadline = Date.now() + LIMIT_MS;
  const refuse = () => void res.status(503).json(TRY_AGAIN);
  while ((await checkRedis()) === "down") {
    if (Date.now() >= deadline - POLL_MS) return refuse();
    await sleep(POLL_MS / 2);
  }
  keepGoingWithoutCheckpoints();

  let lose = () => undefined as void;
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  const shopper: ShopperRequest = {
    id: `shopper:${randomUUID()}`,
    deadline,
    lost: false,
    gaveUp: false,
    locked: false,
    holding: new Set(),
    waiting: 0,
    executed: new Set(),
    whenLost: new Promise((resolve) => (lose = resolve)),
    later: Promise.resolve(),
    warn: (message) => logger.warn(message),
  };

  const json = res.json.bind(res);
  let answered = false;
  res.json = (body: unknown) => {
    // The shopper has their answer; what the stopped request says now goes nowhere.
    if (shopper.gaveUp) return res;
    answered = true;
    // Without the stock lock Medusa answers "Timed-out acquiring lock". A 409 of our own cart
    // guards ("already paid", src/lib/cart-owner.ts) is the real answer and stays.
    const ours = (body as { type?: unknown } | null)?.type === "not_allowed";
    if (shopper.lost && ((res.statusCode === 409 && !ours) || res.statusCode >= 500)) {
      res.status(503);
      return json(TRY_AGAIN);
    }
    return json(body);
  };

  const watch = async () => {
    const end = Date.now() + 3 * 60_000;
    while (Date.now() < end) {
      await sleep(POLL_MS);
      if (answered || res.headersSent) return;
      const down = (await checkRedis()) === "down";
      if (answered || res.headersSent) return;
      if (down && !shopper.lost) {
        shopper.lost = true;
        lose();
      }
      const stuck = !shopper.locked || (shopper.waiting > 0 && !shopper.holding.size);
      if (down && stuck && Date.now() >= deadline) {
        shopper.gaveUp = true;
        res.status(503);
        json(TRY_AGAIN);
        return;
      }
    }
  };
  watch().catch((err: Error) => logger.warn(`Redis watch of a cart request: ${err.name}`));
  requests.run(shopper, () => next());
}
