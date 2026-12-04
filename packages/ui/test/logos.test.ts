// @vitest-environment node
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { logoSetFrom, type LogoManifest } from "../src/Logo.tsx";

// Every client folder with brand/logos.json (issues 8, 51). No client names here.
const clientsDir = fileURLToPath(new URL("../../../clients/", import.meta.url));
const clients = readdirSync(clientsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(`${clientsDir}${d.name}/brand/logos.json`))
  .map((d) => d.name);

/** Elements a logo may contain (static vector art only). */
const ALLOWED = new Set([
  "svg",
  "g",
  "path",
  "rect",
  "defs",
  "clipPath",
  "mask",
  "linearGradient",
  "stop",
]);
const MAX_BYTES = 25 * 1024;

/** Problems in one SVG file: disallowed elements, event handlers, external links. */
export function svgProblems(svg: string): string[] {
  const out: string[] = [];
  for (const bad of [/<!DOCTYPE/i, /<!ENTITY/i, /<\?xml-stylesheet/i])
    if (bad.test(svg)) out.push(`declaration ${bad.source}`);
  for (const m of svg.matchAll(/<([A-Za-z][\w:-]*)/g))
    if (!ALLOWED.has(m[1]!)) out.push(`element <${m[1]}>`);
  for (const m of svg.matchAll(/\s(on[a-z]+)\s*=/gi)) out.push(`attribute ${m[1]}`);
  for (const m of svg.matchAll(/(?:xlink:)?href\s*=\s*(["'])(.*?)\1/g))
    if (!/^#[\w-]+$/.test(m[2]!)) out.push(`href ${m[2]}`);
  for (const m of svg.matchAll(/url\(\s*["']?([^)"']*)["']?\s*\)/g))
    if (!/^#[\w-]+$/.test(m[1]!)) out.push(`url(${m[1]})`);
  return out;
}

const attr = (svg: string, name: string) =>
  Number(new RegExp(`<svg[^>]*\\s${name}="([\\d.]+)"`).exec(svg)?.[1]);

describe("svg allowlist", () => {
  it("rejects scripts, foreignObject, handlers and external links", () => {
    expect(svgProblems("<svg><script>alert(1)</script></svg>")).toContain("element <script>");
    expect(svgProblems('<svg onload="x()"><path/></svg>')).toContain("attribute onload");
    expect(svgProblems('<svg><image href="https://x/y.png"/></svg>').length).toBeGreaterThan(0);
    expect(svgProblems("<svg><g><path href='https://x'/></g></svg>")).toContain("href https://x");
    expect(svgProblems('<!DOCTYPE svg [<!ENTITY x "y">]><svg/>').length).toBeGreaterThanOrEqual(2);
    expect(svgProblems('<?xml-stylesheet href="x.css"?><svg/>').length).toBeGreaterThan(0);
    expect(svgProblems('<svg><g clip-path="url(#a)"><path fill="url(#b)"/></g></svg>')).toEqual([]);
  });
});

describe("client logo packs", () => {
  it("exist for at least two clients", () => {
    expect(clients.length).toBeGreaterThanOrEqual(2);
  });
  for (const id of clients) {
    const dir = `${clientsDir}${id}/brand/`;
    it(`${id}: every file in brand/ passes the allowlist and the 25 KB budget`, () => {
      const svgs = readdirSync(dir).filter((f) => f.endsWith(".svg"));
      expect(svgs).toContain("favicon.svg");
      for (const f of svgs) {
        const svg = readFileSync(dir + f, "utf8");
        expect(svgProblems(svg), f).toEqual([]);
        expect(statSync(dir + f).size, f).toBeLessThanOrEqual(MAX_BYTES);
      }
    });
    it(`${id}: options A-D (and E, if any) have light and dark files whose size matches the manifest`, () => {
      const m = JSON.parse(readFileSync(`${dir}logos.json`, "utf8")) as LogoManifest;
      expect(
        Object.keys(m.options)
          .filter((o) => o !== "E")
          .sort(),
      ).toEqual(["A", "B", "C", "D"]);
      for (const o of Object.values(m.options)) {
        for (const a of [o.light, o.dark]) {
          const svg = readFileSync(dir + a.src, "utf8");
          expect([attr(svg, "width"), attr(svg, "height")]).toEqual([a.width, a.height]);
        }
      }
      expect(logoSetFrom(m, "/brand/", "C").light.src).toBe(`/brand/${m.options.C.light.src}`);
    });
  }
});
