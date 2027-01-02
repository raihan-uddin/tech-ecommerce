import type { Context, InferTypeOf } from "@medusajs/framework/types";
import {
  InjectManager,
  InjectTransactionManager,
  MedusaContext,
  MedusaError,
  MedusaService,
} from "@medusajs/framework/utils";
import type { EntityManager } from "@medusajs/framework/mikro-orm/knex";
import { ProductQuestion, ProductReview, ReviewBlock } from "./models/review";
import { REVIEW_CHANGED_MESSAGE, versionOf } from "./version";

type ReviewRow = InferTypeOf<typeof ProductReview>;
type QuestionRow = InferTypeOf<typeof ProductQuestion>;

export type RatingSummary = {
  /** Mean of the approved ratings, one decimal; null when there are none. */
  average: number | null;
  count: number;
  /** Approved reviews per star, keys "1" to "5". */
  distribution: Record<string, number>;
};

type Change<Row, Before> = {
  /** What the audit log and an undo need of the row as it was. */
  before: Before;
  change: Partial<Row>;
};

class ReviewsModuleService extends MedusaService({
  ProductReview,
  ProductQuestion,
  ReviewBlock,
}) {
  /** Average, count and reviews per star of a product's approved reviews. */
  @InjectManager()
  async ratingSummary(
    productId: string,
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ): Promise<RatingSummary> {
    const rows = await sharedContext.manager!.execute<{ rating: number; n: string }[]>(
      `select rating, count(*) as n from product_review
        where product_id = ? and status = 'approved' and deleted_at is null group by rating`,
      [productId],
    );
    const distribution: Record<string, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let count = 0;
    let sum = 0;
    for (const r of rows) {
      distribution[r.rating] = Number(r.n);
      count += Number(r.n);
      sum += r.rating * Number(r.n);
    }
    return { average: count ? Math.round((sum / count) * 10) / 10 : null, count, distribution };
  }

  /**
   * One change of a review at a time, by staff or by its author (issue 427). `decide` gets the row
   * as it is under its lock, in the write's own transaction. With `expected` (the version the staff
   * member read) and a row changed since, by staff or by its author: CONFLICT, nothing written.
   */
  @InjectTransactionManager()
  async changeReview<Before extends object>(
    id: string,
    expected: string | undefined,
    decide: (current: ReviewRow) => Change<ReviewRow, Before>,
    @MedusaContext() sharedContext: Context = {},
  ) {
    await this.lockRow("review", id, sharedContext);
    const current = await this.retrieveProductReview(id, {}, sharedContext); // 404 when unknown
    assertVersion(current, expected);
    const { before, change } = decide(current);
    await this.updateProductReviews({ id, ...change }, sharedContext);
    const row = await this.saved(sharedContext, () =>
      this.retrieveProductReview(id, {}, sharedContext),
    );
    return { row, before, after: { ...before, ...change } };
  }

  /** As `changeReview`, for a question. */
  @InjectTransactionManager()
  async changeQuestion<Before extends object>(
    id: string,
    expected: string | undefined,
    decide: (current: QuestionRow) => Change<QuestionRow, Before>,
    @MedusaContext() sharedContext: Context = {},
  ) {
    await this.lockRow("question", id, sharedContext);
    const current = await this.retrieveProductQuestion(id, {}, sharedContext);
    assertVersion(current, expected);
    const { before, change } = decide(current);
    await this.updateProductQuestions({ id, ...change }, sharedContext);
    const row = await this.saved(sharedContext, () =>
      this.retrieveProductQuestion(id, {}, sharedContext),
    );
    return { row, before, after: { ...before, ...change } };
  }

  /** Soft-deletes the row under the same lock and version check; answers it as it was. */
  @InjectTransactionManager()
  async deleteUnchanged(
    kind: "review" | "question",
    id: string,
    expected: string | undefined,
    @MedusaContext() sharedContext: Context = {},
  ) {
    await this.lockRow(kind, id, sharedContext);
    const current =
      kind === "review"
        ? await this.retrieveProductReview(id, {}, sharedContext) // 404 when unknown
        : await this.retrieveProductQuestion(id, {}, sharedContext);
    assertVersion(current, expected);
    if (kind === "review") await this.softDeleteProductReviews([id], {}, sharedContext);
    else await this.softDeleteProductQuestions([id], {}, sharedContext);
    return current;
  }

  /** The row with its new `updated_at`, which the ORM sets only when it writes. */
  private async saved<Row>(context: Context, read: () => Promise<Row>) {
    await (context.transactionManager as EntityManager).flush();
    return read();
  }

  private async lockRow(kind: "review" | "question", id: string, context: Context) {
    const manager = context.transactionManager as EntityManager;
    await manager.execute(`select 1 from product_${kind} where id = ? for update`, [id]);
  }
}

function assertVersion(row: { updated_at: Date | string }, expected: string | undefined) {
  if (expected !== undefined && versionOf(row) !== expected) {
    throw new MedusaError(MedusaError.Types.CONFLICT, REVIEW_CHANGED_MESSAGE);
  }
}

export default ReviewsModuleService;
