import { createHash } from "node:crypto";
import { container as appContainer } from "@medusajs/framework";
import type { Logger } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type { WebhookOutcome } from "../../modules/integrations/models/webhook-event";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { sessionIdOf } from "./gateway-provider";
import type { GatewaySlug } from "./gateways";

// What a gateway's server told us, kept in the shared `webhook_event` table (#438). The row is
// evidence for staff ("did the gateway tell us?"); nothing reads it to decide a payment, so a
// failure to write it is only logged.

const store = () => appContainer.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
const source = (slug: GatewaySlug) => `payment:${slug}`;

async function quietly<T>(what: () => Promise<T>): Promise<T | undefined> {
  try {
    return await what();
  } catch (err) {
    appContainer
      .resolve<Logger>(ContainerRegistrationKeys.LOGGER)
      .error(`[payments] a payment notification could not be kept: ${(err as Error).message}`);
    return undefined;
  }
}

/** The identity of a notification: its signature, which covers every field the gateway signed. */
export const eventHash = (signature: string) =>
  createHash("sha256").update(signature.toLowerCase()).digest("hex");

/** Only the fields named in `keep`, as text, long ones cut. */
export const keptPayload = (fields: Record<string, unknown>, keep: readonly string[]) =>
  Object.fromEntries(
    keep
      .filter((k) => typeof fields[k] === "string")
      .map((k) => [k, String(fields[k]).slice(0, 200)]),
  );

export type KeptEvent = { id: string; created: boolean } | undefined;

/**
 * Keeps a notification whose signature was already checked, once however often it is sent.
 * `fields` are the signed ones only.
 */
export const keepGatewayEvent = (
  slug: GatewaySlug,
  reference: string,
  signature: string,
  fields: Record<string, unknown>,
  keep: readonly string[],
): Promise<KeptEvent> =>
  quietly(() =>
    store().storeInboundEvent({
      source: source(slug),
      eventHash: eventHash(signature),
      reference,
      payload: keptPayload(fields, keep),
    }),
  );

/**
 * What the notification ended in. A repeat keeps the outcome of the first one, and writes its
 * own when that is missing: the server stopped before it was saved.
 */
export async function eventOutcome(event: KeptEvent, outcome: WebhookOutcome) {
  if (!event) return;
  await quietly(() =>
    store().updateWebhookEvents({ selector: { id: event.id, outcome: null }, data: { outcome } }),
  );
}

/** The notification makes the shop ask the gateway: no outcome until `closeHandedOver`. */
export async function handOver(event: KeptEvent) {
  if (event && !event.created) {
    await quietly(() => store().updateWebhookEvents({ id: event.id, outcome: null }));
  }
}

/** The gateway was asked about this payment: the outcome of the notifications waiting for it. */
export async function closeHandedOver(
  slug: GatewaySlug,
  reference: string,
  outcome: WebhookOutcome,
) {
  await quietly(async () => {
    const waiting = await store().listWebhookEvents({
      source: source(slug),
      reference,
      outcome: null,
    });
    if (waiting.length) {
      await store().updateWebhookEvents(waiting.map(({ id }) => ({ id, outcome })));
    }
  });
}

/**
 * Where a payment stands for a notification about it:
 * - `unknown`: the shop has no such payment session.
 * - `open`: nothing was taken as far as the shop knows.
 * - `taken`: captured, neither refunded nor cancelled, and no order: the server stopped between
 *   the two, and completing the cart again places the order.
 * - `ordered`: its cart has an order.
 * - `returned`: refunded, cancelled because the order could not be created, or staff were told to
 *   refund it (`tellRefundNeeded`), whether or not Medusa has a payment of it. They may have sent
 *   the money back already, so nothing may place an order with it: neither a notification nor the
 *   shopper's return (the cart's `validate` hook asks this too).
 * - `odd`: settled without an order in any other way.
 */
export type PaymentStanding = "unknown" | "open" | "taken" | "ordered" | "returned" | "odd";

type Knex = {
  raw: (sql: string, bindings: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

export async function paymentStanding(reference: string): Promise<PaymentStanding> {
  const pg = appContainer.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Knex;
  const { rows } = await pg.raw(
    `select ps.status, p.id as payment_id, p.canceled_at,
            exists (select 1 from capture c
                     where c.payment_id = p.id and c.deleted_at is null) as captured,
            exists (select 1 from refund r
                     where r.payment_id = p.id and r.deleted_at is null) as refunded,
            exists (select 1 from audit_entry e
                     where e.entity_type = 'payment' and e.entity_id = ps.id
                       and e.action = 'payment.refund_needed') as told,
            exists (select 1 from cart_payment_collection cpc
                      join order_cart oc on oc.cart_id = cpc.cart_id and oc.deleted_at is null
                     where cpc.payment_collection_id = ps.payment_collection_id
                       and cpc.deleted_at is null) as ordered
       from payment_session ps
       left join payment p on p.payment_session_id = ps.id and p.deleted_at is null
      where ps.id = ? and ps.deleted_at is null`,
    [sessionIdOf(reference)],
  );
  const [at] = rows;
  if (!at) return "unknown";
  if (at.ordered) return "ordered";
  if (at.told) return "returned";
  if (!at.payment_id) {
    return at.status === "authorized" || at.status === "captured" ? "odd" : "open";
  }
  if (at.refunded || at.canceled_at) return "returned";
  return at.captured ? "taken" : "odd";
}

/** Medusa has a payment of it, whether or not its session is still on a cart. */
export async function paymentSaved(reference: string): Promise<boolean> {
  const pg = appContainer.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Knex;
  const { rows } = await pg.raw(
    `select 1 from payment where payment_session_id = ? and deleted_at is null limit 1`,
    [sessionIdOf(reference)],
  );
  return rows.length > 0;
}
