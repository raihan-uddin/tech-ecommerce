import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Dropped pages after a restart (issue 2057), with Next's own list and page store: a Next upgrade
// that moves or changes them must fail here. e2e/tests/restart.spec.ts does it with a real build.
const DAY = 24 * 60 * 60_000;
const next = "next/dist/server/lib/incremental-cache";
let file = "";

/** A process of its own: Next's list is empty, the disk is as it was left. */
async function start() {
  vi.resetModules();
  const { tagsManifest, areTagsExpired, areTagsStale } = await import(
    `${next}/tags-manifest.external`
  );
  tagsManifest.clear();
  const ours = await import("../src/lib/data/dropped-tags.ts");
  const { default: Store } = await import(`${next}/file-system-cache`);
  const drop = (tag: string, durations: object = { expire: 0 }) =>
    new Store({ revalidatedTags: [] }).revalidateTag(tag, durations);
  return { ...ours, tagsManifest, areTagsExpired, areTagsStale, drop };
}

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "dropped-tags-"));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  vi.spyOn(console, "error")
    .mockReset()
    .mockImplementation(() => {});
  file = join(dir, ".next/cache/dropped-tags.json");
});

describe("tags dropped before a restart", () => {
  it("still count for pages made before the drop, not for later ones", async () => {
    const before = await start();
    const old = Date.now() - 1000;
    await before.drop("product:x");
    await before.drop("catalog", { expire: 3600 });
    before.saveDroppedTags();
    const after = await start();
    expect(after.areTagsExpired(["product:x"], old)).toBe(false);
    after.loadDroppedTags();
    expect(after.areTagsExpired(["product:x"], old)).toBe(true);
    expect(after.areTagsExpired(["product:x"], Date.now() + 1000)).toBe(false);
    expect(after.areTagsExpired(["product:y"], old)).toBe(false);
    // "Serve the old one while refreshing" stays that.
    expect(after.areTagsStale(["catalog"], old)).toBe(true);
    expect(after.areTagsExpired(["catalog"], old)).toBe(false);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("several drops at once are saved once, and the file is replaced whole", async () => {
    vi.useFakeTimers();
    const shop = await start();
    shop.saveDroppedTagsSoon();
    await shop.drop("a");
    shop.saveDroppedTagsSoon();
    await shop.drop("b");
    vi.advanceTimersByTime(200);
    vi.useRealTimers();
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8"))).sort()).toEqual(["a", "b"]);
    expect(readdirSync(join(file, ".."))).toEqual(["dropped-tags.json"]);
  });

  it("the list does not grow without end", async () => {
    const shop = await start();
    const now = Date.now();
    shop.tagsManifest.set("last year", { stale: now - 366 * DAY, expired: now - 366 * DAY });
    for (let i = 0; i < 10_005; i++) shop.tagsManifest.set(`t${i}`, { stale: now - i });
    shop.saveDroppedTags();
    const saved = Object.keys(JSON.parse(readFileSync(file, "utf8")));
    expect(saved).toHaveLength(10_000);
    expect(saved).toContain("t0");
    expect(saved).not.toContain("t10004");
    expect(saved).not.toContain("last year");
  });

  it("no file: nothing to say", async () => {
    (await start()).loadDroppedTags();
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each(['{"a":{"sta', "null", "[1]", '{"a":null,"b":{"expired":"x"}}'])(
    "a broken file (%s) never stops the start",
    async (text) => {
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, text);
      const shop = await start();
      shop.loadDroppedTags();
      expect(shop.tagsManifest.size).toBe(0);
    },
  );

  it("a file that cannot be written or read is one log line; the drop itself stands", async () => {
    mkdirSync(file, { recursive: true }); // a folder in its place
    const shop = await start();
    await shop.drop("a");
    shop.saveDroppedTags();
    expect(shop.areTagsExpired(["a"], Date.now() - 1000)).toBe(true);
    expect(console.error).toHaveBeenCalledOnce();
    shop.loadDroppedTags();
    expect(console.error).toHaveBeenCalledTimes(2);
  });
});
