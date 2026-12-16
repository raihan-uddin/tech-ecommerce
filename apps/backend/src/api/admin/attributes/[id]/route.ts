import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { revalidateStorefront } from "../../../../lib/settings/revalidate";
import { updateAttributeWorkflow } from "../../../../workflows/attribute/update-attribute";

const label = z
  .object({ en: z.string().trim().min(1).max(80), bn: z.string().trim().max(80).optional() })
  .strict();

export const UpdateAttributeBody = z
  .object({
    label: label.optional(),
    unit: z.string().trim().max(20).nullable().optional(),
    // Number attributes: which way wins on "X vs Y" pages (issue 194); null = no winner.
    better: z.enum(["higher", "lower"]).nullable().optional(),
    options: z
      .array(
        z
          .object({
            value: z
              .string()
              .trim()
              .min(1)
              .max(60)
              // | and , would break the spec CSV import (issue 1080).
              .regex(/^[^|,]+$/, "An option value cannot contain | or ,"),
            label,
          })
          .strict(),
      )
      .max(100)
      .optional(),
  })
  .strict()
  .refine((b) => b.label || b.unit !== undefined || b.better !== undefined || b.options, {
    message: "Send label, unit, better or options",
  });

/**
 * POST /admin/attributes/:id {label?, unit?, better?, options?} (`catalogue.edit`, issue 1125): a
 * spec attribute's English and Bangla label, its unit, a number attribute's `better` direction
 * ("higher" | "lower" | null: the "X vs Y" winner rule, issue 194), and an enum's options. The key and the type
 * never change; an option products still use cannot be removed (400 with the counts). Audited as
 * `attribute.update`; category listings are refreshed so the filter labels follow.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateAttributeBody>>,
  res: MedusaResponse,
) {
  const { label: l, unit, better, options } = req.validatedBody;
  const { result } = await updateAttributeWorkflow(req.scope).run({
    input: {
      id: req.params.id!,
      ...(l ? { label: l } : {}),
      ...(unit !== undefined ? { unit: unit || null } : {}),
      ...(better !== undefined ? { better } : {}),
      ...(options ? { options } : {}),
      actor: auditActor(req),
    },
  });
  void revalidateStorefront(["listing"], req.scope.resolve(ContainerRegistrationKeys.LOGGER));
  res.json({ attribute: result });
}
