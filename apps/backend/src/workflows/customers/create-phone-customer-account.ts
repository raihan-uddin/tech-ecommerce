import type { CreateCustomerDTO } from "@medusajs/framework/types";
import { createWorkflow, transform, WorkflowResponse } from "@medusajs/framework/workflows-sdk";
import { createCustomersWorkflow, setAuthAppMetadataStep } from "@medusajs/medusa/core-flows";

/**
 * A customer account for a phonepass login with no email (#213). Core's
 * createCustomerAccountWorkflow is the same two steps after a check that refuses any account
 * without an email; phone-only accounts are the norm here, so that check is left out. The
 * caller (POST /store/customers) has already made sure the number is the login's own and that
 * the login has no customer yet.
 */
export const createPhoneCustomerAccountWorkflow = createWorkflow(
  "create-phone-customer-account",
  (input: { authIdentityId: string; customerData: CreateCustomerDTO }) => {
    const customerData = transform({ input }, ({ input }) => ({
      ...input.customerData,
      has_account: true,
    }));
    const customers = createCustomersWorkflow.runAsStep({
      input: { customersData: [customerData] },
    });
    const customer = transform(customers, (customers) => customers[0]!);
    setAuthAppMetadataStep({
      authIdentityId: input.authIdentityId,
      actorType: "customer",
      value: customer.id,
    });
    return new WorkflowResponse(customer);
  },
);
