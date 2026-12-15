import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { engine, engineInput } from "../../../../../lib/builder";
import type { QuickQuoteBody } from "../../../../../lib/builder/validators";

/** POST /store/builder/cctv/quick-quote (#551): place, camera count, indoor/outdoor → a package. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = req.validatedBody as z.infer<typeof QuickQuoteBody>;
  const { catalogue, ctx } = await engineInput(req.scope);
  res.json(engine.quickQuote(body, catalogue, ctx));
}
