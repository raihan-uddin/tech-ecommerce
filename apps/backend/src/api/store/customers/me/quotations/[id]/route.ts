import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  ownQuotation,
  quotationView,
  sessionCustomer,
} from "../../../../../../lib/builder/account";
import { builderOf, knownBuilder } from "../../../../../../lib/builder/kinds";

/** GET /store/customers/me/quotations/:id: one of the session customer's quotations; else 404. 400 for
 * one of a builder this release does not know (issue 609). */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const q = await ownQuotation(req.scope, sessionCustomer(req), req.params.id!);
  const kind = builderOf(q);
  if (kind !== null) knownBuilder(kind);
  res.json({ quotation: quotationView(q) });
}
