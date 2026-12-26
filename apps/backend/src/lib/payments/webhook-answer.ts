import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { safeForLog } from "../database-error";

/** Core's route answers every error it catches as `400 Webhook Error: <message>`. */
const CAUGHT = "Webhook Error: ";
/** The only refusal of its own: a provider that is not set up. */
const REFUSAL = /^Payment provider \S+ is not configured$/;

/**
 * POST /hooks/payment/:provider: a notification that we failed to take gets a plain 500, so that
 * the gateway sends it again. Refusals stay as they are; the reason of a failure is in the log.
 */
export function webhookFailureAnswer(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const send = res.send.bind(res);
  res.send = ((body: unknown) => {
    res.send = send;
    if (res.statusCode !== 400 || typeof body !== "string" || !body.startsWith(CAUGHT)) {
      return send(body);
    }
    const reason = body.slice(CAUGHT.length);
    if (REFUSAL.test(reason)) return send(body);
    req.scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(safeForLog(`[payments] a notification could not be taken: ${reason}`) as string);
    return res.status(500).json({ type: "unknown_error", message: "An unknown error occurred." });
  }) as typeof res.send;
  next();
}
