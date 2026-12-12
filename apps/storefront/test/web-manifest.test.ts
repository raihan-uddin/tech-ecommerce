import { describe, expect, it } from "vitest";
import { themeColor } from "../src/lib/brand-image.ts";
import { site } from "../src/lib/site.ts";
import { webManifest } from "../src/lib/web-manifest.ts";

describe("web manifest (issue 705)", () => {
  const m = webManifest(site, {
    theme: themeColor("brand-primary"),
    background: themeColor("surface-page"),
  });

  it("takes the name from the client and the colours from its theme tokens", () => {
    expect(m.name).toBe(site.name);
    expect(m.short_name).toBe(site.name);
    expect(m.theme_color).toBe(themeColor("brand-primary"));
    expect(m.background_color).toBe(themeColor("surface-page"));
    expect(m.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(m.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("lists the client's favicon and the generated PNG icons", () => {
    expect(m.icons?.map((i) => i.src)).toEqual([
      `/brand/${site.logos.favicon}`,
      "/favicon.ico",
      "/apple-icon",
    ]);
    expect(m.start_url).toBe("/");
    expect(m.display).toBe("standalone");
  });
});
