import { afterEach, describe, expect, it, vi } from "vitest";
import { productExists } from "../src/lib/product-exists.ts";

describe("productExists (issue 1482)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("asks the Store API for the handle only, uncached", async () => {
    const fetch = vi.fn(async () => Response.json({ products: [{ id: "prod_1" }] }));
    vi.stubGlobal("fetch", fetch);
    expect(await productExists("hikvision-ipc2102-4mp")).toBe(true);
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.pathname).toBe("/store/products");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      handle: "hikvision-ipc2102-4mp",
      fields: "id",
      limit: "1",
    });
    expect(init.cache).toBe("no-store");
  });

  it("is false only when the backend says there is none", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ products: [] })),
    );
    expect(await productExists("no-such-page")).toBe(false);
  });

  it("is null when the backend cannot answer: the page decides", async () => {
    const answers = [
      async () => new Response(null, { status: 503 }),
      async () => Response.json({ message: "?" }),
      async () => {
        throw new Error("ECONNREFUSED");
      },
    ];
    for (const answer of answers) {
      vi.stubGlobal("fetch", vi.fn(answer));
      expect(await productExists("x")).toBeNull();
    }
  });
});
