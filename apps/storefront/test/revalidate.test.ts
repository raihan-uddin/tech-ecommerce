import { beforeEach, describe, expect, it, vi } from "vitest";

const revalidateTag = vi.fn();
// unstable_cache: lib/data/products.ts, through the catalogue in memory (issue 1455).
vi.mock("next/cache", () => ({ revalidateTag, unstable_cache: (fn: unknown) => fn }));

const SECRET = "x".repeat(32);
process.env.REVALIDATE_SECRET = SECRET;
process.env.SITE_URL = "https://shop.test";

const { sign, verifySignature, purgeUrls, tagRevalidations } =
  await import("../src/lib/revalidate.ts");
const { POST } = await import("../src/app/api/revalidate/route.ts");
const { catalogMemoryDue, refreshCatalogMemory, resetCatalogMemory } =
  await import("../src/lib/data/catalog-memory.ts");

function request(body: string, headers: Record<string, string>) {
  return new Request("https://shop.test/api/revalidate", {
    method: "POST",
    body,
    headers: { "content-length": String(Buffer.byteLength(body)), ...headers },
  });
}

function signed(body: string, secret = SECRET, ts = String(Math.floor(Date.now() / 1000))) {
  return request(body, {
    "x-revalidate-timestamp": ts,
    "x-revalidate-signature": sign(secret, ts, body),
  });
}

describe("verifySignature", () => {
  const body = '{"tags":["listing"]}';
  const now = 1_800_000_000;
  const ts = String(now);

  it("accepts a valid signature", () => {
    expect(verifySignature(SECRET, ts, body, sign(SECRET, ts, body), now)).toBe(true);
  });

  it("rejects a wrong secret, a changed body, a missing header and an old timestamp", () => {
    expect(verifySignature(SECRET, ts, body, sign("y".repeat(32), ts, body), now)).toBe(false);
    expect(verifySignature(SECRET, ts, body + " ", sign(SECRET, ts, body), now)).toBe(false);
    expect(verifySignature(SECRET, ts, body, null, now)).toBe(false);
    expect(verifySignature(SECRET, ts, body, sign(SECRET, ts, body), now + 301)).toBe(false);
  });
});

describe("POST /api/revalidate", () => {
  beforeEach(() => {
    revalidateTag.mockClear();
  });

  it("rejects unsigned calls and purges nothing", async () => {
    const res = await POST(request('{"tags":["listing"]}', {}));
    expect(res.status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("rejects calls signed with another secret", async () => {
    const res = await POST(signed('{"tags":["listing"]}', "z".repeat(32)));
    expect(res.status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("rejects bodies over 16 KB before reading them", async () => {
    const big = JSON.stringify({ tags: ["x".repeat(17 * 1024)] });
    const res = await POST(signed(big));
    expect(res.status).toBe(413);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("requires Content-Length", async () => {
    const res = await POST(request('{"tags":["listing"]}', { "content-length": "" }));
    expect(res.status).toBe(411);
  });

  it("rejects a signed body without tags", async () => {
    const res = await POST(signed('{"tags":[]}'));
    expect(res.status).toBe(400);
  });

  it("expires the given tags at once, refreshes the shared catalogue in the background, and returns the product URLs to purge", async () => {
    const res = await POST(signed('{"tags":["product:dahua-hac-t1a21p","listing"]}'));
    expect(res.status).toBe(200);
    expect(revalidateTag.mock.calls).toEqual([
      ["product:dahua-hac-t1a21p", { expire: 0 }],
      ["listing", { expire: 0 }],
      ["catalog", "max"],
    ]);
    const json = await res.json();
    expect(json.purge).toEqual(
      purgeUrls(["product:dahua-hac-t1a21p", "listing"], "https://shop.test", ["en", "bn"]),
    );
  });

  it("marks the mega menu's catalogue for a reload on a listing change only (issue 1455)", async () => {
    await refreshCatalogMemory(async () => []);
    await POST(signed('{"tags":["product:dahua-hac-t1a21p"]}'));
    expect(catalogMemoryDue()).toBe(false);
    await POST(signed('{"tags":["listing"]}'));
    expect(catalogMemoryDue()).toBe(true);
    resetCatalogMemory();
  });
});

describe("purgeUrls", () => {
  it("returns the product page in every locale and ignores other tags", () => {
    expect(purgeUrls(["product:abc", "category:x"], "https://shop.test", ["en", "bn"])).toEqual([
      "https://shop.test/abc",
      "https://shop.test/bn/abc",
    ]);
  });

  it("adds the home page for listings and the given category paths, once each (#23)", () => {
    expect(
      purgeUrls(
        ["product:abc", "listing"],
        "https://shop.test",
        ["en", "bn"],
        ["/cctv-camera", "/cctv-camera/ip-camera", "/cctv-camera"],
      ),
    ).toEqual([
      "https://shop.test/abc",
      "https://shop.test/bn/abc",
      "https://shop.test",
      "https://shop.test/bn",
      "https://shop.test/cctv-camera",
      "https://shop.test/bn/cctv-camera",
      "https://shop.test/cctv-camera/ip-camera",
      "https://shop.test/bn/cctv-camera/ip-camera",
    ]);
  });
});

describe("POST /api/revalidate with paths (#23)", () => {
  it("returns the category pages to purge and rejects a path that is not a page path", async () => {
    const res = await POST(signed('{"tags":["listing"],"paths":["/cctv-camera"]}'));
    expect(res.status).toBe(200);
    expect((await res.json()).purge).toEqual([
      "https://shop.test",
      "https://shop.test/bn",
      "https://shop.test/cctv-camera",
      "https://shop.test/bn/cctv-camera",
    ]);
    const bad = await POST(signed('{"tags":["listing"],"paths":["https://evil.test/x"]}'));
    expect(bad.status).toBe(400);
  });
});

describe("tagRevalidations (issue 1098)", () => {
  it("adds the shared catalogue, served stale, whenever listings change", () => {
    expect(tagRevalidations(["listing"])).toEqual([
      { tag: "listing", stale: false },
      { tag: "catalog", stale: true },
    ]);
  });

  it("leaves the catalogue alone when only one product page changed", () => {
    expect(tagRevalidations(["product:abc"])).toEqual([{ tag: "product:abc", stale: false }]);
  });

  it("issue 1454: a theme publish is served stale while it refreshes; settings expire at once", () => {
    // Theme & Layout: the first request after a publish gets the page at once, the next the new
    // look. Delivery, payments and business details (settings) never show stale.
    expect(tagRevalidations(["theme"])).toEqual([{ tag: "theme", stale: true }]);
    expect(tagRevalidations(["settings"])).toEqual([{ tag: "settings", stale: false }]);
  });

  it("never lists a tag twice", () => {
    expect(tagRevalidations(["listing", "catalog", "listing"])).toEqual([
      { tag: "listing", stale: false },
      { tag: "catalog", stale: true },
    ]);
  });
});
