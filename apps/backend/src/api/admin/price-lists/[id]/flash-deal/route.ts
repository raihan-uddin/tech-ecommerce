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
import { revalidateStorefront } from "../../../../../lib/settings/revalidate";
import { syncFlashDealSoldOutWorkflow } from "../../../../../workflows/pricing/sync-flash-deal-sold-out";
import { updateFlashDealWorkflow } from "../../../../../workflows/pricing/update-flash-deal";

/**
 * GET /admin/price-lists/:id/flash-deal (`prices.view`, issue 1073) → `{flash_deal: {enabled,
 * showing, products: [{id, title, quantity, claimed, sold_out}]}}` for the price list's "Flash deal"
 * widget. `showing`: this list is the deal the storefront shows right now (lib/flash-deal.ts).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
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
    flash_deal: {
      enabled: isFlash(list),
      showing: pickLive(await listFlashLists(req.scope), new Date())?.id === id,
      products: products
        .map((p) => ({ ...p, title: title.get(p.id) ?? p.id }))
        .sort((a, b) => a.title.localeCompare(b.title)),
    },
  });
}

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
 * Answers like GET.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SetFlashDealBody>>,
  res: MedusaResponse,
) {
  await updateFlashDealWorkflow(req.scope).run({
    input: { price_list_id: req.params.id!, ...req.validatedBody, actor: auditActor(req) },
  });
  // The quantity is a cap: a product at or over its new quantity loses the deal price, one that
  // is under it again gets it back (same audit trail, this staff member as the actor).
  await syncFlashDealSoldOutWorkflow(req.scope).run({
    input: { price_list_id: req.params.id!, actor: auditActor(req) },
  });
  void revalidateStorefront(["listing"], req.scope.resolve(ContainerRegistrationKeys.LOGGER));
  return GET(req, res);
}
