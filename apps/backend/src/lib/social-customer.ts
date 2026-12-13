import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { FACEBOOK } from "../modules/auth-facebook/service";
import { GOOGLE } from "../modules/auth-google/service";
import { createPhoneCustomerAccountWorkflow } from "../workflows/customers/create-phone-customer-account";
import type { AuditActor } from "./audit/record";
import { recordAuditWithRetry } from "./audit/record";

/**
 * The customer account behind a Google or Facebook sign-in (#920), run once right after the
 * callback, while the token has no customer yet:
 * - the login already has a customer: sign in to it;
 * - a customer account has the same email: refused (409 `email_in_use`), never joined. Account
 *   emails are typed in by shoppers and never verified, so joining by email would let someone who
 *   registered first with another person's email receive that person's social sign-ins
 *   (pre-account takeover). The account's owner signs in with the mobile number and connects the
 *   provider from Profile (`connectSocial`). Never matched by name either;
 * - otherwise a customer is created with the provider's name (and email, when given) and no
 *   phone. Accounts are mobile-first (#212, #213): the storefront asks for the number next, and
 *   the usual rule (one account per number, `customerPhoneGuard`) applies when it is added.
 * Google must give a verified email; Facebook may give none. Only the provider identity's
 * `user_metadata` is read, which our providers write from checked data (src/modules/auth-google,
 * auth-facebook). Nothing from the request body decides the email or the account.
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
  result: "existing" | "created";
  has_phone: boolean;
  has_email: boolean;
};

export class SocialCustomerError extends Error {
  constructor(
    readonly code:
      | "wrong_provider"
      | "email_not_verified"
      | "email_in_use"
      | "linked_elsewhere"
      | "already_connected"
      | "not_connected"
      | "last_login",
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
      { select: ["id"], take: 1 },
    );
    if (existing) throw new SocialCustomerError("email_in_use", 409);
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

type Pg = {
  raw: (sql: string, bindings: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

/**
 * The logins (auth identities) of a customer, with their provider: phonepass, google, facebook.
 * The link is the identity's `app_metadata.customer_id` (Medusa has no customer → identity
 * relation; the same query as lib/personal-data.ts).
 */
export async function customerLogins(
  scope: MedusaContainer,
  customerId: string,
): Promise<{ auth_identity_id: string; provider: string }[]> {
  const pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const { rows } = await pg.raw(
    `select a.id as auth_identity_id, p.provider
       from auth_identity a join provider_identity p on p.auth_identity_id = a.id
      where a.app_metadata->>'customer_id' = ? and a.deleted_at is null and p.deleted_at is null`,
    [customerId],
  );
  return rows as { auth_identity_id: string; provider: string }[];
}

/** How the signed-in customer can sign in, for Profile (#920). */
export async function loginMethods(scope: MedusaContainer, customerId: string) {
  const providers = new Set((await customerLogins(scope, customerId)).map((l) => l.provider));
  return {
    password: providers.has("phonepass"),
    google: providers.has(GOOGLE),
    facebook: providers.has(FACEBOOK),
  };
}

/**
 * "Connect Google / Facebook" on Profile (#920): the signed-in customer finishes a sign-in at the
 * provider (the code and state from its redirect, checked by our provider like any callback),
 * and that login is joined to them. Refused when the login already belongs to another customer,
 * or when this customer already has one for this provider. The customer is already signed in, so
 * no password is asked again.
 */
export async function connectSocial(
  scope: MedusaContainer,
  provider: SocialProvider,
  customerId: string,
  callback: { query: Record<string, string>; url: string; headers: Record<string, unknown> },
  actor: AuditActor,
): Promise<{ connected: true }> {
  const auth = scope.resolve(Modules.AUTH);
  const result = await auth.validateCallback(provider, {
    url: callback.url,
    headers: callback.headers as Record<string, string>,
    query: callback.query,
    body: {},
    protocol: "https",
  });
  if (!result.success || !result.authIdentity) {
    throw new SocialCustomerError("wrong_provider", 401);
  }
  const identity = result.authIdentity;
  const linked = identity.app_metadata?.customer_id;
  if (linked === customerId) return { connected: true };
  if (typeof linked === "string" && linked) {
    throw new SocialCustomerError("linked_elsewhere", 409);
  }
  if ((await customerLogins(scope, customerId)).some((l) => l.provider === provider)) {
    throw new SocialCustomerError("already_connected", 409);
  }
  await auth.updateAuthIdentities({
    id: identity.id,
    app_metadata: { ...(identity.app_metadata ?? {}), customer_id: customerId },
  });
  await recordAuditWithRetry(scope, {
    actor,
    action: `customer.${provider}_connected`,
    entity_type: "customer",
    entity_id: customerId,
    after: { provider },
  });
  return { connected: true };
}

/**
 * "Disconnect" on Profile (#920): removes the customer's login for this provider, only while the
 * account keeps another way to sign in (the password or the other provider). The login is
 * deleted, so a later sign-in with that account is a new one (and refused while its email is on
 * an account).
 */
export async function disconnectSocial(
  scope: MedusaContainer,
  provider: SocialProvider,
  customerId: string,
  actor: AuditActor,
): Promise<{ disconnected: true }> {
  const logins = await customerLogins(scope, customerId);
  const mine = logins.filter((l) => l.provider === provider).map((l) => l.auth_identity_id);
  if (!mine.length) throw new SocialCustomerError("not_connected", 404);
  if (!logins.some((l) => !mine.includes(l.auth_identity_id))) {
    throw new SocialCustomerError("last_login", 409);
  }
  await scope.resolve(Modules.AUTH).deleteAuthIdentities(mine);
  await recordAuditWithRetry(scope, {
    actor,
    action: `customer.${provider}_disconnected`,
    entity_type: "customer",
    entity_id: customerId,
    after: { provider },
  });
  return { disconnected: true };
}

export const SocialConnectBody = z.object({
  code: z.string().min(1).max(2048),
  state: z.string().min(1).max(256),
});

const errorAnswer = (res: MedusaResponse, err: unknown) => {
  if (!(err instanceof SocialCustomerError)) throw err;
  res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.code });
};

/** POST /store/customers/me/{google,facebook}/connect (#920). */
export const connectRoute =
  (provider: SocialProvider) => async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
    const { code, state } = req.validatedBody as z.infer<typeof SocialConnectBody>;
    try {
      res.json(
        await connectSocial(
          req.scope,
          provider,
          req.auth_context.actor_id,
          { query: { code, state }, url: req.url, headers: req.headers as Record<string, unknown> },
          shopperActor(req),
        ),
      );
    } catch (err) {
      errorAnswer(res, err);
    }
  };

/** DELETE /store/customers/me/{google,facebook} (#920). */
export const disconnectRoute =
  (provider: SocialProvider) => async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
    try {
      res.json(
        await disconnectSocial(req.scope, provider, req.auth_context.actor_id, shopperActor(req)),
      );
    } catch (err) {
      errorAnswer(res, err);
    }
  };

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
