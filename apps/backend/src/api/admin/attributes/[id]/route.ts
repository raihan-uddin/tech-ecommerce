import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { can, staffAccess } from "../../../../lib/rbac/guard";
import { revalidateStorefront } from "../../../../lib/settings/revalidate";
import { updateAttributeWorkflow } from "../../../../workflows/attribute/update-attribute";

const label = z
  .object({ en: z.string().trim().min(1).max(80), bn: z.string().trim().max(80).optional() })
  .strict();

// Product page spec table group (issue 1500). Plain text: no markup or control characters.
const plain = z
  .string()
  .trim()
  .max(60)
  .regex(/^[^<>\p{Cc}]*$/u, "Plain text only");
const specGroup = z
  .object({
    key: z
      .string()
      .max(40)
      .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, "A lowercase slug: a-z, 0-9, - or _"),
    label: z.object({ en: plain.min(1), bn: plain.optional() }).strict(),
    rank: z.number().int().min(0).max(999),
  })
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
    // null = no group (the row prints among the ungrouped specs).
    spec_group: specGroup.nullable().optional(),
  })
  .strict()
  .refine(
    (b) =>
      b.label ||
      b.unit !== undefined ||
      b.better !== undefined ||
      b.options ||
      b.spec_group !== undefined,
    { message: "Send label, unit, better, options or spec_group" },
  );

/**
 * POST /admin/attributes/:id {label?, unit?, better?, options?, spec_group?} (`catalogue.edit`, issue 1125): a
 * spec attribute's English and Bangla label, its unit, a number attribute's `better` direction
 * ("higher" | "lower" | null: the "X vs Y" winner rule, issue 194), and an enum's options. The key and the type
 * never change; an option products still use cannot be removed (400 with the counts). A spec group
 * (issue 1500) with a changed label or rank is changed on every attribute in that group. Audited as
 * `attribute.update` (one entry per attribute changed); category listings are refreshed so the filter labels follow.
 * A door attribute (issue 606) also needs `builder.edit`, else 403.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateAttributeBody>>,
  res: MedusaResponse,
) {
  const { label: l, unit, better, options, spec_group } = req.validatedBody;
  const { result } = await updateAttributeWorkflow(req.scope).run({
    input: {
      id: req.params.id!,
      ...(l ? { label: l } : {}),
      ...(unit !== undefined ? { unit: unit || null } : {}),
      ...(better !== undefined ? { better } : {}),
      ...(options ? { options } : {}),
      ...(spec_group !== undefined ? { spec_group } : {}),
      actor: auditActor(req),
      may_edit_door_facts: can(staffAccess(req), "builder.edit"),
    },
  });
  void revalidateStorefront(["listing"], req.scope.resolve(ContainerRegistrationKeys.LOGGER));
  res.json({ attribute: result });
}
