import { describe, expect, it } from "vitest";
import { site } from "../src/lib/site.ts";
import { siteTheme } from "../src/lib/theme.ts";

// Theme & Layout (issue 353). The hard rule: nothing published, or the defaults published, is
// exactly the build-time look (the client's own data-theme and palette). Issue 359: the page
// carries one palette's CSS, the one in use, the default one included.
const palettes = JSON.parse(process.env.TN_PALETTES!) as Record<string, string>;
const other = Object.keys(palettes).find((id) => id !== site.theme)!;
/** The layout switches (issues 361–363) as the shop looked before they existed. */
const LAYOUT_DEFAULTS = { header: "v2", homeLayout: "a", login: "c", headingFont: "inter" };
const defaults = {
  palette: site.theme,
  flags: {
    installation: site.features.installation,
    shopper_dark_mode: false,
    package_builder: site.features.packageBuilder,
    security_builder: false,
    store_pickup: true,
    wishlist: true,
    compare: true,
    reviews: true,
    qna: true,
    bangla_site: (site.locales as readonly string[]).includes("bn"),
  },
};

describe("siteTheme", () => {
  it("the build has every palette of the client, each with only its own selectors", () => {
    expect(other).toBeTruthy();
    expect(Object.keys(palettes)).toContain(site.theme);
    for (const [id, css] of Object.entries(palettes)) {
      expect(css).toContain(`[data-theme="${id}"]`);
      expect(css.match(/\[data-theme="[^"]+"\]/g)?.every((s) => s === `[data-theme="${id}"]`)).toBe(
        true,
      );
      expect(css).not.toMatch(/\/\*|\n/);
    }
  });

  it.each([[null], [undefined], [{}], [defaults], ["junk"]])(
    "nothing changed (%j) = today's look, the default palette's CSS",
    (saved) => {
      expect(siteTheme(saved)).toEqual({
        palette: site.theme,
        css: palettes[site.theme],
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
      flags: { installation: "yes", shopper_dark_mode: 1, package_builder: "on", store_pickup: 0 },
    });
    expect(theme).toEqual({
      palette: site.theme,
      css: palettes[site.theme],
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
      security_builder: true,
      store_pickup: false,
      wishlist: false,
      compare: false,
      reviews: false,
      qna: false,
      bangla_site: false,
    };
    expect(siteTheme({ ...defaults, flags }).flags).toEqual(flags);
  });

  it("store pickup (issue 1434): on unless the published theme switches it off", () => {
    const before: Record<string, unknown> = { ...defaults.flags };
    delete before.store_pickup;
    expect(siteTheme({ ...defaults, flags: before }).flags.store_pickup).toBe(true);
    const off = { ...defaults.flags, store_pickup: false };
    expect(siteTheme({ ...defaults, flags: off }).flags.store_pickup).toBe(false);
  });

  it("wishlist and compare (issues 1426, 1427): on when a theme has no value, off only when false", () => {
    const old = { installation: true, shopper_dark_mode: false };
    expect(siteTheme({ ...defaults, flags: old }).flags).toMatchObject({
      wishlist: true,
      compare: true,
    });
    const junk = { ...old, wishlist: "off", compare: 0 };
    expect(siteTheme({ ...defaults, flags: junk }).flags).toMatchObject({
      wishlist: true,
      compare: true,
    });
    expect(siteTheme({ ...defaults, flags: old }).flags).toMatchObject({
      reviews: true,
      qna: true,
    });
    const off = { ...old, wishlist: false, compare: false };
    expect(siteTheme({ ...defaults, flags: off }).flags).toMatchObject({
      wishlist: false,
      compare: false,
    });
  });

  it("bangla_site (issue 1435): on unless the shop switched it off; never on without /bn", () => {
    const has = (site.locales as readonly string[]).includes("bn");
    expect(
      siteTheme({ ...defaults, flags: { ...defaults.flags, bangla_site: true } }).flags.bangla_site,
    ).toBe(has);
    expect(
      siteTheme({ ...defaults, flags: { ...defaults.flags, bangla_site: false } }).flags
        .bangla_site,
    ).toBe(false);
    expect(
      siteTheme({ ...defaults, flags: { ...defaults.flags, bangla_site: "off" } }).flags
        .bangla_site,
    ).toBe(has);
    const older: Partial<typeof defaults.flags> = { ...defaults.flags };
    delete older.bangla_site;
    expect(siteTheme({ ...defaults, flags: older }).flags.bangla_site).toBe(has);
  });
});
