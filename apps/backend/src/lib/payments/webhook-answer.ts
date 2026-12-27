import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { safeForLog } from "../database-error";

const GENERAL = { type: "unknown_error", message: "An unknown error occurred." };

/**
 * POST /hooks/payment/:provider: a notification that we failed to take gets a plain 500, so that
 * the gateway sends it again. Since Medusa 2.25 core's route answers every error it catches as
 * `400 {"message":"Webhook error"}`, without the reason. Its only refusal is a provider that is not
 * set up, so that is checked here first: it keeps its 400, and for a provider that is set up a 400
 * from core is a failure. The reason of a failure is in the log.
 */
export async function webhookFailureAnswer(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  const failed = (reason: string) => {
    logger.error(safeForLog(`[payments] a notification could not be taken: ${reason}`) as string);
    res.status(500).json(GENERAL);
  };
  const provider = req.params.provider!;
  const id = provider.startsWith("pp_") ? provider : `pp_${provider}`;
  let known: boolean;
  try {
    const found = await req.scope
      .resolve(Modules.PAYMENT)
      .listPaymentProviders({ id, is_enabled: true });
    known = found.length > 0;
  } catch (err) {
    return failed((err as Error).message);
  }
  if (!known) {
    res
      .status(400)
      .type("text/plain")
      .send(`Webhook Error: Payment provider ${id} is not configured`);
    return;
  }
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    res.json = json;
    if (res.statusCode !== 400) return json(body);
    failed('see Medusa\'s "Payment webhook error" before this line');
    return res;
  }) as typeof res.json;
  next();
}
