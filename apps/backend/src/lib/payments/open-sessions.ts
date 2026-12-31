import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import type { ConnectorDef } from "../../modules/integrations/catalog";
import { GATEWAYS } from "./gateways";

const WAIT_MS = 24 * 60 * 60 * 1000;

/**
 * Until when a customer may still be paying through this gateway: 24 hours after its newest
 * unfinished payment session was opened, or null when there is none. Such a payment can only be
 * confirmed with the gateway's keys. A session whose last check failed counts as unfinished: the
 * customer can try again on the gateway's page.
 */
export async function openPaymentUntil(
  container: MedusaContainer,
  slug: string,
  now = new Date(),
): Promise<Date | null> {
  const gateway = GATEWAYS.find((g) => g.slug === slug);
  if (!gateway) return null;
  const [newest] = await container.resolve(Modules.PAYMENT).listPaymentSessions(
    {
      provider_id: gateway.provider_id,
      status: { $nin: ["authorized", "captured", "canceled"] },
      created_at: { $gt: new Date(now.getTime() - WAIT_MS) },
    } as never,
    { select: ["id", "created_at"], order: { created_at: "DESC" }, take: 1 },
  );
  return newest ? new Date(new Date(newest.created_at!).getTime() + WAIT_MS) : null;
}

/**
 * Refuses a change that would leave such a payment without its check. Call it under the
 * connector's lock.
 */
export async function assertNobodyIsPaying(container: MedusaContainer, slug: string) {
  const until = await openPaymentUntil(container, slug);
  if (until) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, openPaymentMessage(until));
}

/** Shown in the admin (Bangla: admin/lib/sdk.ts). */
export const SWITCH_OFF_FIRST = "Switch this connection off and save first.";

/**
 * Whether a save takes away what checks a payment already started: the store id or username is
 * emptied, or sandbox and live are swapped. Another value is allowed at any time (a leaked key);
 * the card says that it must belong to the same merchant account.
 */
export function stopsPaymentChecks(
  def: ConnectorDef,
  saved: Record<string, string> | null,
  changes: Record<string, string | null>,
): boolean {
  if (def.category !== "payments") return false;
  return def.fields.some((f) => {
    const before = saved?.[f.key];
    const next = changes[f.key];
    if (!f.required || !before || next === undefined) return false;
    return next === null || (f.key === "mode" && next !== before);
  });
}

/** "25 Dec 2026, 14:06" in Dhaka time. */
export function dhakaTime(at: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Dhaka",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute}`;
}

/** The time is rounded up to the minute (বাংলা in src/admin/lib/sdk.ts). */
export function openPaymentMessage(until: Date): string {
  const minute = 60_000;
  const at = new Date(Math.ceil(until.getTime() / minute) * minute);
  return `A customer may still be paying. Try again after ${dhakaTime(at)}.`;
}
