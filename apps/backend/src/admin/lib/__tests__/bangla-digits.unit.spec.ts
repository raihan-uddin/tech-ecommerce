import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const SOURCE = resolve(__dirname, "../../.."); // the admin, and the server's own answers
/** Read or search typed Bangla digits, and hold no text that anybody is shown. */
const NO_TEXT = [
  "lib/bd-mobile.ts",
  "lib/error-tracking.ts", // the same file as in the storefront
  "lib/search/bangla-terms.ts",
  "lib/search/settings.ts",
];

/**
 * Lines (from 1) that show Bangla digits: written in the source, or formatted with a "bn" locale
 * that does not ask for Latin digits ("bn-BD-u-nu-latn"). Code that needs the digits themselves
 * (a digit map, a regular expression) says so with `bangla-digits-ok: <reason>` in a comment on
 * its line or the line above.
 */
function banglaDigitLines(source: string): number[] {
  const found = new Set<number>();
  const lines = source.split("\n");
  lines.forEach((line, i) => {
    if (/[০-৯]/.test(line)) found.add(i + 1);
  });
  // The first argument of toLocaleString / Intl.NumberFormat and the like, over several lines too.
  for (const m of source.matchAll(/(?:\.toLocale\w*String|\bIntl\.\w+Format)\(([^,)]*)/g)) {
    const locales = m[1]!.replace(/[!=]==?\s*"bn"/g, "");
    if (/"bn(?![^"]*-nu-latn)[^"]*"/.test(locales)) {
      found.add(source.slice(0, m.index).split("\n").length);
    }
  }
  const exempt = (n: number) =>
    [lines[n - 1], lines[n - 2]].some((l) => l && /bangla-digits-ok: \S/.test(l));
  return [...found].filter((n) => !exempt(n)).sort((a, b) => a - b);
}

// docs/l10n/glossary.md rule 3, like the bn.json check in apps/storefront/test/messages.test.ts.
describe("Latin digits in the backend's Bangla", () => {
  it("no source line of the admin or the server shows Bangla digits", () => {
    const bad = readdirSync(SOURCE, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !f.includes("__tests__") && !NO_TEXT.includes(f))
      .flatMap((f) =>
        banglaDigitLines(readFileSync(join(SOURCE, f), "utf8")).map((n) => `${f}:${n}`),
      );
    expect(bad).toEqual([]);
  });

  it.each([
    ['bn: "সর্বোচ্চ ৪টি"'],
    ['n.toLocaleString("bn")'],
    ['d.toLocaleDateString("bn-BD", opts)'],
    ['new Intl.NumberFormat("bn-BD").format(n)'],
    ['new Intl.NumberFormat(\n  lang === "bn" ? "bn-BD" : "en-BD",\n)'],
  ])("catches %s", (source) => {
    expect(banglaDigitLines(source)).toEqual([1]);
  });

  it.each([
    ['bn: "সর্বোচ্চ 4টি"'],
    ['new Intl.DateTimeFormat(lang === "bn" ? "bn-BD-u-nu-latn" : "en-BD", {})'],
    ['new Intl.NumberFormat("en-BD").format(n)'],
    ['const D = "০১২৩৪৫৬৭৮৯"; // bangla-digits-ok: digit map'],
    ["// bangla-digits-ok: accepts typed Bangla digits\nconst RE = /[০-৯]/;"],
  ])("allows %s", (source) => {
    expect(banglaDigitLines(source)).toEqual([]);
  });
});
