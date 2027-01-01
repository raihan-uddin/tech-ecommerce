import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { MAX_DEAL_QUANTITY } from "../../../../../lib/flash-deal";
import { can, staffAccess } from "../../../../../lib/rbac/guard";
import { revalidateStorefront } from "../../../../../lib/settings/revalidate";
import { withVariantPriceLock } from "../../../../../lib/variant-price-lock";
import {
  dhakaInstant,
  isBelowMargin,
  loadVariantBase,
  marginInfo,
  MAX_SALE_PERCENT,
  readVariantSale,
  saleAmount,
} from "../../../../../lib/variant-sale";
import { syncFlashDealSoldOutWorkflow } from "../../../../../workflows/pricing/sync-flash-deal-sold-out";
import {
  endVariantSaleWorkflow,
  setVariantSaleWorkflow,
} from "../../../../../workflows/pricing/set-variant-sale";

/**
 * GET /admin/variants/:id/sale (`prices.view`, issue 2390) → `{sale: {variant_id, paid_amount,
 * call_for_price, sales, other_sales, margin?}}`. `paid_amount` is what customers pay without a
 * sale. `sales` are the variant's own one-variant sales, newest first: `{price_list_id, state
 * (current | upcoming | ended | cancelled), starts_at, ends_at, amount, percent, flash: {quantity,
 * sold_out} | null}`. `other_sales` are the other public sale lists with a price for it
 * (campaigns, lists made in Medusa's admin), read only; the cart charges the lowest price. `margin`
 * `{cost_amount, min_margin_pct, lowest_allowed_amount}` only with `cost.view`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse, warning?: string) {
  const sale = await readVariantSale(req.scope, req.params.id!, can(staffAccess(req), "cost.view"));
  res.json({ ...(warning ? { warning } : {}), sale });
}

export const SetSaleBody = z
  .object({
    /** The sale price in whole taka, or … */
    sale_amount: z.number().int().min(1).optional(),
    /** … this much off what customers pay now, in whole percent. */
    percent: z.number().int().min(1).max(MAX_SALE_PERCENT).optional(),
    /** ISO times; without an offset they are Dhaka times. */
    starts_at: z.string().min(1).max(40),
    ends_at: z.string().min(1).max(40),
    /** Show it as a flash deal with this deal quantity; null or left out: a plain sale. */
    flash: z
      .object({ quantity: z.number().int().min(1).max(MAX_DEAL_QUANTITY) })
      .strict()
      .nullable()
      .optional(),
    /** Owner only (rbac/route-table.ts): sell below cost plus the minimum margin, with a reason. */
    below_margin_reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

/** Shown beside a saved sale when the flash deal's sold-out check after it did not run. */
export const SOLD_OUT_CHECK_WARNING =
  "Saved, but the sold-out check could not run. Save again in a moment.";

/**
 * POST /admin/variants/:id/sale (`prices.edit`) {sale_amount | percent, starts_at, ends_at,
 * flash?: {quantity}, below_margin_reason?}: sets the variant's open sale (current or upcoming),
 * or starts a new one. The price must be below what customers pay now; below cost plus the
 * minimum margin only the Owner may go, with a reason (409 `below_margin` otherwise). One save of a
 * variant's prices at a time (409 when another is still running). Audited as `price.sale.update`;
 * the storefront's listings are refreshed. Answers like GET.
 */
export async function POST(req: MedusaRequest<z.infer<typeof SetSaleBody>>, res: MedusaResponse) {
  const body = req.validatedBody;
  const variantId = req.params.id!;
  if ((body.sale_amount === undefined) === (body.percent === undefined)) {
    throw invalid("Give either a sale price or a percentage off, not both.");
  }
  const starts = dhakaInstant(body.starts_at);
  const ends = dhakaInstant(body.ends_at);
  if (!starts || !ends) throw invalid("Give the start and the end as a date and time.");
  if (ends <= starts) throw invalid("The sale must end after it starts.");
  const now = new Date();
  if (ends <= now) throw invalid("The end must be in the future.");

  const outcome = await withVariantPriceLock(req.scope, variantId, async () => {
    const base = await loadVariantBase(req.scope, variantId);
    if (base.call_for_price) {
      throw invalid("This variant is call for price. Give it a price before putting it on sale.");
    }
    if (base.paid === null) throw invalid("This variant has no price yet.");
    const amount = saleAmount(base.paid, body);
    if (amount < 1 || amount >= base.paid) {
      throw invalid(
        `The sale price must be lower than the price customers pay now (${base.paid}).`,
      );
    }
    const margin = await marginInfo(req.scope, variantId);
    const below = isBelowMargin(amount, margin);
    if (below && !body.below_margin_reason) {
      const seesCost = can(staffAccess(req), "cost.view");
      return {
        type: "not_allowed",
        code: "below_margin",
        message:
          "Not saved. This sale price is below cost plus your minimum margin. Only the Owner can set it, with a reason.",
        ...(seesCost ? { lowest_allowed_amount: margin.lowest_allowed_amount } : {}),
      };
    }
    const { result } = await setVariantSaleWorkflow(req.scope).run({
      input: {
        variant_id: variantId,
        amount,
        starts_at: starts.toISOString(),
        ends_at: ends.toISOString(),
        flash_quantity: body.flash?.quantity ?? null,
        reason: below ? body.below_margin_reason! : null,
        now: now.toISOString(),
        actor: auditActor(req),
      },
    });
    return { saved: result.price_list_id };
  });
  if ("code" in outcome) {
    res.status(409).json(outcome);
    return;
  }
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  // The deal quantity is a cap (lib/flash-deal.ts): the check runs after the save, as the flash
  // deal widget does. The save is committed; a failure here is reported beside it.
  let warning: string | undefined;
  if (body.flash) {
    try {
      await syncFlashDealSoldOutWorkflow(req.scope).run({
        input: { price_list_id: outcome.saved, actor: auditActor(req) },
      });
    } catch (err) {
      logger.error(`[variant-sale] sold-out check after a save failed: ${(err as Error).name}`);
      warning = SOLD_OUT_CHECK_WARNING;
    }
  }
  void revalidateStorefront(["listing"], logger);
  return GET(req, res, warning);
}

/**
 * DELETE /admin/variants/:id/sale (`prices.edit`): ends the open sale. A current one ends now and
 * stays in the list as ended; an upcoming one is cancelled. Nothing open: nothing changes.
 * Audited as `price.sale.end`; the storefront's listings are refreshed. Answers like GET.
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const variantId = req.params.id!;
  const { result } = await withVariantPriceLock(req.scope, variantId, () =>
    endVariantSaleWorkflow(req.scope).run({
      input: { variant_id: variantId, now: new Date().toISOString(), actor: auditActor(req) },
    }),
  );
  if (result.changed) {
    void revalidateStorefront(["listing"], req.scope.resolve(ContainerRegistrationKeys.LOGGER));
  }
  return GET(req, res);
}
