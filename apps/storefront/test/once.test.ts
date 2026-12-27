import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addOnce as addOnceReading, onceId } from "../src/lib/once.ts";

// Issue 1832: the same add sent twice adds once, and a wanted second add still counts.
let n = 0;
const newId = () => (++n).toString(16).padStart(32, "0");
const what = "variant_1 1 add";
type Cart = { id: string };
const addOnce = (
  same: Parameters<typeof addOnceReading>[0],
  add: () => Promise<Cart>,
  read = async (id: string): Promise<Cart> => ({ id }),
) => addOnceReading(same, add, read);
/** A backend that adds to `cart` and answers when told to. */
const backend = (cart = "cart_1") => {
  let answer!: () => void;
  let fail!: (err: Error) => void;
  const add = vi.fn(
    () =>
      new Promise<{ id: string }>((resolve, reject) => {
        answer = () => resolve({ id: cart });
        fail = reject;
      }),
  );
  return { add, answer: () => answer(), fail: (err: Error) => fail(err) };
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("addOnce with the form's id", () => {
  it("adds once while the first runs and for 30 seconds, and both get the same cart", async () => {
    const id = newId();
    const { add, answer } = backend();
    const first = addOnce({ id, cart: "cart_1", what }, add);
    const second = addOnce({ id, cart: "cart_1", what }, add);
    answer();
    expect(await second).toEqual(await first);
    vi.advanceTimersByTime(29_000);
    expect(await addOnce({ id, cart: "cart_1", what }, add)).toEqual({ id: "cart_1" });
    expect(add).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2_000);
    void addOnce({ id, cart: "cart_1", what }, add);
    expect(add).toHaveBeenCalledTimes(2);
  });

  it("keeps the cart's id only: a repeat reads the cart anew, and says so when that fails", async () => {
    const same = { id: newId(), cart: "cart_1", what };
    const add = vi.fn(async () => ({ id: "cart_1", items: ["old"] }));
    await addOnce(same, add);
    const read = vi.fn(async (id: string) => ({ id, items: ["now"] }));
    expect(await addOnce(same, add, read)).toEqual({ id: "cart_1", items: ["now"] });
    expect(read).toHaveBeenCalledWith("cart_1", undefined);
    const refused = async () => Promise.reject(new Error("no answer"));
    await expect(addOnce(same, add, refused)).rejects.toThrow("no answer");
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("neverAgain: a repeat never runs the add, late, on another cart or after a failure", async () => {
    const same = { id: newId(), cart: "cart_1", what, neverAgain: true };
    const { add, fail } = backend();
    const first = addOnce(same, add);
    const other = expect(addOnce({ ...same, waitMs: 5_000 }, add)).rejects.toThrow("no answer");
    await vi.advanceTimersByTimeAsync(5_000);
    await other;
    const refused = expect(first).rejects.toThrow("refused");
    fail(new Error("refused"));
    await refused;
    await expect(addOnce(same, add)).rejects.toThrow("refused");
    expect(add).toHaveBeenCalledTimes(1);

    const done = { ...same, id: newId() };
    const ok = vi.fn(async () => ({ id: "cart_1" }));
    await addOnce(done, ok);
    await expect(addOnce({ ...done, cart: "cart_2" }, ok)).rejects.toThrow("no answer");
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it("a repeat also gets the note of the first (what was left out)", async () => {
    const same = { id: newId(), cart: "cart_1", what };
    const add = vi.fn(async () => ({ id: "cart_1", skipped: 2 }));
    const both = [1, 2].map(() =>
      addOnceReading(
        same,
        add,
        async (id, skipped: number) => ({ id, skipped }),
        (c) => c.skipped,
      ),
    );
    expect(await both[1]).toEqual(await both[0]);
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("an add of many lines: the repeat waits longer, and it is remembered from its end", async () => {
    const same = { id: newId(), cart: "cart_1", what, waitMs: 40_000 };
    const { add, answer } = backend();
    void addOnce(same, add);
    const second = addOnce(same, add);
    await vi.advanceTimersByTimeAsync(35_000);
    void addOnce(same, add);
    answer();
    expect(await second).toEqual({ id: "cart_1" });
    vi.advanceTimersByTime(29_000);
    expect(await addOnce(same, add)).toEqual({ id: "cart_1" });
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("no cart yet: the repeat gets the first one's new cart, with or without its cookie", async () => {
    const id = newId();
    const { add, answer } = backend("cart_new");
    const first = addOnce({ id, cart: undefined, what }, add);
    answer();
    await first;
    expect(await addOnce({ id, cart: undefined, what }, add)).toEqual({ id: "cart_new" });
    expect(await addOnce({ id, cart: "cart_new", what }, add)).toEqual({ id: "cart_new" });
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("a browser with another cart never gets the first one's cart", async () => {
    const id = newId();
    const mine = backend("cart_mine");
    const first = addOnce({ id, cart: "cart_mine", what }, mine.add);
    mine.answer();
    await first;
    for (const cart of ["cart_other", undefined]) {
      const other = vi.fn(async () => ({ id: "cart_other" }));
      expect(await addOnce({ id, cart, what }, other)).toEqual({ id: "cart_other" });
      expect(other).toHaveBeenCalledTimes(1);
    }
  });

  it("signed in as somebody else, or not at all, never gets the first one's cart", async () => {
    for (const id of [newId(), null]) {
      const { add, answer } = backend("cart_theirs");
      const first = addOnce({ id, cart: "cart_theirs", session: "Bearer a", what }, add);
      for (const session of ["Bearer b", undefined]) {
        // The backend's own check of whose cart it is.
        const own = vi.fn(async () => Promise.reject(new Error("not your cart")));
        await expect(addOnce({ id, cart: "cart_theirs", session, what }, own)).rejects.toThrow(
          "not your cart",
        );
        expect(own).toHaveBeenCalledTimes(1);
      }
      answer();
      await first;
    }
  });

  it("another page view, product or quantity is another add", async () => {
    const id = newId();
    const add = vi.fn(async () => ({ id: "cart_1" }));
    await addOnce({ id, cart: "cart_1", what }, add);
    await addOnce({ id: newId(), cart: "cart_1", what }, add);
    await addOnce({ id, cart: "cart_1", what: "variant_2 1 add" }, add);
    await addOnce({ id, cart: "cart_1", what: "variant_1 2 add" }, add);
    expect(add).toHaveBeenCalledTimes(4);
  });

  it("the first one failed: the repeat gets the same error, and the next try runs", async () => {
    const id = newId();
    const { add, fail } = backend();
    const both = [1, 2].map(() => addOnce({ id, cart: "cart_1", what }, add));
    fail(new Error("out of stock"));
    for (const r of await Promise.allSettled(both)) {
      expect(r).toMatchObject({ status: "rejected", reason: { message: "out of stock" } });
    }
    expect(add).toHaveBeenCalledTimes(1);
    const next = vi.fn(async () => ({ id: "cart_1" }));
    await addOnce({ id, cart: "cart_1", what }, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("waits ten seconds at most, then adds itself", async () => {
    const id = newId();
    const { add } = backend();
    void addOnce({ id, cart: "cart_1", what }, add);
    const own = vi.fn(async () => ({ id: "cart_1" }));
    const second = addOnce({ id, cart: "cart_1", what }, own);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(own).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await second).toEqual({ id: "cart_1" });
    expect(own).toHaveBeenCalledTimes(1);
  });

  it("forgets the oldest beyond a thousand", async () => {
    const id = newId();
    const add = vi.fn(async () => ({ id: "cart_1" }));
    await addOnce({ id, cart: "cart_1", what }, add);
    for (let i = 0; i < 1_000; i++) {
      await addOnce({ id: newId(), cart: "cart_1", what }, async () => ({ id: "cart_1" }));
    }
    await addOnce({ id, cart: "cart_1", what }, add);
    expect(add).toHaveBeenCalledTimes(2);
  });
});

describe("addOnce without an id (JavaScript off)", () => {
  it("adds once only while the first is still running", async () => {
    const { add, answer } = backend("cart_nojs");
    const both = [1, 2].map(() => addOnce({ id: null, cart: "cart_nojs", what }, add));
    answer();
    await Promise.all(both);
    expect(add).toHaveBeenCalledTimes(1);
    const next = vi.fn(async () => ({ id: "cart_nojs" }));
    await addOnce({ id: null, cart: "cart_nojs", what }, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("no cart either: nothing tells two visitors apart, so both add", () => {
    const { add } = backend();
    void addOnce({ id: null, cart: undefined, what }, add);
    void addOnce({ id: null, cart: undefined, what }, add);
    expect(add).toHaveBeenCalledTimes(2);
  });
});

it("onceId accepts the script's 128 bits and nothing else", () => {
  const id = "0123456789abcdef0123456789abcdef";
  expect(onceId(id)).toBe(id);
  for (const bad of [null, "", "1", id.slice(1), `${id}0`, id.toUpperCase(), `${id}\n`]) {
    expect(onceId(bad)).toBeNull();
  }
});
