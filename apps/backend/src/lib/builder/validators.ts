import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { z } from "@medusajs/framework/zod";
import type { BuilderKind } from "../../modules/builder-account/builders";
import { previewDraft } from "../theme-preview-access";
import { builderEnabled, securityBuilderEnabled } from "./index";

/** Request bodies of the builder routes (contract: `@technova/clients/builder`). */

export const PLACES = ["home", "shop", "office", "factory", "warehouse", "other"] as const;
const count = z.number().int().min(0).max(64);
const PRIORITIES = ["budget", "quality", "brand_match"] as const;

/** Wishes shared by the full builder and the quick quote (contract: `CctvAnswers`). */
const WISHES = {
  has_recorder: z.boolean().optional(),
  recorder_channels: z.number().int().min(1).max(256).optional(),
  colour_at_night: z.boolean().optional(),
  audio: z.boolean().optional(),
  priorities: z.array(z.enum(PRIORITIES)).max(PRIORITIES.length).optional(),
};

const pick = z.strictObject({
  variant_id: z.string().trim().min(1).max(100),
  quantity: z.number().int().min(1).max(64),
});

export const CctvAnswersBody = z.strictObject({
  place: z.enum(PLACES),
  cameras: z.strictObject({ indoor: count, outdoor: count }),
  system: z.enum(["analog", "ip", "hybrid"]).optional(),
  resolution_mp: z.number().positive().max(50).optional(),
  recording: z.enum(["continuous", "motion"]).optional(),
  target_days: z.number().int().min(1).max(365).optional(),
  analog_cable: z.enum(["cat6", "coax"]).optional(),
  cable_m_per_camera: z.number().positive().max(500).optional(),
  // Step 6 add-ons the customer asked for (#1341).
  addons: z
    .array(z.enum(["rack", "monitor"]))
    .max(2)
    .refine((a) => new Set(a).size === a.length, "each add-on at most once")
    .optional(),
  installation: z
    .strictObject({
      choice: z.enum(["install", "self"]),
      outside_dhaka: z.boolean().optional(),
      cameras_above_15ft: count.optional(),
      conduit_m: z.number().min(0).max(5000).optional(),
    })
    .optional(),
  ...WISHES,
});

/** A camera pick may name its group (#1344). */
const cameraPick = pick.extend({ mount: z.enum(["indoor", "outdoor"]).optional() });

export const PicksBody = z.strictObject({
  cameras: z.array(cameraPick).max(8).optional(),
  recorder: pick.optional(),
  disk: pick.optional(),
  poe_switch: pick.nullable().optional(),
});

/** The unit prices the customer was shown, by variant: only adds `price_changed` warnings. */
export const SeenPricesBody = z
  .record(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), z.number().finite().min(0))
  .refine((o) => Object.keys(o).length <= 100, "At most 100 seen prices");

export const EvaluateBody = z.strictObject({
  answers: CctvAnswersBody,
  picks: PicksBody.optional(),
  // The storefront sends it on every re-price (BuilderShell → evaluatePackage): without it here
  // every change after the first answer was a 400 (17 Dec, v0.12.2).
  seen_prices: SeenPricesBody.optional(),
});

/** Either the exact split (`indoor`/`outdoor`) or the old `cameras` + `mount`. */
export const QuickQuoteBody = z
  .strictObject({
    place: z.enum(PLACES),
    cameras: z.number().int().min(1).max(64).optional(),
    mount: z.enum(["indoor", "outdoor", "both"]).optional(),
    indoor: count.optional(),
    outdoor: count.optional(),
    locale: z.enum(["en", "bn"]).optional(),
    ...WISHES,
  })
  .refine(
    (b) =>
      b.indoor !== undefined || b.outdoor !== undefined
        ? (b.indoor ?? 0) + (b.outdoor ?? 0) >= 1 && (b.indoor ?? 0) + (b.outdoor ?? 0) <= 64
        : b.cameras !== undefined && b.mount !== undefined,
    "Give indoor/outdoor (1–64 in total), or cameras and mount",
  );

/** Several Quick quotes in one call (`POST /store/builder/cctv/quick-quotes`, issue 1582). */
export const QuickQuotesBody = z.strictObject({ requests: z.array(QuickQuoteBody).min(1).max(4) });

/**
 * Admin "Test a build" and the installation preview (`POST /admin/builder/cctv/run`, issue 566):
 * the screen's Builder rules (checked with the setting's own schema in the route) and either one
 * build (`evaluate`) or up to four Quick quotes (`quick`, the preview's sample packages).
 */
export const BuilderTestBody = z
  .strictObject({
    settings: z.unknown().optional(),
    evaluate: EvaluateBody.optional(),
    quick: z.array(QuickQuoteBody).min(1).max(4).optional(),
  })
  .refine((b) => (b.evaluate === undefined) !== (b.quick === undefined), {
    message: "Send either evaluate or quick",
  });

export const OPTION_STEPS = ["cameras", "recorder", "disk", "poe_switch"] as const;

/** GET options: `answers` and `picks` as JSON in the query string. */
export const OptionsQuery = z.object({
  answers: z
    .string()
    .max(4000)
    .transform((s, ctx) => {
      try {
        return CctvAnswersBody.parse(JSON.parse(s));
      } catch {
        ctx.addIssue({ code: "custom", message: "answers must be CctvAnswers JSON" });
        return z.NEVER;
      }
    }),
  picks: z
    .string()
    .max(4000)
    .optional()
    .transform((s, ctx) => {
      if (s === undefined) return undefined;
      try {
        return PicksBody.parse(JSON.parse(s));
      } catch {
        ctx.addIssue({ code: "custom", message: "picks must be Picks JSON" });
        return z.NEVER;
      }
    }),
});

/**
 * 404 while the builder is off: the theme's `package_builder` switch (Admin → Theme & layout,
 * the same flag the storefront reads), else the client's `features.packageBuilder`. A staff
 * member previewing a draft that switches the builder on (issue 1423: a valid preview SESSION
 * token in `x-theme-preview-token`, checked like `GET /store/theme/preview`) may use it too.
 */
export const builderOn = whileOn("package_builder", builderEnabled);

/** The same for the Security builder: its own switch `security_builder`, off by default (#606). */
export const securityBuilderOn = whileOn("security_builder", securityBuilderEnabled);

/** The cart takes packages of every builder: each behind its own switch. */
export const packageBuilderOn: typeof builderOn = (req, res, next) =>
  (req.body as { source?: { kind?: unknown } } | undefined)?.source?.kind === "security"
    ? securityBuilderOn(req, res, next)
    : builderOn(req, res, next);

/** Which builders this request may use: the published switches, or a staff member's preview. */
export async function buildersOn(req: MedusaRequest): Promise<Record<BuilderKind, boolean>> {
  const [cctv, security] = await Promise.all([
    available(req, "package_builder", builderEnabled),
    available(req, "security_builder", securityBuilderEnabled),
  ]);
  return { cctv, security };
}

/** 404 only while every builder is off: routes over packages of both builders (issue 609). */
export const anyBuilderOn: typeof builderOn = async (req, res, next) => {
  const on = await buildersOn(req);
  if (on.cctv || on.security) return next();
  notAvailable(res);
};

type BuilderFlag = "package_builder" | "security_builder";
type Enabled = (container: MedusaContainer) => Promise<boolean>;

async function available(req: MedusaRequest, flag: BuilderFlag, enabled: Enabled) {
  if (await enabled(req.scope)) return true;
  const draft = await previewDraft(req);
  return draft.ok && draftBuilderOn(draft.theme, flag);
}

function whileOn(flag: BuilderFlag, enabled: Enabled) {
  return async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    if (await available(req, flag, enabled)) return next();
    notAvailable(res);
  };
}

const notAvailable = (res: MedusaResponse) =>
  res.status(404).json({ type: "not_found", message: "The package builder is not available." });

/** Whether a theme draft switches the builder on (only an explicit `true`). */
export function draftBuilderOn(theme: unknown, flag: BuilderFlag = "package_builder"): boolean {
  return (theme as { flags?: Record<string, unknown> } | null)?.flags?.[flag] === true;
}
