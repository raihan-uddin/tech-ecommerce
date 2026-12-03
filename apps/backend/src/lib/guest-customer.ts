import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";

type Address = { first_name?: string | null; last_name?: string | null; phone?: string | null };
type OrderRow = { customer?: unknown; shipping_address?: Address | null };

/**
 * Guest orders placed with a mobile number only have no customer record, so order lists show
 * "-" in the Customer column (#801). For those rows the list answers with a stand-in built from
 * the shipping address: the name, with the phone after it so two guests can be told apart.
 * It has no `id` (there is no customer to open) and is never stored.
 */
export function guestCustomer(order: OrderRow) {
  const a = order.shipping_address;
  if (order.customer || !a) return null;
  const first_name = a.first_name?.trim() || null;
  const phone = a.phone?.trim() || null;
  const last_name = [a.last_name?.trim(), phone].filter(Boolean).join(" · ") || null;
  if (!first_name && !last_name) return null;
  return { id: null, has_account: false, email: null, first_name, last_name, phone };
}

/** Admin middleware on GET /admin/orders: fills `customer` for guest orders (see above). */
export function addGuestCustomer(
  _req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const orders = (body as { orders?: OrderRow[] } | null)?.orders;
    if (Array.isArray(orders)) {
      for (const o of orders) {
        const guest = guestCustomer(o);
        if (guest) o.customer = guest;
      }
    }
    return json(body);
  };
  next();
}
