import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { prerenderLocales } from "../src/lib/static-params.ts";

describe("prerenderLocales (issue 1098)", () => {
  it("prerenders every locale when the build can reach the backend", () => {
    expect(prerenderLocales(["en", "bn"], "pk_test")).toEqual([{ locale: "en" }, { locale: "bn" }]);
  });

  it("prerenders nothing without a publishable key, so pages are cached on first request", () => {
    expect(prerenderLocales(["en", "bn"], undefined)).toEqual([]);
    expect(prerenderLocales(["en", "bn"], "")).toEqual([]);
  });
});

// Release builds prerender nothing, so Next cannot see at build time that a page reads the
// request. Such a page fails at runtime (500, DYNAMIC_SERVER_USAGE) unless it says so itself.
const LOCALE_DIR = new URL("../src/app/[locale]/", import.meta.url).pathname;
/** The page reads the query string, cookies or headers, directly or through these helpers. */
const READS_REQUEST =
  /\bsearchParams\b|from "next\/headers"|from "[./]*lib\/(?:account|cart|order)\.ts"/;
const FORCE_DYNAMIC = /^export const dynamic = "force-dynamic";$/m;

/** page.tsx files under [locale] whose path has no other dynamic segment (those render per request). */
function staticPathPages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name.startsWith("[") ? [] : staticPathPages(path);
    return e.name === "page.tsx" ? [path] : [];
  });
}

describe("pages that read the request", () => {
  const pages = staticPathPages(LOCALE_DIR);

  it("finds the pages", () => {
    expect(pages.length).toBeGreaterThan(20);
  });

  it.each(pages.map((p) => [relative(LOCALE_DIR, p), p]))(
    "%s declares force-dynamic when it reads the request",
    (_name, path) => {
      const source = readFileSync(path, "utf8");
      if (READS_REQUEST.test(source)) expect(source).toMatch(FORCE_DYNAMIC);
    },
  );
});
