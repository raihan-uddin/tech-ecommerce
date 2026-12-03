import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { CreateCustomerDTO } from "@medusajs/framework/types";
import { refetchCustomer } from "@medusajs/medusa/api/store/customers/helpers";
import { POST as corePOST } from "@medusajs/medusa/api/store/customers/route";
import { phonepassLogin } from "../../../lib/phonepass";
import { createPhoneCustomerAccountWorkflow } from "../../../workflows/customers/create-phone-customer-account";

/**
 * POST /store/customers (#213). Core's handler for everything except one case: a phonepass
 * login creating its account without an email, which core refuses ("Email is required").
 * customerPhoneGuard (middlewares.ts) has already set the phone to the login's number.
 */
export const POST = async (
  req: AuthenticatedMedusaRequest<CreateCustomerDTO>,
  res: MedusaResponse,
) => {
  const body = req.validatedBody;
  if (
    req.auth_context.actor_id ||
    body.email ||
    !(await phonepassLogin(req.scope, req.auth_context.auth_identity_id))
  ) {
    return corePOST(req as Parameters<typeof corePOST>[0], res);
  }
  const { result } = await createPhoneCustomerAccountWorkflow(req.scope).run({
    input: { authIdentityId: req.auth_context.auth_identity_id, customerData: body },
  });
  const customer = await refetchCustomer(result.id, req.scope, req.queryConfig.fields);
  res.status(200).json({ customer });
};
