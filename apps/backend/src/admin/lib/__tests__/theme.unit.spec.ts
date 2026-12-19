import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  BANGLA_SITE_WARNING,
  banglaSiteChanges,
  FLAG_NAMES,
  LAYOUT_CHOICES,
  LAYOUT_KEYS,
  liveVersion,
  sameTheme,
  shownFlags,
  SWATCH_VARIABLES,
  swatches,
  themeAccess,
  withDefaultOnFlags,
  type StoredTheme,
  type ThemeSettings,
} from "../theme";

const ROOT = path.resolve(__dirname, "../../../../../..");
const figma = JSON.parse(
  readFileSync(path.join(ROOT, "packages/tokens/figma/variables.json"), "utf8"),
);
/** Every palette of every client (names stay in clients/<id>/). */
const palettes = readdirSync(path.join(ROOT, "clients"))
  .map((id) => path.join(ROOT, "clients", id, "theme.json"))
  .filter((file) => existsSync(file))
  .flatMap(
    (file) => JSON.parse(readFileSync(file, "utf8")).themes as { id: string; figmaMode: string }[],
  );

describe("palette swatches", () => {
  it("covers several palettes", () => expect(palettes.length).toBeGreaterThan(2));
  it.each(palettes.map((p) => [p.id, p.figmaMode]))(
    "%s: every swatch is a colour from the Figma export",
    (_id, mode) => {
      const s = swatches(figma, mode);
      expect(Object.keys(s ?? {})).toEqual(Object.keys(SWATCH_VARIABLES));
      for (const value of Object.values(s!)) expect(value).toMatch(/^#[0-9A-Fa-f]{6}$/);
    },
  );
  it("a mode that is not in the export has no swatches", () => {
    expect(swatches(figma, "No such mode")).toBeNull();
  });
});

describe("themeAccess", () => {
  const me = (permissions: string[]) => ({ role: "custom", permissions });
  it("viewing needs theme.view; drafts theme.edit; publishing theme.edit and theme.publish", () => {
    expect(themeAccess(undefined)).toEqual({ view: false, edit: false, publish: false });
    expect(themeAccess(me(["theme.view"]))).toEqual({ view: true, edit: false, publish: false });
    expect(themeAccess(me(["theme.view", "theme.edit"]))).toEqual({
      view: true,
      edit: true,
      publish: false,
    });
    expect(themeAccess(me(["theme.view", "theme.publish"])).publish).toBe(false);
    expect(themeAccess(me(["theme.view", "theme.edit", "theme.publish"])).publish).toBe(true);
  });
});

describe("sameTheme / liveVersion (issue 354)", () => {
  const base = {
    palette: "p1",
    hero: "a" as const,
    flags: { installation: true, shopper_dark_mode: false, package_builder: false },
  };
  it("compares every choice; a missing hero is A and a missing flag is off", () => {
    expect(sameTheme(base, { ...base })).toBe(true);
    expect(sameTheme(base, { ...base, palette: "p2" })).toBe(false);
    expect(sameTheme(base, { ...base, hero: "b" })).toBe(false);
    expect(sameTheme(base, { ...base, flags: { ...base.flags, installation: false } })).toBe(false);
    const old = { palette: "p1", flags: { installation: true, shopper_dark_mode: false } };
    expect(sameTheme(base, old as unknown as typeof base)).toBe(true);
    expect(sameTheme(null, null)).toBe(true);
    // Wishlist, compare, reviews and Q&A (issues 1426–1429) were live before their switches:
    // missing = on.
    const allOn = { wishlist: true, compare: true, reviews: true, qna: true };
    expect(
      sameTheme(
        old as unknown as typeof base,
        {
          ...base,
          flags: { ...base.flags, ...allOn },
        } as typeof base,
      ),
    ).toBe(true);
    expect(
      sameTheme(
        old as unknown as typeof base,
        {
          ...base,
          flags: { ...base.flags, reviews: false },
        } as typeof base,
      ),
    ).toBe(false);
    expect(
      sameTheme(
        old as unknown as typeof base,
        { ...base, flags: { ...base.flags, wishlist: true, compare: true } } as typeof base,
      ),
    ).toBe(true);
    expect(
      sameTheme(
        old as unknown as typeof base,
        { ...base, flags: { ...base.flags, wishlist: false } } as typeof base,
      ),
    ).toBe(false);
    expect(sameTheme(base, null)).toBe(false);
  });
  it("store pickup (issue 1434): a theme saved without the flag has pickup on", () => {
    expect(sameTheme(base, { ...base, flags: { ...base.flags, store_pickup: true } })).toBe(true);
    expect(sameTheme(base, { ...base, flags: { ...base.flags, store_pickup: false } })).toBe(false);
    expect(withDefaultOnFlags<StoredTheme>(base).flags.store_pickup).toBe(true);
    const off = { ...base, flags: { ...base.flags, store_pickup: false } };
    expect(withDefaultOnFlags(off).flags.store_pickup).toBe(false);
  });
  it("the live version is the newest one with the live look", () => {
    const v = (version: number, palette: string) => ({
      version,
      value: { ...base, palette },
      note: "",
      by: null,
      by_email: null,
      at: "2026-12-18T00:00:00.000Z",
      rollback_of: null,
    });
    const versions = [v(3, "p1"), v(2, "p2"), v(1, "p1")];
    expect(liveVersion(versions, base)).toBe(3);
    expect(liveVersion(versions, { ...base, palette: "p2" })).toBe(2);
    expect(liveVersion(versions, { ...base, palette: "p9" })).toBeNull();
    expect(liveVersion([], base)).toBeNull();
  });
});

describe("layout switches (issues 361–363)", () => {
  // The shared schema the routes validate with (`@technova/clients/settings`).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { validateSetting, defaultTheme } = require("../../../lib/settings/schemas") as {
    validateSetting(key: string, value: unknown): { ok: boolean; value?: Record<string, unknown> };
    defaultTheme(client: unknown): Record<string, unknown>;
  };
  const saved = {
    palette: "p1",
    hero: "a" as const,
    flags: { installation: true, shopper_dark_mode: false },
  };

  it("the screen offers exactly the options the server accepts, and defaults to today's look", () => {
    for (const key of LAYOUT_KEYS) {
      const choice = LAYOUT_CHOICES[key];
      for (const value of Object.keys(choice.options)) {
        expect(validateSetting("theme", { ...saved, [key]: value }).ok).toBe(true);
      }
      expect(validateSetting("theme", { ...saved, [key]: "other" }).ok).toBe(false);
      // A theme saved without the switch reads as its default, on the server and on the screen.
      expect(validateSetting("theme", saved).value?.[key]).toBe(choice.default);
    }
    const client = { theme: { preset: "p1" }, features: { installation: true } };
    const defaults = defaultTheme(client);
    for (const key of LAYOUT_KEYS) expect(defaults[key]).toBe(LAYOUT_CHOICES[key].default);
  });

  it("a missing switch is its default, so an older theme is not a change", () => {
    const full = {
      ...saved,
      header: "v2",
      home_layout: "a",
      login: "c",
      heading_font: "inter",
    } as const;
    expect(sameTheme(saved, full)).toBe(true);
    expect(sameTheme(saved, { ...full, header: "v1" })).toBe(false);
    expect(sameTheme(full, { ...full, home_layout: "c" })).toBe(false);
    expect(sameTheme(full, { ...full, login: "a" })).toBe(false);
    expect(sameTheme(full, { ...full, heading_font: "poppins" })).toBe(false);
  });
});

describe("Bangla site switch (issue 1435)", () => {
  const old = {
    palette: "p1",
    hero: "a" as const,
    flags: { installation: true, shopper_dark_mode: false },
  };

  it("a theme saved before the switch shows it on, and is the same look as one with it on", () => {
    expect(withDefaultOnFlags(old).flags).toMatchObject({ bangla_site: true });
    const on = { ...old, flags: { ...old.flags, bangla_site: true } };
    const off = { ...old, flags: { ...old.flags, bangla_site: false } };
    expect(sameTheme(old as StoredTheme, on as StoredTheme)).toBe(true);
    expect(sameTheme(old as StoredTheme, off as StoredTheme)).toBe(false);
  });

  it("a client built without Bangla gets no Bangla site switch", () => {
    const on = withDefaultOnFlags(old) as unknown as ThemeSettings;
    expect(shownFlags(on)).toContain("bangla_site");
    const none = { ...on, flags: { ...on.flags, bangla_site: false } };
    expect(shownFlags(none)).not.toContain("bangla_site");
    expect(shownFlags(none)).toContain("installation");
  });

  it("the Bangla site switch carries a warning in both languages, asked when it changes", () => {
    expect(FLAG_NAMES.bangla_site.label.bn).toBeTruthy();
    expect(BANGLA_SITE_WARNING.en).toMatch(/removes the Bangla pages from Google.*weeks/);
    expect(BANGLA_SITE_WARNING.bn).toMatch(/Google/);
    // Latin digits in the admin's Bangla text.
    expect(BANGLA_SITE_WARNING.bn + FLAG_NAMES.bangla_site.help.bn).not.toMatch(/[০-৯]/);
    const on = withDefaultOnFlags(old) as unknown as ThemeSettings;
    const off = { ...on, flags: { ...on.flags, bangla_site: false } };
    expect(banglaSiteChanges(off, on)).toBe(true);
    expect(banglaSiteChanges(on, off)).toBe(true);
    expect(banglaSiteChanges(on, { ...on, palette: "p2" } as ThemeSettings)).toBe(false);
    // A theme saved before the switch is not a change once its default-on flags are filled in.
    const full = { ...on, flags: { ...on.flags, bangla_site: true } };
    expect(banglaSiteChanges(on, full)).toBe(false);
  });
});
