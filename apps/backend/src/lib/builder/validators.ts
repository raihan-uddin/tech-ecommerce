import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { builderEnabled } from "./index";

/** Request bodies of the builder routes (contract: `@technova/clients/builder`). */

const PLACES = ["home", "shop", "office", "factory", "warehouse", "other"] as const;
const count = z.number().int().min(0).max(64);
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
  installation: z
    .strictObject({
      choice: z.enum(["install", "self"]),
      outside_dhaka: z.boolean().optional(),
      cameras_above_15ft: count.optional(),
      conduit_m: z.number().min(0).max(5000).optional(),
    })
    .optional(),
});

export const PicksBody = z.strictObject({
  cameras: z.array(pick).max(8).optional(),
  recorder: pick.optional(),
  disk: pick.optional(),
  poe_switch: pick.nullable().optional(),
});

export const EvaluateBody = z.strictObject({
  answers: CctvAnswersBody,
  picks: PicksBody.optional(),
});

export const QuickQuoteBody = z.strictObject({
  place: z.enum(PLACES),
  cameras: z.number().int().min(1).max(64),
  mount: z.enum(["indoor", "outdoor", "both"]),
  locale: z.enum(["en", "bn"]).optional(),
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
 * the same flag the storefront reads), else the client's `features.packageBuilder`.
 */
export async function builderOn(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  if (await builderEnabled(req.scope)) return next();
  res.status(404).json({ type: "not_found", message: "The package builder is not available." });
}
