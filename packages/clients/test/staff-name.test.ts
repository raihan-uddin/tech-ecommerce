import { describe, expect, it } from "vitest";
import { publicStaffName } from "../src/staff-name.ts";

describe("publicStaffName (issue 1736)", () => {
  it("keeps a real name, English or Bangla, with tidy spaces", () => {
    expect(publicStaffName("  Tania \n Rahman ")).toBe("Tania Rahman");
    expect(publicStaffName("তানিয়া রহমান")).toBe("তানিয়া রহমান");
    expect(publicStaffName("User Support")).toBe("User Support");
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["empty", ""],
    ["spaces", "  "],
    ["only invisible characters", "\u200B\u2060"],
    ["an email", "staff@example.test"],
    ["an email inside a name", "Tania (staff@example.test) Rahman"],
    ["an email split over first and last name", "staff @example.test"],
    ["an email with a full-width @", "staff\uFF20example.test"],
    ["an email with a small @", "staff\uFE6Bexample.test"],
    ["a user id", "user_01JABCDEFGHJKMNPQRSTVWXYZ0"],
    ["not text", 7],
  ])("refuses %s", (_what, name) => {
    expect(publicStaffName(name)).toBeNull();
  });
});
