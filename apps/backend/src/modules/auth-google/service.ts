import type {
  AuthenticationInput,
  AuthenticationResponse,
  AuthIdentityProviderService,
  ProviderIdentityDTO,
} from "@medusajs/framework/types";
import { AbstractAuthModuleProvider } from "@medusajs/framework/utils";
import google from "@medusajs/medusa/auth-google";
import { credentialsTime } from "../../lib/session-revocation";

/** Auth provider id: routes are /auth/customer/google and /auth/customer/google/callback (#920). */
export const GOOGLE = "google";

/** Medusa's Google provider class (the package exports only its module definition). */
type GoogleBase = new (
  deps: { logger: unknown },
  options: { clientId: string; clientSecret: string; callbackUrl: string },
) => Omit<
  AbstractAuthModuleProvider,
  "authenticate" | "validateCallback" | "getCredentialsUpdatedAt"
> & {
  authenticate(
    req: AuthenticationInput,
    service: AuthIdentityProviderService,
  ): Promise<AuthenticationResponse>;
  validateCallback(
    req: AuthenticationInput,
    service: AuthIdentityProviderService,
  ): Promise<AuthenticationResponse>;
};
const Base = (google as unknown as { services: GoogleBase[] }).services[0]!;

/** What we keep about a Google sign-in, on the provider identity's `user_metadata`. */
export type GoogleProfile = {
  email: string;
  email_verified: true;
  given_name?: string;
  family_name?: string;
  name?: string;
};

type Claims = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** The profile from verified ID-token claims, or null when the email is missing or unverified. */
export function profileFromClaims(claims: Claims | undefined): GoogleProfile | null {
  const email = str(claims?.email)?.toLowerCase();
  // Strictly `true`: Google sends a boolean; anything else is not proof of ownership.
  if (!email || claims?.email_verified !== true) return null;
  return {
    email,
    email_verified: true,
    ...(str(claims?.given_name) ? { given_name: str(claims?.given_name) } : {}),
    ...(str(claims?.family_name) ? { family_name: str(claims?.family_name) } : {}),
    ...(str(claims?.name) ? { name: str(claims?.name) } : {}),
  };
}

/**
 * Medusa's Google provider (ID token checked against Google's keys, audience and issuer; the
 * one-time `state` checked) with three of our rules on top:
 * - the callback URL is always the configured one: a `callback_url` in the request is ignored;
 * - a sign-in counts only with a verified email, checked here again (not only in Medusa's code);
 * - the identity's `user_metadata` is refreshed with the profile and `email_verified: true` on
 *   every sign-in, so the account step (lib/google-customer.ts) reads only checked data.
 *   Google's tokens are never stored or returned.
 */
class GoogleAuthService extends Base {
  static identifier = GOOGLE;
  static DISPLAY_NAME = "Google";

  async authenticate(
    req: AuthenticationInput,
    service: AuthIdentityProviderService,
  ): Promise<AuthenticationResponse> {
    const body = { ...(req.body ?? {}) };
    delete body.callback_url;
    return super.authenticate({ ...req, body }, service);
  }

  async validateCallback(
    req: AuthenticationInput,
    service: AuthIdentityProviderService,
  ): Promise<AuthenticationResponse> {
    const res = (await super.validateCallback(req, service)) as AuthenticationResponse & {
      providerData?: { claims?: Claims };
    };
    if (!res.success || !res.authIdentity) return { success: false, error: res.error };
    const claims = res.providerData?.claims;
    const profile = profileFromClaims(claims);
    const sub = str(claims?.sub);
    if (!profile || !sub) return { success: false, error: "Google email not verified" };
    const authIdentity = await service.update(sub, { user_metadata: profile });
    return { success: true, authIdentity };
  }

  /**
   * Tokens issued before a password change or an email change on the same account stop working
   * (issue 789).
   */
  getCredentialsUpdatedAt(pi: ProviderIdentityDTO): Date | null {
    const at = credentialsTime(pi.provider_metadata);
    return at === null ? null : new Date(at);
  }
}

export default GoogleAuthService;
