import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { accountService } from "../../../../lib/builder/account";
import { adminQuotationViews } from "../../../../lib/quotation-admin";

/** GET /admin/quotations/:id (`demand.view`, #607). */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const row = await accountService(req.scope).retrieveQuotation(req.params.id!);
  const [view] = await adminQuotationViews(req, [row as never]);
  res.json({ quotation: view });
}
