import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { siteBrowser } from "../src/lib/site-browser.ts";
import { site } from "../src/lib/site.ts";

// Issue 1449: client components read the few site fields they need (lib/site-browser.ts); the
// whole client config (lib/site.ts: showrooms, home lists…) would otherwise ship in their chunks.
const src = fileURLToPath(new URL("../src/", import.meta.url));
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );

describe("site config in the browser", () => {
  it("no client component imports lib/site.ts", () => {
    const offenders = files(src).filter((f) => {
      const code = readFileSync(f, "utf8");
      const browser = /^["']use client["']/m.test(code) || f.endsWith("i18n/routing.ts");
      return browser && /from "[./]*(lib\/)?site\.ts"/.test(code);
    });
    expect(offenders.map((f) => f.slice(src.length))).toEqual([]);
  });

  it("the browser fields are the site's own", () => {
    expect(siteBrowser).toEqual({
      id: site.id,
      theme: site.theme,
      domains: site.domains,
      locales: site.locales,
      defaultLocale: site.defaultLocale,
      features: { packageBuilder: site.features.packageBuilder },
    });
  });
});
