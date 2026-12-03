// @vitest-environment node
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { logoSetFrom, type LogoManifest } from "../src/Logo.tsx";

// Every client folder with brand/logos.json (issue 8, 51). No client names here.
const clientsDir = fileURLToPath(new URL("../../../clients/", import.meta.url));
const clients = readdirSync(clientsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(`${clientsDir}${d.name}/brand/logos.json`))
  .map((d) => d.name);

describe("client logo packs", () => {
  it("exist for at least two clients", () => {
    expect(clients.length).toBeGreaterThanOrEqual(2);
  });
  for (const id of clients) {
    it(`${id}: every option A-D has light and dark files whose size matches the manifest`, () => {
      const dir = `${clientsDir}${id}/brand/`;
      const m = JSON.parse(readFileSync(`${dir}logos.json`, "utf8")) as LogoManifest;
      expect(Object.keys(m.options).sort()).toEqual(["A", "B", "C", "D"]);
      for (const o of Object.values(m.options)) {
        for (const a of [o.light, o.dark]) {
          const svg = readFileSync(dir + a.src, "utf8");
          expect(svg.startsWith(`<svg width="${a.width}" height="${a.height}"`)).toBe(true);
          expect(svg).not.toMatch(/<image|<script|href="http/);
        }
      }
      expect(existsSync(dir + m.favicon)).toBe(true);
      expect(logoSetFrom(m, "/brand/").light.src).toBe(`/brand/${m.options[m.default].light.src}`);
    });
  }
});
