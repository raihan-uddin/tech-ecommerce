import type { MedusaRequest } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { seesContacts } from "../api/admin/demand/helpers";
import { quotationView } from "./builder/account";
import { canShare, staffShareLinks } from "./quotation-link";

type Row = Parameters<typeof quotationView>[0] & {
  customer_id: string;
  request_id: string | null;
  created_by: string | null;
  share_code: string | null;
};

/**
 * Quotations for the admin (`demand.view`): the customer's view plus who made it and the request
 * it answers. The customer's name, email, phone and company only with `customers.view`, as on the
 * Demand board. Never the PDF's storage id, a cost or a margin, and never the cart id (re-check
 * M1: a cart id lets anyone read and change that cart through the Store API). `share_link` is the
 * link on its PDF (issue 1786), null when it was withdrawn or it never had one.
 */
export async function adminQuotationViews(req: MedusaRequest, rows: Row[]) {
  const contacts = seesContacts(req);
  const customers = contacts
    ? await customersById(
        req.scope,
        rows.map((r) => r.customer_id),
      )
    : null;
  const now = new Date();
  const links = await staffShareLinks(req.scope, rows, now);
  return rows.map((q) => ({
    ...quotationView(q, now),
    customer_id: q.customer_id,
    request_id: q.request_id,
    created_by: q.created_by,
    customer: customers ? (customers.get(q.customer_id) ?? null) : null,
    share_link: links.get(q.id) ?? null,
    can_share: canShare(q),
  }));
}

async function customersById(scope: MedusaContainer, ids: string[]) {
  const unique = [...new Set(ids)];
  const list = unique.length
    ? await scope
        .resolve(Modules.CUSTOMER)
        .listCustomers(
          { id: unique },
          { select: ["id", "first_name", "last_name", "email", "phone", "company_name"] },
        )
    : [];
  return new Map(
    list.map((c) => [
      c.id,
      {
        first_name: c.first_name ?? null,
        last_name: c.last_name ?? null,
        email: c.email ?? null,
        phone: c.phone ?? null,
        company_name: c.company_name ?? null,
      },
    ]),
  );
}
