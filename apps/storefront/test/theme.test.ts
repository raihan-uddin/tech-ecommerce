import { describe, expect, it } from "vitest";
import { site } from "../src/lib/site.ts";
import { siteTheme } from "../src/lib/theme.ts";

// Theme & Layout (issue 353). The hard rule: nothing published, or the defaults published, is
// exactly the build-time look (no extra CSS, the client's own data-theme).
const palettes = JSON.parse(process.env.TN_PALETTES!) as Record<string, string>;
const other = Object.keys(palettes)[0]!;
const defaults = {
  palette: site.theme,
  radius: "rounded",
  card_style: "elevated",
  heading_font: "inter",
  flags: { installation: site.features.installation, shopper_dark_mode: false },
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
        flags: defaults.flags,
      });
    },
  );

  it("another palette: its id on <html> and only its CSS", () => {
    const theme = siteTheme({ ...defaults, palette: other });
    expect(theme.palette).toBe(other);
    expect(theme.css).toBe(palettes[other]);
  });

  it("card and heading presets override tokens; the heading font is named only when chosen", () => {
    const css = (patch: object) => siteTheme({ ...defaults, ...patch }).css;
    expect(css({ radius: "soft" })).toBe("html[data-theme]{--tn-radius-card:var(--tn-radius-2xl)}");
    expect(css({ radius: "sharp" })).toBe("html[data-theme]{--tn-radius-card:var(--tn-radius-md)}");
    expect(css({ card_style: "flat" })).toBe("html[data-theme]{--tn-shadow-card:none}");
    expect(css({ heading_font: "poppins" })).toBe(
      'html[data-theme]{--tn-font-display:"Poppins",var(--tn-font-sans)}' +
        "h1,h2,h3,h4{font-family:var(--tn-font-display)}",
    );
    expect(css({ radius: "soft", card_style: "flat" })).not.toContain("font");
  });

  it("values this build does not know keep the default (no free colours or sizes reach the page)", () => {
    const theme = siteTheme({
      palette: "x}body{display:none",
      radius: "99px",
      card_style: "</style>",
      heading_font: "comic",
      flags: { installation: "yes", shopper_dark_mode: 1 },
    });
    expect(theme).toEqual({ palette: site.theme, css: "", flags: defaults.flags });
    expect(siteTheme({ palette: "constructor" }).palette).toBe(site.theme);
  });

  it("flags: installation and the dark-mode switch follow admin", () => {
    const flags = { installation: !site.features.installation, shopper_dark_mode: true };
    expect(siteTheme({ ...defaults, flags }).flags).toEqual(flags);
  });
});
