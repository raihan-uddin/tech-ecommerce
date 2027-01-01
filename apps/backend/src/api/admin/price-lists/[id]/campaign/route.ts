import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { hasRules, LIST_FIELDS, type FlashList } from "../../../../../lib/flash-deal";
import {
  CAMPAIGN_KEY,
  campaignAnswer,
  CampaignScope,
  planCampaign,
} from "../../../../../lib/price-campaign";
import { BULK_KEY } from "../../../../../lib/quantity-prices";
import { can, staffAccess } from "../../../../../lib/rbac/guard";
import { revalidateStorefront } from "../../../../../lib/settings/revalidate";
import { fillPriceCampaignWorkflow } from "../../../../../workflows/pricing/fill-price-campaign";

export const FillCampaignBody = z
  .object({
    campaign: CampaignScope,
    /** Owner only: include products below cost plus the minimum margin, with this reason. */
    below_margin_reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

/**
 * POST /admin/price-lists/:id/campaign {campaign, below_margin_reason?} (`prices.edit`; issue
 * 2391): replaces the sale price list's prices with the campaign's (lib/price-campaign.ts) and
 * keeps the scope in its metadata. Only the Owner may include products below the margin, with a
 * reason (as "Switch on anyway" for promotions, issue 352). Audited as `price_list.campaign.update`;
 * the storefront's listings are refreshed. → `{campaign}` as the preview answers it.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof FillCampaignBody>>,
  res: MedusaResponse,
) {
  const { campaign, below_margin_reason: reason } = req.validatedBody;
  // A reason (products below the margin) is Owner only: rbac/route-table.ts refuses it otherwise.
  const pricing = req.scope.resolve(Modules.PRICING);
  const answer = await withListLock(req.scope, req.params.id!, async () => {
    const [list] = (await pricing.listPriceLists(
      { id: [req.params.id!] },
      { select: LIST_FIELDS, take: 1 },
    )) as FlashList[];
    if (!list) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Price list not found");
    const existing = await pricing.listPrices(
      { price_list_id: [list.id] },
      { select: ["id"], take: null },
    );
    refuseList(list, existing.length);
    const plan = await planCampaign(req.scope, campaign, { includeBelowMargin: !!reason, list });
    if (!plan.lines.length) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "No product in this campaign can get the discount. Nothing was saved.",
      );
    }
    const answer = campaignAnswer(plan, can(staffAccess(req), "cost.view"));
    await fillPriceCampaignWorkflow(req.scope).run({
      input: {
        price_list_id: list.id,
        campaign: { ...campaign, include_below_margin: !!reason },
        reason: reason ?? null,
        create: plan.lines.map((l) => ({ variant_id: l.variant_id, amount: l.sale })),
        delete: existing.map((p) => p.id),
        before: list.metadata?.[CAMPAIGN_KEY] ?? null,
        counts: { products: answer.products, variants: answer.variants, skipped: answer.skipped },
        actor: auditActor(req),
      },
    });
    return answer;
  });
  void revalidateStorefront(["listing"], req.scope.resolve(ContainerRegistrationKeys.LOGGER));
  res.json({ campaign: answer });
}

/**
 * Lists a campaign must never replace (the fill deletes every price in the list): not a Sale; the
 * shop's bulk (quantity) prices; a list with rules (a customer group's prices would become
 * everyone's); and a list with prices that is not a campaign yet (made by hand in the old admin).
 */
export function refuseList(list: FlashList, prices: number) {
  const meta = (list.metadata ?? {}) as Record<string, unknown>;
  const why =
    list.type !== "sale"
      ? "Only a Sale price list can be a campaign."
      : meta[BULK_KEY] === true
        ? "This is the shop's bulk price list. It cannot be a campaign."
        : hasRules(list)
          ? "This price list is for some customers only. It cannot be a campaign."
          : !meta[CAMPAIGN_KEY] && prices > 0
            ? "This price list already has prices set by hand. Make a new campaign instead."
            : null;
  if (why) throw new MedusaError(MedusaError.Types.INVALID_DATA, why);
}

type Knex = {
  transaction<T>(
    fn: (trx: {
      raw(sql: string, b?: unknown[]): Promise<{ rows: { locked: boolean }[] }>;
    }) => Promise<T>,
  ): Promise<T>;
};

/**
 * One fill of a list at a time (plan + fill): a second one while the first runs answers 409,
 * nothing changed, instead of both deleting the same prices.
 */
async function withListLock<T>(
  container: MedusaRequest["scope"],
  listId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Knex;
  return pg.transaction(async (trx) => {
    const { rows } = await trx.raw(
      "select pg_try_advisory_xact_lock(hashtext('technova.price_campaign'), hashtext(?)) as locked",
      [listId],
    );
    if (!rows[0]?.locked) {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "This campaign is being saved by someone else. Load it again and retry.",
      );
    }
    return fn();
  });
}
