import type { MedusaResponse } from "@medusajs/framework/http";

/**
 * For a middleware that holds a lock around the handlers behind it: runs `go` (usually `next`) and
 * resolves once the request is answered, or after `maxMs` even if no handler ever answers.
 */
export const untilAnswered = (res: MedusaResponse, maxMs: number, go: () => void) =>
  new Promise<void>((resolve) => {
    const cap = setTimeout(resolve, maxMs);
    cap.unref();
    const end = res.end.bind(res) as (...args: unknown[]) => MedusaResponse;
    res.end = ((...args: unknown[]) => {
      const out = end(...args);
      clearTimeout(cap);
      resolve();
      return out;
    }) as typeof res.end;
    go();
  });
