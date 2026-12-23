import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  saveBuilderLead,
  sendBuilderLead,
  type BuilderLeadBody,
} from "../../../../lib/builder-lead";

/**
 * POST /store/builder/leads (issue 610): "Book site survey" or "Talk to an engineer" from the
 * Package Builder, with the package attached when there is one. No account. Stores the lead
 * first (a filled honeypot gets 201 and stores nothing), then emails the order-alert recipients.
 * The visitor gets the request number even when the email cannot be sent; 503 only when the lead
 * cannot be stored. The answer is `{ok: true, lead_number}` only; there is no public lookup.
 */
export async function POST(req: MedusaRequest<BuilderLeadBody>, res: MedusaResponse) {
  const body = req.validatedBody;
  if (body.website) {
    res.status(201).json({ ok: true });
    return;
  }
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  let saved: Awaited<ReturnType<typeof saveBuilderLead>>;
  try {
    saved = await saveBuilderLead(req.scope, body);
  } catch (e) {
    logger.error(`builder lead: store failed: ${(e as Error).name}`);
    res.status(503).json({ type: "unavailable", message: "Requests cannot be taken online." });
    return;
  }
  try {
    await sendBuilderLead(req.scope, body, saved.lead_number, saved.package);
  } catch (e) {
    logger.error(`builder lead: email failed: ${(e as Error).message}`);
  }
  res.status(201).json({ ok: true, lead_number: saved.lead_number });
}
