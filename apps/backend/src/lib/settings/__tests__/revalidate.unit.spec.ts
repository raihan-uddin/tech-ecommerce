import { createHmac } from "node:crypto";
import { revalidateStorefront } from "../revalidate";

const logger = { warn: jest.fn() } as never;

describe("storefront revalidation (#367, ADR 0006)", () => {
  it("POSTs the tags signed as the storefront verifies them", async () => {
    const fetchFn = jest.fn(async () => new Response(null, { status: 200 }));
    const ok = await revalidateStorefront(
      ["settings"],
      logger,
      { STOREFRONT_URL: "https://shop.example", REVALIDATE_SECRET: "s3cret" },
      fetchFn as never,
    );
    expect(ok).toBe(true);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("https://shop.example/api/revalidate");
    const headers = init.headers as Record<string, string>;
    const body = init.body as string;
    expect(JSON.parse(body)).toEqual({ tags: ["settings"] });
    const expected =
      "sha256=" +
      createHmac("sha256", "s3cret")
        .update(`${headers["x-revalidate-timestamp"]}.${body}`)
        .digest("hex");
    expect(headers["x-revalidate-signature"]).toBe(expected);
  });

  it("calls the internal address when one is set; the public one is for links only", async () => {
    const fetchFn = jest.fn(async () => new Response(null, { status: 200 }));
    await revalidateStorefront(
      ["settings"],
      logger,
      {
        STOREFRONT_URL: "https://shop.example",
        STOREFRONT_INTERNAL_URL: "http://storefront:3000",
        REVALIDATE_SECRET: "s3cret",
      },
      fetchFn as never,
    );
    const [url] = fetchFn.mock.calls[0] as unknown as [URL];
    expect(String(url)).toBe("http://storefront:3000/api/revalidate");
  });

  it("skips without config and never throws on network errors", async () => {
    expect(await revalidateStorefront(["settings"], logger, {}, jest.fn() as never)).toBe(false);
    const failing = jest.fn(async () => {
      throw new Error("down");
    });
    expect(
      await revalidateStorefront(
        ["settings"],
        logger,
        { STOREFRONT_URL: "https://shop.example", REVALIDATE_SECRET: "x" },
        failing as never,
      ),
    ).toBe(false);
  });
});
