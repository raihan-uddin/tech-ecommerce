import { missingLocks } from "../missing-locks";

describe("missingLocks (issue 609)", () => {
  const A = "pkg_0123456789abcdef";
  const B = "pkg_fedcba9876543210";
  const lock = { variant_id: "variant_l", title: "Lock", quantity: 2 };
  const line = (id: unknown, requested?: unknown) => ({ metadata: { package: { id, requested } } });
  it("reads each package once, though every line of it carries the list", () => {
    expect(missingLocks([line(A, [lock]), line(A, [lock]), line(B, [lock])])).toEqual([lock, lock]);
  });
  it("none for other orders", () => {
    expect(
      missingLocks([{ metadata: null }, {}, line(A), { metadata: { package: null } }]),
    ).toEqual([]);
    expect(missingLocks(undefined)).toEqual([]);
  });
  it("leaves out what is not a lock with a name and a number", () => {
    const bad = [
      null,
      "Lock",
      7,
      [],
      {},
      { title: "Lock" },
      { title: " ", quantity: 1 },
      { title: { en: "Lock" }, quantity: 1 },
      ...[0, -1, 1.5, "2", null, NaN].map((quantity) => ({ title: "Lock", quantity })),
    ];
    expect(missingLocks([line(A, [null])])).toEqual([]);
    expect(missingLocks([line(A, [...bad, lock])])).toEqual([lock]);
    for (const requested of [null, "x", {}, 3]) {
      expect(missingLocks([line(A, requested)])).toEqual([]);
    }
    for (const id of ["pkg_1", "other", 5, null]) {
      expect(missingLocks([line(id, [lock])])).toEqual([]);
    }
    expect(missingLocks([{ metadata: { package: "x" } }])).toEqual([]);
  });
});
