import { missingLocks } from "../missing-locks";

describe("missingLocks (issue 609)", () => {
  const lock = { variant_id: "variant_l", title: "Lock", quantity: 2 };
  const line = (id: string, requested?: unknown) => ({ metadata: { package: { id, requested } } });
  it("reads each package once, though every line of it carries the list", () => {
    expect(
      missingLocks([line("pkg_1", [lock]), line("pkg_1", [lock]), line("pkg_2", [lock])]),
    ).toEqual([lock, lock]);
  });
  it("none for other orders", () => {
    expect(
      missingLocks([{ metadata: null }, {}, line("pkg_1"), { metadata: { package: null } }]),
    ).toEqual([]);
    expect(missingLocks(undefined)).toEqual([]);
  });
});
