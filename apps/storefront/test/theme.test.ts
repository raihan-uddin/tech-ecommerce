import { describe, expect, it } from "vitest";
import { site } from "../src/lib/site.ts";
import { siteTheme } from "../src/lib/theme.ts";

// Theme & Layout (issue 353). The hard rule: nothing published, or the defaults published, is
// exactly the build-time look (no extra CSS, the client's own data-theme).
const palettes = JSON.parse(process.env.TN_PALETTES!) as Record<string, string>;
const other = Object.keys(palettes)[0]!;
/** The layout switches (issues 361–363) as the shop looked before they existed. */
const LAYOUT_DEFAULTS = { header: "v2", homeLayout: "a", login: "c", headingFont: "inter" };
const defaults = {
  palette: site.theme,
  flags: {
    installation: site.features.installation,
    shopper_dark_mode: false,
    package_builder: site.features.packageBuilder,
  },
};

describe("siteTheme", () => {
  it("the build has the client's other palettes, never the default one", () => {
    expect(other).toBeTruthy();
    expect(palettes).not.toHaveProperty(site.theme);
    expect(palettes[other]).toContain(`[data-theme="${other}"]`);
    expect(palettes[other]).not.toMatch(/\/\*|\n/);
  });

  it.each([[null], [undefined], [{}], [defaults], ["junk"]])(
    "nothing changed (%j) = today's look, no CSS",
    (saved) => {
      expect(siteTheme(saved)).toEqual({
        palette: site.theme,
        css: "",
        hero: "a",
        ...LAYOUT_DEFAULTS,
        flags: defaults.flags,
        logos: {},
      });
    },
  );

  it("another palette: its id on <html> and only its CSS", () => {
    const theme = siteTheme({ ...defaults, palette: other });
    expect(theme.palette).toBe(other);
    expect(theme.css).toBe(palettes[other]);
  });

  it("values this build does not know keep the default (no free colours or sizes reach the page)", () => {
    const theme = siteTheme({
      palette: "x}body{display:none",
      radius: "99px",
      card_style: "</style>",
      flags: { installation: "yes", shopper_dark_mode: 1, package_builder: "on" },
    });
    expect(theme).toEqual({
      palette: site.theme,
      css: "",
      hero: "a",
      ...LAYOUT_DEFAULTS,
      flags: defaults.flags,
      logos: {},
    });
    expect(siteTheme({ palette: "constructor" }).palette).toBe(site.theme);
  });

  it("hero (issue 138): the published version, hero A for anything else", () => {
    expect(siteTheme({ ...defaults, hero: "b" }).hero).toBe("b");
    expect(siteTheme({ ...defaults, hero: "c" }).hero).toBe("c");
    for (const hero of ["a", "B", "d", "dynamic", "", null, 2, ["b"], { b: 1 }]) {
      expect(siteTheme({ ...defaults, hero }).hero).toBe("a");
    }
  });

  it("flags: installation, the dark-mode and package builder switches follow admin", () => {
    const flags = {
      installation: !site.features.installation,
      shopper_dark_mode: true,
      package_builder: !site.features.packageBuilder,
    };
    expect(siteTheme({ ...defaults, flags }).flags).toEqual(flags);
  });
});
