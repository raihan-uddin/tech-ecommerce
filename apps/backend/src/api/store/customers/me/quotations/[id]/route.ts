import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  ownQuotation,
  quotationView,
  sessionCustomer,
} from "../../../../../../lib/builder/account";

/** GET /store/customers/me/quotations/:id: one of the session customer's quotations; else 404. */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const q = await ownQuotation(req.scope, sessionCustomer(req), req.params.id!);
  res.json({ quotation: quotationView(q) });
}
