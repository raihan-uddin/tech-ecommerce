import "server-only";
import { createHash } from "node:crypto";

// The same add sent twice adds once (issue 1832). Kept in the memory of this process, for seconds:
// it relies on a shop running ONE storefront process (infra/compose.prod.yaml). With several, or
// after a restart, a repeat counts as a second add, which the shopper sees in the cart.

/** How long a finished add is remembered for its form's id. */
const KEEP_MS = 30_000;
/** How long a repeat waits for the first; after that it runs itself. */
const WAIT_MS = 10_000;
const MAX = 1_000;

interface Run<T> {
  /** The cart cookie the first one came with. */
  cart: string | undefined;
  at: number;
  answer: Promise<T>;
}
const runs = new Map<string, Run<{ id: string }>>();

/** The id of lib/form-once.ts: 128 random bits. It can stand for a cart, so nothing less will do. */
export const onceId = (value: unknown): string | null =>
  typeof value === "string" && /^[0-9a-f]{32}$/.test(value) ? value : null;

/**
 * Runs `add`, or answers with the cart of the same add (`what`) that is running or has just run.
 *
 * With the form's id: for 30 seconds, and for the same browser only, which has the cart cookie
 * that the first one had or got (or still none). Without an id (no JavaScript): only on the same
 * cart and while the first is still running. Always for the same `session` (the customer's token)
 * only: the backend checks whose cart it is, and a repeat does not get there. A failed add is
 * forgotten at once; who waited for it gets the same error. Never log the id or the session.
 */
export async function addOnce<T extends { id: string }>(
  {
    id,
    cart,
    session,
    what,
  }: { id: string | null; cart: string | undefined; session?: string; what: string },
  add: () => Promise<T>,
): Promise<T> {
  if (!id && !cart) return add();
  // Hashed: no session stays in memory.
  const key = createHash("sha256")
    .update(JSON.stringify([id, id ? null : cart, session, what]))
    .digest("base64");
  const first = runs.get(key) as Run<T> | undefined;
  if (first && Date.now() - first.at < KEEP_MS) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(resolve, WAIT_MS, null);
    });
    const answer = await Promise.race([first.answer, late]).finally(() => clearTimeout(timer));
    if (answer && (cart === first.cart || cart === answer.id)) return answer;
    return add();
  }
  const run: Run<T> = { cart, at: Date.now(), answer: add() };
  forgetOld();
  runs.delete(key);
  runs.set(key, run);
  const forget = () => {
    if (runs.get(key) === run) runs.delete(key);
  };
  run.answer.then(id ? undefined : forget, forget);
  return run.answer;
}

/** Oldest first, as a Map keeps them. */
function forgetOld() {
  for (const [key, run] of runs) {
    if (runs.size < MAX && Date.now() - run.at < KEEP_MS) return;
    runs.delete(key);
  }
}
