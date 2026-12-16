/**
 * Waits for `work`, but no longer than `ms`: the proxy's lists (redirects, top categories) must
 * never hold a request while the backend is slow (issue 1306). The work itself keeps running.
 */
export function waitAtMost(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work.then(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
