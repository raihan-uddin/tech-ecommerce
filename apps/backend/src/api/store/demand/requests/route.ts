import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { createProductRequestWorkflow } from "../../../../workflows/demand/store-demand";
import { customerId } from "../alerts/route";
import type { StoreCreateRequest } from "../validators";

/**
 * POST /store/demand/requests: "Request this product" (#186). A product (variant_id or
 * product_id) or free text, quantity, name, BD mobile, optional email and note. No account.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof StoreCreateRequest>>,
  res: MedusaResponse,
) {
  const { website, ...body } = req.validatedBody;
  if (!website) {
    await createProductRequestWorkflow(req.scope).run({
      input: { ...body, customer_id: customerId(req) },
    });
  }
  res.status(201).json({ ok: true });
}
