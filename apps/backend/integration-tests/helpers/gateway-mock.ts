import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type MockRequest = {
  method: string;
  /** Path and query, as the gateway's documents write it. */
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage["headers"];
  body: string;
};

/** What the mock gateway answers: a JSON body, or how it fails to answer. */
export type MockAnswer =
  | { json: unknown; status?: number }
  /** The connection is dropped: the caller sees "no answer" at once. */
  | "drop"
  /** Nothing is sent back: the caller times out (after `hangMs` here, 30 s in production). */
  | "hang";

/**
 * A payment gateway on this machine, for tests. A real HTTP server on a free local port answers
 * every request the code under test sends to one of `origins` (the gateway's sandbox or live
 * host); nothing leaves the machine and the production code has no test switch. `handler` plays
 * the gateway from its documents; `requests` is everything it was sent.
 */
export async function mockGateway(
  origins: string[],
  handler: (req: MockRequest) => MockAnswer | Promise<MockAnswer>,
  { hangMs = 200 } = {},
) {
  const requests: MockRequest[] = [];
  /** The gateway hosts the code under test called, in order (sandbox or live). */
  const hosts: string[] = [];
  /** Calls in flight, so a hanging gateway can time them out early. */
  const inFlight = new Set<AbortController>();
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      void (async () => {
        const url = new URL(req.url ?? "/", "http://mock");
        const seen: MockRequest = {
          method: req.method ?? "GET",
          path: url.pathname,
          query: url.searchParams,
          headers: req.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        };
        requests.push(seen);
        const answer = await handler(seen);
        if (answer === "drop") return void req.socket.destroy();
        if (answer === "hang") {
          // The caller's own 30 s timeout, cut short so tests stay fast.
          const waiting = [...inFlight];
          return void setTimeout(() => waiting.forEach((c) => c.abort()), hangMs).unref();
        }
        res.writeHead(answer.status ?? 200, { "content-type": "application/json" });
        res.end(JSON.stringify(answer.json));
      })();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Beside another gateway: a second spy is the same mock, so what it does now is asked next.
  const now = global.fetch;
  const realFetch = (jest.isMockFunction(now) && now.getMockImplementation()) || now;
  const spy = jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const origin = origins.find((o) => url.startsWith(o));
    if (!origin) return realFetch(input, init);
    hosts.push(origin);
    const timeout = new AbortController();
    inFlight.add(timeout);
    try {
      return await realFetch(local + url.slice(origin.length), {
        ...init,
        signal: AbortSignal.any([...(init?.signal ? [init.signal] : []), timeout.signal]),
      });
    } catch (err) {
      if (!timeout.signal.aborted) throw err;
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    } finally {
      inFlight.delete(timeout);
    }
  });

  return {
    requests,
    hosts,
    /** The requests sent to a path ending in `suffix`. */
    sent: (suffix: string) => requests.filter((r) => r.path.endsWith(suffix)),
    async close() {
      spy.mockRestore();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
