import { describe, expect, it, vi } from "vitest";
import { themeColor } from "../src/lib/brand-image.ts";
import { site } from "../src/lib/site.ts";
import { viewportThemeColor } from "../src/lib/web-manifest.ts";

// The root layout's theme-color (issue 1448) runs for every route, the CMS admin too: it follows
// the shown palette and never fails.
vi.mock("server-only", () => ({}));
vi.mock("../src/lib/data/settings.ts", () => ({ getStorefrontSettings: async () => null }));
vi.mock("../src/lib/theme-preview.ts", () => ({
  currentTheme: async () => ({ palette: site.theme }),
}));

const { themeViewport } = await import("../src/lib/theme-viewport.ts");

const colours = (palette: string) =>
  viewportThemeColor({
    light: themeColor("brand-primary", "light", palette),
    dark: themeColor("brand-primary", "dark", palette),
  });

describe("themeViewport", () => {
  const palettes = Object.keys(JSON.parse(process.env.TN_PALETTES!) as Record<string, string>);

  it("the shown palette's brand colour", async () => {
    for (const palette of palettes) {
      expect((await themeViewport(async () => palette)).themeColor).toEqual(colours(palette));
    }
  });

  it("any error reading the settings or the preview gives the default palette, never a throw", async () => {
    const failing = async (): Promise<string> => {
      throw new Error("backend down");
    };
    expect((await themeViewport(failing)).themeColor).toEqual(colours(site.theme));
  });

  it("by default reads the settings (none here: the default palette)", async () => {
    expect((await themeViewport()).themeColor).toEqual(colours(site.theme));
  });
});
