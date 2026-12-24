import type { Context } from "@medusajs/framework/types";
import { InjectManager, MedusaContext, MedusaService } from "@medusajs/framework/utils";
import type { EntityManager } from "@medusajs/framework/mikro-orm/knex";
import { ProductQuestion, ProductReview, ReviewBlock } from "./models/review";

export type RatingSummary = {
  /** Mean of the approved ratings, one decimal; null when there are none. */
  average: number | null;
  count: number;
  /** Approved reviews per star, keys "1" to "5". */
  distribution: Record<string, number>;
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
}

export default ReviewsModuleService;
