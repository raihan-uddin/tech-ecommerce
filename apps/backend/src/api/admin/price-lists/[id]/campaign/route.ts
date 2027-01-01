import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { recordAudit } from "../../../../../lib/audit/record";
import {
  hasRules,
  isFlash,
  LIST_FIELDS,
  listDealPrices,
  soldOutPrices,
  type FlashList,
  type StoredPrice,
} from "../../../../../lib/flash-deal";
import {
  CAMPAIGN_KEY,
  campaignAnswer,
  CampaignScope,
  planCampaign,
} from "../../../../../lib/price-campaign";
import { BULK_KEY } from "../../../../../lib/quantity-prices";
import { can, staffAccess } from "../../../../../lib/rbac/guard";
import { CURRENCY } from "../../../../../lib/seed-store";
import { revalidateStorefront } from "../../../../../lib/settings/revalidate";
import { CAP_WARNING } from "../flash-deal/route";
import {
  soldOutLock,
  syncFlashDealSoldOutWorkflow,
} from "../../../../../workflows/pricing/sync-flash-deal-sold-out";
import {
  campaignAudit,
  fillPriceCampaignWorkflow,
} from "../../../../../workflows/pricing/fill-price-campaign";

export const FillCampaignBody = z
  .object({
    campaign: CampaignScope,
    /** Owner only: include products below cost plus the minimum margin, with this reason. */
    below_margin_reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

/**
 * POST /admin/price-lists/:id/campaign {campaign, below_margin_reason?} (`prices.edit` with
 * `cost.view`; issue 2391): replaces the sale price list's prices with the campaign's
 * (lib/price-campaign.ts) and keeps its settings in the metadata. Only the Owner may include
 * products below the margin, with a reason (as "Switch on anyway" for promotions, issue 352).
 * Audited: `price_list.campaign.started` before the first change (a crash half way still leaves
 * a trace), then `price_list.campaign.update` and the prices before and after
 * (`price_list.campaign.prices`). A flash deal's caps are checked again afterwards. The
 * storefront's listings are refreshed. → `{campaign}` as the preview answers it.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof FillCampaignBody>>,
  res: MedusaResponse,
) {
  const { campaign, below_margin_reason: reason } = req.validatedBody;
  // A reason (products below the margin) is Owner only: rbac/route-table.ts refuses it otherwise.
  const pricing = req.scope.resolve(Modules.PRICING);
  const { answer, flash } = await withListLock(req.scope, req.params.id!, async () => {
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
    if (!plan.lines.length && !plan.held.length) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "No product in this campaign can get the discount. Nothing was saved.",
      );
    }
    const answer = campaignAnswer(plan, can(staffAccess(req), "cost.view"));
    const was = await listDealPrices(req.scope, list.id);
    // Sold-out flash products keep a copy of their prices to put back later: it gets the new
    // discount. A copy of a product no longer in the campaign is dropped, so it never comes back.
    const keptBefore = soldOutPrices(list.metadata);
    const kept: Record<string, StoredPrice[]> = {};
    for (const h of plan.held) {
      (kept[h.product_id] ??= []).push({
        variant_id: h.variant_id,
        amount: h.sale,
        currency_code: CURRENCY,
      });
    }
    const input = {
      price_list_id: list.id,
      campaign: { ...campaign, include_below_margin: !!reason },
      reason: reason ?? null,
      create: plan.lines.map((l) => ({ variant_id: l.variant_id, amount: l.sale })),
      delete: existing.map((p) => p.id),
      before: list.metadata?.[CAMPAIGN_KEY] ?? null,
      sold_out: Object.keys(keptBefore).length ? kept : null,
      sold_out_before: Object.keys(keptBefore).length ? keptBefore : null,
      counts: {
        products: answer.products,
        variants: answer.variants,
        skipped: answer.skipped,
      },
      was: was.map((p) => ({ variant_id: p.variant_id, amount: p.amount })),
      actor: auditActor(req),
    };
    // Before the first change, fail-closed: no entry, nothing changes.
    await recordAudit(req.scope, {
      ...campaignAudit(input)[0]!,
      action: "price_list.campaign.started",
      actor: input.actor,
    });
    try {
      await fillPriceCampaignWorkflow(req.scope).run({ input });
    } catch (err) {
      // The workflow undid its steps: the log says so beside "started".
      await recordAudit(req.scope, {
        action: "price_list.campaign.failed",
        entity_type: "price_list",
        entity_id: list.id,
        before: null,
        after: { changed: false, error: (err as Error).name },
        actor: input.actor,
      }).catch((auditErr: Error) =>
        req.scope
          .resolve(ContainerRegistrationKeys.LOGGER)
          .error(`[price-campaign] failed-fill entry not written: ${auditErr.name}`),
      );
      throw err;
    }
    return { answer, flash: isFlash(list) };
  });
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  // A flash deal: the new prices may have put back a product past its quantity. The caps are
  // checked again, outside the lock the check takes itself. The fill is committed: a failure
  // here is reported beside it (as the flash-deal route does), and logged.
  let warning: string | undefined;
  if (flash) {
    try {
      await syncFlashDealSoldOutWorkflow(req.scope).run({
        input: { price_list_id: req.params.id!, actor: auditActor(req) },
      });
    } catch (err) {
      logger.error(`[price-campaign] cap check after a fill failed: ${(err as Error).message}`);
      warning = CAP_WARNING;
    }
  }
  void revalidateStorefront(["listing"], logger);
  res.json({ campaign: answer, ...(warning ? { warning } : {}) });
}

/**
 * Lists a campaign must never replace (the fill deletes every price in the list): not a Sale; the
 * shop's bulk (quantity) prices; a list with rules (a customer group's prices would become
 * everyone's); and a list with prices that is not a campaign yet (made by hand in the old admin).
 */
export function refuseList(list: FlashList, prices: number) {
  const meta = (list.metadata ?? {}) as Record<string, unknown>;
  const refuse = (why: string) => {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, why);
  };
  if (list.type !== "sale") refuse("Only a Sale price list can be a campaign.");
  if (meta[BULK_KEY] === true) {
    refuse("This is the shop's bulk price list. It cannot be a campaign.");
  }
  // One variant's own sale (issue 2390, lib/variant-sale.ts SINGLE_SALE_KEY), even sold out.
  if (meta.single_sale) refuse("This is one product's own sale. It cannot be a campaign.");
  if (hasRules(list)) {
    refuse("This price list is for some customers only. It cannot be a campaign.");
  }
  // Prices set by hand, in the list or kept aside for a sold-out flash product.
  if (!meta[CAMPAIGN_KEY] && (prices > 0 || Object.keys(soldOutPrices(list.metadata)).length)) {
    refuse("This price list already has prices set by hand. Make a new campaign instead.");
  }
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
    // The flash deal's sold-out sync writes the same prices and copy: never at the same time.
    return container.resolve(Modules.LOCKING).execute(soldOutLock(listId), fn, { timeout: 10 });
  });
}
