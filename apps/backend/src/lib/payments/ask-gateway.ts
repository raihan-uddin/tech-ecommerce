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
 * `not_paid`: no money that an order can be made with. The payment may still be open: when only
 * asked, bKash reports one that is approved but not confirmed like a failed one. `unknown`: the
 * keys are missing, or the gateway did not answer (in time).
 */
export type GatewaySaid = "paid" | "not_paid" | "unknown";

/** Is this payment paid at its gateway? Only a question: nothing is confirmed or taken. */
export async function askGateway(
  scope: MedusaContainer,
  session: { provider_id: string; data?: Record<string, unknown> | null },
  waitMs = 6_000,
): Promise<GatewaySaid> {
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
  if (!res || res.data?.no_answer) return "unknown";
  return ["authorized", "captured"].includes(res.status) ? "paid" : "not_paid";
}
