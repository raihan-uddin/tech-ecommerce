import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeBdMobile } from "../bd-mobile";

/** The code from `export const BD_MOBILE_PATTERN` to the end of normalizeBdMobile. */
function shared(source: string): string {
  const start = source.indexOf("const BN_DIGITS");
  const end = source.indexOf("return BD_MOBILE_PATTERN.test(s) ? s : null;\n}");
  return source.slice(start, end);
}

describe("normalizeBdMobile (backend copy)", () => {
  it("is the same code as the storefront helper in packages/ui", () => {
    const ui = readFileSync(join(__dirname, "../../../../../packages/ui/src/phone.ts"), "utf8");
    const ours = readFileSync(join(__dirname, "../bd-mobile.ts"), "utf8");
    expect(shared(ui).length).toBeGreaterThan(100);
    expect(shared(ours)).toBe(shared(ui));
  });

  it.each([
    ["01712345678", "01712345678"],
    ["+880 1712-345678", "01712345678"],
    ["8801712345678", "01712345678"],
    ["1712345678", "01712345678"],
    ["০১৭১২৩৪৫৬৭৮", "01712345678"],
    ["01212345678", null],
    ["0171234567", null],
    ["abc", null],
  ])("%s -> %s", (input, out) => expect(normalizeBdMobile(input)).toBe(out));
});
