import { describe, expect, it } from "vitest";
import { allGood, type SharedPackage } from "../src/lib/builder/shared.ts";

// "Everything is still compatible and in stock" on a shared package /b/{code} (issue 600): only
// when the package can be ordered, nothing is flagged and every shared part is still in it.

const line = (i: number, quantity: number) =>
  ({ variant_id: `variant_${i}`, quantity }) as SharedPackage["shared"]["lines"][number];

const share = (over: {
  status?: NonNullable<SharedPackage["current"]>["status"];
  now?: NonNullable<SharedPackage["current"]>["lines"];
  flags?: SharedPackage["stock_flags"];
}) =>
  ({
    shared: { lines: [line(1, 4), line(2, 1)] },
    current: { status: over.status ?? "ok", lines: over.now ?? [line(1, 4), line(2, 1)] },
    stock_flags: over.flags ?? [],
  }) as SharedPackage;

describe("shared package: all good", () => {
  it("when it can be ordered with the same parts and nothing is flagged", () => {
    expect(allGood(share({}))).toBe(true);
  });

  it("not when a part is flagged, or the package cannot be ordered", () => {
    const flag = { variant_id: "variant_1", title: "Part 1", swap: null };
    expect(allGood(share({ flags: [flag] }))).toBe(false);
    expect(
      allGood(share({ status: "blocked" as NonNullable<SharedPackage["current"]>["status"] })),
    ).toBe(false);
  });

  it("not when a shared part is no longer in the package (4 shared, 2 left: swapped)", () => {
    expect(allGood(share({ now: [line(5, 4), line(2, 1)] }))).toBe(false);
  });

  it("not when a lock is missing for want of stock", () => {
    const ok = share({});
    const lock = { variant_id: "variant_9", title: "Lock", quantity: 1 };
    const withLocks = (requested: (typeof lock)[] | null) =>
      allGood({ ...ok, current: { ...ok.current!, requested } });
    expect(withLocks([lock])).toBe(false);
    expect(withLocks([])).toBe(true);
    expect(withLocks(null)).toBe(true);
  });

  it("not when it cannot be priced now", () => {
    expect(allGood({ ...share({}), current: null })).toBe(false);
  });
});
