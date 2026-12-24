import "server-only";
import { waitMinutes } from "./auth.ts";
import { serverEnv } from "./env.ts";

// Customer self-cancel (issue 1554): POST /store/orders/:id/cancel on the backend, for the
// signed-in customer (bearer) or a guest (the order lookup's `x-order-cancel-token`). The
// backend refuses once staff have packed it (409) and answers 404 to anyone else.

const REFUSALS = ["canceled", "packed", "paid_online", "change_open"] as const;
type CancelRefusal = (typeof REFUSALS)[number];

export type CancelResult =
  | { status: "cancelled" }
  /** 409: already cancelled, packed (too late), paid online (staff were told), or staff have a change open. */
  | { status: "refused"; reason: CancelRefusal }
  /** 404: not this shopper's order, or the guest's lookup token ran out. */
  | { status: "notFound" }
  | { status: "rate"; minutes: number }
  | { status: "error" };

export const CANCEL_REASON_MAX = 500;

/** The reason field: trimmed, at most CANCEL_REASON_MAX characters, null when empty. */
export function cancelReason(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim().slice(0, CANCEL_REASON_MAX) : "";
  return s || null;
}

/** Maps the backend's answer; exported for tests. */
export async function cancelResultOf(res: Response): Promise<CancelResult> {
  if (res.ok) return { status: "cancelled" };
  if (res.status === 404) return { status: "notFound" };
  if (res.status === 429) {
    return { status: "rate", minutes: waitMinutes(res.headers.get("retry-after")) };
  }
  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as { reason?: unknown };
    const reason = REFUSALS.find((r) => r === body.reason);
    if (reason) return { status: "refused", reason };
  }
  return { status: "error" };
}

export async function postCancel(
  id: string,
  headers: Record<string, string>,
  reason: string | null,
): Promise<CancelResult> {
  if (!/^[\w-]{1,64}$/.test(id)) return { status: "notFound" };
  const env = serverEnv();
  try {
    const res = await fetch(
      `${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}/store/orders/${id}/cancel`,
      {
        method: "POST",
        cache: "no-store",
        headers: {
          "content-type": "application/json",
          ...(env.MEDUSA_PUBLISHABLE_KEY
            ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
            : {}),
          ...headers,
        },
        body: JSON.stringify({ reason }),
      },
    );
    return await cancelResultOf(res);
  } catch (err) {
    console.error("order cancel failed", err);
    return { status: "error" };
  }
}
