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

/** The identity of a notification: the same fields with the same values, in any order. */
export const eventHash = (fields: Record<string, unknown>) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        Object.keys(fields)
          .sort()
          .map((k) => [k, String(fields[k])]),
      ),
    )
    .digest("hex");

/** Only the fields named in `keep`, as text, long ones cut. */
export const keptPayload = (fields: Record<string, unknown>, keep: readonly string[]) =>
  Object.fromEntries(
    keep
      .filter((k) => typeof fields[k] === "string")
      .map((k) => [k, String(fields[k]).slice(0, 200)]),
  );

export type KeptEvent = { id: string; created: boolean } | undefined;

/** Keeps a notification whose signature was already checked, once however often it is sent. */
export const keepGatewayEvent = (
  slug: GatewaySlug,
  reference: string,
  fields: Record<string, unknown>,
  keep: readonly string[],
): Promise<KeptEvent> =>
  quietly(() =>
    store().storeInboundEvent({
      source: source(slug),
      eventHash: eventHash(fields),
      reference,
      payload: keptPayload(fields, keep),
    }),
  );

/** What the notification ended in. A repeat keeps the outcome of the first one. */
export async function eventOutcome(event: KeptEvent, outcome: WebhookOutcome) {
  if (event?.created) await quietly(() => store().updateWebhookEvents({ id: event.id, outcome }));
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

/** Where the payment session of a reference stands; undefined when we have no such session. */
export async function sessionStatus(reference: string): Promise<string | undefined> {
  const { data } = await appContainer.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "payment_session",
    fields: ["status"],
    filters: { id: sessionIdOf(reference) },
  });
  return (data[0] as { status?: string } | undefined)?.status;
}
