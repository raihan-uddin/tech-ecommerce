import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { FACEBOOK } from "../modules/auth-facebook/service";
import { GOOGLE } from "../modules/auth-google/service";
import { createPhoneCustomerAccountWorkflow } from "../workflows/customers/create-phone-customer-account";
import type { AuditActor } from "./audit/record";
import { recordAuditWithRetry } from "./audit/record";

/**
 * The customer account behind a Google or Facebook sign-in (#920), run once right after the
 * callback, while the token has no customer yet:
 * - the login already has a customer: nothing to do;
 * - the provider gave a verified email and a customer account has it: the login is linked to it,
 *   so one person never gets two accounts. Never by name;
 * - otherwise a customer is created with the provider's name (and email, when given) and no
 *   phone. Accounts are mobile-first (#212, #213): the storefront asks for the number next, and
 *   the usual rule (one account per number, `customerPhoneGuard`) applies when it is added.
 * Google must give a verified email. Facebook may give none (then no linking at all); an email it
 * gives is a confirmed one. Only the provider identity's `user_metadata` is read, which our
 * providers write from checked data (src/modules/auth-google, auth-facebook). Nothing from the
 * request body decides the email or the account.
 */

export const SOCIAL_PROVIDERS = [GOOGLE, FACEBOOK] as const;
export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];

type Profile = {
  email?: string;
  given_name?: string;
  family_name?: string;
  name?: string;
};

export type SocialCustomerResult = {
  customer_id: string;
  result: "existing" | "linked" | "created";
  has_phone: boolean;
  has_email: boolean;
};

export class SocialCustomerError extends Error {
  constructor(
    readonly code: "wrong_provider" | "email_not_verified",
    readonly status: number,
  ) {
    super(code);
  }
}

/** The checked profile, or null when it may not be used (Google without a verified email). */
function usableProfile(
  provider: SocialProvider,
  meta: Record<string, unknown> | null | undefined,
): Profile | null {
  const raw = typeof meta?.email === "string" ? meta.email.trim().toLowerCase() : "";
  const email = raw && meta?.email_verified === true ? raw : undefined;
  if (provider === GOOGLE && !email) return null;
  const text = (k: string) => (typeof meta?.[k] === "string" ? (meta[k] as string) : undefined);
  return {
    ...(email ? { email } : {}),
    ...(text("given_name") ? { given_name: text("given_name") } : {}),
    ...(text("family_name") ? { family_name: text("family_name") } : {}),
    ...(text("name") ? { name: text("name") } : {}),
  };
}

export async function socialCustomer(
  scope: MedusaContainer,
  provider: SocialProvider,
  authIdentityId: string,
  { termsAccepted, actor }: { termsAccepted: boolean; actor: AuditActor },
): Promise<SocialCustomerResult> {
  const auth = scope.resolve(Modules.AUTH);
  const customers = scope.resolve(Modules.CUSTOMER);
  const identity = await auth.retrieveAuthIdentity(authIdentityId, {
    relations: ["provider_identities"],
  });
  const login = identity.provider_identities?.find((p) => p.provider === provider);
  if (!login) throw new SocialCustomerError("wrong_provider", 401);

  const linked = identity.app_metadata?.customer_id;
  if (typeof linked === "string" && linked) {
    const [c] = await customers.listCustomers(
      { id: linked },
      { select: ["id", "phone", "email"], take: 1 },
    );
    return {
      customer_id: linked,
      result: "existing",
      has_phone: !!c?.phone,
      has_email: !!c?.email,
    };
  }

  const profile = usableProfile(provider, login.user_metadata);
  if (!profile) throw new SocialCustomerError("email_not_verified", 403);

  const audit = (action: string, id: string) =>
    // No email, name or token in the log: the provider name is enough to explain the change.
    recordAuditWithRetry(scope, {
      actor,
      action,
      entity_type: "customer",
      entity_id: id,
      after: { provider },
    });

  if (profile.email) {
    const [existing] = await customers.listCustomers(
      { email: profile.email, has_account: true },
      { select: ["id", "phone"], take: 1 },
    );
    if (existing) {
      await auth.updateAuthIdentities({
        id: identity.id,
        app_metadata: { ...(identity.app_metadata ?? {}), customer_id: existing.id },
      });
      await audit(`customer.${provider}_linked`, existing.id);
      return {
        customer_id: existing.id,
        result: "linked",
        has_phone: !!existing.phone,
        has_email: true,
      };
    }
  }

  const { result: customer } = await createPhoneCustomerAccountWorkflow(scope).run({
    input: {
      authIdentityId: identity.id,
      customerData: {
        ...(profile.email ? { email: profile.email } : {}),
        first_name: profile.given_name ?? profile.name ?? "",
        last_name: profile.family_name ?? "",
        metadata: {
          signed_up_with: provider,
          ...(termsAccepted ? { terms_accepted_at: new Date().toISOString() } : {}),
        },
      },
    },
  });
  await audit(`customer.${provider}_created`, customer.id);
  return {
    customer_id: customer.id,
    result: "created",
    has_phone: false,
    has_email: !!profile.email,
  };
}

/** The audit actor for a shopper: no staff user, the IP and user agent of the request. */
export const shopperActor = (req: MedusaRequest): AuditActor => ({
  user_id: null,
  role: "customer",
  ip: req.ip ?? null,
  user_agent: req.get("user-agent") ?? null,
});

/**
 * POST /store/customers: a Google or Facebook login gets its customer only through POST
 * /store/customers/{google,facebook}, which decides the email from the checked profile. Core's
 * route would take any email from the body.
 */
export async function refuseSocialSelfCreate(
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
  const social = SOCIAL_PROVIDERS as readonly string[];
  if (identity.provider_identities?.some((p) => social.includes(p.provider))) {
    res.status(403).json({ type: "not_allowed", message: "Use the social sign-in to continue." });
    return;
  }
  next();
}

export const SocialCustomerBody = z.object({
  /** The shopper saw "By continuing you agree to the terms" next to the button. */
  terms_accepted: z.boolean().optional(),
});

/**
 * POST /store/customers/{google,facebook} (#920): finds, links or creates the customer for a
 * social login token. The storefront then refreshes the token (POST /auth/token/refresh) to get
 * one that carries the customer.
 */
export const socialCustomerRoute =
  (provider: SocialProvider) => async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
    const body = (req.validatedBody ?? {}) as z.infer<typeof SocialCustomerBody>;
    try {
      res.json(
        await socialCustomer(req.scope, provider, req.auth_context.auth_identity_id, {
          termsAccepted: body.terms_accepted === true,
          actor: shopperActor(req),
        }),
      );
    } catch (err) {
      if (!(err instanceof SocialCustomerError)) throw err;
      res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.code });
    }
  };
