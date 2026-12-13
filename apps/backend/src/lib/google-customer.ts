import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { GOOGLE, type GoogleProfile } from "../modules/auth-google/service";
import { createPhoneCustomerAccountWorkflow } from "../workflows/customers/create-phone-customer-account";
import type { AuditActor } from "./audit/record";
import { recordAuditWithRetry } from "./audit/record";

/**
 * The customer account behind a Google sign-in (#920), run once right after the callback, while
 * the token has no customer yet:
 * - the login already has a customer: nothing to do;
 * - a customer account with the same (verified) email exists: the Google login is linked to it,
 *   so one person never gets two accounts;
 * - otherwise a customer is created with Google's name and email and no phone. Accounts are
 *   mobile-first (#212, #213): the storefront asks for the number next, and the usual rule (one
 *   account per number, `customerPhoneGuard`) applies when it is added.
 * Only the provider identity's `user_metadata` is read, which the provider writes from a checked
 * ID token with `email_verified: true` (src/modules/auth-google). Nothing from the request body
 * decides the email or the account.
 */

export type GoogleCustomerResult = {
  customer_id: string;
  result: "existing" | "linked" | "created";
  has_phone: boolean;
};

export class GoogleCustomerError extends Error {
  constructor(
    readonly code: "not_google" | "email_not_verified",
    readonly status: number,
  ) {
    super(code);
  }
}

function verifiedProfile(meta: Record<string, unknown> | null | undefined): GoogleProfile | null {
  const email = typeof meta?.email === "string" ? meta.email.trim().toLowerCase() : "";
  return email && meta?.email_verified === true ? ({ ...meta, email } as GoogleProfile) : null;
}

export async function googleCustomer(
  scope: MedusaContainer,
  authIdentityId: string,
  { termsAccepted, actor }: { termsAccepted: boolean; actor: AuditActor },
): Promise<GoogleCustomerResult> {
  const auth = scope.resolve(Modules.AUTH);
  const customers = scope.resolve(Modules.CUSTOMER);
  const identity = await auth.retrieveAuthIdentity(authIdentityId, {
    relations: ["provider_identities"],
  });
  const google = identity.provider_identities?.find((p) => p.provider === GOOGLE);
  if (!google) throw new GoogleCustomerError("not_google", 401);

  const phoneOf = async (id: string) => {
    const [c] = await customers.listCustomers({ id }, { select: ["id", "phone"], take: 1 });
    return !!c?.phone;
  };
  const linked = identity.app_metadata?.customer_id;
  if (typeof linked === "string" && linked) {
    return { customer_id: linked, result: "existing", has_phone: await phoneOf(linked) };
  }

  const profile = verifiedProfile(google.user_metadata);
  if (!profile) throw new GoogleCustomerError("email_not_verified", 403);

  const audit = (action: string, id: string) =>
    // No email, name or token in the log: the provider name is enough to explain the change.
    recordAuditWithRetry(scope, {
      actor,
      action,
      entity_type: "customer",
      entity_id: id,
      after: { provider: GOOGLE },
    });

  const [existing] = await customers.listCustomers(
    { email: profile.email, has_account: true },
    { select: ["id", "phone"], take: 1 },
  );
  if (existing) {
    await auth.updateAuthIdentities({
      id: identity.id,
      app_metadata: { ...(identity.app_metadata ?? {}), customer_id: existing.id },
    });
    await audit("customer.google_linked", existing.id);
    return { customer_id: existing.id, result: "linked", has_phone: !!existing.phone };
  }

  const { result: customer } = await createPhoneCustomerAccountWorkflow(scope).run({
    input: {
      authIdentityId: identity.id,
      customerData: {
        email: profile.email,
        first_name: profile.given_name ?? profile.name ?? "",
        last_name: profile.family_name ?? "",
        metadata: {
          signed_up_with: GOOGLE,
          ...(termsAccepted ? { terms_accepted_at: new Date().toISOString() } : {}),
        },
      },
    },
  });
  await audit("customer.google_created", customer.id);
  return { customer_id: customer.id, result: "created", has_phone: false };
}

/** The audit actor for a shopper: no staff user, the IP and user agent of the request. */
export const shopperActor = (req: MedusaRequest): AuditActor => ({
  user_id: null,
  role: "customer",
  ip: req.ip ?? null,
  user_agent: req.get("user-agent") ?? null,
});

/**
 * POST /store/customers: a Google login gets its customer only through POST
 * /store/customers/google, which decides the email from the checked Google profile. Core's route
 * would take any email from the body.
 */
export async function refuseGoogleSelfCreate(
  request: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const req = request as AuthenticatedMedusaRequest;
  if (req.auth_context?.actor_id || !req.auth_context?.auth_identity_id) return next();
  const identity = await req.scope
    .resolve(Modules.AUTH)
    .retrieveAuthIdentity(req.auth_context.auth_identity_id, {
      relations: ["provider_identities"],
    });
  if (identity.provider_identities?.some((p) => p.provider === GOOGLE)) {
    res.status(403).json({ type: "not_allowed", message: "Use the Google sign-in to continue." });
    return;
  }
  next();
}
