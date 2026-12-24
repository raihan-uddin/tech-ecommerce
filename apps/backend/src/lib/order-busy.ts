import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";

/** Shown to staff (বাংলা in src/admin/lib/sdk.ts). */
export const ORDER_BUSY_MESSAGE =
  "Someone else is changing this order right now. Try again in a moment.";

/**
 * Medusa's order routes take the order's lock and give up after about 2 seconds (30 for a
 * refund), and our own order lock gives up after 10. Medusa answers all of them with 409 and a
 * fixed text about an "Idempotency-Key", which tells staff nothing. Nothing was written, so they
 * only have to try again: say that. Other 409 answers have their own text and are left alone.
 */
export function orderBusyMessage(
  _req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    const b = body as { code?: unknown; message?: unknown } | null;
    const lockTaken =
      res.statusCode === 409 &&
      b?.code === "invalid_state_error" &&
      typeof b.message === "string" &&
      b.message.includes("Idempotency-Key");
    return json(lockTaken ? { ...b, code: "order_busy", message: ORDER_BUSY_MESSAGE } : body);
  }) as typeof res.json;
  next();
}
