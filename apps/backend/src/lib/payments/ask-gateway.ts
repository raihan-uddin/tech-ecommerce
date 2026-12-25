import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";

/** `work`'s answer, or null when it takes longer than `waitMs`. The work itself goes on. */
export async function inTime<T>(work: Promise<T>, waitMs: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), waitMs);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * - `not_paid`: no money for this order as far as the gateway says. It may still be paid: a bKash
 *   payment that is approved but not confirmed is `not_paid` too. So is a payment of another
 *   amount or currency, which the provider logs for staff itself.
 * - `unknown`: no answer in time, no clear answer, or the keys are missing.
 */
export type GatewaySaid = "paid" | "not_paid" | "unknown";

/**
 * The status the gateway gives a payment, or null for `unknown` above. Only a question: it never
 * takes the shopper's money.
 */
export async function gatewayStatus(
  scope: MedusaContainer,
  session: { provider_id: string; data?: Record<string, unknown> | null },
  waitMs = 6_000,
): Promise<string | null> {
  // The payment module offers no "only look" of its own, but its provider service does.
  const { paymentProviderService_: providers } = scope.resolve(Modules.PAYMENT) as unknown as {
    paymentProviderService_: {
      getStatus(
        id: string,
        input: { data?: Record<string, unknown> | null },
      ): Promise<{ status: string; data?: Record<string, unknown> | null }>;
    };
  };
  const res = await inTime(
    providers.getStatus(session.provider_id, { data: session.data ?? {} }).catch(() => null),
    waitMs,
  );
  return !res || res.data?.no_answer ? null : res.status;
}

/** Asks the gateway whether a payment was paid. */
export async function askGateway(
  ...question: Parameters<typeof gatewayStatus>
): Promise<GatewaySaid> {
  const status = await gatewayStatus(...question);
  if (!status) return "unknown";
  return status === "authorized" || status === "captured" ? "paid" : "not_paid";
}
