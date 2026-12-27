import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import {
  DELIVERY_PROMOTION_FIELDS,
  type DeliveryPromotion,
  clashText,
  clashWith,
  meet,
  reducesDelivery,
  runsAt,
} from "./delivery-clash";
import { dhakaTime } from "./payments/open-sessions";

async function activeDeliveryPromotions(container: MedusaContainer) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "promotion",
    fields: DELIVERY_PROMOTION_FIELDS,
    filters: { status: "active", application_method: { target_type: "shipping_methods" } },
  });
  return (data as DeliveryPromotion[]).filter(reducesDelivery);
}

function refuseClash(promotion: DeliveryPromotion, active: DeliveryPromotion[]) {
  const other = clashWith(promotion, active);
  if (other) {
    const { text } = clashText(promotion, other, (iso) => dhakaTime(new Date(iso)));
    throw new MedusaError(MedusaError.Types.INVALID_DATA, text.en);
  }
}

/**
 * Admin middleware on POST /admin/promotions: a new promotion is refused before anything is saved.
 * Undoing a create leaves the campaign that was made with it, and its identifier is then taken.
 */
export async function refuseClashingPromotion(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.validatedBody ?? req.body ?? {}) as Omit<DeliveryPromotion, "id"> & {
    campaign_id?: string | null;
  };
  const promotion: DeliveryPromotion = { ...body, id: "" };
  if (!reducesDelivery(promotion)) return next();
  if (body.campaign_id) {
    const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "campaign",
      fields: ["starts_at", "ends_at"],
      filters: { id: body.campaign_id },
    });
    promotion.campaign = data[0];
  }
  refuseClash(promotion, await activeDeliveryPromotions(req.scope));
  next();
}

/**
 * Refuses the saved change of these promotions when one of them now shares a delivery charge with
 * another (issue 2073). It runs after the save, inside the workflow, which then undoes the change:
 * of two staff who save at the same moment, the later one always sees the other's promotion.
 */
export async function refuseDeliveryClash(container: MedusaContainer, ids: string[]) {
  const active = await activeDeliveryPromotions(container);
  for (const promotion of active.filter((p) => ids.includes(p.id))) {
    refuseClash(promotion, active);
  }
}

/**
 * Admin middleware where a staff order gets promotion codes: a second discount on its delivery is
 * refused, because the order could not be saved with two (issue 2073).
 */
export async function refuseSecondDeliveryCode(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const codes = ((req.validatedBody ?? req.body) as { promo_codes?: string[] } | undefined)
    ?.promo_codes;
  if (!codes?.length) return next();
  const active = (await activeDeliveryPromotions(req.scope)).filter((p) => runsAt(p));
  const added = active.filter((p) => codes.includes(p.code ?? ""));
  if (!added.length) return next();
  let onOrder: string[] = [];
  if (req.params.id) {
    const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: ["promotions.id"],
      filters: { id: req.params.id },
    });
    onOrder = (data[0]?.promotions ?? []).flatMap((p: { id: string } | null) => (p ? [p.id] : []));
  }
  const others = active.filter(
    (p) => p.is_automatic || added.includes(p) || onOrder.includes(p.id),
  );
  for (const promotion of added) {
    const other = others.find((o) => meet(promotion, o));
    if (other) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        other.is_automatic
          ? `${other.code} already reduces the delivery charge of this order, and an order can have only one delivery discount. Leave out the new code.`
          : `${other.code} also reduces the delivery charge, but an order can have only one delivery discount. Remove one of the two.`,
      );
    }
  }
  next();
}
