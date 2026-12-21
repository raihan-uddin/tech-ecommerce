import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { accountService, quotationView, sessionCustomer } from "../../../../../lib/builder/account";
import { OWN_QUOTATIONS_LIMIT } from "../../../../../lib/quotation";

/** GET /store/customers/me/quotations (F-33): the session customer's quotations, newest first. */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const rows = await accountService(req.scope).listQuotations(
    { customer_id: sessionCustomer(req) },
    { take: OWN_QUOTATIONS_LIMIT, order: { quoted_at: "DESC" } },
  );
  const now = new Date();
  res.json({ quotations: rows.map((q) => quotationView(q as never, now)) });
}
