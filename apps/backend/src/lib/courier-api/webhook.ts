import { createHash } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type { WebhookOutcome } from "../../modules/integrations/models/webhook-event";
import type IntegrationsModuleService from "../../modules/integrations/service";
import type { RateLimit } from "../rate-limit";
import { activeProvider, bookedParcel, COURIER_WEBHOOKS, refreshStatus } from "./booking";

/** Keys in a fixed order, so the same callback always gives the same hash. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

const KEPT_TEXT_MAX = 200;

/** The allowed fields of a callback's body, plain values only, long text cut. */
export function keptPayload(
  body: Record<string, unknown>,
  keep: readonly string[],
): Record<string, string | number | boolean> {
  const kept: Record<string, string | number | boolean> = {};
  for (const key of keep) {
    const value = body[key];
    if (typeof value === "string") kept[key] = value.slice(0, KEPT_TEXT_MAX);
    else if (typeof value === "number" || typeof value === "boolean") kept[key] = value;
  }
  return kept;
}

/**
 * The courier an address /hooks/couriers/<courier> names, looked up as the route does. Every
 * other spelling is one "unknown", so writing the name differently never starts a new count.
 */
function calledCourier(url: string): string {
  try {
    const name = decodeURIComponent(url.split("?")[0]!.split("/")[3] ?? "");
    if (Object.hasOwn(COURIER_WEBHOOKS, name)) return name;
  } catch {
    // Not a valid address: unknown.
  }
  return "unknown";
}

/**
 * The callback route's limits. Wrong or missing secrets (and couriers that are off) are counted
 * tightly, so guessing is held back and a courier's own traffic never is; every call, whatever
 * its answer, is also capped per courier and address, far above what a courier sends.
 */
export const CALLBACK_RATE_LIMITS: RateLimit[] = [
  { name: "courier-hook", windowSec: 900, perIp: 20, countStatuses: [401, 404] },
  {
    name: "courier-hook-all",
    windowSec: 60,
    perIp: 600,
    perIdentifier: 300,
    identifiers: (req) => [`${calledCourier(req.originalUrl)}|${req.ip ?? ""}`],
  },
];

export type WebhookAnswer = {
  status: number;
  headers?: Record<string, string>;
  /** Work left for after the answer is sent (the courier waits only a few seconds). */
  after?: () => Promise<void>;
};

/**
 * A courier's status callback (POST /hooks/couriers/:courier).
 *
 * - 404 unless the courier is switched on and its callback secret is saved: until then the
 *   route looks as if it did not exist.
 * - 401 unless the request carries that secret the way the courier's document says.
 * - The callback is stored once (the fields its courier allows, see `keep`): the same one again
 *   is answered, counted in `deliveries` and otherwise ignored.
 * - The status is not taken from the callback. `after` asks the courier's API about the parcel
 *   (the same call as the status job), so a callback can only ever make the store look sooner.
 *   If that fails, the status job gets it within 15 minutes.
 */
export async function receiveCourierWebhook(
  container: MedusaContainer,
  courier: string,
  req: { headers: Record<string, unknown>; query: Record<string, unknown>; body: unknown },
): Promise<WebhookAnswer> {
  const hook = Object.hasOwn(COURIER_WEBHOOKS, courier) ? COURIER_WEBHOOKS[courier]! : null;
  const service = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
  const provider = hook && (await activeProvider(container, courier));
  const values = provider && (await service.getConfig(courier))?.values;
  if (!hook || !provider || !values?.[hook.secretField]) return { status: 404 };

  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  if (!hook.authentic(req, values)) {
    logger.warn(`[courier] callback refused (wrong or missing secret): courier=${courier}`);
    return { status: 401 };
  }
  const answer = hook.answer?.(values) ?? { status: 200 };
  const body =
    req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};
  const parcel = hook.parcel(body);
  if (!parcel) return answer;

  const hash = createHash("sha256")
    .update(`${courier}\n${stable(body)}`)
    .digest("hex");
  const event = await service.storeInboundEvent({
    source: `courier:${courier}`,
    eventHash: hash,
    reference: parcel.reference,
    payload: keptPayload(body, hook.keep),
  });
  if (!event.created) return answer; // the same callback again

  return {
    ...answer,
    after: async () => {
      let outcome: WebhookOutcome = "failed";
      try {
        const fulfillmentId = await bookedParcel(container, courier, parcel);
        outcome = !fulfillmentId
          ? "unmatched"
          : (await refreshStatus(container, fulfillmentId, provider))
            ? "updated"
            : "unchanged";
      } catch (err) {
        logger.warn(
          `[courier] callback not applied (the status job will ask): courier=${courier} ` +
            `error=${(err as Error).message}`,
        );
      }
      await service
        .updateWebhookEvents({ id: event.id, outcome })
        .catch((err: Error) => logger.warn(`[courier] callback outcome not saved: ${err.message}`));
    },
  };
}

/**
 * Keeps a callback's query out of the request log. RedX's document puts the callback's
 * credential in the address (`?token=…`), and Medusa's request log writes `originalUrl` when the
 * answer is sent. `req.url` and `req.query` are untouched, so the route still reads the token.
 */
export function hideCallbackQuery(req: { originalUrl: string }, _res: unknown, next: () => void) {
  req.originalUrl = req.originalUrl.split("?")[0]!;
  next();
}
