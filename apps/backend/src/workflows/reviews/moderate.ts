import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { REVIEWS_MODULE } from "../../modules/reviews";
import type { QuestionStatus, ReviewStatus } from "../../modules/reviews/models/review";
import type ReviewsModuleService from "../../modules/reviews/service";
import { REVIEW_CHANGED_MESSAGE, versionOf } from "../../modules/reviews/version";

// Staff moderation of reviews and questions (`reviews.moderate`, issue 903). Audited fail-closed:
// if the audit entry cannot be written, the change is undone.
//
// `expected_version` (issue 427): the row's `updated_at` as the staff member read it. When a
// colleague, or the author, changed the row since, the write is refused (CONFLICT) and nothing
// changes. Left out (Medusa's admin): not compared.

/** True for the refusal of a stale `expected_version`. */
export const isReviewChanged = (err: unknown) =>
  (err as MedusaError | null)?.type === MedusaError.Types.CONFLICT &&
  (err as MedusaError).message === REVIEW_CHANGED_MESSAGE;

/** Runs the undo of a failed save; a row saved again since keeps that newer change. */
async function undoUnlessChanged(
  container: MedusaContainer,
  id: string,
  undo: () => Promise<unknown>,
) {
  try {
    await undo();
  } catch (err) {
    if (!isReviewChanged(err)) throw err;
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`[reviews] a failed save of ${id} was not undone: it was saved again since`);
  }
}

type ReviewInput = {
  id: string;
  status?: ReviewStatus;
  reply?: string | null;
  expected_version?: string;
  actor: AuditActor;
};

const moderateReviewStep = createStep(
  "moderate-product-review",
  async ({ id, status, reply, expected_version }: ReviewInput, { container }) => {
    const service = container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
    const { row, before, after } = await service.changeReview(id, expected_version, (current) => {
      const before = {
        status: current.status,
        reply: current.reply,
        replied_at: current.replied_at,
      };
      const change = {
        ...(status !== undefined ? { status } : {}),
        ...(reply !== undefined && reply !== current.reply
          ? { reply, replied_at: reply ? new Date() : null }
          : {}),
      };
      return { before, change };
    });
    return new StepResponse(
      { review: row, before, after },
      { id, before, version: versionOf(row) },
    );
  },
  async (undo, { container }) => {
    if (!undo) return;
    const service = container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
    const { id, before, version } = undo;
    await undoUnlessChanged(container, id, () =>
      service.changeReview(id, version, () => ({ before, change: before })),
    );
  },
);

export const moderateReviewWorkflow = createWorkflow(
  "moderate-product-review",
  (input: ReviewInput) => {
    const result = moderateReviewStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "review.moderate",
        entity_type: "product_review",
        entity_id: input.id,
        before: result.before,
        after: result.after,
      })),
    );
    return new WorkflowResponse(transform({ result }, ({ result }) => result.review));
  },
);

type QuestionInput = {
  id: string;
  status?: QuestionStatus;
  answer?: string | null;
  /** Issue 327: the name shown with the answer; null = the shop. */
  answered_by?: string | null;
  show_in_faq?: boolean;
  expected_version?: string;
  actor: AuditActor;
};

const answerQuestionStep = createStep(
  "answer-product-question",
  async (
    { id, status, answer, answered_by, show_in_faq, expected_version }: QuestionInput,
    { container },
  ) => {
    const service = container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
    const { row, before, after } = await service.changeQuestion(id, expected_version, (current) => {
      const before = {
        status: current.status,
        answer: current.answer,
        answered_at: current.answered_at,
        answered_by: current.answered_by,
        show_in_faq: current.show_in_faq,
      };
      const change = {
        ...(status !== undefined ? { status } : {}),
        ...(answer !== undefined && answer !== current.answer
          ? { answer, answered_at: answer ? new Date() : null }
          : {}),
        // A new answer text without a name goes out as the shop: the earlier name was for other text.
        ...(answered_by !== undefined
          ? { answered_by }
          : answer !== undefined && answer !== current.answer
            ? { answered_by: null }
            : {}),
        ...(show_in_faq !== undefined ? { show_in_faq } : {}),
      };
      const after = { ...before, ...change };
      if (after.status === "published" && !after.answer) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "A question is published with its answer: write the answer first.",
        );
      }
      // The product FAQ holds answered, published questions only (issue 327). One that leaves the
      // page leaves the FAQ with it; asking for the FAQ on any other question is refused.
      if (after.status !== "published" && after.show_in_faq) {
        if (show_in_faq) {
          throw new MedusaError(
            MedusaError.Types.INVALID_DATA,
            "Only an answered, published question can show in the product FAQ.",
          );
        }
        change.show_in_faq = false;
      }
      return { before, change };
    });
    return new StepResponse(
      { question: row, before, after },
      { id, before, version: versionOf(row) },
    );
  },
  async (undo, { container }) => {
    if (!undo) return;
    const service = container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
    const { id, before, version } = undo;
    await undoUnlessChanged(container, id, () =>
      service.changeQuestion(id, version, () => ({ before, change: before })),
    );
  },
);

export const answerQuestionWorkflow = createWorkflow(
  "answer-product-question",
  (input: QuestionInput) => {
    const result = answerQuestionStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "question.answer",
        entity_type: "product_question",
        entity_id: input.id,
        before: result.before,
        after: result.after,
      })),
    );
    return new WorkflowResponse(transform({ result }, ({ result }) => result.question));
  },
);

// Issue 326: Delete, and the block list. Hide is the `hidden` status of the workflows above.

type DeleteInput = { id: string; expected_version?: string; actor: AuditActor };

/**
 * Staff delete a review or question for good (a soft delete: no screen brings it back, and the
 * customer may write a new review). Audited `review.delete` / `question.delete`.
 */
function deleteWorkflow(kind: "review" | "question") {
  const step = createStep(
    `delete-product-${kind}`,
    async ({ id, expected_version }: DeleteInput, { container }) => {
      const service = container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
      const current = await service.deleteUnchanged(kind, id, expected_version);
      return new StepResponse({ product_id: current.product_id, status: current.status }, id);
    },
    async (id, { container }) => {
      if (!id) return;
      const service = container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
      if (kind === "review") await service.restoreProductReviews([id]);
      else await service.restoreProductQuestions([id]);
    },
  );
  return createWorkflow(`delete-product-${kind}`, (input: DeleteInput) => {
    const deleted = step(input);
    recordAuditStep(
      transform({ input, deleted }, ({ input, deleted }) => ({
        actor: input.actor,
        action: `${kind}.delete`,
        entity_type: `product_${kind}`,
        entity_id: input.id,
        before: { status: deleted.status },
        after: { deleted: true },
      })),
    );
    return new WorkflowResponse(deleted);
  });
}

export const deleteReviewWorkflow = deleteWorkflow("review");
export const deleteQuestionWorkflow = deleteWorkflow("question");

type BlockInput = { customer_id: string; actor: AuditActor };

/** Postgres unique violation (23505), raw or as Medusa's error mapper rewrites it. */
const isUniqueViolation = (err: unknown) => {
  const e = err as { code?: string; type?: string; message?: string } | null;
  return (
    e?.code === "23505" ||
    (e?.type === MedusaError.Types.INVALID_DATA && /already exists\.$/.test(e.message ?? ""))
  );
};

const blockStep = createStep(
  "block-review-author",
  async ({ customer_id }: BlockInput, { container }) => {
    const service = container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
    const already = new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "This customer is already blocked.",
    );
    const [existing] = await service.listReviewBlocks({ customer_id }, { take: 1 });
    if (existing) throw already;
    // Two staff blocking at the same moment: the second write hits the unique index.
    const block = await service.createReviewBlocks({ customer_id }).catch((e) => {
      throw isUniqueViolation(e) ? already : e;
    });
    return new StepResponse(block, block.id);
  },
  async (id, { container }) => {
    if (id) await container.resolve<ReviewsModuleService>(REVIEWS_MODULE).deleteReviewBlocks([id]);
  },
);

/** Stops a customer from writing reviews and questions. Audited `review_block.create`. */
export const blockReviewAuthorWorkflow = createWorkflow(
  "block-review-author",
  (input: BlockInput) => {
    const block = blockStep(input);
    recordAuditStep(
      transform({ input, block }, ({ input, block }) => ({
        actor: input.actor,
        action: "review_block.create",
        entity_type: "review_block",
        entity_id: block.id,
        after: { customer_id: input.customer_id },
      })),
    );
    return new WorkflowResponse(block);
  },
);

const unblockStep = createStep(
  "unblock-review-author",
  async ({ id }: DeleteInput, { container }) => {
    const service = container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
    const block = await service.retrieveReviewBlock(id); // 404 when unknown
    await service.deleteReviewBlocks([id]);
    const undo = { id, customer_id: block.customer_id };
    return new StepResponse(undo, undo);
  },
  async (undo, { container }) => {
    if (undo)
      await container.resolve<ReviewsModuleService>(REVIEWS_MODULE).createReviewBlocks(undo);
  },
);

/** Lets the customer write again. The row is deleted; the audit log keeps who and when. */
export const unblockReviewAuthorWorkflow = createWorkflow(
  "unblock-review-author",
  (input: DeleteInput) => {
    const block = unblockStep(input);
    recordAuditStep(
      transform({ input, block }, ({ input, block }) => ({
        actor: input.actor,
        action: "review_block.delete",
        entity_type: "review_block",
        entity_id: input.id,
        before: { customer_id: block.customer_id },
      })),
    );
    return new WorkflowResponse(block);
  },
);
