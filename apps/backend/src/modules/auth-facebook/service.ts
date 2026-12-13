import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type {
  AuthenticationInput,
  AuthenticationResponse,
  AuthIdentityDTO,
  AuthIdentityProviderService,
} from "@medusajs/framework/types";
import { AbstractAuthModuleProvider, MedusaError } from "@medusajs/framework/utils";

/** Auth provider id: routes are /auth/customer/facebook and /auth/customer/facebook/callback. */
export const FACEBOOK = "facebook";

/** Graph API version (v26.0: July 2026, supported about two years). */
export const GRAPH_VERSION = "v26.0";
const DIALOG = `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`;
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;

export type FacebookOptions = { appId: string; appSecret: string; callbackUrl: string };

/**
 * What we keep about a Facebook sign-in, on the provider identity's `user_metadata`. Facebook
 * returns an email only when the person has a confirmed one and allowed us to see it, so an
 * email here counts as verified (#920); without one, the account is made from the name alone.
 */
export type FacebookProfile = {
  email?: string;
  email_verified?: true;
  given_name?: string;
  family_name?: string;
  name?: string;
};

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function profileFromGraph(me: Record<string, unknown>): FacebookProfile {
  const email = str(me.email)?.toLowerCase();
  return {
    ...(email && EMAIL.test(email) ? { email, email_verified: true as const } : {}),
    ...(str(me.first_name) ? { given_name: str(me.first_name) } : {}),
    ...(str(me.last_name) ? { family_name: str(me.last_name) } : {}),
    ...(str(me.name) ? { name: str(me.name) } : {}),
  };
}

/** HMAC-SHA256 of the access token with the app secret: Graph calls prove they come from us. */
export const appSecretProof = (token: string, secret: string) =>
  createHmac("sha256", secret).update(token).digest("hex");

/**
 * Meta's `signed_request` (data-deletion callback): "<signature>.<payload>", both base64url,
 * signature = HMAC-SHA256(payload part, app secret). Returns the payload, or null when the
 * signature, the algorithm or the user id is wrong.
 */
export function parseSignedRequest(
  signed: unknown,
  secret: string,
): { user_id: string; issued_at?: number } | null {
  if (typeof signed !== "string" || !secret) return null;
  const [sig, payload, extra] = signed.split(".");
  if (!sig || !payload || extra !== undefined) return null;
  const expected = createHmac("sha256", secret).update(payload).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      algorithm?: unknown;
      user_id?: unknown;
      issued_at?: unknown;
    };
    if (String(data.algorithm).toUpperCase() !== "HMAC-SHA256") return null;
    const userId =
      typeof data.user_id === "string" || typeof data.user_id === "number"
        ? String(data.user_id)
        : "";
    if (!/^\d{1,32}$/.test(userId)) return null;
    return {
      user_id: userId,
      ...(typeof data.issued_at === "number" ? { issued_at: data.issued_at } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Facebook Login for customers (#920): OAuth 2.0 code flow with a one-time `state` kept by
 * Medusa (as for Google), the code exchanged server side, then Graph `/me` for id, name and
 * email (with appsecret_proof). The redirect URI is always the configured one. Facebook's
 * tokens are used once and never stored or returned.
 */
class FacebookAuthService extends AbstractAuthModuleProvider {
  static identifier = FACEBOOK;
  static DISPLAY_NAME = "Facebook";
  protected config_: FacebookOptions;

  static validateOptions(options: Partial<FacebookOptions>) {
    for (const key of ["appId", "appSecret", "callbackUrl"] as const) {
      if (!options[key]) throw new Error(`Facebook ${key} is required`);
    }
  }

  constructor(deps: Record<string, unknown>, options: FacebookOptions) {
    super();
    void deps;
    this.config_ = options;
  }

  async register(): Promise<AuthenticationResponse> {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Use authenticate for Facebook.");
  }

  async authenticate(
    req: AuthenticationInput,
    service: AuthIdentityProviderService,
  ): Promise<AuthenticationResponse> {
    if (req.query?.error) return { success: false, error: "Facebook sign-in was refused" };
    const state = randomBytes(32).toString("hex");
    await service.setState(state, { callback_url: this.config_.callbackUrl });
    const url = new URL(DIALOG);
    url.searchParams.set("client_id", this.config_.appId);
    url.searchParams.set("redirect_uri", this.config_.callbackUrl);
    url.searchParams.set("state", state);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "public_profile,email");
    return { success: true, location: url.toString() };
  }

  async validateCallback(
    req: AuthenticationInput,
    service: AuthIdentityProviderService,
  ): Promise<AuthenticationResponse> {
    const query = (req.query ?? {}) as Record<string, string | undefined>;
    if (query.error) return { success: false, error: "Facebook sign-in was refused" };
    const code = query.code;
    if (!code) return { success: false, error: "No code provided" };
    // One-time: Medusa deletes the state when it is read.
    if (!query.state || !(await service.getState(query.state))) {
      return { success: false, error: "No state provided, or session expired" };
    }
    try {
      const token = new URL(`${GRAPH}/oauth/access_token`);
      token.searchParams.set("client_id", this.config_.appId);
      token.searchParams.set("client_secret", this.config_.appSecret);
      token.searchParams.set("redirect_uri", this.config_.callbackUrl);
      token.searchParams.set("code", code);
      const exchanged = await fetch(token);
      if (!exchanged.ok) return { success: false, error: "Could not exchange the code" };
      const { access_token } = (await exchanged.json()) as { access_token?: string };
      if (!access_token) return { success: false, error: "Could not exchange the code" };

      const me = new URL(`${GRAPH}/me`);
      me.searchParams.set("fields", "id,name,first_name,last_name,email");
      me.searchParams.set("access_token", access_token);
      me.searchParams.set("appsecret_proof", appSecretProof(access_token, this.config_.appSecret));
      const res = await fetch(me);
      if (!res.ok) return { success: false, error: "Could not read the Facebook profile" };
      const profile = (await res.json()) as Record<string, unknown>;
      const id =
        typeof profile.id === "string" && /^\d{1,32}$/.test(profile.id) ? profile.id : null;
      if (!id) return { success: false, error: "Facebook profile has no id" };

      const user_metadata = profileFromGraph(profile);
      let authIdentity: AuthIdentityDTO;
      try {
        await service.retrieve({ entity_id: id });
        authIdentity = await service.update(id, { user_metadata });
      } catch (err) {
        if ((err as { type?: string }).type !== MedusaError.Types.NOT_FOUND) throw err;
        authIdentity = await service.create({ entity_id: id, user_metadata });
      }
      return { success: true, authIdentity };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }
}

export default FacebookAuthService;
