import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as builderMetrics } from "../src/app/api/builder/metrics/route.ts";
import { POST as notFound } from "../src/app/api/not-found/route.ts";

// The two anonymous beacons (404 log, issue 517; builder counter, issue 569) are passed on to the
// backend only when one of our own pages sent them as JSON (issue 1637): another website cannot
// add to the counts through its visitors. Whatever arrives, the answer is the same empty 204.

vi.mock("../src/lib/env.ts", () => ({
  serverEnv: () => ({ MEDUSA_BACKEND_URL: "http://backend.test", MEDUSA_PUBLISHABLE_KEY: "pk" }),
}));

const forwarded = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
  async () => new Response(null, { status: 204 }),
);

const routes = [
  {
    name: "/api/builder/metrics",
    post: builderMetrics,
    body: { kind: "cctv", event: "start" },
    to: "http://backend.test/store/builder/metrics",
  },
  {
    name: "/api/not-found",
    post: notFound,
    body: { path: "/no-such-page" },
    to: "http://backend.test/store/not-found",
  },
];

describe.each(routes)("$name", ({ name, post, body, to }) => {
  const send = (headers: Record<string, string>) => {
    const json = JSON.stringify(body);
    return post(
      new Request(`https://shop.test${name}`, {
        method: "POST",
        headers: { "content-length": String(json.length), ...headers },
        body: json,
      }),
    );
  };
  const own = { "content-type": "application/json", "sec-fetch-site": "same-origin" };

  beforeEach(() => {
    forwarded.mockClear();
    vi.stubGlobal("fetch", forwarded);
  });

  it("passes on JSON from one of our own pages", async () => {
    for (const headers of [own, { ...own, "content-type": "application/json; charset=utf-8" }]) {
      forwarded.mockClear();
      const res = await send(headers);
      expect([res.status, await res.text()]).toEqual([204, ""]);
      expect(forwarded).toHaveBeenCalledTimes(1);
      expect(forwarded.mock.calls[0]![0]).toBe(to);
      expect(JSON.parse(forwarded.mock.calls[0]![1].body as string)).toEqual(body);
    }
  });

  it.each([
    ["another website", { ...own, "sec-fetch-site": "cross-site" }],
    ["another site of the same owner", { ...own, "sec-fetch-site": "same-site" }],
    ["an address typed or opened by the user", { ...own, "sec-fetch-site": "none" }],
    ["a client that does not say where it is", { "content-type": "application/json" }],
    ["text/plain (a form or a plain beacon)", { ...own, "content-type": "text/plain" }],
    ["no content type", { "sec-fetch-site": "same-origin" }],
  ])("drops %s with the same empty answer", async (_, headers) => {
    const res = await send(headers);
    expect([res.status, await res.text()]).toEqual([204, ""]);
    expect(forwarded).not.toHaveBeenCalled();
  });
});
