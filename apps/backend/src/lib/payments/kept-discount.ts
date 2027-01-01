import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  generateEntityId,
  MedusaError,
  Modules,
  PromotionActions,
} from "@medusajs/framework/utils";
import {
  refreshCartItemsWorkflow,
  updateCartPromotionsWorkflow,
} from "@medusajs/medusa/core-flows";
import { recordAuditInTransaction } from "../audit/record";
import { failureOf } from "../db-failure";

/**
 * A discount is fixed for an online payment that was started with it (issue 1814). Medusa checks
 * every coupon once more when the order is placed, and refuses the order when the coupon has
 * ended or was used up meanwhile. With a gateway the customer has paid by then.
 *
 * So while such a payment is open the discounts of the cart carry `MARK` in front of their code:
 * - `keepDiscounts` sets it when a gateway payment starts (gateway-provider.ts), right after
 *   `recheckDiscounts` had them worked out by today's rules, and not when other payments that are
 *   open have the last use of the coupon;
 * - whenever Medusa works the cart out again it takes marked discounts off and adds what applies
 *   that day, so nothing but this payment can use them;
 * - at the order's own check Medusa knows no coupon of that name, and lets it pass;
 * - `settleDiscounts` counts the use, once per order, also over the coupon's limit: by the
 *   customers who were paying when it was reached.
 *
 * The mark goes when the payment is dropped or replaced (`dropKeptDiscounts`), not when it failed:
 * the customer may still pay on the same page. And `repairKeptDiscounts` takes it
 * off a payment older than `KEPT_HOURS`. No answer or order shows it. That Medusa treats an
 * unknown code like this is tested in online-payments-coupon.spec.ts ("Medusa and an unknown code").
 */
export const MARK = "paying:";

/** As long as a payment that arrives still places its order by itself (payment-check.md). */
export const KEPT_HOURS = 24;
/**
 * As long as a started payment holds a use of a limited coupon. The customer's own open payments
 * count for `KEPT_HOURS` when the limit is per signed-in customer.
 */
const OPEN_MINUTES = 30;

export type Raw = <T>(sql: string, bindings?: unknown[]) => Promise<{ rows: T[] }>;
type Pg = { raw: Raw; transaction<T>(work: (trx: { raw: Raw }) => Promise<T>): Promise<T> };
export const pgOf = (container: MedusaContainer) =>
  container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

/** The discounts on a cart, per table: on its products and on its delivery. */
const ON_CART = [
  { table: "cart_line_item_adjustment", owner: "cart_line_item", key: "item_id" },
  {
    table: "cart_shipping_method_adjustment",
    owner: "cart_shipping_method",
    key: "shipping_method_id",
  },
];
/** The same on an order. */
const ON_ORDER = [
  { table: "order_line_item_adjustment", owner: "order_item", key: "item_id" },
  { table: "order_shipping_method_adjustment", owner: "order_shipping", key: "shipping_method_id" },
];
/** Every discount on every cart. */
const DISCOUNTS = ON_CART.map(
  ({ table, owner, key }) =>
    `select o.cart_id, a.promotion_id, a.code, a.amount from ${table} a
       join ${owner} o on o.id = a.${key} where a.deleted_at is null`,
).join(" union all ");
const CART_OF_SESSION = `select c.cart_id from payment_session s
  join cart_payment_collection c on c.payment_collection_id = s.payment_collection_id
  where s.id = ?`;
/**
 * Of `carts`, those without a payment that may still arrive (the last binding: a payment that is
 * over). One that failed counts too: the customer can pay after all on the same page.
 */
const NOTHING_TO_COME = (carts: string) =>
  `select k.cart_id from (${carts}) k where not exists (
     select 1 from cart_payment_collection c
       join payment_session s on s.payment_collection_id = c.payment_collection_id
      where c.cart_id = k.cart_id and c.deleted_at is null and s.deleted_at is null
        and s.status <> 'canceled' and s.created_at > now() - interval '${KEPT_HOURS} hours'
        and s.id <> ?)`;

/**
 * For the payment session that is being started. `sessionId` is Medusa's own. Refused when the
 * last use of a coupon went to another payment since `dropTakenCoupons` looked: of two starts at
 * the same moment, the second waits here and sees the first. Refused as well
 * when the cart has become an order meanwhile: that order has counted its coupon.
 */
export async function keepDiscounts(container: MedusaContainer, sessionId: string) {
  await pgOf(container).transaction(async (trx) => {
    const { rows } = await trx.raw<{ cart_id: string; completed_at: Date | null }>(
      `select id as cart_id, completed_at from cart where id in (${CART_OF_SESSION})`,
      [sessionId],
    );
    if (rows[0]?.completed_at) {
      // In Medusa's words: the storefront then shows that order.
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Cart ${rows[0].cart_id} is already completed.`,
      );
    }
    const taken = rows[0] ? await takenCoupons(trx, rows[0].cart_id) : [];
    if (taken.length) {
      tellHeld(container, taken);
      // `PRICE_CHANGED` of cart-price.ts, which imports this file.
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, PRICES_CHANGED_TEXT, "price_changed");
    }
    for (const { table, owner, key } of ON_CART) {
      await trx.raw(
        `update ${table} a set code = ? || a.code, updated_at = now() from ${owner} o
          where o.id = a.${key} and o.cart_id in (${CART_OF_SESSION})
            and a.deleted_at is null and a.code is not null and not starts_with(a.code, ?)`,
        [MARK, sessionId, MARK],
      );
    }
  });
}

/** The storefront knows this refusal by its text (PRICES in its checkout.ts), and asks again. */
export const PRICES_CHANGED_TEXT =
  "Prices in this cart have changed. Confirm today's total to continue.";

export type Use = { promotion_id: string; amount: number };

/** Takes the mark off a cart's discounts, and answers which had one. */
async function unmark(on: { raw: Raw }, cartIds: string, bindings: unknown[]): Promise<Use[]> {
  const uses: Use[] = [];
  for (const { table, owner, key } of ON_CART) {
    const { rows } = await on.raw<{ promotion_id: string | null; amount: string }>(
      `update ${table} a set code = substr(a.code, ?), updated_at = now() from ${owner} o
        where o.id = a.${key} and o.cart_id in (${cartIds})
          and a.deleted_at is null and starts_with(a.code, ?)
       returning a.promotion_id, a.amount`,
      [MARK.length + 1, ...bindings, MARK],
    );
    for (const { promotion_id, amount } of rows) {
      if (promotion_id) uses.push({ promotion_id, amount: Number(amount) });
    }
  }
  return uses;
}

/** The payment is over without an order: the coupon is an ordinary one again, unless another
 *  payment of the cart was started with it. */
export async function dropKeptDiscounts(container: MedusaContainer, sessionId: string) {
  await unmark(pgOf(container), NOTHING_TO_COME(CART_OF_SESSION), [sessionId, sessionId]);
}

/**
 * Before any payment starts, of whatever method: the discounts of a cart are worked out by
 * today's rules, so an earlier payment never carries one over. Null, or when the total is another
 * one now: `dropped`, the coupon that no longer applies, if that is why.
 */
export async function recheckDiscounts(container: MedusaContainer, cartId: string) {
  const read = async () => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "cart",
      fields: [
        "total",
        "items.adjustments.code",
        "shipping_methods.adjustments.code",
        "promotions.code",
        "promotions.is_automatic",
      ],
      filters: { id: cartId },
    });
    const cart = data[0] as unknown as
      | {
          total: unknown;
          items?: Discounted[];
          shipping_methods?: Discounted[];
          promotions?: ({ code?: string | null; is_automatic?: boolean } | null)[] | null;
        }
      | undefined;
    return {
      coupons: (cart?.promotions ?? []).flatMap((p) => (p?.code && !p.is_automatic ? p.code : [])),
      total: Number(cart?.total),
      discounted: [...(cart?.items ?? []), ...(cart?.shipping_methods ?? [])].some((l) =>
        l?.adjustments?.some((a) => a?.code),
      ),
    };
  };
  const before = await read();
  if (!before.discounted) return null;
  await refreshCartItemsWorkflow(container).run({ input: { cart_id: cartId } });
  const after = await read();
  if (after.total === before.total) return null;
  return { dropped: before.coupons.find((code) => !after.coupons.includes(code)) };
}
type Discounted = { adjustments?: ({ code?: string | null } | null)[] | null } | null;

/** The new order shows the coupon's own code, before anybody can read the order. */
export async function showOrderCodes(on: { raw: Raw }, cartId: string) {
  for (const { table, owner, key } of ON_ORDER) {
    await on.raw(
      `update ${table} a set code = substr(a.code, ?), updated_at = now()
         from ${owner} o join order_cart c on c.order_id = o.order_id and c.deleted_at is null
        where o.${key} = a.${key} and c.cart_id = ? and starts_with(a.code, ?)`,
      [MARK.length + 1, cartId, MARK],
    );
  }
}
export const showOrderCodesOf = (container: MedusaContainer, cartId: string) =>
  showOrderCodes(pgOf(container), cartId);

/**
 * Counts the use of a kept discount for the order made from this cart. All or nothing, and once:
 * the mark on the cart is the note that it is still to be done, and goes in the same transaction.
 * Never throws: the customer has paid, and an error here would take the order back.
 * `repairKeptDiscounts` tries again.
 */
export async function settleDiscounts(container: MedusaContainer, orderId: string, cartId: string) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const ended = await pgOf(container).transaction(async (trx) => {
      const uses = await unmark(trx, "?", [cartId]);
      if (!uses.length) return [];
      await showOrderCodes(trx, cartId);
      const { refused } = await countUse(trx, uses, orderId);
      const over = refused.map((r) => r.code);
      if (over.length) {
        await recordAuditInTransaction(trx, {
          actor: { user_id: null, role: null },
          action: "payment.discount_kept",
          entity_type: "order",
          entity_id: orderId,
          after: { codes: over.join(", "), note: KEPT_NOTE },
          source: "system",
        });
      }
      return over;
    });
    if (ended.length)
      logger.warn(`[payments] order ${orderId}: ${KEPT_NOTE} (${ended.join(", ")})`);
  } catch (err) {
    logger.error(
      `[payments] order ${orderId}: the use of a coupon is not counted yet: ${failureOf(err)}`,
    );
  }
}
export const KEPT_NOTE = "coupon had ended, price kept because the payment had started";

type Person = { customer_id: string | null; email: string | null };
type Limits = {
  id: string;
  code: string;
  limit: number | null;
  used: number | null;
  campaign_id: string | null;
  /** Not active any more, or outside the campaign's dates. */
  ended: boolean;
  budget?: Budget | undefined;
};
type Budget = {
  id: string;
  campaign_id: string;
  type: string;
  attribute: string | null;
  limit: string | null;
  used: string | null;
};

/**
 * The coupons with their limits, held for the rest of the transaction. The rows are taken in the
 * order Medusa's `registerUsage` takes them (all promotions, then all budgets, by id), so orders
 * that count the same coupons wait for each other and never block each other for good.
 */
async function holdLimits(trx: { raw: Raw }, promotionIds: string[]): Promise<Limits[]> {
  await trx.raw("set local lock_timeout = '3s'");
  const { rows: promotions } = await trx.raw<Limits>(
    `select p.id, p.code, p."limit", p.used, p.campaign_id,
            p.deleted_at is not null or p.status <> 'active' or coalesce((
              select coalesce(c.ends_at <= now(), false) or coalesce(c.starts_at > now(), false)
                from promotion_campaign c where c.id = p.campaign_id), false) as ended
       from promotion p where p.id = any(?) order by p.id for update`,
    [promotionIds],
  );
  const { rows: budgets } = await trx.raw<Budget>(
    `select id, campaign_id, type, attribute, "limit", used from promotion_campaign_budget
      where campaign_id = any(?) and deleted_at is null order by id for update`,
    [promotions.flatMap((p) => p.campaign_id ?? [])],
  );
  return promotions.map((p) => ({
    ...p,
    budget: budgets.find((b) => b.campaign_id === p.campaign_id),
  }));
}

/** What a budget counts by (a use, or the discount in taka), and for whom when per person. */
const perPerson = (b: Budget) => b.type.endsWith("_by_attribute");
const byAmount = (b: Budget) => b.type.startsWith("spend");
const personOf = (b: Budget, who: Person | undefined) =>
  (b.attribute === "customer_id" ? who?.customer_id : who?.email) || null;

/** What `countUse` wrote for one coupon, so that `takeBackUse` can take back just that. */
export type Counted = {
  promotion_id: string;
  /** Counted for the coupon's own limit. */
  limit: boolean;
  budget?: { id: string; by: number; usage_id: string | null };
};

/**
 * What Medusa's `registerUsage` writes, also for a coupon that it would refuse. Answers what it
 * would have refused: not active any more, or `over` a limit with this use. By the coupon's id: a
 * code may have belonged to a deleted coupon before.
 */
export async function countUse(trx: { raw: Raw }, uses: Use[], orderId: string) {
  const { rows: orders } = await trx.raw<Person>(
    `select customer_id, email from "order" where id = ?`,
    [orderId],
  );
  const sums = new Map<string, number>();
  for (const u of uses) sums.set(u.promotion_id, (sums.get(u.promotion_id) ?? 0) + u.amount);
  const refused: { code: string; over: boolean }[] = [];
  const counted: Counted[] = [];
  for (const p of await holdLimits(trx, [...sums.keys()])) {
    let over = false;
    if (p.limit !== null) {
      await trx.raw("update promotion set used = ?, updated_at = now() where id = ?", [
        (p.used ?? 0) + 1,
        p.id,
      ]);
      over = (p.used ?? 0) + 1 > p.limit;
    }
    const budget = p.budget && (await countBudget(trx, p.budget, sums.get(p.id)!, orders[0]));
    if (budget?.over) over = true;
    if (p.ended || over) refused.push({ code: p.code, over });
    counted.push({
      promotion_id: p.id,
      limit: p.limit !== null,
      ...(budget && { budget: { id: p.budget!.id, by: budget.by, usage_id: budget.usage_id } }),
    });
  }
  return { refused, counted };
}

/** Takes back what `countUse` wrote: the order was not made after all. */
export async function takeBackUse(trx: { raw: Raw }, counted: Counted[]) {
  await holdLimits(
    trx,
    counted.map((c) => c.promotion_id),
  );
  for (const { promotion_id, limit, budget } of counted) {
    if (limit) {
      await trx.raw(
        "update promotion set used = greatest(coalesce(used, 0) - 1, 0), updated_at = now() where id = ?",
        [promotion_id],
      );
    }
    if (!budget) continue;
    const rows = [
      ["promotion_campaign_budget", budget.id],
      ["promotion_campaign_budget_usage", budget.usage_id],
    ];
    for (const [table, id] of rows) {
      if (!id) continue;
      await trx.raw(
        `update ${table} set used = greatest(used - ?, 0), updated_at = now(),
                raw_used = jsonb_build_object('value', greatest(used - ?, 0)::text, 'precision', 20)
          where id = ?`,
        [budget.by, budget.by, id],
      );
    }
  }
}

/**
 * The campaign's budget, and its count per customer or email (`usage_id`). `over`: that is over its
 * limit. Undefined when the budget counts per person and the order has none.
 */
async function countBudget(
  trx: { raw: Raw },
  budget: Budget,
  amount: number,
  who: Person | undefined,
) {
  const by = byAmount(budget) ? amount : 1;
  const person = perPerson(budget) ? personOf(budget, who) : null;
  if (perPerson(budget) && !person) return undefined;
  const add = `used = used + ?, raw_used = jsonb_build_object('value', (used + ?)::text, 'precision', 20),
               updated_at = now()`;
  const { rows: total } = await trx.raw<{ used: string }>(
    `update promotion_campaign_budget set ${add} where id = ? returning used`,
    [by, by, budget.id],
  );
  let used = Number(total[0]?.used);
  let usage_id: string | null = null;
  if (person) {
    const { rows: own } = await trx.raw<{ id: string; used: string }>(
      `update promotion_campaign_budget_usage set ${add}
        where budget_id = ? and attribute_value = ? and deleted_at is null returning id, used`,
      [by, by, budget.id, person],
    );
    usage_id = own[0]?.id ?? generateEntityId(undefined, "probudgus");
    if (!own.length) {
      await trx.raw(
        `insert into promotion_campaign_budget_usage (id, budget_id, attribute_value, used, raw_used)
         values (?, ?, ?, ?, jsonb_build_object('value', ?::text, 'precision', 20))`,
        [usage_id, budget.id, person, by, String(by)],
      );
    }
    used = own.length ? Number(own[0]!.used) : by;
  }
  return { over: !!Number(budget.limit) && used > Number(budget.limit), by, usage_id };
}

/** SQL: a cart that has a use of its coupon: ordered, paid, or being paid since `time`. */
const holds = (cart: string, time: string) =>
  `(exists (select 1 from order_cart oc where oc.cart_id = ${cart} and oc.deleted_at is null)
     or exists (select 1 from cart_payment_collection pc
          join payment_session s on s.payment_collection_id = pc.payment_collection_id
         where pc.cart_id = ${cart} and pc.deleted_at is null and s.deleted_at is null
           and (s.status in ('authorized', 'captured')
             or (s.status not in ('error', 'canceled')
                 and s.created_at > now() - interval '${time}'))))`;

type Taken = { code: string; held: boolean };
/** Staff see why a coupon that is not used up was refused. */
function tellHeld(container: MedusaContainer, taken: Taken[]) {
  const codes = taken.flatMap((t) => (t.held ? [t.code] : []));
  if (!codes.length) return;
  container
    .resolve(ContainerRegistrationKeys.LOGGER)
    .warn(
      `[payments] coupon ${codes.join(", ")} refused for a cart: it is not used up, but online ` +
        `payments that are open have its last uses`,
    );
}

/**
 * The coupons on this cart that have no use left for it: their uses, together with the payments of
 * other carts that are open with the same coupon, have reached a limit (for everybody, or for this
 * customer). A payment nobody finishes counts for `OPEN_MINUTES`, or `KEPT_HOURS` (see there); paid
 * later, it still gets its price. `held`: without those open payments there would be one.
 * Only coupons somebody typed: a customer cannot take an automatic discount off their cart.
 */
async function takenCoupons(trx: { raw: Raw }, cartId: string): Promise<Taken[]> {
  const { rows: mine } = await trx.raw<Use>(
    `select d.promotion_id, sum(d.amount) as amount from (${DISCOUNTS}) d
       join promotion p on p.id = d.promotion_id and not p.is_automatic
      where d.cart_id = ? group by 1`,
    [cartId],
  );
  if (!mine.length) return [];
  const limits = await holdLimits(
    trx,
    mine.map((m) => m.promotion_id),
  );
  const { rows: carts } = await trx.raw<Person>(
    "select customer_id, email from cart where id = ?",
    [cartId],
  );
  const taken: Taken[] = [];
  for (const { id, code, limit, used, campaign_id, budget } of limits) {
    const { rows: open } = await trx.raw<
      Person & { promotion_id: string; amount: string; recent: boolean }
    >(
      `select d.promotion_id, c.customer_id, c.email, sum(d.amount) as amount,
              ${holds("d.cart_id", `${OPEN_MINUTES} minutes`)} as recent
         from (${DISCOUNTS}) d join cart c on c.id = d.cart_id
        where (d.promotion_id = ? or d.promotion_id in
                (select id from promotion where campaign_id = ?))
          and starts_with(d.code, ?) and d.cart_id <> ?
          and ${holds("d.cart_id", `${KEPT_HOURS} hours`)}
        group by d.cart_id, d.promotion_id, c.customer_id, c.email`,
      [id, campaign_id, MARK, cartId],
    );
    const uses = open.filter((o) => o.recent && o.promotion_id === id).length;
    let left = limit === null ? Infinity : limit - (used ?? 0) - 1;
    let full = left < uses;
    if (budget && Number(budget.limit)) {
      const person = perPerson(budget) ? personOf(budget, carts[0]) : null;
      let before = Number(budget.used ?? 0);
      if (person) {
        const { rows: own } = await trx.raw<{ used: string }>(
          `select used from promotion_campaign_budget_usage
            where budget_id = ? and attribute_value = ? and deleted_at is null`,
          [budget.id, person],
        );
        before = Number(own[0]?.used ?? 0);
      }
      const by = (amount: unknown) => (byAmount(budget) ? Number(amount) : 1);
      // Of a signed-in customer's own payments, each counts as long as it can still be an order.
      const own = !!person && budget.attribute === "customer_id";
      const others = open.filter(
        (o) => (o.recent || own) && (!perPerson(budget) || personOf(budget, o) === person),
      );
      const rest =
        Number(budget.limit) - before - by(mine.find((m) => m.promotion_id === id)!.amount);
      full ||= rest < others.reduce((n, o) => n + by(o.amount), 0);
      left = Math.min(left, rest);
    }
    if (full) taken.push({ code, held: left >= 0 });
  }
  return taken;
}

/** Before a payment starts: takes a coupon with no use left off the cart, and answers its code. */
export async function dropTakenCoupons(container: MedusaContainer, cartId: string) {
  const taken = await pgOf(container).transaction((trx) => takenCoupons(trx, cartId));
  const codes = taken.map((t) => t.code);
  if (codes.length) {
    tellHeld(container, taken);
    await updateCartPromotionsWorkflow(container).run({
      input: {
        cart_id: cartId,
        promo_codes: codes,
        action: PromotionActions.REMOVE,
        force_refresh_payment_collection: true,
      },
    });
  }
  return codes;
}

/** Does the cart of this payment collection have a coupon with a limit, of whatever kind? */
export async function hasLimitedCoupon(container: MedusaContainer, collectionId: string) {
  const { rows } = await pgOf(container).raw(
    `select 1 from cart_payment_collection c
       join (${DISCOUNTS}) d on d.cart_id = c.cart_id
       join promotion p on p.id = d.promotion_id and not p.is_automatic
       left join promotion_campaign_budget b on b.campaign_id = p.campaign_id and b.deleted_at is null
      where c.payment_collection_id = ? and c.deleted_at is null
        and (p."limit" is not null or b."limit" > 0) limit 1`,
    [collectionId],
  );
  return rows.length > 0;
}

/**
 * Finishes what a stop of the server left behind, one cart at a time under the cart's own lock
 * (the one an order is placed under): a use that is not counted yet, and the mark of a payment
 * that is over or older than `KEPT_HOURS`.
 */
export async function repairKeptDiscounts(container: MedusaContainer) {
  const pg = pgOf(container);
  const { rows } = await pg.raw<{ cart_id: string }>(
    `${ON_CART.map(
      ({ table, owner, key }) =>
        `select o.cart_id from ${table} a join ${owner} o on o.id = a.${key}
          where a.deleted_at is null and starts_with(a.code, '${MARK}')`,
    ).join(" union ")} limit 500`,
  );
  let settled = 0;
  for (const { cart_id } of rows) {
    // One cart that is busy or fails must not keep the others waiting.
    try {
      await container.resolve(Modules.LOCKING).execute(
        cart_id,
        async () => {
          const { rows: links } = await pg.raw<{ order_id: string | null }>(
            `select o.id as order_id from order_cart c
               left join "order" o on o.id = c.order_id and o.deleted_at is null
              where c.cart_id = ? and c.deleted_at is null order by o.id nulls last`,
            [cart_id],
          );
          if (links[0]?.order_id) {
            await settleDiscounts(container, links[0].order_id, cart_id);
            settled++;
            return;
          }
          // Left by an order that was broken off: the unfinished-orders job takes the link away.
          if (links.length) return;
          await unmark(pg, NOTHING_TO_COME("select ?::text as cart_id"), [cart_id, ""]);
        },
        { timeout: 5 },
      );
    } catch (err) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(
          `[payments] coupon of cart ${cart_id} left for the next run: ${(err as Error).message}`,
        );
    }
  }
  return settled;
}

/** Store answers with a cart in them: a kept discount shows the coupon's own code. */
export function hideMark(_req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const text = JSON.stringify(body);
    const marked = `"code":"${MARK}`;
    return json(text?.includes(marked) ? JSON.parse(text.replaceAll(marked, '"code":"')) : body);
  };
  next();
}

/** Staff cannot make a coupon whose code starts like the mark. */
export function refuseMarkedCode(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const { code } = (req.body ?? {}) as { code?: unknown };
  if (typeof code !== "string" || !code.trim().toLowerCase().startsWith(MARK)) return next();
  next(
    new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `A coupon code cannot start with "${MARK}". / কুপন কোড "${MARK}" দিয়ে শুরু হতে পারে না।`,
    ),
  );
}
