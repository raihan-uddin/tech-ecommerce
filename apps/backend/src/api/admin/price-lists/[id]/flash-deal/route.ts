import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import {
  dealProducts,
  isFlash,
  LIST_FIELDS,
  listFlashLists,
  MAX_DEAL_QUANTITY,
  pickLive,
  type FlashList,
} from "../../../../../lib/flash-deal";
import { keepPriceListVersion, priceListChanged } from "../../../../../lib/record-version";
import { revalidateStorefront } from "../../../../../lib/settings/revalidate";
import { withVariantPriceLock } from "../../../../../lib/variant-price-lock";
import { syncFlashDealSoldOutWorkflow } from "../../../../../workflows/pricing/sync-flash-deal-sold-out";
import { updateFlashDealWorkflow } from "../../../../../workflows/pricing/update-flash-deal";
import { failureOf } from "../../../../../lib/db-failure";

/**
 * GET /admin/price-lists/:id/flash-deal (`prices.view`, issue 1073) → `{flash_deal: {enabled,
 * showing, products: [{id, title, quantity, claimed, sold_out, cap_blocked}]}}` for the price list's "Flash deal"
 * widget. `showing`: this list is the deal the storefront shows right now (lib/flash-deal.ts).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse, warning?: string) {
  const id = req.params.id!;
  const [list] = (await req.scope
    .resolve(Modules.PRICING)
    .listPriceLists({ id: [id] }, { select: LIST_FIELDS, take: 1 })) as FlashList[];
  if (!list) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Price list not found");

  const products = await dealProducts(req.scope, list, { fresh: true });
  const titles = products.length
    ? await req.scope
        .resolve(Modules.PRODUCT)
        .listProducts({ id: products.map((p) => p.id) }, { select: ["id", "title"], take: null })
    : [];
  const title = new Map(titles.map((p) => [p.id, p.title]));
  res.json({
    ...(typeof warning === "string" ? { warning } : {}),
    flash_deal: {
      enabled: isFlash(list),
      showing: pickLive(await listFlashLists(req.scope), new Date())?.id === id,
      products: products
        .map((p) => ({ ...p, title: title.get(p.id) ?? p.id }))
        .sort((a, b) => a.title.localeCompare(b.title)),
    },
  });
}

/** Shown in the widget when the save went through but the cap check after it did not. */
export const CAP_WARNING =
  "Saved, but the sold-out check could not run. Save again in a moment; deal prices were not changed.";

export const SetFlashDealBody = z
  .object({
    flash_deal: z.boolean().optional(),
    quantities: z
      .record(z.string().min(1), z.number().int().min(1).max(MAX_DEAL_QUANTITY).nullable())
      .optional(),
  })
  .strict();

/**
 * POST /admin/price-lists/:id/flash-deal {flash_deal?, quantities?} (`prices.edit`): marks the
 * sale price list as the shop's flash deal and saves the deal quantity per product (whole units;
 * null removes one). Only the keys sent change. Marking needs a start and an end date on the
 * list. Audited as `price_list.flash_deal.update`; the storefront's listings are refreshed.
 * One save of a list at a time (409 when another is still running). Answers like GET.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SetFlashDealBody>>,
  res: MedusaResponse,
) {
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  // One save of a price list at a time. The check below takes the same lock itself.
  const saved = await withVariantPriceLock(req.scope, req.params.id!, async () => {
    // Not the list the caller read: answered (issue 2429).
    if (await priceListChanged(req, res)) return false;
    await updateFlashDealWorkflow(req.scope).run({
      input: { price_list_id: req.params.id!, ...req.validatedBody, actor: auditActor(req) },
    });
    await keepPriceListVersion(req, res);
    return true;
  });
  if (!saved) return;
  // The quantity is a cap: a product at or over its new quantity loses the deal price, one that
  // is under it again gets it back (same audit trail, this staff member as the actor). The save
  // above is committed: a failure here is reported beside it, not instead of it.
  let warning: string | undefined;
  try {
    await syncFlashDealSoldOutWorkflow(req.scope).run({
      input: { price_list_id: req.params.id!, actor: auditActor(req) },
    });
  } catch (err) {
    logger.error(`[flash-deal] cap check after a save failed: ${failureOf(err)}`);
    warning = CAP_WARNING;
  }
  void revalidateStorefront(["listing"], logger);
  return GET(req, res, warning);
}
