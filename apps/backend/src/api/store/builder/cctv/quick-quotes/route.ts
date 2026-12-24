import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { z } from "@medusajs/framework/zod";
import { engine, engineInput, logUncosted } from "../../../../../lib/builder";
import type { QuickQuotesBody } from "../../../../../lib/builder/validators";

/**
 * POST /store/builder/cctv/quick-quotes (issue 1582): several Quick quotes in one call, answered
 * in the order asked. The Package Builder hub prices its ready-made packages with it, so a page
 * is one request and one read of the catalogue, not one per package.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { requests } = req.validatedBody as z.infer<typeof QuickQuotesBody>;
  const { catalogue, ctx } = await engineInput(req.scope);
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  const results = requests.map((body) => {
    const result = engine.quickQuote(body, catalogue, ctx);
    logUncosted(logger, result, catalogue);
    return result;
  });
  res.json({ results });
}
