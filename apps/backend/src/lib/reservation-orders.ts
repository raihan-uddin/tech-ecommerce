import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { can, peekStaffAccess } from "./rbac/guard";

type Reservation = { line_item_id?: string | null };

/**
 * GET /admin/reservations: adds `line_item.order_id` for staff who may see orders. The "Order ID"
 * column of Medusa's own Reservations list on an inventory item's page reads it, but its server
 * leaves it out; the steps on the order page send staff there (issue 1779). Nothing else of the
 * order, and one query for the page.
 */
export function addReservationOrders(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const access = peekStaffAccess(req);
  if (!access || !can(access, "orders.view")) return next();
  const json = res.json.bind(res);
  const send = async (body: { reservations?: Reservation[] } | undefined) => {
    const ids = (body?.reservations ?? []).flatMap((r) => r.line_item_id ?? []);
    if (!ids.length) return json(body);
    let orderOf: Map<string, string>;
    try {
      const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "order_item",
        fields: ["item_id", "order_id"],
        filters: { item_id: ids },
      });
      orderOf = new Map(
        (data as unknown as { item_id: string; order_id: string }[]).map((i) => [
          i.item_id,
          i.order_id,
        ]),
      );
    } catch (err) {
      // The list itself is right: shown without the orders, as Medusa does.
      req.scope
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`Reservations without their orders: ${(err as Error).message}`);
      return json(body);
    }
    json({
      ...body,
      reservations: body!.reservations!.map((r) => {
        const order_id = orderOf.get(r.line_item_id ?? "");
        return order_id ? { ...r, line_item: { order_id } } : r;
      }),
    });
  };
  res.json = ((body: never) => {
    void send(body);
    return res;
  }) as typeof res.json;
  next();
}
