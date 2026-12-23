import { createHash } from "node:crypto";
import { container as appContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys, generateEntityId } from "@medusajs/framework/utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { sessionIdOf } from "./gateway-provider";
import type { GatewaySlug } from "./gateways";

/** Notifications are deleted after this many days. */
export const PAYMENT_EVENT_RETENTION_DAYS = 90;

type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows?: unknown[]; rowCount?: number }>;
};
const pg = (container: MedusaContainer = appContainer) =>
  container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

const sorted = (fields: Record<string, unknown>) =>
  Object.keys(fields)
    .sort()
    .map((k) => [k, String(fields[k])] as const);

/** The identity of a notification: the same fields with the same values, in any order. */
export const eventHash = (fields: Record<string, unknown>) =>
  createHash("sha256")
    .update(JSON.stringify(sorted(fields)))
    .digest("hex");

/**
 * What is kept of a notification: its fields as text, without the ones in `drop` (card and
 * wallet numbers, the signature), capped so a notification can never grow the table much.
 */
export const keptPayload = (fields: Record<string, unknown>, drop: readonly string[]) =>
  Object.fromEntries(
    sorted(fields)
      .filter(([k]) => !drop.includes(k))
      .slice(0, 80)
      .map(([k, v]) => [k.slice(0, 60), v.slice(0, 300)]),
  );

/**
 * Keeps a notification whose signature was already checked, once: the same notification again
 * only counts up `deliveries`, in one statement, so two deliveries at the same moment cannot
 * make two rows. Returns how often it has arrived.
 */
export async function keepGatewayEvent(
  provider: GatewaySlug,
  reference: string,
  fields: Record<string, unknown>,
  drop: readonly string[],
): Promise<number> {
  const { rows } = await pg().raw(
    `insert into payment_event (id, provider, event_hash, reference, payload)
     values (?, ?, ?, ?, ?::jsonb)
     on conflict (provider, event_hash) where deleted_at is null
     do update set deliveries = payment_event.deliveries + 1, updated_at = now()
     returning deliveries`,
    [
      generateEntityId("", "pev"),
      provider,
      eventHash(fields),
      reference,
      JSON.stringify(keptPayload(fields, drop)),
    ],
  );
  return Number((rows?.[0] as { deliveries?: number } | undefined)?.deliveries ?? 1);
}

/** Where the payment session of a reference stands; undefined when we have no such session. */
export async function sessionStatus(reference: string): Promise<string | undefined> {
  const { data } = await appContainer.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "payment_session",
    fields: ["status"],
    filters: { id: sessionIdOf(reference) },
  });
  return (data[0] as { status?: string } | undefined)?.status;
}

/** Deletes notifications older than the retention. Returns how many. */
export async function prunePaymentEvents(container: MedusaContainer, now = new Date()) {
  const cutoff = new Date(now.getTime() - PAYMENT_EVENT_RETENTION_DAYS * 86_400_000);
  const r = await pg(container).raw(`delete from payment_event where updated_at < ?`, [cutoff]);
  return r.rowCount ?? 0;
}
