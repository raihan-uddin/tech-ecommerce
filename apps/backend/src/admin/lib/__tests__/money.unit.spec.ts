import { formatTaka } from "../money";

describe("formatTaka", () => {
  it.each([
    [118500, "৳1,18,500"],
    [0, "৳0"],
    [999, "৳999"],
    [1000, "৳1,000"],
    [12345678, "৳1,23,45,678"],
    [-2500, "-৳2,500"],
    [1499.6, "৳1,500"],
  ])("%p → %p", (n, s) => expect(formatTaka(n)).toBe(s));

  it("shows a dash for no value", () => {
    expect(formatTaka(null)).toBe("—");
    expect(formatTaka(undefined)).toBe("—");
  });
});
