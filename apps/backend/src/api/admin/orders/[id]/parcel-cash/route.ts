import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import {
  inShop,
  PARCEL_COD_FIELDS,
  parcelCod,
  sentCod,
  uncollectedCod,
  withCashAnswers,
  type OrderRow,
} from "../../../../../lib/courier-api/booking";

/**
 * GET /admin/orders/:id/parcel-cash — the cash each parcel's courier collects, as its label would
 * say it now (`cod_amount`, null = check with the office), what it was sent out with (`sent`, null
 * = not left or not known), and cash that is due but on no parcel (`uncollected`).
 * `test_cod_amount`: what a booking in test mode would send, for the order page's test button.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: PARCEL_COD_FIELDS,
    filters: { id: req.params.id! },
  });
  const [order] = await withCashAnswers(req.scope, data as unknown as OrderRow[]);
  if (!order) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found");
  res.json({
    parcels: (order.fulfillments ?? [])
      .filter((f) => !f.canceled_at)
      .map((f) => ({
        id: f.id,
        cod_amount: parcelCod(order, f),
        test_cod_amount: parcelCod(order, f, true),
        sent: sentCod(inShop(f)),
      })),
    uncollected: uncollectedCod(order),
  });
}
