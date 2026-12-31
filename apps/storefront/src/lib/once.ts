import "server-only";
import { createHash } from "node:crypto";

// The same add sent twice adds once (issue 1832). Kept in the memory of this process, for seconds:
// it relies on a shop running ONE storefront process (infra/compose.prod.yaml). With several, or
// after a restart, a repeat counts as a second add, which the shopper sees in the cart.

/** How long a finished add is remembered for its id. */
const KEEP_MS = 30_000;
/**
 * How long a repeat waits for the first, by default; after that it runs itself. Longer than the 20
 * seconds a cart change can wait in the backend for its turn (issue 1999), so the first has its
 * answer by then.
 */
export const WAIT_MS = 25_000;
const MAX = 1_000;

interface Run {
  /** The cart cookie the first one came with. */
  cart: string | undefined;
  /** Forgotten after this. */
  until: number;
  /** The id only: a whole cart is large and can hold a name and an address. */
  answer: Promise<{ id: string; note: unknown }>;
}
const runs = new Map<string, Run>();

/** The id of lib/form-once.ts: 128 random bits. It can stand for a cart, so nothing less will do. */
export const onceId = (value: unknown): string | null =>
  typeof value === "string" && /^[0-9a-f]{32}$/.test(value) ? value : null;

/**
 * Runs `add`, or answers with the cart of the same add (`what`) that is running or has just run,
 * which `read` gets anew by its id. `note`: what a repeat has to say as well, such as the lines that
 * were left out; kept in memory, so short and nothing about the customer.
 *
 * With an id: for 30 seconds after it is done, and for the same browser only, which has the cart cookie
 * that the first one had or got (or still none). Without an id (no JavaScript): only on the same
 * cart and while the first is still running. Always for the same `session` (the customer's token)
 * only: the backend checks whose cart it is, and a repeat does not get there. A failed add is
 * forgotten at once; who waited for it gets the same error. Never log the id or the session.
 *
 * `neverAgain`: `add` sends something that works once. A repeat then never runs it: it gets the
 * first one's answer, its error too, or fails when there is none for it.
 */
export async function addOnce<T extends { id: string }, N = undefined>(
  {
    id,
    cart,
    session,
    what,
    waitMs = WAIT_MS,
    neverAgain = false,
  }: {
    id: string | null;
    cart: string | undefined;
    session?: string;
    what: string;
    /** An add of many lines takes longer. */
    waitMs?: number;
    neverAgain?: boolean;
  },
  add: () => Promise<T>,
  read: (id: string, note: N) => Promise<T>,
  note?: (added: T) => N,
): Promise<T> {
  if (!id && !cart) return add();
  // Hashed: no session stays in memory.
  const key = createHash("sha256")
    .update(JSON.stringify([id, id ? null : cart, session, what]))
    .digest("base64");
  const first = runs.get(key);
  if (first && Date.now() < first.until) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(resolve, waitMs, null);
    });
    const answer = await Promise.race([first.answer, late]).finally(() => clearTimeout(timer));
    if (answer && (cart === first.cart || cart === answer.id)) {
      return read(answer.id, answer.note as N);
    }
    if (neverAgain) throw new Error("the first add has no answer for this repeat");
    return add();
  }
  const added = add();
  const run: Run = {
    cart,
    until: Date.now() + waitMs + KEEP_MS,
    answer: added.then((c) => ({ id: c.id, note: note?.(c) })),
  };
  forgetOld();
  runs.delete(key);
  runs.set(key, run);
  const forget = () => {
    if (runs.get(key) === run) runs.delete(key);
  };
  const keep = () => {
    run.until = Date.now() + KEEP_MS;
  };
  run.answer.then(id ? keep : forget, id && neverAgain ? keep : forget);
  return added;
}

/** Oldest first, as a Map keeps them. */
function forgetOld() {
  for (const [key, run] of runs) {
    if (runs.size < MAX && Date.now() < run.until) return;
    runs.delete(key);
  }
}
