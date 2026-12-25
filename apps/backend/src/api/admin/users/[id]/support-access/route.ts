import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { SUPPORT_EXTRAS } from "../../../../../lib/rbac/matrix";
import { queueAccessSync } from "../../../../../lib/staff/cf-access";
import {
  startSupportAccessWorkflow,
  SUPPORT_HOURS,
  type SupportDuration,
} from "../../../../../workflows/staff/support-access";

export const SupportAccessBody = z
  .object({
    duration: z.enum(Object.keys(SUPPORT_HOURS) as [SupportDuration, ...SupportDuration[]]),
    reason: z
      .string()
      .trim()
      .max(500)
      // In characters, as the database counts them.
      .refine((r) => [...r].length >= 10, "Give a reason of at least 10 characters"),
    extras: z
      .array(z.enum(SUPPORT_EXTRAS))
      .default([])
      .transform((keys) => [...new Set(keys)]),
  })
  .strict();

/**
 * POST /admin/users/:id/support-access {duration: "1h" | "24h" | "72h", reason, extras?}
 * (`staff.manage`, issue 291): switches a Developer account on until the end time, which the
 * server sets. `extras` are keys the role does not have, for this access only.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof SupportAccessBody>>,
  res: MedusaResponse,
) {
  const actor = auditActor(req);
  const { result } = await startSupportAccessWorkflow(req.scope).run({
    input: { user_id: req.params.id!, ...req.validatedBody, actor },
  });
  queueAccessSync(req.scope, actor);
  res.json({ support_access: result });
}
