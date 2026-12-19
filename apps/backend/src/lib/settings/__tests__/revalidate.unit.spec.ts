import { createHmac } from "node:crypto";
import { flushPurge } from "../../cloudflare-purge";
import { revalidateStorefront, THEME_REPURGE_MS } from "../revalidate";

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

  it("sends category paths and queues the storefront's purge URLs for Cloudflare (#23)", async () => {
    const env = {
      STOREFRONT_URL: "https://shop.example",
      REVALIDATE_SECRET: "s3cret",
      CF_ZONE_ID: "zone",
      CF_PURGE_TOKEN: "tok",
    };
    const purge = ["https://shop.example/abc", "https://shop.example/bn/abc"];
    const fetchFn = jest.fn(async () => Response.json({ purge }));
    await revalidateStorefront(
      { tags: ["product:abc"], paths: ["/cctv-camera"] },
      logger,
      env,
      fetchFn as never,
    );
    const [, init] = fetchFn.mock.calls[0] as unknown as [URL, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      tags: ["product:abc"],
      paths: ["/cctv-camera"],
    });

    const cf = jest.fn(async () => new Response("{}", { status: 200 }));
    expect(await flushPurge(env, cf as never)).toBe(1);
    expect(
      JSON.parse((cf.mock.calls[0] as unknown as [string, RequestInit])[1].body as string),
    ).toEqual({
      files: purge,
    });

    await revalidateStorefront(["settings"], logger, env, (async () =>
      Response.json({ purge: [] })) as never);
    await flushPurge(env, cf as never);
    expect(
      JSON.parse((cf.mock.calls[1] as unknown as [string, RequestInit])[1].body as string),
    ).toEqual({
      hosts: ["shop.example"],
    });

    // A theme publish (its own tag, issue 1454) purges the whole host too.
    await revalidateStorefront(["theme"], logger, env, (async () =>
      Response.json({ purge: [] })) as never);
    await flushPurge(env, cf as never);
    expect(
      JSON.parse((cf.mock.calls[2] as unknown as [string, RequestInit])[1].body as string),
    ).toEqual({
      hosts: ["shop.example"],
    });
  });

  it("a theme publish purges the shop host again 10 s later (stale page at the edge, issue 1454)", async () => {
    jest.useFakeTimers();
    try {
      const env = {
        STOREFRONT_URL: "https://shop.example",
        REVALIDATE_SECRET: "s3cret",
        CF_ZONE_ID: "zone",
        CF_PURGE_TOKEN: "tok",
      };
      const log = { warn: jest.fn(), info: jest.fn() } as never;
      const answer = (async () => Response.json({ purge: [] })) as never;
      const cf = jest.fn(async () => new Response("{}", { status: 200 }));
      await revalidateStorefront(["theme"], log, env, answer);
      // The first purge, as for settings.
      expect(await flushPurge(env, cf as never)).toBe(1);
      // Nothing more until the storefront has had time to render the new look.
      jest.advanceTimersByTime(THEME_REPURGE_MS - 1);
      expect(await flushPurge(env, cf as never)).toBe(0);
      jest.advanceTimersByTime(1);
      expect(await flushPurge(env, cf as never)).toBe(1);
      expect(
        JSON.parse((cf.mock.calls[1] as unknown as [string, RequestInit])[1].body as string),
      ).toEqual({ hosts: ["shop.example"] });

      // A settings change is purged once; without Cloudflare nothing is scheduled.
      await revalidateStorefront(["settings"], log, env, answer);
      await revalidateStorefront(["theme"], log, { ...env, CF_ZONE_ID: "" }, answer);
      await flushPurge(env, cf as never);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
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
