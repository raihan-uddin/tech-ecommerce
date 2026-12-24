import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { BigNumberInput, MedusaContainer } from "@medusajs/framework/types";
import {
  BigNumber,
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
} from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { refreshCartItemsWorkflow } from "@medusajs/medusa/core-flows";
import { PRICING_EXTRAS_MODULE } from "../modules/pricing-extras";
import { refreshPackageInstallations } from "./builder/cart-installation";
import type PricingExtrasModuleService from "../modules/pricing-extras/service";
import { itemsTotalWithoutFee } from "./payment-rule";
import { isGatewayProvider } from "./payments/gateways";

/**
 * An order is placed at today's price, and the customer has seen it (issue 1814). Medusa keeps
 * the price a line had when it was added, and prices the cart again only when the region, the
 * delivery place or the customer changes: silently then, and not at all otherwise.
 *
 * - `checkCartPrices` (POST /store/carts/:id/prices) runs when the customer places the order. It
 *   puts today's prices on the cart and compares them with what the page showed.
 * - `cartPriceGuard` and `assertCartPrices` only read. They refuse a payment or an order for a
 *   cart whose saved prices are no longer today's, whichever way it got there.
 *
 * Today's price is Medusa's own answer for this cart: customer groups, running price lists and
 * flash deals, quantity prices. A line with a price of its own (the payment fee) keeps it.
 */

export const PRICE_CHANGED = "price_changed";
export const LINES_UNAVAILABLE = "lines_unavailable";
const MESSAGE = {
  [PRICE_CHANGED]: "Prices in this cart have changed. Confirm today's total to continue.",
  [LINES_UNAVAILABLE]: "Some products in this cart are not sold now.",
};

/** Core's workflow behind every cart price; it reads and changes nothing. Not exported by name. */
const PRICES_WORKFLOW = "get-variant-items-with-prices-workflow";

/** What Medusa's price rules may look at (core `fieldsForPricingContext`), and the lines. */
const FIELDS = [
  "id",
  "completed_at",
  "sales_channel_id",
  "currency_code",
  "region_id",
  "region.*",
  "locale",
  "email",
  "customer_id",
  "customer.*",
  "customer.groups.*",
  "shipping_address.*",
  "total",
  "item_total",
  "items.*",
  "items.total",
  "promotions.code",
  "promotions.is_automatic",
  "payment_collection.payment_sessions.provider_id",
  "payment_collection.payment_sessions.status",
];

type Line = {
  id: string;
  variant_id?: string | null;
  quantity?: BigNumberInput;
  title?: string | null;
  product_title?: string | null;
  unit_price: BigNumberInput;
  total?: BigNumberInput | null;
  metadata?: Record<string, unknown> | null;
};
type CartRow = {
  id: string;
  completed_at?: string | Date | null;
  item_total?: BigNumberInput | null;
  items: Line[];
  promotions?: ({ code?: string | null; is_automatic?: boolean } | null)[] | null;
  payment_collection?: {
    payment_sessions?: ({ provider_id: string; status: string } | null)[] | null;
  } | null;
};

export type PriceChange = { line_id: string; title: string; from: number; to: number };
type NamedLine = { line_id: string; title: string };

const taka = (n: BigNumberInput) => new BigNumber(n).numeric;
const named = (l: Line): NamedLine => ({
  line_id: l.id,
  title: l.product_title || l.title || "",
});

async function readCart(container: MedusaContainer, id: string): Promise<CartRow | undefined> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "cart",
    fields: FIELDS,
    filters: { id },
  });
  return data[0] as unknown as CartRow | undefined;
}

/** Today's unit price per line id, and the lines that cannot be sold (gone, or without a price). */
async function todaysPrices(
  container: MedusaContainer,
  cart: CartRow,
): Promise<{ prices: Map<string, number>; unavailable: Line[] }> {
  const products = cart.items.filter((l) => l.variant_id);
  const flagged = products.length
    ? await container
        .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
        .listVariantPriceInfos(
          { variant_id: products.map((l) => l.variant_id!), call_for_price: true },
          { select: ["variant_id"], take: products.length },
        )
    : [];
  const onCall = new Set(flagged.map((f) => f.variant_id));
  const unavailable = products.filter((l) => onCall.has(l.variant_id!));
  let items = products.filter((l) => !onCall.has(l.variant_id!));
  while (items.length) {
    try {
      const { result } = await container
        .resolve(Modules.WORKFLOW_ENGINE)
        .run(PRICES_WORKFLOW, { input: { cart: { ...cart, items } } });
      const { lineItems } = result as {
        lineItems: { selector: { id: string }; data: { unit_price: BigNumberInput } }[];
      };
      return {
        prices: new Map(lineItems.map((l) => [l.selector.id, taka(l.data.unit_price)])),
        unavailable,
      };
    } catch (err) {
      // Core refuses the whole cart and names the variants by id only.
      const { type, message } = err as { type?: unknown; message?: unknown };
      const bad = items.filter((l) => String(message).includes(l.variant_id!));
      if (type !== MedusaError.Types.INVALID_DATA || !bad.length) throw err;
      unavailable.push(...bad);
      items = items.filter((l) => !bad.includes(l));
    }
  }
  return { prices: new Map(), unavailable };
}

/** The lines whose price is another one now; a line missing from `was` has none to compare. */
const changesOf = (lines: Line[], was: Map<string, number>, now: Map<string, number>) =>
  lines.flatMap((l): PriceChange[] => {
    const [from, to] = [was.get(l.id), now.get(l.id)];
    return from === undefined || to === undefined || from === to ? [] : [{ ...named(l), from, to }];
  });

const savedPrices = (cart: CartRow) =>
  new Map(cart.items.filter((l) => l.variant_id).map((l) => [l.id, taka(l.unit_price)]));

/** The coupon codes on a cart; a shop-wide discount has no code of the customer's. */
const codes = (cart: CartRow) =>
  (cart.promotions ?? []).flatMap((p) => (p?.code && !p.is_automatic ? [p.code] : []));

const refusal = (code: typeof PRICE_CHANGED | typeof LINES_UNAVAILABLE, more: object) => ({
  status: 409 as const,
  body: { type: MedusaError.Types.NOT_ALLOWED, code, message: MESSAGE[code], ...more },
});

/** What the checkout page showed. Anything else counts as not told (a page from before). */
const Seen = z.object({
  items_total: z.number(),
  lines: z.record(z.string(), z.number()),
});
/** The installation amount the page showed per package id (issue 2106); null: none shown. */
const SeenInstallations = z.record(z.string(), z.number().nullable());

export type InstallationChange = {
  package_id: string;
  label: { en: string; bn: string };
  /** What the customer saw; left out when they saw none (a cart from before the amount). */
  from?: number | null;
  to: number | null;
  /** How it is priced now: without an amount, the page says "by phone" or "after a survey". */
  mode: string;
};

/**
 * Works the packages' installation out again, stores it, and names the ones the customer has not
 * seen: compared with what the page sent, else with what the cart held. What the page sent is
 * only compared, never stored. It is never part of a total; a change is still confirmed.
 */
async function installationChanges(
  container: MedusaContainer,
  cart: CartRow,
  seen: unknown,
): Promise<InstallationChange[]> {
  const told = SeenInstallations.safeParse(
    (seen as { installations?: unknown } | null)?.installations,
  );
  const now = await refreshPackageInstallations(container, cart.items);
  return now.flatMap((p): InstallationChange[] => {
    const was =
      told.success && Object.hasOwn(told.data, p.package_id) ? told.data[p.package_id] : p.stored;
    if (was === p.amount) return [];
    return [
      {
        package_id: p.package_id,
        label: p.label,
        ...(was !== undefined && { from: was }),
        to: p.amount,
        mode: p.mode,
      },
    ];
  });
}
export const CartPricesBody = z.object({ seen: z.unknown().optional() });

/**
 * Puts today's prices on the cart and answers 200 `{ items_total }` when the customer has seen
 * them, else 409:
 * - `price_changed` with `changes` (per line the price they saw and today's), `items_total`
 *   `{ from, to }` after any coupon, `coupon_removed` when the coupon no longer applies, and
 *   `installations` when a package's installation amount is another one now (also when no
 *   price changed);
 * - `lines_unavailable` with `lines`: no longer sold, or without a price. Nothing is changed.
 *
 * `seen` that is missing or not ours: the prices saved on the cart stand in for it, so a page
 * opened before this existed asks at most once per change. `null`: there is no such open cart.
 * "paid": the money for this cart is already taken, so its amount stays.
 */
export async function checkCartPrices(container: MedusaContainer, cartId: string, seen: unknown) {
  // One at a time: of two submits, the second must compare with the first one's result.
  return container.resolve(Modules.LOCKING).execute(
    `cart-prices:${cartId}`,
    async () => {
      const before = await readCart(container, cartId);
      if (!before || before.completed_at) return null;
      const paid = (before.payment_collection?.payment_sessions ?? []).some(
        (s) =>
          s &&
          isGatewayProvider(s.provider_id) &&
          (s.status === "authorized" || s.status === "captured"),
      );
      if (paid) return "paid" as const;

      const { prices, unavailable } = await todaysPrices(container, before);
      if (unavailable.length) return refusal(LINES_UNAVAILABLE, { lines: unavailable.map(named) });

      const saved = savedPrices(before);
      let cart = before;
      const repriced = changesOf(before.items, saved, prices).length > 0;
      // A coupon may have ended, or been used up in another cart, with no price changed. Medusa
      // would drop it without a word at the next step that touches the cart.
      if (repriced || codes(before).length) {
        // Also works out the coupon, taxes, free delivery and the payment amount again.
        await refreshCartItemsWorkflow(container).run({
          input: { cart_id: cartId, force_refresh: repriced },
        });
        cart = (await readCart(container, cartId))!;
      }
      const told = Seen.safeParse(seen);
      const was = told.success
        ? { total: told.data.items_total, lines: new Map(Object.entries(told.data.lines)) }
        : { total: itemsTotalWithoutFee(before), lines: saved };
      const items_total = itemsTotalWithoutFee(cart);
      const changes = changesOf(cart.items, was.lines, savedPrices(cart));
      const installations = await installationChanges(container, cart, seen);
      if (!changes.length && was.total === items_total && !installations.length) {
        return { status: 200 as const, body: { items_total } };
      }
      const dropped = codes(before).find((code) => !codes(cart).includes(code));
      return refusal(PRICE_CHANGED, {
        changes,
        items_total: { from: was.total, to: items_total },
        ...(dropped && { coupon_removed: dropped }),
        ...(installations.length && { installations }),
      });
    },
    { timeout: 10 },
  );
}

/** Reads only: what is wrong with an open cart's saved prices, or null. */
async function priceProblem(container: MedusaContainer, cartId: string) {
  const cart = await readCart(container, cartId);
  if (!cart || cart.completed_at) return null;
  const { prices, unavailable } = await todaysPrices(container, cart);
  if (unavailable.length) return refusal(LINES_UNAVAILABLE, { lines: unavailable.map(named) });
  const changes = changesOf(cart.items, savedPrices(cart), prices);
  return changes.length ? refusal(PRICE_CHANGED, { changes }) : null;
}

/**
 * Before a payment starts (POST /store/payment-collections/:id/payment-sessions): the same 409
 * when the cart's saved prices are not today's. It must run before the payment fee, which is a
 * percent of the total.
 */
export async function cartPriceGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "payment_collection",
      fields: ["cart.id"],
      filters: { id: req.params.id! },
    });
    const cartId = (data[0] as { cart?: { id?: string } | null } | undefined)?.cart?.id;
    const problem = cartId ? await priceProblem(req.scope, cartId) : null;
    if (problem) return void res.status(problem.status).json(problem.body);
    next();
  } catch (err) {
    next(err);
  }
}

/** For the hook that runs as an order is placed. `priceRefusalStatus` makes its answer a 409. */
export async function assertCartPrices(container: MedusaContainer, cartId: string) {
  const problem = await priceProblem(container, cartId);
  if (problem) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, problem.body.message, problem.body.code);
  }
}

/** Medusa answers a refusal from a workflow with 400; these two codes are a 409 everywhere. */
export function priceRefusalStatus(
  _req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const code = (body as { code?: unknown } | null)?.code;
    if (code === PRICE_CHANGED || code === LINES_UNAVAILABLE) res.status(409);
    return json(body);
  };
  next();
}
