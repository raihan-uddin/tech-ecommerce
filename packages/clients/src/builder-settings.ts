import { z } from "zod";
import { DEFAULT_BUILDER_SETTINGS, type BuilderSettings } from "./builder.ts";
import { DOOR_TYPES, type DoorType } from "./builder-security.ts";

/**
 * The Builder rules setting (Admin → Builder rules, B15; shop setting key `builder`, issue 566):
 * the whole value, checked here on save by the backend and live in the admin form. The shape is
 * `BuilderSettings` of the API contract (builder.ts); `DEFAULT_BUILDER_SETTINGS` is its first
 * value. The engine reads it on every build, so a save applies to new builds.
 */

const PLACES = ["home", "shop", "office", "factory", "warehouse", "other"] as const;

/** A Medusa variant id, chosen in admin (`variant_` + letters and digits). */
export const VARIANT_ID = /^variant_[A-Za-z0-9]{10,40}$/;
const variant = z.string().regex(VARIANT_ID, "a product variant").nullable();

/** Resolution in MP (1–32) → Mbps: the keys the storage table can hold. */
const RESOLUTION = /^(?:[1-9]|[12]\d|3[0-2])$/;
export const MAX_BANDS = 8;

const wholeTaka = z.number().int().min(0).max(100_000_000);

const installBand = z.strictObject({
  /** Package value up to and including this amount (whole taka, from 1). */
  up_to: wholeTaka.min(1),
  price: wholeTaka,
});

/**
 * The site survey the builder offers: `off` = no survey button, `free` = a free survey, `paid` =
 * it shows the shop's fee (whole taka, from 1). The fee belongs to `paid` only.
 */
export const SURVEY_MODES = ["off", "free", "paid"] as const;
export const siteSurveySchema = z
  .strictObject({
    mode: z.enum(SURVEY_MODES),
    fee: z.number().int().min(1).max(10_000_000).optional(),
  })
  .refine((s) => (s.mode === "paid") === (s.fee !== undefined), {
    message: "a fee, and only for a paid survey",
    path: ["fee"],
  });
export type SiteSurvey = z.output<typeof siteSurveySchema>;

const doorHardware = z.strictObject({ lock: variant, bracket: variant });

/** The Security builder's part of the setting (issue 606). */
const securitySettingsSchema = z.strictObject({
  doors: z.strictObject(
    Object.fromEntries(DOOR_TYPES.map((d) => [d, doorHardware])) as Record<
      DoorType,
      typeof doorHardware
    >,
  ),
  accessories: z.strictObject({
    exit_button: variant,
    power_supply: variant,
    backup_battery: variant,
  }),
  cable_m_per_door: z.number().int().min(1).max(500).nullable(),
  installation_per_door: wholeTaka.nullable(),
});

export const builderSettingsSchema = z.strictObject({
  bitrate_mbps: z
    .record(
      z.string().regex(RESOLUTION, "a resolution from 1 to 32 MP"),
      z.number().min(0.1).max(100),
    )
    .refine((r) => Object.keys(r).length >= 1 && Object.keys(r).length <= 12, {
      message: "1 to 12 resolutions",
    }),
  motion_multiplier: z.number().min(1).max(10),
  target_days: z.number().int().min(1).max(365),
  poe_watts_per_camera: z.number().min(1).max(60),
  poe_spare_percent: z.number().int().min(0).max(100),
  cable_m: z.strictObject(
    Object.fromEntries(PLACES.map((p) => [p, z.number().int().min(1).max(500)])) as Record<
      (typeof PLACES)[number],
      z.ZodNumber
    >,
  ),
  /** 2 when the balun product is one unit, 1 when it is a pair. */
  balun_units_per_camera: z.number().int().min(1).max(2),
  suggest_next_channel_size: z.boolean(),
  prefer_same_brand: z.boolean(),
  accessories: z.strictObject({
    balun: variant,
    power_adapter_12v: variant,
    cat6_per_m: variant,
    coax_per_m: variant,
    conduit_per_m: variant,
    /** Optional add-ons (#1341); absent in values saved before them. */
    rack: variant.default(null),
    monitor: variant.default(null),
  }),
  /** Off when a saved value has none (older than this field). */
  site_survey: siteSurveySchema.default({ mode: "off" }),
  installation: z.strictObject({
    /** By price bands (the default) or confirmed by the shop over the phone. */
    pricing: z.enum(["bands", "phone"]).default("bands"),
    /** Ascending by `up_to`; above the last one the package is quoted after a site survey. */
    bands: z
      .array(installBand)
      .min(1, "at least one band")
      .max(MAX_BANDS)
      .refine((b) => b.every((x, i) => i === 0 || x.up_to > b[i - 1]!.up_to), {
        message: "each band must end above the one before it",
      }),
    above_15ft_per_camera: wholeTaka,
  }),
  /** Absent in values saved before it: nothing chosen. A fresh copy each time. */
  security: securitySettingsSchema.default(() =>
    structuredClone(DEFAULT_BUILDER_SETTINGS.security),
  ),
}) satisfies z.ZodType<BuilderSettings>;

export type BuilderSettingsInput = z.input<typeof builderSettingsSchema>;

/** The accessory variant ids the value names (for the backend's "does it exist" check). */
export function builderVariantIds(value: BuilderSettings): string[] {
  return [...new Set(Object.values(value.accessories).filter((v): v is string => !!v))];
}

/** Resolution keys in ascending MP order (the object's own order is not reliable). */
export const sortedResolutions = (rates: Record<string, number>): string[] =>
  Object.keys(rates).sort((a, b) => Number(a) - Number(b));
