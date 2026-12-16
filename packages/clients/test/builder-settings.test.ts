import { describe, expect, it } from "vitest";
import { DEFAULT_BUILDER_SETTINGS } from "../src/builder.ts";
import {
  builderSettingsSchema,
  builderVariantIds,
  MAX_BANDS,
  sortedResolutions,
} from "../src/builder-settings.ts";
import { defaultSettings, validateSetting } from "../src/settings.ts";
import { listClients, loadClient } from "../src/index.ts";

// Builder rules (issue 566): the `builder` setting, checked on save and in the admin form.

const base = () => structuredClone(DEFAULT_BUILDER_SETTINGS);
const ok = (v: unknown) => builderSettingsSchema.safeParse(v).success;
const VARIANT = "variant_01JABCDEFGH123456789";

describe("builder setting", () => {
  it("the contract's starting values are valid, and a fresh shop is seeded with them", () => {
    expect(ok(DEFAULT_BUILDER_SETTINGS)).toBe(true);
    for (const id of listClients()) {
      const seeded = defaultSettings(loadClient(id)).builder;
      // Everything is the contract's default except the client's own installation preset.
      expect({
        ...seeded,
        installation: { ...seeded.installation, pricing: "bands" },
      }).toMatchObject(DEFAULT_BUILDER_SETTINGS);
      expect(seeded.site_survey).toBeDefined();
      expect(validateSetting("builder", seeded).ok).toBe(true);
      // A copy: editing the seeded value never changes the shared defaults.
      expect(seeded).not.toBe(DEFAULT_BUILDER_SETTINGS);
    }
  });

  it("numbers stay in range, and nothing unknown is accepted", () => {
    const bad: ((s: ReturnType<typeof base>) => unknown)[] = [
      (s) => ({ ...s, motion_multiplier: 0.5 }),
      (s) => ({ ...s, motion_multiplier: 11 }),
      (s) => ({ ...s, target_days: 0 }),
      (s) => ({ ...s, target_days: 1.5 }),
      (s) => ({ ...s, poe_watts_per_camera: 0 }),
      (s) => ({ ...s, poe_spare_percent: 101 }),
      (s) => ({ ...s, poe_spare_percent: Number.NaN }),
      (s) => ({ ...s, cable_m: { ...s.cable_m, home: 0 } }),
      (s) => ({ ...s, cable_m: { ...s.cable_m, home: undefined } }),
      (s) => ({ ...s, balun_units_per_camera: 3 }),
      (s) => ({ ...s, bitrate_mbps: {} }),
      (s) => ({ ...s, bitrate_mbps: { "33": 4 } }),
      (s) => ({ ...s, bitrate_mbps: { abc: 4 } }),
      (s) => ({ ...s, bitrate_mbps: { "2": -1 } }),
      (s) => ({ ...s, suggest_next_channel_size: "yes" }),
      (s) => ({ ...s, extra: 1 }),
      (s) => ({ ...s, installation: { ...s.installation, above_15ft_per_camera: -5 } }),
    ];
    for (const make of bad) expect(ok(make(base())), JSON.stringify(make(base()))).toBe(false);
    expect(ok({ ...base(), motion_multiplier: 1.5, poe_watts_per_camera: 7.5 })).toBe(true);
  });

  it("accessories: a variant id or null; anything else is refused", () => {
    const set = (accessories: Record<string, unknown>) => ({
      ...base(),
      accessories: { ...base().accessories, ...accessories },
    });
    expect(ok(set({ balun: VARIANT, conduit_per_m: null }))).toBe(true);
    for (const balun of ["prod_01JABCDEFGH123456789", "variant_x", "", 5, "variant_ ../x"]) {
      expect([balun, ok(set({ balun }))]).toEqual([balun, false]);
    }
    expect(builderVariantIds(set({ balun: VARIANT, cat6_per_m: VARIANT }) as never)).toEqual([
      VARIANT,
    ]);
  });

  it("installation bands: ascending, whole taka, at least one, at most the limit", () => {
    const bands = (b: unknown) => ({
      ...base(),
      installation: { ...base().installation, bands: b },
    });
    expect(ok(bands([{ up_to: 10000, price: 0 }]))).toBe(true);
    expect(ok(bands([]))).toBe(false);
    expect(
      ok(
        bands([
          { up_to: 20000, price: 1 },
          { up_to: 20000, price: 2 },
        ]),
      ),
    ).toBe(false);
    expect(
      ok(
        bands([
          { up_to: 20000, price: 1 },
          { up_to: 10000, price: 2 },
        ]),
      ),
    ).toBe(false);
    expect(ok(bands([{ up_to: 0, price: 1 }]))).toBe(false);
    expect(ok(bands([{ up_to: 100.5, price: 1 }]))).toBe(false);
    expect(ok(bands([{ up_to: 100, price: -1 }]))).toBe(false);
    const many = Array.from({ length: MAX_BANDS + 1 }, (_, i) => ({
      up_to: (i + 1) * 1000,
      price: 1,
    }));
    expect(ok(bands(many))).toBe(false);
    expect(ok(bands(many.slice(0, MAX_BANDS)))).toBe(true);
    const err = builderSettingsSchema.safeParse(
      bands([
        { up_to: 20000, price: 1 },
        { up_to: 10000, price: 2 },
      ]),
    );
    expect(JSON.stringify(err.error?.issues)).toContain("each band must end above");
  });

  it("site survey: Off, Free or Paid; the fee is required for Paid and only for Paid; Off when absent", () => {
    const survey = (site_survey: unknown) => ({ ...base(), site_survey });
    expect(builderSettingsSchema.parse(base()).site_survey).toEqual({ mode: "off" });
    for (const good of [{ mode: "off" }, { mode: "free" }, { mode: "paid", fee: 1500 }]) {
      expect([good, ok(survey(good))]).toEqual([good, true]);
    }
    for (const bad of [
      { mode: "paid" },
      { mode: "paid", fee: 0 },
      { mode: "paid", fee: 99.5 },
      { mode: "paid", fee: -10 },
      { mode: "free", fee: 500 },
      { mode: "off", fee: 500 },
      { mode: "maybe" },
      { fee: 500 },
      { mode: "paid", fee: 500, extra: 1 },
    ]) {
      expect([bad, ok(survey(bad))]).toEqual([bad, false]);
    }
  });

  it("installation pricing: by bands (default) or by phone; the bands are kept either way", () => {
    expect(builderSettingsSchema.parse(base()).installation.pricing).toBe("bands");
    const withPricing = (pricing: unknown) => ({
      ...base(),
      installation: { ...base().installation, pricing },
    });
    for (const pricing of ["bands", "phone"]) expect(ok(withPricing(pricing))).toBe(true);
    for (const pricing of ["survey", "", null, 1]) expect(ok(withPricing(pricing))).toBe(false);
    // A saved value from before the field reads as bands.
    const old = base() as { installation: { pricing?: string } };
    delete old.installation.pricing;
    expect(builderSettingsSchema.parse(old).installation.pricing).toBe("bands");
    const phone = builderSettingsSchema.parse(withPricing("phone"));
    expect(phone.installation.bands).toEqual(DEFAULT_BUILDER_SETTINGS.installation.bands);
    // Invalid bands are still refused while phone is on: the kept values stay valid.
    expect(
      ok({
        ...withPricing("phone"),
        installation: { ...withPricing("phone").installation, bands: [] },
      }),
    ).toBe(false);
  });

  it("each client seeds its own preset (client.json builder.installationPricing)", () => {
    for (const id of listClients()) {
      const client = loadClient(id);
      expect(["bands", "phone"]).toContain(client.builder.installationPricing);
      expect(defaultSettings(client).builder.installation.pricing).toBe(
        client.builder.installationPricing,
      );
    }
    // The shared default is by bands; a client that sets nothing keeps it.
    const plain = loadClient(listClients()[0]!);
    expect(
      defaultSettings({ ...plain, builder: { installationPricing: "bands" } }).builder.installation
        .pricing,
    ).toBe("bands");
    expect(
      defaultSettings({ ...plain, builder: { installationPricing: "phone" } }).builder.installation
        .pricing,
    ).toBe("phone");
  });

  it("resolutions sort by MP, not as text", () => {
    expect(sortedResolutions({ "8": 8, "10": 10, "2": 2, "4": 4 })).toEqual(["2", "4", "8", "10"]);
  });
});
