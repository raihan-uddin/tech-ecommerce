import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ADMIN = resolve(__dirname, "../..");

/** Every line of the admin's own source that shows Bangla digits, as "file:line". */
function banglaDigitLines(): string[] {
  return readdirSync(ADMIN, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !f.includes("__tests__"))
    .flatMap((f) =>
      readFileSync(join(ADMIN, f), "utf8")
        .split("\n")
        .flatMap((line, i) => (/[০-৯]|toLocaleString\("bn/.test(line) ? [`${f}:${i + 1}`] : [])),
    );
}

describe("admin Bangla strings", () => {
  // docs/l10n/glossary.md rule 3, like the bn.json check in apps/storefront/test/messages.test.ts.
  it("use Latin digits", () => {
    expect(banglaDigitLines()).toEqual([]);
  });
});
