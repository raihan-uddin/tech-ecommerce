import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { auditRowsWithRetry, recordAudit } from "../../../../../lib/audit/record";
import {
  hasRules,
  isFlash,
  keptForSome,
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
import { keepPriceListVersion, priceListChanged } from "../../../../../lib/record-version";
import { BULK_KEY } from "../../../../../lib/quantity-prices";
import { SINGLE_SALE_KEY } from "../../../../../lib/variant-sale";
import { MarginReason } from "../../../../../lib/price-margin-guard";
import { can, staffAccess } from "../../../../../lib/rbac/guard";
import { CURRENCY } from "../../../../../lib/seed-store";
import { withVariantPriceLock } from "../../../../../lib/variant-price-lock";
import { revalidateStorefront } from "../../../../../lib/settings/revalidate";
import { syncFlashDealSoldOutWorkflow } from "../../../../../workflows/pricing/sync-flash-deal-sold-out";
import {
  auditPrices,
  campaignAudit,
  fillPriceCampaignWorkflow,
} from "../../../../../workflows/pricing/fill-price-campaign";

/** After a fill, the caps could not be checked: the new deal prices are already live. */
export const CAMPAIGN_CAP_WARNING =
  "Saved, but the sold-out check could not run. A sold-out product may be on sale at the deal price. Save again in a moment.";

export const FillCampaignBody = z
  .object({
    campaign: CampaignScope,
    /** Owner only: include products below cost plus the minimum margin, with this reason. */
    below_margin_reason: MarginReason.optional(),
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
  const filled = await withListLock(req.scope, req.params.id!, async () => {
    // Not the list the caller read: answered (issue 2429).
    if (await priceListChanged(req, res)) return null;
    const [list] = (await pricing.listPriceLists(
      { id: [req.params.id!] },
      { select: LIST_FIELDS, take: 1 },
    )) as FlashList[];
    if (!list) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Price list not found");
    const existing = (await pricing.listPrices(
      { price_list_id: [list.id] },
      { select: ["id", "rules_count"], take: null },
    )) as { id: string; rules_count?: number | null }[];
    refuseList(list, existing);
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
      // The workflow undoes its steps, but an undo can fail too: the log says what is there now.
      await logFailedFill(req, list, input.was, keptBefore, err as Error);
      throw err;
    }
    await keepPriceListVersion(req, res);
    return { answer, flash: isFlash(list) };
  });
  if (!filled) return;
  const { answer, flash } = filled;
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
      warning = CAMPAIGN_CAP_WARNING;
    }
  }
  void revalidateStorefront(["listing"], logger);
  res.json({ campaign: answer, ...(warning ? { warning } : {}) });
}

/**
 * Lists a campaign must never replace (the fill deletes every price in the list): not a Sale; the
 * shop's bulk (quantity) prices; a list with rules (a customer group's prices would become
 * everyone's) or with such a price in it; and a list with prices that is not a campaign yet (made by hand in the old admin).
 */
export function refuseList(list: FlashList, prices: { rules_count?: number | null }[]) {
  const meta = (list.metadata ?? {}) as Record<string, unknown>;
  const refuse = (why: string) => {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, why);
  };
  if (list.type !== "sale") refuse("Only a Sale price list can be a campaign.");
  if (meta[BULK_KEY] === true) {
    refuse("This is the shop's bulk price list. It cannot be a campaign.");
  }
  // One variant's own sale (issue 2390), even sold out.
  if (meta[SINGLE_SALE_KEY]) refuse("This is one product's own sale. It cannot be a campaign.");
  if (hasRules(list)) {
    refuse("This price list is for some customers only. It cannot be a campaign.");
  }
  if (prices.some((p) => p.rules_count) || keptForSome(list)) {
    refuse(
      "A price in this list is for one customer group or one region only. Change it in the old admin first.",
    );
  }
  // Prices set by hand, in the list or kept aside for a sold-out flash product.
  if (
    !meta[CAMPAIGN_KEY] &&
    (prices.length > 0 || Object.keys(soldOutPrices(list.metadata)).length)
  ) {
    refuse("This price list already has prices set by hand. Make a new campaign instead.");
  }
}

/**
 * One save of a list at a time (plan + fill), with Medusa's own price list routes and the flash
 * deal's sold-out sync, which writes the same prices and copy. A second one waits, and answers 409
 * with nothing changed when the first takes too long.
 */
const withListLock = <T>(
  container: MedusaRequest["scope"],
  listId: string,
  fn: () => Promise<T>,
): Promise<T> =>
  withVariantPriceLock(
    container,
    listId,
    fn,
    "This campaign is being saved by someone else. Load it again and retry.",
  );

type PriceRow = { variant_id: string; amount: number };
const priceKey = (rows: PriceRow[]) =>
  rows
    .map((r) => `${r.variant_id}:${r.amount}`)
    .sort()
    .join(",");

/**
 * `price_list.campaign.failed`, checked, not assumed: the list's prices, campaign settings and
 * kept sold-out prices are read again and compared with those from before the fill. `differs` names
 * what is not as it was; `readable: false`: not all of it could be read, counted as changed. When
 * changed, the prices before and now per variant follow (the kept ones only when they differ), as a
 * fill logs them (`price_list.campaign.prices`, `state: "after_failed_fill"`), in a write of their
 * own, so the first entry never depends on them. Written with the usual retries. Like other changes
 * (lib/audit/core-writes.ts), only the first try is waited for: the retries run without the list's
 * lock, so an entry can be stored after a newer fill's. `checked_at` is when this was read. The
 * fill's own error is the answer.
 */
async function logFailedFill(
  req: MedusaRequest,
  list: FlashList,
  was: PriceRow[],
  keptBefore: Record<string, StoredPrice[]>,
  error: Error,
) {
  const actor = auditActor(req);
  let now: PriceRow[] | null = null;
  let fresh: FlashList | undefined;
  try {
    now = (await listDealPrices(req.scope, list.id)).map((p) => ({
      variant_id: p.variant_id,
      amount: p.amount,
    }));
    [fresh] = (await req.scope
      .resolve(Modules.PRICING)
      .listPriceLists({ id: [list.id] }, { select: LIST_FIELDS, take: 1 })) as FlashList[];
  } catch {
    // Said by `readable` below.
  }
  const checked_at = new Date().toISOString();
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const keptNow = fresh ? soldOutPrices(fresh.metadata) : null;
  const differs = [
    ...(now && priceKey(now) !== priceKey(was) ? ["prices"] : []),
    ...(fresh && !same(fresh.metadata?.[CAMPAIGN_KEY], list.metadata?.[CAMPAIGN_KEY])
      ? ["settings"]
      : []),
    ...(keptNow && !same(keptNow, keptBefore) ? ["kept"] : []),
  ];
  const readable = !!now && !!fresh;
  const changed = !readable || differs.length > 0;
  const failed = {
    action: "price_list.campaign.failed",
    entity_type: "price_list",
    entity_id: list.id,
    before: null,
    after: {
      checked_at,
      changed,
      readable,
      differs,
      prices: now?.length ?? null,
      error: error.name,
    },
  };
  const prices =
    changed && now
      ? auditPrices(
          list.id,
          { was, now },
          differs.includes("kept") ? { was: keptBefore, now: keptNow } : { was: null, now: null },
          { state: "after_failed_fill", checked_at },
        )
      : [];
  await new Promise<void>((done) => {
    const write = async () => {
      for (const entries of [[failed], prices]) {
        if (!entries.length) continue;
        const rows = entries.map((e) => ({ ...e, actor }));
        await auditRowsWithRetry(req.scope, rows, undefined, done);
      }
    };
    void write().finally(done);
  });
}
