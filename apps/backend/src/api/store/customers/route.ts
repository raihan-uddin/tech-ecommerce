import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { CreateCustomerDTO } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { refetchCustomer } from "@medusajs/medusa/api/store/customers/helpers";
import { POST as corePOST } from "@medusajs/medusa/api/store/customers/route";
import { EmailConfirmationError, sendEmailConfirmation } from "../../../lib/email-confirmation";
import { emailHasAccount, emailInUseAnswer, phonepassLogin } from "../../../lib/phonepass";
import { createPhoneCustomerAccountWorkflow } from "../../../workflows/customers/create-phone-customer-account";

/**
 * POST /store/customers (#213). Core's handler for everything except one case: a phonepass
 * login creating its account without an email, which core refuses ("Email is required").
 * customerPhoneGuard (middlewares.ts) has already set the phone to the login's number.
 *
 * A new account with an email is sent the confirm-your-email link (issue 1588), in the request's
 * language (`x-medusa-locale` or `?locale=`, English otherwise). The account is made either way:
 * a link that could not be sent is asked for again from the account page.
 *
 * An email that an account uses is answered 409 `email_in_use`, as the register call answers it.
 */
export const POST = async (
  req: AuthenticatedMedusaRequest<CreateCustomerDTO>,
  res: MedusaResponse,
) => {
  const body = req.validatedBody;
  // One account per address whatever its case (the email-change path compares the same way), so
  // a second account cannot use up an address's confirmation links (issue 1588 review).
  if (typeof body.email === "string") body.email = body.email.trim().toLowerCase();
  if (
    req.auth_context.actor_id ||
    body.email ||
    !(await phonepassLogin(req.scope, req.auth_context.auth_identity_id))
  ) {
    const creating = !req.auth_context.actor_id;
    try {
      await corePOST(req as Parameters<typeof corePOST>[0], res);
    } catch (err) {
      // The email got an account between the register call and this one (issue 2111). Core
      // refuses it in two ways (its own check: 422; two sign-ups at the same moment: the unique
      // index, 400): the shop gets the one answer the register call gives.
      if (creating && body.email && (await emailHasAccount(req.scope, body.email))) {
        emailInUseAnswer(res);
        return;
      }
      throw err;
    }
    if (creating && body.email && res.statusCode === 200) await sendConfirmation(req, body.email);
    return;
  }
  const { result } = await createPhoneCustomerAccountWorkflow(req.scope).run({
    input: { authIdentityId: req.auth_context.auth_identity_id, customerData: body },
  });
  const customer = await refetchCustomer(result.id, req.scope, req.queryConfig.fields);
  res.status(200).json({ customer });
};

async function sendConfirmation(req: AuthenticatedMedusaRequest, email: string) {
  try {
    const [customer] = await req.scope
      .resolve(Modules.CUSTOMER)
      .listCustomers({ email, has_account: true }, { select: ["id"], take: 1 });
    if (!customer) return;
    const asked = (req as { locale?: string }).locale?.toLowerCase() ?? "";
    const locale = asked === "bn" || asked.startsWith("bn-") ? "bn" : "en";
    await sendEmailConfirmation(req.scope, customer.id, locale);
  } catch (err) {
    // Expected refusals (no connector, the address's daily cap) are already logged or silent.
    if (err instanceof EmailConfirmationError) return;
    req.scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`customer registration: confirmation email not sent: ${(err as Error).message}`);
  }
}
