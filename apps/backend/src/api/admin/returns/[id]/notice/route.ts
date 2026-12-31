import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { NOT_COMING } from "../../../../../lib/replacement-return";
import { saveReturnNotice } from "../../../../../lib/return-notice";

export const ReturnNoticeBody = z
  .object({
    message: z.string().max(5000).nullish(),
    finished: z.boolean().optional(),
    reason: z.enum(NOT_COMING).optional(),
  })
  .strict()
  .refine((b) => b.message !== undefined || b.finished !== undefined, "Nothing to save");

/**
 * POST /admin/returns/:id/notice {message?, finished?} (`refunds.create`, issue 1835): what the
 * customer reads about this return. `message`: why staff declined or cancelled it, at most 500
 * characters, empty or null removes it. `finished`: staff are done with a received return, or not
 * after all; it refunds nothing. `reason`: required with `finished` for the return of an exchange or
 * claim of which only a part arrived (issue 2003). What is left out stays. Audited `order.return_notice`, without
 * the text.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof ReturnNoticeBody>>,
  res: MedusaResponse,
) {
  const notice = await saveReturnNotice(
    req.scope,
    req.params.id!,
    req.validatedBody,
    auditActor(req),
  );
  res.json({ return_notice: notice });
}
