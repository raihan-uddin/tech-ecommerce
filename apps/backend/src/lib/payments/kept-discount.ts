import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  generateEntityId,
  MedusaError,
  Modules,
} from "@medusajs/framework/utils";
import { refreshCartItemsWorkflow } from "@medusajs/medusa/core-flows";
import { recordAuditInTransaction } from "../audit/record";

/**
 * A discount is fixed for an online payment that was started with it (issue 1814). Medusa checks
 * every coupon once more when the order is placed, and refuses the order when the coupon has
 * ended or was used up meanwhile. With a gateway the customer has paid by then.
 *
 * So while such a payment is open the discounts of the cart carry `MARK` in front of their code:
 * - `keepDiscounts` sets it when a gateway payment starts (gateway-provider.ts), right after
 *   `recheckDiscounts` had them worked out by today's rules;
 * - whenever Medusa works the cart out again it takes marked discounts off and adds what applies
 *   that day, so nothing but this payment can use them;
 * - at the order's own check Medusa knows no coupon of that name, and lets it pass;
 * - `settleDiscounts` counts the use, once per order, also over the coupon's limit: by the
 *   customers who were paying when it was reached.
 *
 * The mark goes when the payment does (`dropKeptDiscounts`), and `repairKeptDiscounts` takes it
 * off a payment older than `KEPT_HOURS`. No answer or order shows it. That Medusa treats an
 * unknown code like this is tested in online-payments.spec.ts ("Medusa and an unknown code").
 */
export const MARK = "paying:";

/** As long as a payment that arrives still places its order by itself (payment-check.md). */
export const KEPT_HOURS = 24;

type Raw = <T>(sql: string, bindings?: unknown[]) => Promise<{ rows: T[] }>;
type Pg = { raw: Raw; transaction<T>(work: (trx: { raw: Raw }) => Promise<T>): Promise<T> };
const pgOf = (container: MedusaContainer) =>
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
const CART_OF_SESSION = `select c.cart_id from payment_session s
  join cart_payment_collection c on c.payment_collection_id = s.payment_collection_id
  where s.id = ?`;

/** For the payment session that is being started. `sessionId` is Medusa's own. */
export async function keepDiscounts(container: MedusaContainer, sessionId: string) {
  await pgOf(container).transaction(async (trx) => {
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

type Use = { code: string; amount: number };

/** Takes the mark off a cart's discounts, and answers which had one. */
async function unmark(on: { raw: Raw }, cartIds: string, bindings: unknown[]): Promise<Use[]> {
  const uses: Use[] = [];
  for (const { table, owner, key } of ON_CART) {
    const { rows } = await on.raw<{ code: string; amount: string }>(
      `update ${table} a set code = substr(a.code, ?), updated_at = now() from ${owner} o
        where o.id = a.${key} and o.cart_id in (${cartIds})
          and a.deleted_at is null and starts_with(a.code, ?)
       returning a.code, a.amount`,
      [MARK.length + 1, ...bindings, MARK],
    );
    uses.push(...rows.map((r) => ({ code: r.code, amount: Number(r.amount) })));
  }
  return uses;
}

/** The payment is over without an order: the coupon is an ordinary one again. */
export async function dropKeptDiscounts(container: MedusaContainer, sessionId: string) {
  await unmark(pgOf(container), CART_OF_SESSION, [sessionId]);
}

/**
 * Before any payment starts, of whatever method: the discounts of a cart are worked out by
 * today's rules, so an earlier payment never carries one over. True when the total is another
 * one now.
 */
export async function recheckDiscounts(container: MedusaContainer, cartId: string) {
  const read = async () => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "cart",
      fields: ["total", "items.adjustments.code", "shipping_methods.adjustments.code"],
      filters: { id: cartId },
    });
    const cart = data[0] as unknown as
      { total: unknown; items?: Discounted[]; shipping_methods?: Discounted[] } | undefined;
    return {
      total: Number(cart?.total),
      discounted: [...(cart?.items ?? []), ...(cart?.shipping_methods ?? [])].some((l) =>
        l?.adjustments?.some((a) => a?.code),
      ),
    };
  };
  const before = await read();
  if (!before.discounted) return false;
  await refreshCartItemsWorkflow(container).run({ input: { cart_id: cartId } });
  return (await read()).total !== before.total;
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
      const over = await countUse(trx, uses, orderId);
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
      `[payments] order ${orderId}: the use of a coupon is not counted yet: ${(err as Error).message}`,
    );
  }
}
export const KEPT_NOTE = "coupon had ended, price kept because the payment had started";

/**
 * What Medusa's `registerUsage` writes, also for a coupon that it would refuse. Answers the codes
 * it would have refused: not active any more, or over a limit with this use.
 */
async function countUse(trx: { raw: Raw }, uses: Use[], orderId: string) {
  const { rows: orders } = await trx.raw<{ customer_id: string | null; email: string | null }>(
    `select customer_id, email from "order" where id = ?`,
    [orderId],
  );
  const who: Record<string, string | null | undefined> = {
    customer_id: orders[0]?.customer_id,
    customer_email: orders[0]?.email,
  };
  const sums = new Map<string, number>();
  for (const u of uses) sums.set(u.code, (sums.get(u.code) ?? 0) + u.amount);
  const refused: string[] = [];
  // In a fixed order, as two orders may count the same coupons at once.
  for (const [code, amount] of [...sums].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const { rows } = await trx.raw<{ campaign_id: string | null; ended: boolean }>(
      `update promotion set updated_at = now(),
              used = coalesce(used, 0) + (case when "limit" is null then 0 else 1 end)
        where code = ?
       returning campaign_id,
                 deleted_at is not null or status <> 'active' or coalesce(used > "limit", false) as ended`,
      [code],
    );
    const promotion = rows[0];
    if (!promotion) continue;
    let ended = promotion.ended;
    if (promotion.campaign_id) {
      const { rows: campaigns } = await trx.raw<{ ended: boolean }>(
        `select coalesce(ends_at <= now(), false) or coalesce(starts_at > now(), false) as ended
           from promotion_campaign where id = ?`,
        [promotion.campaign_id],
      );
      ended ||= !!campaigns[0]?.ended;
      ended = (await countBudget(trx, promotion.campaign_id, amount, who)) || ended;
    }
    if (ended) refused.push(code);
  }
  return refused;
}

/** The campaign's budget, and its count per customer or email. True when that is over its limit. */
async function countBudget(
  trx: { raw: Raw },
  campaignId: string,
  amount: number,
  who: Record<string, string | null | undefined>,
) {
  const { rows: budgets } = await trx.raw<{
    id: string;
    type: string;
    attribute: string | null;
    limit: string | null;
  }>(
    `select id, type, attribute, "limit" from promotion_campaign_budget
      where campaign_id = ? and deleted_at is null for update`,
    [campaignId],
  );
  const budget = budgets[0];
  if (!budget) return false;
  const by = budget.type.startsWith("spend") ? amount : 1;
  const perPerson = budget.type.endsWith("_by_attribute");
  const person = perPerson ? who[budget.attribute ?? ""] : null;
  if (perPerson && !person) return false;
  const add = `used = used + ?, raw_used = jsonb_build_object('value', (used + ?)::text, 'precision', 20),
               updated_at = now()`;
  const { rows: total } = await trx.raw<{ used: string }>(
    `update promotion_campaign_budget set ${add} where id = ? returning used`,
    [by, by, budget.id],
  );
  let used = Number(total[0]?.used);
  if (person) {
    const { rows: own } = await trx.raw<{ used: string }>(
      `update promotion_campaign_budget_usage set ${add}
        where budget_id = ? and attribute_value = ? and deleted_at is null returning used`,
      [by, by, budget.id, person],
    );
    if (!own.length) {
      await trx.raw(
        `insert into promotion_campaign_budget_usage (id, budget_id, attribute_value, used, raw_used)
         values (?, ?, ?, ?, jsonb_build_object('value', ?::text, 'precision', 20))`,
        [generateEntityId(undefined, "probudgus"), budget.id, person, by, String(by)],
      );
    }
    used = own.length ? Number(own[0]!.used) : by;
  }
  return !!Number(budget.limit) && used > Number(budget.limit);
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
    await container.resolve(Modules.LOCKING).execute(
      cart_id,
      async () => {
        const { rows: orders } = await pg.raw<{ order_id: string }>(
          "select order_id from order_cart where cart_id = ? and deleted_at is null",
          [cart_id],
        );
        if (orders[0]) {
          await settleDiscounts(container, orders[0].order_id, cart_id);
          settled++;
          return;
        }
        await unmark(
          pg,
          `select ?::text where not exists (
             select 1 from cart_payment_collection c
               join payment_session s on s.payment_collection_id = c.payment_collection_id
              where c.cart_id = ? and c.deleted_at is null and s.deleted_at is null
                and s.status not in ('error', 'canceled')
                and s.created_at > now() - interval '${KEPT_HOURS} hours')`,
          [cart_id, cart_id],
        );
      },
      { timeout: 5 },
    );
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
