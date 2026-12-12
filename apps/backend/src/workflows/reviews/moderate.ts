import { MedusaError } from "@medusajs/framework/utils";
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

// Staff moderation of reviews and questions (`reviews.moderate`, issue 903). Audited fail-closed:
// if the audit entry cannot be written, the change is undone.

type ReviewInput = {
  id: string;
  status?: ReviewStatus;
  reply?: string | null;
  actor: AuditActor;
};

const moderateReviewStep = createStep(
  "moderate-product-review",
  async ({ id, status, reply }: ReviewInput, { container }) => {
    const service = container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
    const current = await service.retrieveProductReview(id); // 404 when unknown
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
    const updated = await service.updateProductReviews({ id, ...change });
    return new StepResponse(
      { review: updated, before, after: { ...before, ...change } },
      { id, before },
    );
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container
      .resolve<ReviewsModuleService>(REVIEWS_MODULE)
      .updateProductReviews({ id: undo.id, ...undo.before });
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
  actor: AuditActor;
};

const answerQuestionStep = createStep(
  "answer-product-question",
  async ({ id, status, answer }: QuestionInput, { container }) => {
    const service = container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
    const current = await service.retrieveProductQuestion(id);
    const before = {
      status: current.status,
      answer: current.answer,
      answered_at: current.answered_at,
    };
    const change = {
      ...(status !== undefined ? { status } : {}),
      ...(answer !== undefined && answer !== current.answer
        ? { answer, answered_at: answer ? new Date() : null }
        : {}),
    };
    const after = { ...before, ...change };
    if (after.status === "published" && !after.answer) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "A question is published with its answer: write the answer first.",
      );
    }
    const updated = await service.updateProductQuestions({ id, ...change });
    return new StepResponse({ question: updated, before, after }, { id, before });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container
      .resolve<ReviewsModuleService>(REVIEWS_MODULE)
      .updateProductQuestions({ id: undo.id, ...undo.before });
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
