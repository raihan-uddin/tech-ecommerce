import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { confirmCustomerEmail } from "../../src/lib/email-confirmation";

/**
 * Marks a test customer's email as confirmed (issue 1588), as the confirm-your-email link would:
 * quote emails and an account's alerts go only to a confirmed address. By customer id or email.
 */
export async function confirmEmail(container: MedusaContainer, who: { id: string } | string) {
  const [customer] = await container
    .resolve(Modules.CUSTOMER)
    .listCustomers(typeof who === "string" ? { email: who, has_account: true } : { id: who.id }, {
      select: ["id", "email"],
      take: 1,
    });
  if (!customer?.email) throw new Error("confirmEmail: no such customer with an email");
  await confirmCustomerEmail(container, customer.id, customer.email, "link");
  return customer.id;
}
