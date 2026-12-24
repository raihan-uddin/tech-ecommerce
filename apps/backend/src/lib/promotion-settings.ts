import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { promotionProblem, type PromotionSettings } from "./promotion-problem";

/**
 * Admin middleware on POST /admin/promotions and /admin/promotions/:id (issue 2051): refuses a
 * promotion that can never work in the shop. A change is refused only when it brings the problem:
 * an older promotion that has it can still be stopped or put right.
 */
export async function refuseDeadPromotion(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.validatedBody ?? req.body ?? {}) as PromotionSettings;
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data: regions } = await query.graph({ entity: "region", fields: ["currency_code"] });
  const currencies = regions.map((r) => r.currency_code);
  let saved: PromotionSettings | undefined;
  if (req.params.id) {
    const { data } = await query.graph({
      entity: "promotion",
      fields: [
        "is_automatic",
        "application_method.target_type",
        "application_method.currency_code",
      ],
      filters: { id: req.params.id },
    });
    saved = data[0] as PromotionSettings | undefined;
  }
  const after = promotionProblem(
    {
      is_automatic: body.is_automatic ?? saved?.is_automatic,
      application_method: { ...saved?.application_method, ...body.application_method },
    },
    currencies,
    !!saved,
  );
  const before = saved && promotionProblem(saved, currencies, true);
  if (after && after.en !== before?.en) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, after.en);
  }
  next();
}
