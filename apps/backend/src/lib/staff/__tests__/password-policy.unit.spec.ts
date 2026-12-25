import common from "../common-passwords.json";
import {
  hashForHistory,
  matchesHistoryHash,
  PASSWORD_MAX,
  passwordProblem,
} from "../password-policy";

describe("staff password rules (issue 288)", () => {
  it("needs the minimum length, counted in characters", () => {
    expect(passwordProblem("elevenchars", 12)).toBe(
      "Use at least 12 characters. / অন্তত 12 অক্ষর দিন।",
    );
    expect(passwordProblem("twelve chars", 12)).toBeNull();
    // Six emoji are twelve UTF-16 units but six characters.
    expect(passwordProblem("😀😀😀😀😀😀", 12)).toBe(
      "Use at least 12 characters. / অন্তত 12 অক্ষর দিন।",
    );
    expect(passwordProblem("fourteen chars", 16)).toMatch(/^Use at least 16 characters\./);
  });

  it("refuses more than 128 characters", () => {
    expect(passwordProblem("x".repeat(PASSWORD_MAX), 12)).toBeNull();
    expect(passwordProblem("x".repeat(PASSWORD_MAX + 1), 12)).toMatch(/at most 128/);
  });

  it("refuses a common password however it is capitalised; no composition rules", () => {
    for (const p of ["password1234", "PASSWORD1234", "PassWord1234"]) {
      expect(passwordProblem(p, 12)).toMatch(/too common/);
    }
    expect(passwordProblem("all lower case words", 12)).toBeNull();
  });

  it("the list is plain data: lower-case entries of 12 characters or more", () => {
    expect(common.length).toBeGreaterThan(1000);
    for (const entry of common) {
      expect(typeof entry).toBe("string");
      expect(entry.length).toBeGreaterThanOrEqual(12);
      expect(entry).toBe(entry.toLowerCase());
    }
  });

  it("history hashes match only their own password and never contain it", async () => {
    const hash = await hashForHistory("a fine long passphrase");
    expect(hash).toMatch(/^scrypt\$[^$]+\$[^$]+$/);
    expect(hash).not.toContain("passphrase");
    expect(await matchesHistoryHash("a fine long passphrase", hash)).toBe(true);
    expect(await matchesHistoryHash("another long passphrase", hash)).toBe(false);
    expect(await matchesHistoryHash("a fine long passphrase", "not-a-hash")).toBe(false);
  });
});
