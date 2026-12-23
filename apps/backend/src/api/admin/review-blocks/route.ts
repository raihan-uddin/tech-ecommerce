import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import { reviewsService } from "../../../lib/reviews";
import { blockReviewAuthorWorkflow } from "../../../workflows/reviews/moderate";

// Customers who may not write reviews or ask questions (issue 326). Staff side only
// (`reviews.moderate` + `customers.view`): no store route reads this list.

const id = z.string().min(1).max(64);

/** The author of one review or one question: staff never type a customer id. */
export const BlockReviewAuthorBody = z
  .object({ review_id: id.optional(), question_id: id.optional() })
  .strict()
  .refine((b) => (b.review_id === undefined) !== (b.question_id === undefined), {
    message: "Send review_id or question_id",
  });

/** GET /admin/review-blocks: the blocked customers, newest first, with the account's name. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const blocks = await reviewsService(req.scope).listReviewBlocks(
    {},
    { select: ["id", "customer_id", "created_at"], order: { created_at: "DESC" }, take: 200 },
  );
  const customers = blocks.length
    ? await req.scope
        .resolve(Modules.CUSTOMER)
        .listCustomers(
          { id: blocks.map((b) => b.customer_id) },
          { select: ["id", "first_name", "last_name"] },
        )
    : [];
  const names = new Map(
    customers.map((c) => [c.id, [c.first_name, c.last_name].filter(Boolean).join(" ") || null]),
  );
  res.json({
    blocks: blocks.map((b) => ({
      id: b.id,
      customer_id: b.customer_id,
      customer_name: names.get(b.customer_id) ?? null,
      created_at: b.created_at,
    })),
  });
}

/**
 * POST /admin/review-blocks {review_id} | {question_id}: blocks the customer who wrote it. What
 * they wrote before stays in the lists; their next review or question is refused. 400 when they
 * are blocked already. Audited (`review_block.create`).
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof BlockReviewAuthorBody>>,
  res: MedusaResponse,
) {
  const service = reviewsService(req.scope);
  const body = req.validatedBody;
  const [item] = body.review_id
    ? await service.listProductReviews({ id: body.review_id }, { select: ["customer_id"] })
    : await service.listProductQuestions({ id: body.question_id }, { select: ["customer_id"] });
  if (!item) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Not found");
  const { result } = await blockReviewAuthorWorkflow(req.scope).run({
    input: { customer_id: item.customer_id, actor: auditActor(req) },
  });
  res.status(201).json({ block: { id: result.id, customer_id: result.customer_id } });
}
