import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { promotionProblem, type PromotionSettings } from "./promotion-problem";

type Settings = PromotionSettings & { status?: string | null };

/** The currencies of the shop's regions; a cart has its region's. */
async function shopCurrencies(scope: MedusaContainer): Promise<string[]> {
  const query = scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data: regions } = await query.graph({ entity: "region", fields: ["currency_code"] });
  return regions.map((r) => r.currency_code);
}

/**
 * Refuses to switch on a saved promotion that can never work in the shop (issue 2051), for the
 * Owner's activate route that goes past the minimum margin (issue 352).
 */
export async function assertPromotionCanWork(scope: MedusaContainer, saved: PromotionSettings) {
  const problem = promotionProblem(saved, await shopCurrencies(scope), true);
  if (problem) throw new MedusaError(MedusaError.Types.INVALID_DATA, problem.en);
}

/**
 * Admin middleware on POST /admin/promotions and /admin/promotions/:id (issue 2051): refuses a
 * promotion that can never work in the shop. A change is refused only when it brings the problem
 * or starts the promotion: an older one that has it can still be stopped or put right.
 */
export async function refuseDeadPromotion(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.validatedBody ?? req.body ?? {}) as Settings;
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const currencies = await shopCurrencies(req.scope);
  let saved: Settings | undefined;
  if (req.params.id) {
    const { data } = await query.graph({
      entity: "promotion",
      fields: [
        "status",
        "is_automatic",
        "application_method.target_type",
        "application_method.currency_code",
      ],
      filters: { id: req.params.id },
    });
    saved = data[0] as Settings | undefined;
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
  const starts = body.status === "active" && saved?.status !== "active";
  if (after && (starts || after.en !== before?.en)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, after.en);
  }
  next();
}
