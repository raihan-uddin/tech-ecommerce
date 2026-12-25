import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formDetails, keepUnsent, openedByReload, takeUnsent } from "../src/lib/unsent-checkout.ts";

// What the checkout keeps over a reload (issues 1847, 2106).

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

describe("the checkout form's details", () => {
  it("everything typed, with the address once all four parts are there", () => {
    expect(
      formDetails(
        form({
          name: "Rahim",
          phone: "01700000000",
          email: "",
          note: "Call first",
          method: "delivery",
          payment: "cod",
          "address.division": "dhaka",
          "address.district": "dhaka",
          "address.area": "mirpur",
          "address.line": "House 1",
          locale: "en",
        }),
      ),
    ).toEqual({
      name: "Rahim",
      phone: "01700000000",
      email: "",
      note: "Call first",
      method: "delivery",
      payment: "cod",
      address: { division: "dhaka", district: "dhaka", area: "mirpur", line: "House 1" },
    });
  });

  it("a half-filled address and a payment not chosen are left out", () => {
    expect(
      formDetails(form({ name: "Rahim", method: "pickup-1", "address.division": "dhaka" })),
    ).toEqual({ name: "Rahim", phone: "", email: "", note: "", method: "pickup-1" });
  });
});

describe("kept over a reload", () => {
  const kept = new Map<string, string>();
  beforeEach(() => {
    kept.clear();
    vi.useFakeTimers();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("taken once, and deleted in every case", () => {
    keepUnsent({ name: "Rahim" }, false);
    expect(takeUnsent(false)).toEqual({ name: "Rahim" });
    expect(kept.size).toBe(0);
    expect(takeUnsent(false)).toBeNull();
  });

  it("not after two minutes", () => {
    keepUnsent({ name: "Rahim" }, false);
    vi.advanceTimersByTime(2 * 60_000);
    expect(takeUnsent(false)).toBeNull();
    expect(kept.size).toBe(0);
  });

  it("not after somebody signed in or out; the page's own reload does not say and is used", () => {
    keepUnsent({ name: "Rahim" }, true);
    expect(takeUnsent(false)).toBeNull();
    expect(kept.size).toBe(0);
    keepUnsent({ name: "Rahim" }, false);
    expect(takeUnsent(true)).toBeNull();
    keepUnsent({ name: "Rahim" });
    expect(takeUnsent(true)).toEqual({ name: "Rahim" });
  });

  it("a reload is what the browser calls one", () => {
    const opened = (type: string) =>
      vi.stubGlobal("performance", { getEntriesByType: () => [{ type }] });
    opened("reload");
    expect(openedByReload()).toBe(true);
    for (const type of ["navigate", "back_forward", "prerender"]) {
      opened(type);
      expect(openedByReload()).toBe(false);
    }
    vi.stubGlobal("performance", { getEntriesByType: () => [] });
    expect(openedByReload()).toBe(false);
  });
});
