import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Dropped pages after a restart (issue 2057), with Next's own list and page store: a Next upgrade
// that moves or changes them must fail here. e2e/tests/restart.spec.ts does it with a real build.
const EVERYTHING = "_N_T_/layout";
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

  it("the shop stops right after a drop: it is saved on the way out", async () => {
    const shop = await start();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    shop.saveDroppedTagsSoon();
    await shop.drop("a");
    expect(existsSync(file)).toBe(false);
    const waiting = process.listeners("exit").at(-1)!;
    waiting(0);
    vi.useRealTimers();
    // Once only: nothing is left to do at the next stop.
    expect(process.listeners("exit")).not.toContain(waiting);
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8")))).toEqual(["a"]);
  });

  it("the list does not grow without end, and what is left out brings no old page back", async () => {
    const shop = await start();
    const now = Date.now();
    for (let i = 0; i < 10_005; i++) {
      shop.tagsManifest.set(`t${i}`, { stale: now - i * 1000, expired: now - i * 1000 });
    }
    shop.saveDroppedTags();
    const saved = Object.keys(JSON.parse(readFileSync(file, "utf8")));
    expect(saved).toHaveLength(10_001);
    expect(saved).not.toContain("t10000");
    const after = await start();
    after.loadDroppedTags();
    // A page with a left-out tag, made before that drop, and one made since.
    const page = ["t10000", EVERYTHING];
    expect(after.areTagsExpired(page, now - 10_001_000)).toBe(true);
    expect(after.areTagsExpired(page, now - 9_999_000)).toBe(false);
    // Saved again, the mark stays although it is the oldest.
    after.tagsManifest.set("new", { stale: now, expired: now });
    after.saveDroppedTags();
    const last = await start();
    last.loadDroppedTags();
    expect(last.areTagsExpired(page, now - 10_001_000)).toBe(true);
  });

  it("no file: nothing to say", async () => {
    (await start()).loadDroppedTags();
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each(['{"a":{"sta', "", "null", "[1]", '{"a":null}', '{"b":{"expired":"x"}}'])(
    "a broken file (%s): every page made before the start is old, and the shop starts",
    async (text) => {
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, text);
      const shop = await start();
      shop.loadDroppedTags();
      expect(console.error).toHaveBeenCalledOnce();
      expect(shop.areTagsExpired(["x", EVERYTHING], Date.now() - 1000)).toBe(true);
      expect(shop.areTagsExpired(["x", EVERYTHING], Date.now() + 1000)).toBe(false);
      // Saved at once: a page made since stays good at the next start.
      await new Promise((r) => setTimeout(r, 5));
      const made = Date.now();
      await new Promise((r) => setTimeout(r, 5));
      const again = await start();
      again.loadDroppedTags();
      expect(console.error).toHaveBeenCalledOnce();
      expect(again.areTagsExpired([EVERYTHING], made - 1000)).toBe(true);
      expect(again.areTagsExpired([EVERYTHING], made)).toBe(false);
    },
  );

  it("a save that fails while an older list exists: every page is old after the restart", async () => {
    const shop = await start();
    await shop.drop("a");
    shop.saveDroppedTags();
    await shop.drop("b");
    mkdirSync(`${file}.new`); // the new list cannot be written
    shop.saveDroppedTags();
    expect(console.error).toHaveBeenCalledOnce();
    expect(readFileSync(file, "utf8")).toBe("");
    expect(readdirSync(join(file, ".."))).toEqual(["dropped-tags.json"]);
    const after = await start();
    after.loadDroppedTags();
    expect(after.areTagsExpired(["b", EVERYTHING], Date.now() - 1000)).toBe(true);
  });

  it("the clock was set back since the drop: a log line", async () => {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, JSON.stringify({ a: { expired: Date.now() + 60_000 } }));
    (await start()).loadDroppedTags();
    expect(console.error).toHaveBeenCalledOnce();
    expect(vi.mocked(console.error).mock.calls[0]![0]).toContain("the clock was set back");
  });

  it("a crash in the middle of a save leaves the list before it", async () => {
    const shop = await start();
    await shop.drop("a");
    shop.saveDroppedTags();
    writeFileSync(`${file}.new`, '{"a":{"stale":17');
    const after = await start();
    after.loadDroppedTags();
    expect(after.areTagsExpired(["a"], Date.now() - 1000)).toBe(true);
    expect(after.areTagsExpired([EVERYTHING], Date.now() - 1000)).toBe(false);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("Next puts the tag for everything on every page", async () => {
    const { getImplicitTags } = await import("next/dist/server/lib/implicit-tags");
    const { tags } = await getImplicitTags("/[locale]/[...rest]/page", "/en/x", null);
    expect(tags).toContain(EVERYTHING);
  });

  it("a file that cannot be written or read is one log line; the drop itself stands", async () => {
    mkdirSync(file, { recursive: true }); // a folder in its place
    const shop = await start();
    await shop.drop("a");
    shop.saveDroppedTags();
    expect(shop.areTagsExpired(["a"], Date.now() - 1000)).toBe(true);
    expect(console.error).toHaveBeenCalledOnce();
    shop.loadDroppedTags();
    // The list cannot be read, nor saved again.
    expect(console.error).toHaveBeenCalledTimes(3);
  });
});
