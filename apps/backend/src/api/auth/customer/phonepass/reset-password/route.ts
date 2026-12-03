import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import { findAccount, PASSWORD_RESET_EVENT, type ResetBody } from "../../../../../lib/phonepass";
import { PHONEPASS } from "../../../../../modules/auth-phonepass/policy";

/** A reset link works for one hour, once. */
export const RESET_TTL_SECONDS = 60 * 60;

/**
 * POST /auth/customer/phonepass/reset-password {identifier} → always 201 (#213).
 *
 * Replaces core's route for this provider (static route wins) for a 1 h link instead of 15 min,
 * and so the event carries a customer id, not the phone number. The answer goes out before any
 * lookup, so neither the status nor the time tells whether the account exists.
 *
 * Only accounts with an email get a link (subscriber phonepass-password-reset). Phone-only
 * accounts are reset by staff at the showroom (README); there is no SMS at launch.
 *
 * The token is core's reset JWT (purpose "reset", jti stored hashed in auth_password_reset_token)
 * so core's validateToken checks it and deletes it on use in POST .../update.
 */
export const POST = async (req: MedusaRequest<ResetBody>, res: MedusaResponse) => {
  res.sendStatus(201);
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const account = await findAccount(req.scope, req.validatedBody.identifier);
    if (!account?.customerId) return;
    const customer = await req.scope
      .resolve(Modules.CUSTOMER)
      .retrieveCustomer(account.customerId, { select: ["email"] });
    if (!customer.email) return;

    const auth = req.scope.resolve(Modules.AUTH);
    const { jti } = await auth.createPasswordResetToken({
      provider: PHONEPASS,
      entity_id: account.phone,
      ttl_seconds: RESET_TTL_SECONDS,
    });
    const { http } = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
    const token = generateJwtToken(
      { entity_id: account.phone, provider: PHONEPASS, actor_type: "customer", purpose: "reset" },
      {
        secret: http.jwtSecret,
        expiresIn: `${RESET_TTL_SECONDS}s`,
        jwtOptions: { ...http.jwtOptions, jwtid: jti },
      },
    );
    await req.scope
      .resolve(Modules.EVENT_BUS)
      .emit({ name: PASSWORD_RESET_EVENT, data: { customer_id: account.customerId, token } });
  } catch (e) {
    // Already answered; log without the identifier (no PII in logs).
    logger.error(`phonepass reset-password failed: ${(e as Error).message}`);
  }
};
