import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import type { GatewayDetail, GatewayPaymentProvider, SessionData } from "./gateway-provider";

/** `work`'s answer, or null when it takes longer than `waitMs`. */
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
export const gatewayStatus = async (
  ...question: Parameters<typeof gatewayAnswer>
): Promise<string | null> => (await gatewayAnswer(...question))?.status ?? null;

/** The same, and whether another amount or currency was paid than we asked for (`mismatch`). */
export async function gatewayAnswer(
  scope: MedusaContainer,
  session: { provider_id: string; data?: Record<string, unknown> | null },
  waitMs = 6_000,
): Promise<{ status: string; mismatch: boolean } | null> {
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
  if (!res || res.data?.no_answer) return null;
  return { status: res.status, mismatch: res.data?.mismatch === true };
}

/**
 * What the gateway says about a payment, with the reason when it does not say (issue 521). Needs no
 * session, so it works for a payment that is no longer on its cart. Only a question.
 */
export async function askGatewayDetail(
  scope: MedusaContainer,
  payment: { provider_id: string; data: SessionData },
  waitMs = 35_000,
): Promise<GatewayDetail> {
  const { paymentProviderService_: providers } = scope.resolve(Modules.PAYMENT) as unknown as {
    paymentProviderService_: { retrieveProvider(id: string): GatewayPaymentProvider };
  };
  const asked = providers.retrieveProvider(payment.provider_id).look(payment.data);
  return (await inTime(asked, waitMs)) ?? { said: "unknown", reason: "no_answer" };
}

/** Asks the gateway whether a payment was paid. */
export async function askGateway(
  ...question: Parameters<typeof gatewayStatus>
): Promise<GatewaySaid> {
  const status = await gatewayStatus(...question);
  if (!status) return "unknown";
  return status === "authorized" || status === "captured" ? "paid" : "not_paid";
}
