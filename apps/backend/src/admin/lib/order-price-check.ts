// Medusa's pages for a staff order and an order edit save with one call, without a field for the
// Owner's reason. This asks for it between the server's answer and the page's.

/** A line below the limit, as `lib/order-price-guard.ts` on the server sends it. */
export type LowLine = { name: string; quantity: number; price: number; lowest_price: number };

/** Opens an edit of a staff order or of an order. */
const BEGIN = /^\/admin\/(draft-orders\/[^/]+\/edit|order-edits)$/;
const CONFIRM = /^\/admin\/(draft-orders\/[^/]+\/edit|order-edits\/[^/]+)\/confirm$/;

function isPost(path: RegExp, input: RequestInfo | URL, init?: RequestInit): boolean {
  const request = typeof Request !== "undefined" && input instanceof Request ? input : null;
  const method = init?.method ?? request?.method ?? "GET";
  if (method.toUpperCase() !== "POST") return false;
  const url = new URL(request ? request.url : String(input), window.location.href);
  return url.origin === window.location.origin && path.test(url.pathname);
}

async function lowLines(answer: Response): Promise<LowLine[] | null> {
  if (answer.status !== 409) return null;
  const body = (await answer
    .clone()
    .json()
    .catch(() => null)) as { code?: string; lines?: LowLine[] } | null;
  return body?.code === "below_margin" && Array.isArray(body.lines) ? body.lines : null;
}

/**
 * Watches Confirm while the page of an order is open. `ask` gets the lines that are too low and
 * returns the reason, or null when there is none. Then the page gets the refusal with the text of
 * `wentBack`, since the server's own text is for other staff, and the edit stays open. With a
 * reason the same call goes out once more with it. `fresh` is called after a save, and when another
 * edit starts: an earlier reason is not for the next one. Returns the undo.
 */
export function watchOrderPrices(
  ask: (lines: LowLine[]) => Promise<string | null>,
  wentBack: () => string,
  fresh: () => void,
): () => void {
  const before = window.fetch;
  let active = true;
  const watched: typeof fetch = async (input, init) => {
    let answer = await before.call(window, input, init);
    if (active && answer.ok && isPost(BEGIN, input, init)) fresh();
    if (!active || !isPost(CONFIRM, input, init)) return answer;
    // Again when a price or a cost changed while the dialog was open.
    for (let lines = await lowLines(answer); lines; lines = await lowLines(answer)) {
      const reason = await ask(lines);
      if (!reason) {
        return new Response(JSON.stringify({ ...(await answer.json()), message: wentBack() }), {
          status: answer.status,
          statusText: answer.statusText,
          headers: { "content-type": "application/json" },
        });
      }
      const headers = new Headers(init?.headers);
      headers.set("content-type", "application/json");
      const body = JSON.stringify({ below_margin_reason: reason });
      answer = await before.call(window, input, { ...init, headers, body });
    }
    if (answer.ok) fresh();
    return answer;
  };
  window.fetch = watched;
  return () => {
    active = false;
    // Something else may have wrapped it since: then ours stays below it and only passes on.
    if (window.fetch === watched) window.fetch = before;
  };
}
