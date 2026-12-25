// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GUEST_KEY, WISHLIST_MAX } from "../src/lib/wishlist.ts";

// A guest's saved products after sign-in (issue 2113): they leave the browser only once they are
// on the account's list. The fake backend below answers as the real one: it fills the room that
// is left, and refuses only when there is none.

let account: string[] = [];
let session = true;
const adds: string[][] = [];

vi.mock("../src/lib/actions/wishlist.ts", () => ({
  addToWishlist: async (ids: string[]) => {
    adds.push(ids);
    if (!session) return { error: "signin" };
    const fresh = ids.filter((id) => !account.includes(id));
    const room = WISHLIST_MAX - account.length;
    if (fresh.length && room <= 0) return { error: "full" };
    account = [...fresh.slice(0, room), ...account];
    return { variant_ids: account };
  },
  removeFromWishlist: async (id: string) => {
    account = account.filter((x) => x !== id);
    return { variant_ids: account };
  },
}));

const guest = () => JSON.parse(localStorage.getItem(GUEST_KEY) ?? "[]") as string[];
const filled = (n: number) => Array.from({ length: n }, (_, i) => `variant_old${i}`);

async function open(saved: string[]) {
  vi.resetModules();
  localStorage.setItem(GUEST_KEY, JSON.stringify(saved));
  const store = await import("../src/lib/wishlist-store.ts");
  const told: number[] = [];
  window.addEventListener(store.WISHLIST_LEFT, (e) => told.push((e as CustomEvent<number>).detail));
  return { store, told };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  document.cookie = "tn_signed_in=1; Path=/";
  account = [];
  session = true;
  adds.length = 0;
  vi.stubGlobal("fetch", async () =>
    session
      ? Response.json({ variant_ids: account })
      : Response.json({ type: "unauthorized" }, { status: 401 }),
  );
});

describe("a guest's wishlist after sign-in", () => {
  it("room for all: on the account, and out of the browser", async () => {
    account = ["variant_old"];
    const { store, told } = await open(["variant_a", "variant_b"]);
    await store.refreshWishlist();
    expect(store.getWishlist()).toEqual(["variant_a", "variant_b", "variant_old"]);
    expect(guest()).toEqual([]);
    expect(told).toEqual([]);
  });

  it("the session had ended: the list stays in the browser, as a guest's", async () => {
    session = false;
    const { store, told } = await open(["variant_a", "variant_b"]);
    await store.refreshWishlist();
    expect(guest()).toEqual(["variant_a", "variant_b"]);
    expect(store.getWishlist()).toEqual(["variant_a", "variant_b"]);
    expect(document.cookie).not.toContain("tn_signed_in");
    expect(told).toEqual([]);
  });

  it("room for one of two: the other stays, is told once, and is added when there is room", async () => {
    account = filled(WISHLIST_MAX - 1);
    const { store, told } = await open(["variant_a", "variant_b"]);
    await store.refreshWishlist();
    expect(account).toContain("variant_a");
    expect(guest()).toEqual(["variant_b"]);
    expect(told).toEqual([1]);

    // The next pages: nothing is asked again, and nothing is said again.
    adds.length = 0;
    await store.refreshWishlistIfNeeded();
    await store.refreshWishlistIfNeeded();
    expect(adds).toEqual([]);
    expect(told).toEqual([1]);

    // A product is removed: the next page adds the one that was kept.
    expect(await store.toggleWishlist("variant_old0", true)).toBe("removed");
    await store.refreshWishlistIfNeeded();
    expect(adds).toEqual([["variant_b"]]);
    expect(account).toContain("variant_b");
    expect(store.getWishlist()).toContain("variant_b");
    expect(guest()).toEqual([]);
    expect(told).toEqual([1]);
  });

  it("no room at all: everything stays; a new visit tries again without saying it twice", async () => {
    account = filled(WISHLIST_MAX);
    const first = await open(["variant_a", "variant_b"]);
    await first.store.refreshWishlist();
    expect(guest()).toEqual(["variant_a", "variant_b"]);
    expect(first.told).toEqual([2]);
    expect(first.store.getWishlist()).toHaveLength(WISHLIST_MAX);

    // The shop is opened again in the same tab (a full page load): still full, not said again.
    const again = await open(guest());
    await again.store.refreshWishlist();
    expect(guest()).toEqual(["variant_a", "variant_b"]);
    expect(again.told).toEqual([]);
  });

  it("the backend did not answer: the list waits for the next page", async () => {
    const { store, told } = await open(["variant_a"]);
    const actions = await import("../src/lib/actions/wishlist.ts");
    vi.spyOn(actions, "addToWishlist").mockResolvedValueOnce({ error: "failed" });
    await store.refreshWishlist();
    expect(guest()).toEqual(["variant_a"]);
    expect(told).toEqual([]);
    await store.refreshWishlistIfNeeded();
    expect(guest()).toEqual([]);
    expect(account).toEqual(["variant_a"]);
  });
});
