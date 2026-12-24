import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { receiveCourierWebhook } from "../../../../lib/courier-api/webhook";

/**
 * POST /hooks/couriers/:courier — a courier's status callback (public; the courier's own secret
 * is the only way in). See `receiveCourierWebhook` for what is checked and stored. The answer
 * goes out first; asking the courier's API about the parcel happens after it.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const answer = await receiveCourierWebhook(req.scope, req.params.courier!, {
    headers: req.headers,
    query: req.query,
    body: req.body,
  });
  for (const [name, value] of Object.entries(answer.headers ?? {})) res.setHeader(name, value);
  res.status(answer.status).json({});
  await answer.after?.();
}
