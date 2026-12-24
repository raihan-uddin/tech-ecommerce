import { describe, expect, it } from "vitest";
import { publicCustomerName } from "../src/customer-name.ts";

describe("publicCustomerName (follow-up of issue 1736)", () => {
  it.each(["Rahim U.", "Md U.", "রহিম উ.", "Rahim", "Mary-Ann O.", "Buyer 12", "র\u200D্যাকি উ."])(
    "keeps %s",
    (name) => {
      expect(publicCustomerName(name)).toBe(name);
    },
  );

  it.each([
    ["missing", undefined],
    ["null", null],
    ["empty", " "],
    ["an email", "buyer@example.test"],
    ["an email with a last initial", "buyer@example.test U."],
    ["a text holding an email", "Rahim (buyer@example.test)"],
    ["an email with a full-width @", "buyer\uFF20example.test"],
    ["a phone", "01711000100"],
    ["a phone with a last initial", "01711000100 U."],
    ["a phone with spaces", "01711 000 100"],
    ["a phone with dashes", "01711-000-100"],
    ["a phone with +880", "+8801711000100"],
    ["a phone with +880 and spaces", "+880 1711 000100"],
    ["a phone in Bangla digits", "০১৭১১০০০১০০"],
    ["a phone in Bangla digits, +880 and spaces", "+৮৮০ ১৭১১ ০০০১০০"],
    ["a phone in full-width digits", "\uFF10\uFF11\uFF17\uFF11\uFF11"],
    ["a phone after a name", "Rahim 01711000100"],
    ["a phone joined to a name", "Rahim01711000100"],
    ["a phone with invisible characters", "0\u200B1711000100"],
    // Rows saved from a phone typed with spaces keep only its first part.
    ["the first part of a phone", "+880"],
    ["a short first part with a last initial", "01 U."],
    ["the first part in Bangla digits", "+৮৮০ উ."],
    ["a customer id", "cus_01JABCDEFGHJKMNPQRSTVWXYZ0"],
    ["an id without digits", "cus_ABCDEFGHJKMNPQRSTVWXYZAB"],
    ["an id split by a zero-width space", "cus_\u200BABCDEFGHJKMNPQRSTVWXYZAB"],
    ["an id split by a byte order mark", "cus_\uFEFFABCDEFGHJKMNPQRSTVWXYZAB"],
    ["a user id", "user_01JABCDEFGHJKMNPQRSTVWXYZ0"],
  ])("refuses %s", (_what, name) => {
    expect(publicCustomerName(name)).toBeNull();
  });
});
