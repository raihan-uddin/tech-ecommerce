import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { GOOGLE, type GoogleProfile } from "../modules/auth-google/service";
import { createPhoneCustomerAccountWorkflow } from "../workflows/customers/create-phone-customer-account";
import type { AuditActor } from "./audit/record";
import { recordAuditWithRetry } from "./audit/record";
import { confirmCustomerEmail } from "./email-confirmation";
import { checkConnectGrant } from "./google-connect-grant";
import { forgetRevocation } from "./session-revocation";

/**
 * The customer account behind a Google sign-in (#920), run once right after the callback, while
 * the token has no customer yet:
 * - the login already has a customer: sign in to it;
 * - a customer account with the same email exists: refused (409 `email_in_use`), never linked.
 *   Account emails are typed in by shoppers and never verified, so linking by email would let
 *   someone who registered first with another person's email receive that person's Google
 *   sign-ins (pre-account takeover). The owner of the account signs in with the mobile number
 *   and connects Google from Profile (`connectGoogle`);
 * - otherwise a customer is created with Google's name and email and no phone. Accounts are
 *   mobile-first (#212, #213): the storefront asks for the number next, and the usual rule (one
 *   account per number, `customerPhoneGuard`) applies when it is added.
 * Only the provider identity's `user_metadata` is read, which the provider writes from a checked
 * ID token with `email_verified: true` (src/modules/auth-google). Nothing from the request body
 * decides the email or the account.
 */

export type GoogleCustomerResult = {
  customer_id: string;
  result: "existing" | "created";
  has_phone: boolean;
};

export class GoogleCustomerError extends Error {
  constructor(
    readonly code:
      | "not_google"
      | "email_not_verified"
      | "email_in_use"
      | "linked_elsewhere"
      | "wrong_google"
      | "already_connected"
      | "not_connected"
      | "last_login"
      | "reauth_required",
    readonly status: number,
  ) {
    super(code);
  }
}

/**
 * Google has verified the login's address: when it is the account's email, that email is
 * confirmed (issue 1588). An account whose email is another address is left as it is.
 */
async function confirmGoogleEmail(
  scope: MedusaContainer,
  customerId: string,
  meta: Record<string, unknown> | null | undefined,
) {
  const profile = verifiedProfile(meta);
  if (!profile) return;
  const [customer] = await scope
    .resolve(Modules.CUSTOMER)
    .listCustomers({ id: customerId }, { select: ["id", "email"], take: 1 });
  if (customer?.email?.trim().toLowerCase() !== profile.email) return;
  await confirmCustomerEmail(scope, customerId, profile.email, "google", true);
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
    await confirmGoogleEmail(scope, linked, google.user_metadata);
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
    { select: ["id"], take: 1 },
  );
  if (existing) throw new GoogleCustomerError("email_in_use", 409);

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
  // The account's email is the address Google verified.
  await confirmCustomerEmail(scope, customer.id, profile.email, "google", true);
  await audit("customer.google_created", customer.id);
  return { customer_id: customer.id, result: "created", has_phone: false };
}

type Pg = {
  raw: (sql: string, bindings: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

/**
 * The logins (auth identities) of a customer, with their provider: phonepass, google, … The
 * link is the identity's `app_metadata.customer_id` (Medusa has no customer → identity relation;
 * the same query as lib/personal-data.ts).
 */
export async function customerLogins(
  scope: MedusaContainer,
  customerId: string,
  pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg,
): Promise<{ auth_identity_id: string; provider: string }[]> {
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
  return { password: providers.has("phonepass"), google: providers.has(GOOGLE) };
}

type Callback = { query: Record<string, string>; url: string; headers: Record<string, unknown> };

/**
 * Google's answer to a signed-in customer, checked by the provider like any callback (401
 * `not_google`). The provider saves a login for a Google account it sees for the first time:
 * `drop` removes it again when this call made it and it belongs to nobody.
 */
async function googleAnswer(scope: MedusaContainer, callback: Callback) {
  const started = new Date();
  const auth = scope.resolve(Modules.AUTH);
  const result = await auth.validateCallback(GOOGLE, {
    url: callback.url,
    headers: callback.headers as Record<string, string>,
    query: callback.query,
    body: {},
    protocol: "https",
  });
  if (!result.success || !result.authIdentity) throw new GoogleCustomerError("not_google", 401);
  const identity = result.authIdentity;
  const drop = async () => {
    const pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
    const { rows } = await pg.raw(
      `select id from auth_identity
        where id = ? and created_at >= ? and app_metadata->>'customer_id' is null`,
      [identity.id, started],
    );
    if (rows.length) await auth.deleteAuthIdentities([identity.id]);
  };
  return { identity, drop };
}

/**
 * "Connect Google" on Profile (#920): the signed-in customer finishes a Google sign-in (the code
 * and state from Google's redirect, checked by the provider like any callback), and that Google
 * login is linked to them. Refused when the Google login already belongs to another customer, or
 * when this customer already has a Google login. The customer is already signed in, so no
 * password is asked again.
 */
export async function connectGoogle(
  scope: MedusaContainer,
  customerId: string,
  callback: Callback,
  grant: string,
  actor: AuditActor,
): Promise<{ connected: true }> {
  const auth = scope.resolve(Modules.AUTH);
  const { identity, drop } = await googleAnswer(scope, callback);
  const linked = identity.app_metadata?.customer_id;
  if (linked === customerId) return { connected: true };
  if (typeof linked === "string" && linked) {
    throw new GoogleCustomerError("linked_elsewhere", 409);
  }
  // Google's answer took a moment: everything is checked under the customer's lock, which another
  // connect, an erase and support's removal of an email take too, so they come one after the other.
  const pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
    transaction<T>(work: (trx: Pg) => Promise<T>): Promise<T>;
  };
  const refused = await pg.transaction(async (trx) => {
    await trx.raw(`select 1 from customer where id = ? for update`, [customerId]);
    if ((await customerLogins(scope, customerId, trx)).some((l) => l.provider === GOOGLE)) {
      return new GoogleCustomerError("already_connected", 409);
    }
    if (!(await checkConnectGrant(scope, customerId, grant, Date.now(), trx))) {
      return new GoogleCustomerError("reauth_required", 403);
    }
    // Only a login that still belongs to nobody: another customer may be connecting the same one.
    const { rows } = await trx.raw(
      `update auth_identity
          set app_metadata = coalesce(app_metadata, '{}'::jsonb) || ?::jsonb, updated_at = now()
        where id = ? and deleted_at is null and app_metadata->>'customer_id' is null
        returning id`,
      [JSON.stringify({ customer_id: customerId }), identity.id],
    );
    return rows.length ? null : new GoogleCustomerError("linked_elsewhere", 409);
  });
  if (refused) {
    await drop();
    throw refused;
  }
  const connected = await auth.retrieveAuthIdentity(identity.id, {
    relations: ["provider_identities"],
  });
  await confirmGoogleEmail(
    scope,
    customerId,
    connected.provider_identities?.find((p) => p.provider === GOOGLE)?.user_metadata,
  );
  await recordAuditWithRetry(scope, {
    actor,
    action: "customer.google_connected",
    entity_type: "customer",
    entity_id: customerId,
    after: { provider: GOOGLE },
  });
  return { connected: true };
}

/**
 * Re-authentication with Google for an account without a password (issue 223): Google's answer
 * must be good (401 `not_google`) and be the login of this customer (403 `wrong_google`).
 */
export async function confirmWithGoogle(
  scope: MedusaContainer,
  customerId: string,
  callback: Callback,
) {
  const { identity, drop } = await googleAnswer(scope, callback);
  if (identity.app_metadata?.customer_id !== customerId) {
    await drop();
    throw new GoogleCustomerError("wrong_google", 403);
  }
}

/**
 * "Disconnect Google" on Profile (#920): removes the customer's Google login, only while the
 * account keeps another way to sign in (a password or another provider). The Google login is
 * deleted, so a later Google sign-in with that account is a new one (and refused while the email
 * is on an account).
 */
export async function disconnectGoogle(
  scope: MedusaContainer,
  customerId: string,
  actor: AuditActor,
): Promise<{ disconnected: true }> {
  const logins = await customerLogins(scope, customerId);
  const google = logins.filter((l) => l.provider === GOOGLE).map((l) => l.auth_identity_id);
  if (!google.length) throw new GoogleCustomerError("not_connected", 404);
  if (!logins.some((l) => !google.includes(l.auth_identity_id))) {
    throw new GoogleCustomerError("last_login", 409);
  }
  await scope.resolve(Modules.AUTH).deleteAuthIdentities(google);
  forgetRevocation(google); // a device signed in with that Google login is signed out now
  await recordAuditWithRetry(scope, {
    actor,
    action: "customer.google_disconnected",
    entity_type: "customer",
    entity_id: customerId,
    after: { provider: GOOGLE },
  });
  return { disconnected: true };
}

/**
 * The audit actor for a shopper: no staff user, and no IP or user agent (issue 1506). The audit
 * log is append-only and an erase cannot reach it, so it holds no shopper network data
 * (docs/privacy-data-map.md).
 */
export const shopperActor = (): AuditActor => ({
  user_id: null,
  role: "customer",
  ip: null,
  user_agent: null,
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
