import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  checkPromotion,
  savedPromotion,
  type MarginPromotion,
  type Method,
  type SavedPromotion,
} from "./margin-check";

type Rule = NonNullable<MarginPromotion["rules"]>[number] & { id?: string };
type Body = MarginPromotion & { status?: string };
type RulesBody = { create?: Rule[]; update?: Rule[]; delete?: string[] };

/** Known to the admin, which says it in both languages (admin/lib/sdk.ts). */
export const marginRefusal = (products: number) =>
  `Not saved. This promotion would sell ${products} ${products === 1 ? "product" : "products"} below cost plus your minimum margin. Set the status to Draft and save. Then use “Switch on anyway” in the Margin card on the promotion's page.`;

const METHOD_KEYS = ["type", "value", "target_type", "allocation", "max_quantity"] as const;

/** Whether the request makes the discount another one. Medusa's edit form always sends all of it. */
function changesDiscount(saved: SavedPromotion, body: Body): boolean {
  const before = saved.application_method ?? {};
  const after: Method = body.application_method ?? {};
  return (
    (body.type !== undefined && body.type !== saved.type) ||
    METHOD_KEYS.some((k) => k in after && String(after[k] ?? "") !== String(before[k] ?? ""))
  );
}

/**
 * Refuses (409) to switch on a promotion that takes a product below cost plus the minimum margin,
 * or to change a `running` one so that a product gets an even lower price (issue 352). The Owner goes on with a reason through
 * POST /admin/promotions/:id/activate. Promotions are Owner only (rbac/route-table.ts), so the
 * message reaches nobody who may not see costs.
 */
async function refuseBelowMargin(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
  promotion: MarginPromotion | null,
  running?: MarginPromotion,
) {
  const check = promotion && (await checkPromotion(req.scope, promotion, running));
  if (!check?.products_below) return next();
  res.status(409).json({
    type: "not_allowed",
    code: "below_margin",
    message: marginRefusal(check.products_below),
  });
}

/** POST /admin/promotions and /admin/promotions/:id. */
export async function promotionMarginGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.validatedBody ?? req.body ?? {}) as Body;
  if (!req.params.id) {
    return refuseBelowMargin(req, res, next, body.status === "active" ? body : null);
  }
  const saved = await savedPromotion(req.scope, req.params.id);
  const running = (body.status ?? saved.status) === "active";
  const relevant = running && (saved.status !== "active" || changesDiscount(saved, body));
  return refuseBelowMargin(
    req,
    res,
    next,
    relevant
      ? {
          ...saved,
          type: body.type ?? saved.type,
          application_method: { ...saved.application_method, ...body.application_method },
        }
      : null,
    saved.status === "active" ? saved : undefined,
  );
}

/** The rules as the batch request leaves them. */
function applyBatch(rules: Rule[], body: RulesBody): Rule[] {
  const gone = new Set(body.delete ?? []);
  const updates = new Map((body.update ?? []).map((r) => [r.id, r]));
  return [
    ...rules.filter((r) => !gone.has(r.id!)).map((r) => ({ ...r, ...updates.get(r.id) })),
    ...(body.create ?? []),
  ];
}

/** POST /admin/promotions/:id/rules/batch (minimum order) and …/target-rules/batch (products). */
export const promotionRulesMarginGuard =
  (target: boolean) =>
  async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    const body = (req.validatedBody ?? req.body ?? {}) as RulesBody;
    const saved = await savedPromotion(req.scope, req.params.id!);
    if (saved.status !== "active") return next();
    const method = saved.application_method ?? {};
    return refuseBelowMargin(
      req,
      res,
      next,
      target
        ? {
            ...saved,
            application_method: {
              ...method,
              target_rules: applyBatch(method.target_rules ?? [], body),
            },
          }
        : { ...saved, rules: applyBatch(saved.rules ?? [], body) },
      saved,
    );
  };
