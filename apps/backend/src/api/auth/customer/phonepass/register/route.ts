import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { generateJwtTokenForAuthIdentity } from "@medusajs/medusa/api/auth/utils/generate-jwt-token";
import { normalizeBdMobile } from "../../../../../lib/bd-mobile";
import { customerHasPhone, type RegisterBody } from "../../../../../lib/phonepass";
import { PHONE_TAKEN, PHONEPASS } from "../../../../../modules/auth-phonepass/policy";

/**
 * POST /auth/customer/phonepass/register {phone, password, email?} → {token} (#213).
 *
 * Replaces core's generic register route for this one provider (a static route wins over
 * `/auth/:actor_type/:auth_provider/register`) only to answer 409 `phone_taken`; core's route
 * turns every provider error into 401. The token has no actor yet: the storefront creates the
 * customer with it (POST /store/customers), then logs in.
 *
 * An email that an account already uses is refused here (409 `email_in_use`, issue 2111), before
 * the login is made: POST /store/customers would refuse it afterwards and leave a login without a
 * customer, which only the same password could finish.
 */
export const POST = async (req: MedusaRequest<RegisterBody>, res: MedusaResponse) => {
  const taken = () =>
    res.status(409).json({
      type: "conflict",
      code: PHONE_TAKEN,
      message: "This mobile number is already registered.",
    });
  // A customer of another login type (or added by staff) may already have the number.
  const phone = normalizeBdMobile(req.validatedBody.phone);
  if (phone && (await customerHasPhone(req.scope, phone, undefined))) {
    taken();
    return;
  }
  const email = req.validatedBody.email?.trim().toLowerCase();
  if (email) {
    const [used] = await req.scope
      .resolve(Modules.CUSTOMER)
      .listCustomers({ email, has_account: true }, { select: ["id"], take: 1 });
    if (used) {
      res.status(409).json({
        type: "conflict",
        code: "email_in_use",
        message: "This email cannot be used for a new account.",
      });
      return;
    }
  }
  const { success, error, authIdentity } = await req.scope
    .resolve(Modules.AUTH)
    .register(PHONEPASS, {
      url: req.url,
      headers: req.headers as Record<string, string>,
      query: req.query as Record<string, string>,
      body: req.validatedBody,
      protocol: req.protocol,
    });
  if (!success || !authIdentity) {
    if (error === PHONE_TAKEN) {
      taken();
      return;
    }
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Could not register with these details.");
  }
  const { http } = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
  const token = await generateJwtTokenForAuthIdentity(
    { authIdentity, actorType: "customer", authProvider: PHONEPASS, container: req.scope },
    { secret: http.jwtSecret!, expiresIn: http.jwtExpiresIn, options: http.jwtOptions },
  );
  res.status(200).json({ token });
};
