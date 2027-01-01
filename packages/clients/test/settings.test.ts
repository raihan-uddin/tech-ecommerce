import { describe, expect, it } from "vitest";
import { listClients, loadClient, loadPalettes } from "../src/index.ts";
import {
  bdMobile,
  businessSettingsSchema,
  couriersSettingsSchema,
  defaultSettings,
  DEFAULT_ON_FLAGS,
  validateDelivery,
  SETTINGS_SCHEMAS,
  validateSetting,
  themeFlagValue,
} from "../src/settings.ts";

describe("shop settings schemas (#367)", () => {
  it.each(listClients())("%s: the seed values are valid for every key", (id) => {
    const settings = defaultSettings(loadClient(id));
    for (const [key, schema] of Object.entries(SETTINGS_SCHEMAS)) {
      const result = schema.safeParse(settings[key as keyof typeof settings]);
      expect([key, result.success]).toEqual([key, true]);
    }
    expect(settings.business.highlights).toEqual([]);
    expect(settings.business.hotline).toBe(loadClient(id).seed.contact.phone);
    // The about text (issue 945) is the shop's own words: seeded blank for every client.
    expect(settings.business.about).toEqual({ en: "", bn: "" });
  });

  it("about: EN + বাংলা up to 300 characters; settings saved before it existed load as blank", () => {
    const old: Record<string, unknown> = defaultSettings(loadClient(listClients()[0])).business;
    delete old.about;
    expect(businessSettingsSchema.parse(old).about).toEqual({ en: "", bn: "" });
    const about = { en: "CCTV shop since 2010.", bn: "২০১০ সাল থেকে সিসিটিভির দোকান।" };
    expect(businessSettingsSchema.parse({ ...old, about }).about).toEqual(about);
    const bad = (value: unknown) =>
      !businessSettingsSchema.safeParse({ ...old, about: value }).success;
    expect(bad({ en: "x".repeat(301), bn: "" })).toBe(true);
    expect(bad({ en: "Only English" })).toBe(true);
    expect(bad("plain text")).toBe(true);
  });

  it("validates formats: BD mobile, email, URL, TIN, BIN, time, highlights", () => {
    for (const ok of ["01832-298761", "01609254301", "+8801832298761", "0183 229 8761"]) {
      expect(bdMobile.safeParse(ok).success).toBe(true);
    }
    for (const bad of ["01232298761", "0183229876", "12345", "phone"]) {
      expect(bdMobile.safeParse(bad).success).toBe(false);
    }
    const base = defaultSettings(loadClient(listClients()[0])).business;
    const bad = (patch: object) => !businessSettingsSchema.safeParse({ ...base, ...patch }).success;
    expect(bad({ emails: { info: "not-an-email", sales: null, support: null } })).toBe(true);
    expect(bad({ legal: { ...base.legal, tin: "123" } })).toBe(true);
    expect(bad({ legal: { ...base.legal, bin: "1234567890123" } })).toBe(false);
    expect(bad({ social: { ...base.social, facebook: "not a url" } })).toBe(true);
    for (const link of [
      "https://facebook.com@example.com/",
      "https://facebook.com:x@example.com/",
      "https:\\\\facebook.com@example.com/",
      "javascript:alert(1)",
      `https://example.com/${"a".repeat(500)}`,
    ]) {
      expect([link, bad({ social: { ...base.social, facebook: link } })]).toEqual([link, true]);
    }
    expect(bad({ social: { ...base.social, tiktok: "https://www.tiktok.com/@shop" } })).toBe(false);
    expect(
      couriersSettingsSchema.safeParse({
        tracking_url_templates: { pathao: "https://pathao.com@example.com/{tracking_number}" },
      }).success,
    ).toBe(false);
    // Saved before these rules: accepted as it is, never another one, nor in another box.
    const saved = { ...base, social: { ...base.social, facebook: "ftp://example.com/a" } };
    const kept = validateSetting("business", { ...saved, short_name: "New" }, saved);
    expect(kept.ok && kept.value).toMatchObject({ short_name: "New", social: saved.social });
    expect(validateSetting("business", saved, base).ok).toBe(false);
    const moved = { ...base.social, youtube: "ftp://example.com/a" };
    expect(validateSetting("business", { ...saved, social: moved }, saved).ok).toBe(false);
    expect(validateSetting("business", { ...saved, legal_name: "" }, saved).ok).toBe(false);
    expect(bad({ hotline: `01832${" ".repeat(40)}298761` })).toBe(true);
    expect(bad({ highlights: Array(6).fill({ en: "x", bn: "" }) })).toBe(true);
    expect(bad({ extra: 1 })).toBe(true);
    expect(
      bad({ opening_hours: [{ day: "fri", open: "25:00", close: null, closed: false }] }),
    ).toBe(true);
    // #760: an open day needs both times; a closed day needs none.
    expect(
      bad({ opening_hours: [{ day: "mon", open: null, close: "20:00", closed: false }] }),
    ).toBe(true);
    expect(
      bad({ opening_hours: [{ day: "mon", open: "10:00", close: null, closed: false }] }),
    ).toBe(true);
    expect(bad({ opening_hours: [{ day: "fri", open: null, close: null, closed: true }] })).toBe(
      false,
    );
    expect(
      bad({ opening_hours: [{ day: "mon", open: "10:00", close: "20:00", closed: false }] }),
    ).toBe(false);
  });

  it("validateSetting gives readable errors and refuses unknown keys", () => {
    expect(validateSetting("nope", {})).toEqual({ ok: false, error: "Unknown setting: nope" });
    const r = validateSetting("tax", { vat_rate_pct: 101, prices_include_tax: true });
    expect(r.ok).toBe(false);
    expect(validateSetting("order_alerts", { emails: ["a@b.co"] })).toEqual({
      ok: true,
      value: { emails: ["a@b.co"] },
    });
  });

  it("staff_login: {} is the defaults; the limits cannot be weakened past their bounds", () => {
    expect(validateSetting("staff_login", {})).toEqual({
      ok: true,
      value: {
        lock_network_failures: 5,
        lock_account_failures: 50,
        lock_minutes: 15,
        idle_minutes: 30,
        absolute_hours: 10,
        password_min_length: 12,
        password_history: 5,
      },
    });
    const v = (value: object) => validateSetting("staff_login", value).ok;
    expect(v({ idle_minutes: 20, absolute_hours: 8 })).toBe(true);
    expect(v({ absolute_hours: 11 })).toBe(false); // the session cookie lasts 10 hours
    expect(v({ password_min_length: 8 })).toBe(false);
    expect(v({ lock_network_failures: 0 })).toBe(false);
    expect(v({ lock_network_failures: 10, lock_account_failures: 10 })).toBe(false);
    expect(v({ lockout: false })).toBe(false);
  });

  it("delivery: free_over is a positive whole amount, or null for no free delivery", () => {
    const v = (free_over: unknown) => validateDelivery({ free_over }).ok;
    // Not a stored setting: the amount lives in the shipping options' prices.
    expect(validateSetting("delivery", { free_over: 5000 }).ok).toBe(false);
    expect(Object.keys(defaultSettings(loadClient(listClients()[0])))).not.toContain("delivery");
    expect(v(null)).toBe(true);
    expect(v(5000)).toBe(true);
    for (const bad of [0, -1, 99.5, "5000", undefined]) expect(v(bad)).toBe(false);
  });

  it("couriers: https tracking templates with {tracking_number}, known slugs only", () => {
    const ok = "https://track.example.test/p?id={tracking_number}";
    const v = (templates: object) =>
      validateSetting("couriers", { tracking_url_templates: templates }).ok;
    expect(v({})).toBe(true);
    expect(v({ pathao: ok, steadfast: ok })).toBe(true);
    expect(v({ pathao: "http://track.example.test/p?id={tracking_number}" })).toBe(false);
    expect(v({ pathao: "javascript:alert(1)//{tracking_number}" })).toBe(false);
    expect(v({ pathao: "https://track.example.test/p" })).toBe(false);
    expect(v({ unknown_courier: ok })).toBe(false);
    expect(v({ other: ok })).toBe(false);
  });

  it.each(listClients())("%s theme: the default is the client's own palette and look", (id) => {
    const client = loadClient(id);
    const theme = defaultSettings(client).theme;
    expect(theme).toEqual({
      palette: client.theme.preset,
      hero: "a",
      header: "v2",
      home_layout: "a",
      login: "c",
      heading_font: "inter",
      flags: {
        installation: client.features.installation,
        shopper_dark_mode: false,
        package_builder: client.features.packageBuilder,
        security_builder: false,
        store_pickup: true,
        wishlist: true,
        compare: true,
        reviews: true,
        qna: true,
        bangla_site: client.features.bangla,
      },
    });
    // The default palette is one of the client's designed palettes, listed first.
    expect(loadPalettes(id)[0]!.id).toBe(theme.palette);
  });

  it("theme: curated options only, unknown flags and free colours rejected", () => {
    const base = defaultSettings(loadClient(listClients()[0])).theme;
    const ok = (patch: object) => validateSetting("theme", { ...base, ...patch }).ok;
    expect(ok({})).toBe(true);
    // Not designed yet, so not a switch: corners, card style.
    expect(ok({ radius: "soft" })).toBe(false);
    expect(ok({ card_style: "flat" })).toBe(false);
    expect(ok({ palette: "rgb(1,2,3)" })).toBe(false);
    expect(ok({ primary: "red" })).toBe(false);
    expect(ok({ flags: { ...base.flags, reward_points: true } })).toBe(false);
    expect(ok({ flags: { installation: true } })).toBe(false);
  });

  it("theme store_pickup (issue 1434): a boolean; a theme saved without it is valid", () => {
    const base = defaultSettings(loadClient(listClients()[0])).theme;
    const ok = (flags: object) => validateSetting("theme", { ...base, flags }).ok;
    expect(ok({ ...base.flags, store_pickup: false })).toBe(true);
    expect(ok({ ...base.flags, store_pickup: true })).toBe(true);
    const before: Record<string, unknown> = { ...base.flags };
    delete before.store_pickup;
    expect(ok(before)).toBe(true);
    expect(ok({ ...base.flags, store_pickup: "off" })).toBe(false);
    expect(DEFAULT_ON_FLAGS).toContain("store_pickup");
  });

  it("theme wishlist and compare (issues 1426, 1427): booleans, read as on when a saved theme has none", () => {
    const base = defaultSettings(loadClient(listClients()[0])).theme;
    const check = (flags: object) => validateSetting("theme", { ...base, flags });
    const flagsOf = (r: ReturnType<typeof check>) => r.ok && (r.value as typeof base).flags;
    const old: Record<string, unknown> = { ...base.flags };
    delete old.wishlist;
    delete old.compare;
    // Valid without them, and they read as on (DEFAULT_ON_FLAGS); no key is added on save.
    expect(flagsOf(check(old))).toEqual(old);
    expect(themeFlagValue(old, "wishlist")).toBe(true);
    expect(themeFlagValue(old, "compare")).toBe(true);
    expect(DEFAULT_ON_FLAGS).toEqual(expect.arrayContaining(["wishlist", "compare"]));
    const off = check({ ...old, wishlist: false, compare: false });
    expect(flagsOf(off)).toMatchObject({ wishlist: false, compare: false });
    expect(themeFlagValue(flagsOf(off), "wishlist")).toBe(false);
    expect(check({ ...old, wishlist: "off" }).ok).toBe(false);
    expect(check({ ...old, compare: 0 }).ok).toBe(false);
  });

  it("theme reviews and qna (issues 1428, 1429): booleans, on when a saved theme has none", () => {
    const base = defaultSettings(loadClient(listClients()[0])).theme;
    const check = (flags: object) => validateSetting("theme", { ...base, flags });
    const flagsOf = (r: ReturnType<typeof check>) => r.ok && (r.value as typeof base).flags;
    const old: Record<string, unknown> = { ...base.flags };
    delete old.reviews;
    delete old.qna;
    expect(flagsOf(check(old))).toEqual(old);
    expect(themeFlagValue(old, "reviews")).toBe(true);
    expect(themeFlagValue(old, "qna")).toBe(true);
    const off = check({ ...old, reviews: false, qna: false });
    expect(flagsOf(off)).toMatchObject({ reviews: false, qna: false });
    expect(check({ ...old, reviews: "no" }).ok).toBe(false);
    expect(check({ ...old, qna: null }).ok).toBe(false);
  });

  it("theme bangla_site (issue 1435): a boolean; a theme saved without it is valid", () => {
    const base = defaultSettings(loadClient(listClients()[0])).theme;
    const parse = (bangla_site: unknown) =>
      validateSetting("theme", { ...base, flags: { ...base.flags, bangla_site } });
    expect(parse(true)).toMatchObject({ ok: true, value: { flags: { bangla_site: true } } });
    expect(parse(false)).toMatchObject({ ok: true, value: { flags: { bangla_site: false } } });
    for (const bad of ["off", 0, 1, null]) expect(parse(bad).ok).toBe(false);
    const older = { ...base.flags };
    delete older.bangla_site;
    const saved = validateSetting("theme", { ...base, flags: older });
    expect(saved.ok).toBe(true);
    expect(saved).not.toHaveProperty("value.flags.bangla_site");
    // A missing value reads as on (the admin and storefront fill it in).
    expect(DEFAULT_ON_FLAGS).toContain("bangla_site");
  });

  it("theme square mark (issue 1423): square, at least 512 px, https", () => {
    const base = defaultSettings(loadClient(listClients()[0])).theme;
    const ok = (mark: object) => validateSetting("theme", { ...base, logos: { mark } }).ok;
    const url = "https://media.example.test/m.png";
    expect(ok({ url, width: 512, height: 512 })).toBe(true);
    expect(ok({ url, width: 4096, height: 4096 })).toBe(true);
    expect(ok({ url, width: 600, height: 400 })).toBe(false);
    expect(ok({ url, width: 256, height: 256 })).toBe(false);
    expect(ok({ url: "http://media.example.test/m.png", width: 512, height: 512 })).toBe(false);
  });

  it("theme hero (issue 138): a, b or c; a theme saved without one is hero A", () => {
    const { palette, flags } = defaultSettings(loadClient(listClients()[0])).theme;
    const saved = { palette, flags };
    const parse = (patch: object) => validateSetting("theme", { ...saved, ...patch });
    expect(parse({})).toMatchObject({ ok: true, value: { hero: "a" } });
    for (const hero of ["a", "b", "c"]) {
      expect(parse({ hero })).toMatchObject({ ok: true, value: { hero } });
    }
    for (const hero of ["d", "A", "dynamic", "", null, 1, ["b"]]) {
      expect(parse({ hero }).ok).toBe(false);
    }
  });

  it("theme layout switches (issues 361–363): designed options only; absent = the look before", () => {
    const { palette, flags } = defaultSettings(loadClient(listClients()[0])).theme;
    const saved = { palette, hero: "a", flags };
    const parse = (patch: object) => validateSetting("theme", { ...saved, ...patch });
    // A theme saved before these switches existed keeps today's look.
    expect(parse({})).toMatchObject({
      ok: true,
      value: { header: "v2", home_layout: "a", login: "c", heading_font: "inter" },
    });
    const designed = {
      header: ["v2", "v1"],
      home_layout: ["a", "b", "c"],
      login: ["a", "b", "c"],
      heading_font: ["inter", "poppins", "montserrat"],
    };
    for (const [key, values] of Object.entries(designed)) {
      for (const v of values) {
        expect(parse({ [key]: v })).toMatchObject({ ok: true, value: { [key]: v } });
      }
      // Free values, other casing, wrong types: refused (curated presets only).
      for (const v of ["d", "V1", "Poppins", "roboto", "", null, 1, [values[0]]]) {
        expect(parse({ [key]: v }).ok).toBe(false);
      }
    }
  });

  it("payments: the pickup hold time is 1 to 720 whole hours, or none (issue 524)", () => {
    const hold = (pickup_hold_hours?: unknown) =>
      validateSetting("payments", { methods: [], pickup_hold_hours });
    for (const id of listClients()) {
      // No client holds orders until its shop sets a time.
      expect(defaultSettings(loadClient(id)).payments.pickup_hold_hours).toBeUndefined();
    }
    for (const ok of [undefined, null, 1, 24, 720]) expect(hold(ok).ok).toBe(true);
    for (const bad of [0, -1, 1.5, 721, "24"]) expect(hold(bad).ok).toBe(false);
  });
});
