import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MathBN, MedusaError, Modules } from "@medusajs/framework/utils";
import { PRICING_EXTRAS_MODULE } from "../modules/pricing-extras";
import type PricingExtrasModuleService from "../modules/pricing-extras/service";
import { minMarginPct } from "./margin-check";
import { namesOf } from "./price-margin-guard";
import { ORDER_NEEDS_COST_VIEW, orderBelowMarginMessage } from "./price-margin-text";
import { belowMinMargin, lowestAllowedPrice } from "./pricing-guard";
import { can, staffAccess } from "./rbac/guard";
import { OWNER_ROLE } from "./rbac/matrix";

/**
 * A price typed on a staff order or an order edit: below cost plus the shop's minimum margin only by
 * the Owner, with a reason, as every other price (lib/price-margin-guard.ts).
 *
 * - Looked at: what the customer pays per piece, after the discounts of the line.
 * - Only a line whose unit price is lower than the shop's own price for this customer and quantity:
 *   a promotion has its own check when it is switched on (lib/promotion-margin-guard.ts).
 * - Only a new line, one that costs less per piece than before, or one with more pieces. A price
 *   agreed earlier never stops an edit that leaves it alone.
 * - No known cost, and an item staff typed in themselves: no check.
 * - Without `cost.view`: refused for every such line, whatever the amount, so the answer never tells
 *   how high the cost is.
 *
 * Confirm decides, on Medusa's own preview of the edit. While typing, all but the Owner hear it at
 * once. Returns, claims and exchanges have other routes, where an item for nothing is normal.
 */
export type OrderLine = {
  id: string;
  variant_id?: string | null;
  quantity: number;
  unit_price: number;
  /** What is paid for the whole line, after its discounts. */
  paid: number;
};
/** One line for the answer, with `cost.view` only. */
type LowLine = { name: string; quantity: number; price: number; lowest_price: number };
/** For the activity log: every price that was typed, low or not. */
export type TypedPrice = {
  item_id?: string;
  variant_id: string;
  quantity: number;
  was: number | null;
  now: number;
  paid_each: number;
};
export type OrderPriceRefusal = {
  type: "not_allowed";
  code: "below_margin" | "needs_cost_view";
  message: string;
  lines?: LowLine[];
};

/** Medusa rounds a discount up to the next taka per line: that much is not a lower price. */
const ROUNDING = 1;

/** Whether the shop sells this line, or more of it, for less than before the edit. */
export function sellsLower(before: OrderLine | undefined, after: OrderLine): boolean {
  if (!before || after.quantity > before.quantity || after.unit_price < before.unit_price) {
    return true;
  }
  return (before.paid * after.quantity) / before.quantity - after.paid >= ROUNDING;
}

type RawLine = {
  id: string;
  variant_id?: string | null;
  quantity: unknown;
  unit_price: unknown;
  adjustments?: { amount: unknown }[] | null;
  actions?: { id: string }[];
};
const lineOf = (i: RawLine): OrderLine => {
  const off = MathBN.sum(0, ...(i.adjustments ?? []).map((a) => a.amount as number));
  return {
    id: i.id,
    variant_id: i.variant_id,
    quantity: Number(i.quantity),
    unit_price: Number(i.unit_price),
    paid: MathBN.sub(MathBN.mult(i.unit_price as number, i.quantity as number), off).toNumber(),
  };
};

export async function savedLines(container: MedusaContainer, orderId: string) {
  const order = await container
    .resolve(Modules.ORDER)
    .retrieveOrder(orderId, { relations: ["items", "items.adjustments"] });
  return ((order.items ?? []) as unknown as RawLine[]).map(lineOf);
}

/** What the cart takes the price from (Medusa's `fieldsForPricingContext`), groups included. */
const PRICING_FIELDS = [
  "id",
  "sales_channel_id",
  "currency_code",
  "region_id",
  "customer_id",
  "shipping_address.city",
  "shipping_address.country_code",
  "shipping_address.province",
  "shipping_address.postal_code",
  "email",
  "customer.id",
  "customer.groups.id",
];

/** The shop's own price of each line now, for this order's customer: group, bulk and deal prices. */
async function shopPrices(container: MedusaContainer, orderId: string, lines: OrderLine[]) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const [{ data: orders }, { data: variants }] = await Promise.all([
    query.graph({ entity: "order", fields: PRICING_FIELDS, filters: { id: orderId } }),
    query.graph({
      entity: "variant",
      fields: ["id", "price_set.id"],
      filters: { id: lines.map((l) => l.variant_id!) },
    }),
  ]);
  const context = Object.fromEntries(
    Object.entries(orders[0] ?? {}).filter(([, v]) => v !== null && v !== undefined),
  );
  const setOf = new Map(
    (variants as unknown as { id: string; price_set?: { id: string } | null }[]).map((v) => [
      v.id,
      v.price_set?.id,
    ]),
  );
  const pricing = container.resolve(Modules.PRICING);
  const prices = new Map<string, number | null>();
  for (const quantity of new Set(lines.map((l) => l.quantity))) {
    const here = lines.filter((l) => l.quantity === quantity && setOf.get(l.variant_id!));
    if (!here.length) continue;
    const found = await pricing.calculatePrices(
      { id: [...new Set(here.map((l) => setOf.get(l.variant_id!)!))] },
      { context: { ...context, quantity } as never },
    );
    const amountOf = new Map(found.map((p) => [p.id, p.calculated_amount]));
    for (const l of here) {
      const amount = amountOf.get(setOf.get(l.variant_id!)!);
      prices.set(l.id, amount == null ? null : Number(amount));
    }
  }
  return prices;
}

/** `refusal`: null when every price may be saved. `typed`: what the activity log keeps. */
export async function checkOrderPrices(
  container: MedusaContainer,
  orderId: string,
  before: OrderLine[],
  after: OrderLine[],
  seesCost: boolean,
): Promise<{ refusal: OrderPriceRefusal | null; typed: TypedPrice[] }> {
  const was = new Map(before.map((l) => [l.id, l]));
  const lines = after.filter((l) => l.variant_id && l.quantity > 0);
  const changed = lines.filter((l) => sellsLower(was.get(l.id), l));
  const raised = lines.filter(
    (l) => !changed.includes(l) && l.unit_price > was.get(l.id)!.unit_price,
  );
  if (!changed.length && !raised.length) return { refusal: null, typed: [] };

  const shop = await shopPrices(container, orderId, changed);
  const typed = [...changed, ...raised]
    .filter((l) =>
      was.has(l.id) ? was.get(l.id)!.unit_price !== l.unit_price : shop.get(l.id) !== l.unit_price,
    )
    .map((l) => ({
      item_id: l.id,
      variant_id: l.variant_id!,
      quantity: l.quantity,
      was: was.get(l.id)?.unit_price ?? shop.get(l.id) ?? null,
      now: l.unit_price,
      paid_each: Math.round((l.paid / l.quantity) * 100) / 100,
    }));

  const agreed = changed.filter((l) => l.unit_price < (shop.get(l.id) ?? Infinity));
  if (!agreed.length) return { refusal: null, typed };
  const [costs, minimum] = await Promise.all([
    container
      .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
      .listVariantCosts(
        { variant_id: [...new Set(agreed.map((l) => l.variant_id!))] },
        { take: null },
      ),
    minMarginPct(container),
  ]);
  const costOf = new Map(costs.map((c) => [c.variant_id, Number(c.cost_amount)]));
  const known = agreed.filter((l) => (costOf.get(l.variant_id!) ?? 0) > 0);
  if (!known.length) return { refusal: null, typed };
  if (!seesCost) {
    return {
      refusal: { type: "not_allowed", code: "needs_cost_view", message: ORDER_NEEDS_COST_VIEW },
      typed,
    };
  }
  const low = known.filter((l) => {
    // The whole line, in paisa: a discount need not divide by the quantity.
    const paid = Math.round(l.paid * 100);
    const cost = Math.round(l.quantity * costOf.get(l.variant_id!)! * 100);
    return paid <= 0 || belowMinMargin(paid, cost, minimum);
  });
  if (!low.length) return { refusal: null, typed };
  const ids = [...new Set(low.map((l) => l.variant_id!))];
  const names = new Map(
    await Promise.all(ids.map(async (id) => [id, await namesOf(container, [id])] as const)),
  );
  return {
    refusal: {
      type: "not_allowed",
      code: "below_margin",
      message: orderBelowMarginMessage(await namesOf(container, ids)),
      lines: low.map((l) => ({
        name: names.get(l.variant_id!)!,
        quantity: l.quantity,
        price: Math.floor((l.paid / l.quantity) * 100) / 100,
        lowest_price: lowestAllowedPrice(costOf.get(l.variant_id!)!, minimum),
      })),
    },
    typed,
  };
}

/** For the audit entry (lib/audit/core-writes.ts). */
type Locals = { belowMarginReason?: string; typedPrices?: TypedPrice[] };

const preview = async (req: MedusaRequest) =>
  ((await req.scope.resolve(Modules.ORDER).previewOrderChange(req.params.id!)).items ??
    []) as unknown as RawLine[];

/** Confirm of a staff order's edit and of an order edit. Runs under the order's lock. */
export async function orderPricesConfirm(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const locals = res.locals as Locals;
  const access = staffAccess(req);
  const { refusal, typed } = await checkOrderPrices(
    req.scope,
    req.params.id!,
    await savedLines(req.scope, req.params.id!),
    (await preview(req)).map(lineOf),
    can(access, "cost.view"),
  );
  if (typed.length) locals.typedPrices = typed;
  if (!refusal) {
    delete locals.belowMarginReason; // not needed, so not logged
    return next();
  }
  const mayGoOn = refusal.code === "below_margin" && access.role === OWNER_ROLE;
  if (mayGoOn && locals.belowMarginReason) return next();
  res.status(409).json(refusal);
}

type TypedItem = { variant_id?: string | null; quantity?: number; unit_price?: number | null };

/**
 * While staff type: an item added or changed in an open edit. The Owner goes on, and gives the
 * reason at Confirm, which looks again, whoever confirms.
 */
export async function orderPriceTyped(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const access = staffAccess(req);
  if (access.role === OWNER_ROLE) return next();
  const body = (req.validatedBody ?? req.body ?? {}) as TypedItem & { items?: TypedItem[] };
  const line = (id: string, item: TypedItem, now?: OrderLine): OrderLine => {
    const quantity = item.quantity ?? now?.quantity ?? 0;
    const unit_price = item.unit_price ?? now!.unit_price;
    const variant_id = now?.variant_id ?? item.variant_id;
    return { id, variant_id, quantity, unit_price, paid: unit_price * quantity };
  };
  let after: OrderLine[];
  if (body.items) {
    after = body.items
      .filter((i) => typeof i.unit_price === "number")
      .map((i, n) => line(`new ${n}`, i));
  } else {
    const { item_id, action_id } = req.params;
    const found = (await preview(req)).find((i) =>
      item_id ? i.id === item_id : i.actions?.some((a) => a.id === action_id),
    );
    after = found ? [line(found.id, body, lineOf(found))] : []; // Medusa answers for it
  }
  if (!after.length) return next();
  const { refusal } = await checkOrderPrices(
    req.scope,
    req.params.id!,
    await savedLines(req.scope, req.params.id!),
    after,
    can(access, "cost.view"),
  );
  if (refusal) res.status(409).json(refusal);
  else next();
}

/** What `newOrderPrices` needs to know of the request. */
export type PriceCheck = { sees_cost: boolean; reason: boolean };

/**
 * POST /admin/draft-orders with items (no screen does it): no Confirm follows, so the order is
 * checked as it is made, its promotions included (workflows/hooks/normal-email.ts).
 */
export function newOrderPrices(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const body = req.validatedBody as {
    items?: TypedItem[];
    additional_data?: Record<string, unknown>;
  };
  // Medusa takes an amount as a number, a text or `{value, precision}` here.
  const typed = (body.items ?? []).filter((i) => i.variant_id && i.unit_price != null);
  const locals = res.locals as Locals;
  if (!typed.length) {
    delete locals.belowMarginReason;
    return next();
  }
  const price_check: PriceCheck = {
    sees_cost: can(staffAccess(req), "cost.view"),
    reason: !!locals.belowMarginReason,
  };
  body.additional_data = { ...body.additional_data, price_check };
  locals.typedPrices = typed.map((i) => {
    const now = MathBN.convert(i.unit_price!).toNumber();
    return { variant_id: i.variant_id!, quantity: i.quantity!, was: null, now, paid_each: now };
  });
  next();
}

/** Throws when the new order may not be kept: the workflow then takes it back. */
export async function assertNewOrderPrices(
  container: MedusaContainer,
  orderId: string,
  check: PriceCheck,
) {
  const lines = await savedLines(container, orderId);
  const { refusal } = await checkOrderPrices(container, orderId, [], lines, check.sees_cost);
  if (!refusal || (refusal.code === "below_margin" && check.reason)) return;
  throw new MedusaError(MedusaError.Types.NOT_ALLOWED, refusal.message, refusal.code);
}
